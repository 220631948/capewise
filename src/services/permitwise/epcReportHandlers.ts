/**
 * ============================================================
 * FILE: src/services/permitwise/epcReportHandlers.ts
 * PURPOSE:
 *   Express handler adapter for POST /api/epc/reports/pack, modeled on
 *   src/services/solar/solarReportHandlers.ts so route behaviour can be
 *   verified in-process without booting the Express host.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] Cape Town coordinates (rejecting Null
 *     Island [0, 0] and out-of-bounds coordinates)
 *   - Validate occupancyClass (A1, A2, A3, G1), ownershipType (public/private),
 *     GN R700 operational eligibility booleans, and floor-area / electricity inputs
 *   - Never silently default missing zoningCode to 'GB1'
 *   - Run screenParcelEpcCompliance() deterministically
 *   - Gate SEALED tier exports so sealed PDF packs require verified measured
 *     net floor area, confirmed operational eligibility inputs, and
 *     non-fabricated zoning metadata
 *   - Run geminiService.scrubParcelData() (via buildScrubbedEpcAiSummaryPayload)
 *     before any optional AI narrative summary drafting
 *   - Generate a PLAIN or SEALED advisory PDF pack via generateEpcCompliancePdf()
 *     with reportType = 'epc_energy_compliance_pack'
 *   - Return verifiable CW- shortCode, SHA-256 digests, base64 PDF, and
 *     fail-closed statutory disclaimers
 *
 * ARCHITECTURE ROLE:
 *   Mounted by server.ts behind planningLimiter and requireAuth({ structuredErrors: true }).
 *   Free of Firebase Admin imports; Firestore seal store is injected via deps.
 *
 * DEPENDENCIES:
 *   - node:buffer
 *   - @/types/solar (isWithinCapeTownBounds, Position2D)
 *   - ./epcComplianceScreener
 *   - ./epcReportPdfService
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Removed silent 'GB1' zoning fallbacks, added GN R700 operational
 *     eligibility inputs, and gated SEALED PDF pack generation on verified inputs.
 *   - 2026-12-30: Created for parcel EPC & SANS 10400-XA compliance pack API.
 * ============================================================
 */

import { Buffer } from 'node:buffer';
import { isWithinCapeTownBounds, type Position2D } from '../../types/solar';
import {
  buildScrubbedEpcAiSummaryPayload,
  screenParcelEpcCompliance,
  type EpcOccupancyClass,
  type EpcOwnershipType,
} from './epcComplianceScreener';
import type { Response as ExpressResponse } from 'express';
import {
  generateEpcCompliancePdf,
  type EpcCompliancePdfOptions,
} from './epcReportPdfService';

export interface EpcHandlerRequest {
  body?: Record<string, unknown>;
  auth?: {
    decodedToken?: { uid?: string };
    identity?: { uid?: string; tenantId?: string };
  };
}

export interface EpcHandlerResponse {
  status(code: number): this;
  json(payload: unknown): unknown;
}

export interface EpcReportHandlerDeps<TRes extends EpcHandlerResponse = ExpressResponse> {
  getSealStoreDb?: () => EpcCompliancePdfOptions['sealStoreDb'] | null;
  /** Optional injected AI narrative drafter (receives ONLY the PII-scrubbed prompt). */
  draftAdvisorySummary?: (scrubbedPrompt: string) => Promise<string | null>;
  errorHandler: (res: TRes, err: Error & { status?: number; code?: string }) => void;
}

const VALID_OCCUPANCY_CLASSES = new Set<EpcOccupancyClass>(['A1', 'A2', 'A3', 'G1']);

function validateCapeTownCoordinates(raw: unknown): {
  ok: boolean;
  coordinates?: Position2D;
  code?: string;
  error?: string;
} {
  if (!Array.isArray(raw) || raw.length !== 2) {
    return {
      ok: false,
      code: 'INVALID_COORDINATES',
      error: 'Valid EPSG:4326 coordinates [longitude, latitude] are required.',
    };
  }
  const [lng, lat] = raw;
  if (typeof lng !== 'number' || typeof lat !== 'number' || !Number.isFinite(lng) || !Number.isFinite(lat)) {
    return {
      ok: false,
      code: 'INVALID_COORDINATES',
      error: 'Coordinates must be finite [longitude, latitude] numbers.',
    };
  }
  if (lng === 0 && lat === 0) {
    return {
      ok: false,
      code: 'NULL_ISLAND_REJECTED',
      error: 'Coordinates [0, 0] are not valid Cape Town site coordinates.',
    };
  }
  if (!isWithinCapeTownBounds([lng, lat])) {
    return {
      ok: false,
      code: 'OUT_OF_BOUNDS',
      error: 'Coordinates must fall within Cape Town spatial bounds (-34.5 to -33.5 lat, 18.2 to 19.2 lon).',
    };
  }
  return { ok: true, coordinates: [lng, lat] };
}

