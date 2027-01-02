/**
 * ============================================================
 * FILE: src/server/routes/energyWheelingRoutes.ts
 * PURPOSE:
 *   Authenticated Express route adapter for City of Cape Town Municipal
 *   Energy Wheeling screening and sealed PDF qualification dossier export.
 *
 * RESPONSIBILITIES:
 *   - Expose GET /api/infrastructure/energy-wheeling for coordinate screening
 *   - Expose POST /api/infrastructure/energy-wheeling/dossier for sealed PDF export
 *   - Enforce inline requireAuth() and reject Null Island / invalid coordinates
 *   - Record every exported wheeling qualification dossier in DossierVerificationLedger
 *
 * ARCHITECTURE ROLE:
 *   Thin HTTP boundary over energyWheelingService.ts, dossierPdfService.ts,
 *   and dossierVerificationLedger.ts.
 *
 * KEY ELEMENTS:
 *   - handleEnergyWheelingRequest()
 *   - handleWheelingDossierExportRequest()
 *   - createEnergyWheelingRouter()
 *
 * DEPENDENCIES:
 *   - express, ../authGuard
 *   - ../../services/infrastructure/energyWheelingService
 *   - ../../services/dossierPdfService
 *   - ./dossierVerificationLedger
 *
 * DATA FLOW:
 *   Input: authenticated GET/POST requests with EPSG:4326 coordinates & TOU assumptions
 *   Output: { data: EnergyWheelingScreeningResult } or sealed PDF base64 + digest/shortCode
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for Municipal Energy Wheeling & IPP Offtaker Workbench.
 * ============================================================
 */

import { Router, type Request, type Response } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import {
  EnergyWheelingInputError,
  calculateWheelingTariffSavings,
  screenEnergyWheeling,
  type EnergyWheelingDependencies,
} from '../../services/infrastructure/energyWheelingService.ts';
import { buildWheelingQualificationDossierPdf } from '../../services/dossierPdfService.ts';
import {
  recordWheelingQualificationDossier,
  type VerificationLedgerWritable,
} from './dossierVerificationLedger.ts';
import type { LargeUserVoltageLevel } from '../../types/solarDispatch.ts';
import type { WheelingTariffCalculationResult } from '../../types/energyWheeling.ts';

export interface EnergyWheelingRouteDeps extends EnergyWheelingDependencies {
  verificationLedger?: VerificationLedgerWritable;
}

function getAuthenticatedTenantId(req: Request): string | null {
  const authed = req as AuthedRequest & { user?: { tenantId?: string; uid?: string } };
  if (!authed.auth && !authed.user) return null;
  const tenantId =
    (authed.auth as { tenantId?: string } | undefined)?.tenantId ??
    authed.user?.tenantId ??
    'default';
  return String(tenantId);
}

function parseStrictCoord(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw !== 'string' || raw.trim() === '') return Number.NaN;
  return Number(raw.trim());
}

export async function handleEnergyWheelingRequest(
  req: Request,
  res: Response,
  deps: EnergyWheelingRouteDeps = {},
): Promise<Response> {
  const tenantId = getAuthenticatedTenantId(req);
  if (!tenantId) {
    return res.status(401).json({
      code: 'UNAUTHENTICATED',
      message: 'Authentication required.',
    });
  }

  const lng = parseStrictCoord(req.query?.lng);
  const lat = parseStrictCoord(req.query?.lat);
  const sg26 =
    typeof req.query?.sg26 === 'string' && req.query.sg26.trim() !== ''
      ? req.query.sg26.trim()
      : null;
  const demandRaw =
    typeof req.query?.notifiedMaxDemandKva === 'string' &&
    req.query.notifiedMaxDemandKva.trim() !== ''
      ? Number(req.query.notifiedMaxDemandKva.trim())
      : null;
  const hasAmiMeter =
    req.query?.hasAmiMeter === 'true'
      ? true
      : req.query?.hasAmiMeter === 'false'
        ? false
        : null;
  const zoning =
    typeof req.query?.zoning === 'string' && req.query.zoning.trim() !== ''
      ? req.query.zoning.trim().slice(0, 64)
      : null;

  try {
    const result = await screenEnergyWheeling(
      {
        coordinates: [lng, lat],
        parcelSg26: sg26,
        notifiedMaxDemandKva: Number.isFinite(demandRaw) ? demandRaw : null,
        hasAmiMeter,
        zoning,
      },
      deps,
    );

    if (result.supplyAuthority.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
      const status =
        result.supplyAuthority.unavailableReason === 'timeout' ? 504 : 502;
      return res.status(status).json({
        code:
          result.supplyAuthority.unavailableReason === 'timeout'
            ? 'UPSTREAM_TIMEOUT'
            : 'UPSTREAM_UNAVAILABLE',
        message: 'The municipal electricity supply-authority register is currently unavailable.',
        data: result,
      });
    }

    return res.status(200).json({ data: result });
  } catch (error) {
    if (error instanceof EnergyWheelingInputError) {
      return res.status(400).json({ code: error.code, message: error.message });
    }
    return res.status(500).json({
      code: 'ENERGY_WHEELING_ERROR',
      message: 'Energy wheeling eligibility could not be resolved.',
    });
  }
}