function parseOptionalBoolean(
  raw: unknown,
  fieldName: string
): { ok: boolean; value: boolean | null; error?: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: null };
  }
  if (typeof raw === 'boolean') {
    return { ok: true, value: raw };
  }
  return {
    ok: false,
    value: null,
    error: `${fieldName} must be a boolean when supplied.`,
  };
}

/**
 * Express handler adapter for POST /api/epc/reports/pack.
 */
export function createEpcCompliancePackHandler<
  TReq extends EpcHandlerRequest = EpcHandlerRequest,
  TRes extends EpcHandlerResponse = ExpressResponse,
>(
  deps: EpcReportHandlerDeps<TRes>
): (req: TReq, res: TRes) => Promise<void> {
  return async (req: TReq, res: TRes): Promise<void> => {
    try {
      const body = req.body || {};
      const rawTier = body.tier === undefined ? 'PLAIN' : body.tier;
      if (rawTier !== 'PLAIN' && rawTier !== 'SEALED') {
        res.status(400).json({
          error: "Invalid tier. Expected 'PLAIN' or 'SEALED'.",
          code: 'INVALID_TIER',
        });
        return;
      }
      const tier: 'PLAIN' | 'SEALED' = rawTier;

      const parcelId = typeof body.parcelId === 'string' && body.parcelId.trim()
        ? body.parcelId.trim()
        : null;
      if (!parcelId) {
        res.status(400).json({ error: 'parcelId string is required.', code: 'MISSING_PARCEL_ID' });
        return;
      }

      const coordCheck = validateCapeTownCoordinates(body.coordinates);
      if (!coordCheck.ok || !coordCheck.coordinates) {
        res.status(400).json({ error: coordCheck.error, code: coordCheck.code });
        return;
      }

      const occupancyClass = body.occupancyClass as EpcOccupancyClass;
      if (!VALID_OCCUPANCY_CLASSES.has(occupancyClass)) {
        res.status(400).json({
          error: 'Valid occupancyClass (A1, A2, A3, or G1) is required.',
          code: 'INVALID_OCCUPANCY_CLASS',
        });
        return;
      }

      const ownershipType = body.ownershipType as EpcOwnershipType;
      if (ownershipType !== 'public' && ownershipType !== 'private') {
        res.status(400).json({
          error: "Valid ownershipType ('public' or 'private') is required.",
          code: 'INVALID_OWNERSHIP_TYPE',
        });
        return;
      }

      const opAgeCheck = parseOptionalBoolean(body.inOperationAtLeast2Years, 'inOperationAtLeast2Years');
      if (!opAgeCheck.ok) {
        res.status(400).json({
          error: opAgeCheck.error,
          code: 'INVALID_OPERATIONAL_ELIGIBILITY',
        });
        return;
      }

      const renovationCheck = parseOptionalBoolean(
        body.majorRenovationWithin2Years,
        'majorRenovationWithin2Years'
      );
      if (!renovationCheck.ok) {
        res.status(400).json({
          error: renovationCheck.error,
          code: 'INVALID_OPERATIONAL_ELIGIBILITY',
        });
        return;
      }

      const trimmedZoningCode =
        typeof body.zoningCode === 'string' && body.zoningCode.trim().length > 0
          ? body.zoningCode.trim()
          : null;

      // Attribution and tenant identity come strictly from verified req.auth, never req.body.
      const generatedByUserId = req.auth?.decodedToken?.uid ?? req.auth?.identity?.uid;
      const tenantId =
        typeof req.auth?.identity?.tenantId === 'string' && req.auth.identity.tenantId.trim()
          ? req.auth.identity.tenantId.trim()
          : 'public-advisory';

      let screening;
      try {
        screening = screenParcelEpcCompliance({
          occupancyClass,
          ownershipType,
          netFloorAreaM2Override:
            typeof body.netFloorAreaM2 === 'number' ? body.netFloorAreaM2 : undefined,
          inOperationAtLeast2Years: opAgeCheck.value,
          majorRenovationWithin2Years: renovationCheck.value,
          parcelAreaM2:
            typeof body.parcelAreaM2 === 'number' ? body.parcelAreaM2 : undefined,
          zoningCode: trimmedZoningCode,
          annualElectricityKwh:
            typeof body.annualElectricityKwh === 'number' ? body.annualElectricityKwh : undefined,
          roofPolygonCoordinates: Array.isArray(body.roofPolygonCoordinates)
            ? body.roofPolygonCoordinates
            : undefined,
          roofAreaM2Override:
            typeof body.roofAreaM2 === 'number' ? body.roofAreaM2 : undefined,
          annualGhKwhM2Override:
            typeof body.annualGhKwhM2 === 'number' ? body.annualGhKwhM2 : undefined,
        });
      } catch (validationErr: unknown) {
        const message =
          validationErr instanceof Error ? validationErr.message : 'Invalid EPC screening inputs.';
        res.status(400).json({
          error: message,
          code: 'INVALID_EPC_INPUT',
        });
        return;
      }

      if (tier === 'SEALED' && !screening.sealedExportEligible) {
        res.status(400).json({
          error: `Cannot seal EPC compliance pack: ${screening.sealedExportBlockers.join(' ')}`,
          code: 'SEALED_EXPORT_PREREQUISITES_UNMET',
          blockers: screening.sealedExportBlockers,
        });
        return;
      }

      // Scrub any parcel payload via geminiService.scrubParcelData() before optional AI drafting.
      let advisoryNarrative: string | null = null;
      if (body.includeAiSummary && deps.draftAdvisorySummary) {
        const rawParcelContext =
          body.parcelContext && typeof body.parcelContext === 'object'
            ? (body.parcelContext as Record<string, unknown>)
            : {
                parcelId,
                erfNumber: String(body.erfNumber || parcelId),
                allotmentArea: String(body.allotmentArea || 'Cape Town'),
                ...(screening.verifiedZoningCode ? { zoningCode: screening.verifiedZoningCode } : {}),
              };
        const { promptText } = buildScrubbedEpcAiSummaryPayload(rawParcelContext, screening);
        advisoryNarrative = await deps.draftAdvisorySummary(promptText);
      }

      const generatedAt =
        typeof body.generatedAt === 'string' && !Number.isNaN(Date.parse(body.generatedAt))
          ? body.generatedAt
          : new Date().toISOString();

      const sealDb = deps.getSealStoreDb?.() ?? null;
      const pdfResult = await generateEpcCompliancePdf(
        {
          parcelId,
          erfNumber: typeof body.erfNumber === 'string' && body.erfNumber.trim() ? body.erfNumber.trim() : parcelId,
          allotmentArea:
            typeof body.allotmentArea === 'string' && body.allotmentArea.trim()
              ? body.allotmentArea.trim()
              : 'Cape Town',
          zoningCode: screening.verifiedZoningCode ?? trimmedZoningCode,
          valuationZar:
            typeof body.valuationZar === 'number' && Number.isFinite(body.valuationZar) && body.valuationZar >= 0
              ? body.valuationZar
              : 0,
          monthlyRatesZar:
            typeof body.monthlyRatesZar === 'number' && Number.isFinite(body.monthlyRatesZar) && body.monthlyRatesZar >= 0
              ? body.monthlyRatesZar
              : 0,
          coordinates: coordCheck.coordinates,
          tenantId,
        },
        screening,
        {
          tier,
          generatedAt,
          generatedByUserId,
          advisoryNarrative,
          ...(sealDb ? { sealStoreDb: sealDb } : {}),
        }
      );

      res.json({
        status: 'ok',
        tier: pdfResult.tier,
        isSealed: pdfResult.tier === 'SEALED',
        reportType: 'epc_energy_compliance_pack',
        shortCode: pdfResult.sealRecord?.shortCode ?? null,
        sha256Digest: pdfResult.sealRecord?.id ?? null,
        pdfBinarySha256: pdfResult.sealRecord?.pdfBinarySha256 ?? null,
        sealRecord: pdfResult.sealRecord ?? null,
        pdfBase64: Buffer.from(pdfResult.pdfBytes).toString('base64'),
        screening,
        disclaimers: screening.disclaimers,
        generatedAt,
      });
    } catch (err: unknown) {
      const normalizedErr = err instanceof Error ? err : new Error(String(err));
      deps.errorHandler(res, normalizedErr);
    }
  };
}