export async function handleWheelingDossierExportRequest(
  req: Request,
  res: Response,
  deps: EnergyWheelingRouteDeps = {},
): Promise<Response> {
  const tenantId = getAuthenticatedTenantId(req);
  if (!tenantId) {
    return res.status(401).json({
      code: 'UNAUTHENTICATED',
      message: 'Authentication required.',
    });
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawCoords = body.coordinates;
  let coords: [number, number] = [Number.NaN, Number.NaN];
  if (Array.isArray(rawCoords) && rawCoords.length === 2) {
    coords = [parseStrictCoord(rawCoords[0]), parseStrictCoord(rawCoords[1])];
  } else if (rawCoords && typeof rawCoords === 'object') {
    const obj = rawCoords as Record<string, unknown>;
    coords = [parseStrictCoord(obj.lng ?? obj.lon), parseStrictCoord(obj.lat)];
  }

  const erfNumber =
    typeof body.erfNumber === 'string' && body.erfNumber.trim().length > 0
      ? body.erfNumber.trim().slice(0, 48)
      : 'Unspecified';
  const suburb =
    typeof body.suburb === 'string' && body.suburb.trim().length > 0
      ? body.suburb.trim().slice(0, 80)
      : 'Cape Town Metro';
  const parcelSg26 =
    typeof body.parcelSg26 === 'string' && body.parcelSg26.trim().length > 0
      ? body.parcelSg26.trim().slice(0, 40)
      : null;
  const notes =
    typeof body.notes === 'string' && body.notes.trim().length > 0
      ? body.notes.trim().slice(0, 800)
      : undefined;
  const zoning =
    typeof body.zoning === 'string' && body.zoning.trim().length > 0
      ? body.zoning.trim().slice(0, 64)
      : null;

  try {
    const screening = await screenEnergyWheeling(
      {
        coordinates: coords,
        parcelSg26,
        notifiedMaxDemandKva:
          typeof body.notifiedMaxDemandKva === 'number'
            ? body.notifiedMaxDemandKva
            : null,
        hasAmiMeter:
          typeof body.hasAmiMeter === 'boolean' ? body.hasAmiMeter : null,
        zoning,
      },
      deps,
    );

    let economics: WheelingTariffCalculationResult | null = null;
    if (
      typeof body.annualConsumptionKwh === 'number' &&
      body.annualConsumptionKwh > 0 &&
      typeof body.ppaRateZarPerKwhExVat === 'number' &&
      typeof body.wheeledSharePercent === 'number'
    ) {
      const voltageRaw = String(body.voltageLevel ?? screening.recommendedVoltageLevel ?? 'MV').toUpperCase();
      const voltageLevel: LargeUserVoltageLevel =
        voltageRaw === 'LV' || voltageRaw === 'HV' ? voltageRaw : 'MV';
      economics = calculateWheelingTariffSavings({
        voltageLevel,
        annualConsumptionKwh: body.annualConsumptionKwh,
        notifiedMaxDemandKva:
          typeof body.notifiedMaxDemandKva === 'number'
            ? body.notifiedMaxDemandKva
            : 500,
        ppaRateZarPerKwhExVat: body.ppaRateZarPerKwhExVat,
        wheeledSharePercent: body.wheeledSharePercent,
      });
    }

    const createdAt = (deps.now ?? (() => new Date()))().toISOString();
    const provenanceSources = [
      screening.supplyAuthority.provenance.sourceLayer,
      ...screening.gridCapacity.provenance.sourcesQueried,
    ];

    const sealed = deps.verificationLedger
      ? recordWheelingQualificationDossier(deps.verificationLedger, {
          erfNumber,
          suburb,
          parcelSg26,
          coordinates: screening.coordinates,
          tenantId,
          eligibilityStatus: screening.eligibilityStatus,
          supplyAuthority: screening.supplyAuthority.supplyAuthority,
          applicableDistributor: screening.supplyAuthority.applicableDistributor,
          nearestSubstationName: screening.substationHeadroom.nearestSubstationName,
          recommendedTariffPlanId: screening.recommendedTariffPlan?.id ?? null,
          netAnnualSavingsExVat: economics?.netAnnualSavingsExVat ?? null,
          netAnnualSavingsInclVat: economics?.netAnnualSavingsInclVat ?? null,
          statutoryNotice: screening.statutoryNotice,
          provenanceSources,
          createdAt,
        })
      : null;

    const pdfBytes = await buildWheelingQualificationDossierPdf({
      erfNumber,
      suburb,
      parcelSg26,
      coordinates: screening.coordinates,
      screening,
      economics,
      notes,
      sealShortCode: sealed?.shortCode,
      sealDigestHex: sealed?.sha256Digest,
      generatedAt: createdAt,
    });

    const safeErf = erfNumber.replace(/[^a-zA-Z0-9_-]/g, '-');
    const filename = `CapeWise-Wheeling-Qualification-Erf-${safeErf}.pdf`;

    return res.status(200).json({
      dossierId: sealed?.dossierId ?? `wheeling-${Date.now()}`,
      sha256Digest: sealed?.sha256Digest ?? null,
      shortCode: sealed?.shortCode ?? null,
      createdAt,
      filename,
      pdfBase64: Buffer.from(pdfBytes).toString('base64'),
      screening,
      economics,
    });
  } catch (error) {
    if (error instanceof EnergyWheelingInputError) {
      return res.status(400).json({ code: error.code, message: error.message });
    }
    return res.status(500).json({
      code: 'WHEELING_DOSSIER_ERROR',
      message: 'Wheeling qualification dossier could not be generated.',
    });
  }
}

export function createEnergyWheelingRouter(
  requireAuthMiddleware: (req: Request, res: Response, next: () => void) => unknown,
  deps: EnergyWheelingRouteDeps = {},
): Router {
  const router = Router();
  router.get(
    '/api/infrastructure/energy-wheeling',
    requireAuthMiddleware,
    (req, res) => {
      void handleEnergyWheelingRequest(req, res, deps);
    },
  );
  router.post(
    '/api/infrastructure/energy-wheeling/dossier',
    requireAuthMiddleware,
    (req, res) => {
      void handleWheelingDossierExportRequest(req, res, deps);
    },
  );
  return router;
}
