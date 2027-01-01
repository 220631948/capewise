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
 *     and floor-area / electricity inputs
 *   - Run screenParcelEpcCompliance() deterministically
 *   - Run geminiService.scrubParcelData() (via buildScrubbedEpcAiSummaryPayload)
 *     before any optional AI narrative summary drafting
 *   - Generate a PLAIN or SEALED advisory PDF pack via generateEpcCompliancePdf()
 *     with reportType = 'epc_energy_compliance_pack'
 *   - Return verifiable CW- shortCode, SHA-256 digests, base64 PDF, and
 *     fail-closed statutory disclaimers
 *
 * ARCHITECTURE ROLE:
 *   Mounted by server.ts behind planningLimiter, requireAuth({ structuredErrors: true }),
 *   and createEpcCompliancePackEntitlementMiddleware.
 *   Free of Firebase Admin imports; Firestore seal store is injected via deps.
 *
 * DEPENDENCIES:
 *   - node:buffer
 *   - @/types/solar (isWithinCapeTownBounds, Position2D)
 *   - @/server/requireEntitlement (createRequireEntitlement)
 *   - @/services/billing/SubscriptionStore (SubscriptionStore)
 *   - @/services/branding/enterpriseEligibility (resolveServerTenantBranding)
 *   - ./epcComplianceScreener
 *   - ./epcReportPdfService
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for parcel EPC & SANS 10400-XA compliance pack API.
 *   - 2027-01-01: Added createEpcCompliancePackEntitlementMiddleware, strict
 *     tenant isolation, transactional export quota reservation/commit/release,
 *     fail-closed 503 on missing Firestore/runTransaction for SEALED packs,
 *     server-side generatedAt enforcement on SEALED packs, and server-side
 *     Enterprise white-label branding resolution via resolveServerTenantBranding.
 * ============================================================
 */

import { Buffer } from 'node:buffer';
import type { NextFunction, Request, Response as ExpressResponse } from 'express';
import { isWithinCapeTownBounds, type Position2D } from '../../types/solar';
import { createRequireEntitlement } from '../../server/requireEntitlement';
import { SubscriptionStore } from '../billing/SubscriptionStore';
import type { SubscriptionRecord } from '../billing/types';
import { resolveServerTenantBranding } from '../branding/enterpriseEligibility';
import type { ResolvedPdfBranding } from '../branding/types';
import {
  buildScrubbedEpcAiSummaryPayload,
  screenParcelEpcCompliance,
  type EpcOccupancyClass,
  type EpcOwnershipType,
} from './epcComplianceScreener';
import {
  generateEpcCompliancePdf,
  type EpcCompliancePdfOptions,
} from './epcReportPdfService';

export interface EpcCompliancePackEntitlementDeps {
  /**
   * Supplies the Firestore handle for entitlement checks. Returns null when
   * Firestore is unavailable, causing SEALED requests to fail closed with 503.
   */
  getDb: () => any | null;
  /**
   * Optional subscription lookup override for unit tests. Defaults to
   * `new SubscriptionStore({ db }).getSubscription(tenantId)`.
   */
  getSubscription?: (tenantId: string) => Promise<SubscriptionRecord | null>;
}

/**
 * Conditional Express entitlement middleware for POST /api/epc/reports/pack.
 * Runs after `requireAuth({ structuredErrors: true })`:
 * - Non-SEALED requests (e.g. PLAIN) pass through immediately without consuming quota.
 * - SEALED requests fail closed with HTTP 503 when Firestore is unavailable,
 *   and delegate to `createRequireEntitlement` with `enforceQuota: true`.
 */
export function createEpcCompliancePackEntitlementMiddleware(
  deps: EpcCompliancePackEntitlementDeps
): (req: Request & { auth?: any }, res: ExpressResponse, next: NextFunction) => Promise<void> {
  return async (
    req: Request & { auth?: any },
    res: ExpressResponse,
    next: NextFunction
  ): Promise<void> => {
    if (req.body?.tier !== 'SEALED') {
      next();
      return;
    }

    const db = deps.getDb();
    if (!db && !deps.getSubscription) {
      res.status(503).json({
        error: 'Entitlement service unavailable',
        code: 'ENTITLEMENT_SERVICE_UNAVAILABLE',
      });
      return;
    }

    const getSubscription = deps.getSubscription
      ? deps.getSubscription
      : (tenantId: string) => new SubscriptionStore({ db }).getSubscription(tenantId);

    const requireEntitlement = createRequireEntitlement(
      { getSubscription },
      'epc-sealed-compliance-pack',
      { enforceQuota: true }
    );
    await requireEntitlement(req, res, next);
  };
}

export interface EpcHandlerRequest {
  body?: Record<string, unknown>;
  auth?: {
    decodedToken?: { uid?: string };
    identity?: {
      uid?: string;
      tenantId?: string;
      role?: string;
      isSuperAdmin?: boolean;
    };
  };
}

export interface EpcHandlerResponse {
  status(code: number): this;
  json(payload: unknown): unknown;
}

export interface EpcReportHandlerDeps<TRes extends EpcHandlerResponse = ExpressResponse> {
  getSealStoreDb?: () => EpcCompliancePdfOptions['sealStoreDb'] | null;
  /** Optional read-only preflight entitlement override for unit tests. */
  checkExportEntitlement?: (tenantId: string) => Promise<{ allowed: boolean; remaining: number }>;
  /** Optional post-seal export quota deduction override for unit tests. */
  recordExportUsage?: (tenantId: string) => Promise<{ allowed: boolean; remaining: number }>;
  /** Optional server-side tenant branding override for unit tests. */
  resolveBranding?: (tenantId: string) => Promise<ResolvedPdfBranding | null>;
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

      // Attribution and tenant identity come strictly from verified req.auth, never req.body.
      const generatedByUserId = req.auth?.decodedToken?.uid ?? req.auth?.identity?.uid;
      const rawTenantId =
        typeof req.auth?.identity?.tenantId === 'string' && req.auth.identity.tenantId.trim()
          ? req.auth.identity.tenantId.trim()
          : '';
      const isSuperAdmin =
        req.auth?.identity?.role === 'super_admin' || req.auth?.identity?.isSuperAdmin === true;

      if (tier === 'SEALED' && !rawTenantId) {
        res.status(403).json({
          error: 'Missing tenant isolation context',
          code: 'TENANT_REQUIRED',
        });
        return;
      }

      const tenantId = rawTenantId || 'public-advisory';
      const sealDb = deps.getSealStoreDb?.() ?? null;

      // Fail closed on SEALED requests when seal persistence or entitlement store is unavailable.
      let subscriptionStore: SubscriptionStore | null = null;
      let reservationId: string | null = null;
      let reservationCommitted = false;
      let usedInjectedPreflight = false;

      if (tier === 'SEALED') {
        if (!sealDb) {
          res.status(503).json({
            error: 'Entitlement service unavailable',
            code: 'ENTITLEMENT_SERVICE_UNAVAILABLE',
          });
          return;
        }

        if (!isSuperAdmin) {
          if (typeof (sealDb as { runTransaction?: unknown }).runTransaction === 'function') {
            subscriptionStore = new SubscriptionStore({ db: sealDb as any });
            const reservation = await subscriptionStore.reserveExportQuota(rawTenantId);
            if (!reservation.allowed || !reservation.reservationId) {
              res.status(402).json({
                error: 'Monthly export quota exhausted or subscription inactive.',
                code: 'QUOTA_EXHAUSTED',
                planId: reservation.planId,
                exportsUsed: reservation.exportsUsed + reservation.reservedCount,
                exportQuota: reservation.exportQuota,
                currentPeriodEnd: reservation.currentPeriodEnd,
              });
              return;
            }
            reservationId = reservation.reservationId;
          } else if (deps.checkExportEntitlement && deps.recordExportUsage) {
            const entitlement = await deps.checkExportEntitlement(rawTenantId);
            if (!entitlement.allowed) {
              res.status(402).json({
                error: 'Monthly export quota exhausted or subscription inactive.',
                code: 'QUOTA_EXHAUSTED',
              });
              return;
            }
            usedInjectedPreflight = true;
          } else if (deps.recordExportUsage) {
            const usage = await deps.recordExportUsage(rawTenantId);
            if (!usage.allowed) {
              res.status(402).json({
                error: 'Monthly export quota exhausted or subscription inactive.',
                code: 'QUOTA_EXHAUSTED',
              });
              return;
            }
          } else {
            res.status(503).json({
              error: 'Entitlement service unavailable',
              code: 'ENTITLEMENT_SERVICE_UNAVAILABLE',
            });
            return;
          }
        }
      }

      try {
        let screening;
        try {
          screening = screenParcelEpcCompliance({
            occupancyClass,
            ownershipType,
            netFloorAreaM2Override:
              typeof body.netFloorAreaM2 === 'number' ? body.netFloorAreaM2 : undefined,
            parcelAreaM2:
              typeof body.parcelAreaM2 === 'number' ? body.parcelAreaM2 : undefined,
            zoningCode: typeof body.zoningCode === 'string' ? body.zoningCode : undefined,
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
          if (subscriptionStore && reservationId && !reservationCommitted) {
            try {
              await subscriptionStore.releaseExportReservation(rawTenantId, reservationId);
            } catch (releaseErr) {
              console.warn('[SEAL] Failed to release EPC export quota reservation:', releaseErr);
            }
          }
          const message =
            validationErr instanceof Error ? validationErr.message : 'Invalid EPC screening inputs.';
          res.status(400).json({
            error: message,
            code: 'INVALID_EPC_INPUT',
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
                  zoningCode: String(body.zoningCode || 'GB1'),
                };
          const { promptText } = buildScrubbedEpcAiSummaryPayload(rawParcelContext, screening);
          advisoryNarrative = await deps.draftAdvisorySummary(promptText);
        }

        // SEALED packs always enforce authoritative server-side timestamps.
        const generatedAt =
          tier === 'SEALED'
            ? new Date().toISOString()
            : typeof body.generatedAt === 'string' && !Number.isNaN(Date.parse(body.generatedAt))
              ? body.generatedAt
              : new Date().toISOString();

        const resolvedBranding =
          deps.resolveBranding && rawTenantId
            ? await deps.resolveBranding(rawTenantId)
            : sealDb && rawTenantId
              ? await resolveServerTenantBranding(sealDb, rawTenantId)
              : null;

        const pdfResult = await generateEpcCompliancePdf(
          {
            parcelId,
            erfNumber: typeof body.erfNumber === 'string' && body.erfNumber.trim() ? body.erfNumber.trim() : parcelId,
            allotmentArea:
              typeof body.allotmentArea === 'string' && body.allotmentArea.trim()
                ? body.allotmentArea.trim()
                : 'Cape Town',
            zoningCode:
              typeof body.zoningCode === 'string' && body.zoningCode.trim() ? body.zoningCode.trim() : 'GB1',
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
            ...(resolvedBranding ? { branding: resolvedBranding } : {}),
          }
        );

        if (subscriptionStore && reservationId && rawTenantId) {
          await subscriptionStore.commitExportReservation(rawTenantId, reservationId);
          reservationCommitted = true;
        } else if (usedInjectedPreflight && deps.recordExportUsage && rawTenantId) {
          await deps.recordExportUsage(rawTenantId);
        }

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
      } catch (workErr) {
        if (subscriptionStore && reservationId && rawTenantId && !reservationCommitted) {
          try {
            await subscriptionStore.releaseExportReservation(rawTenantId, reservationId);
          } catch (releaseErr) {
            console.warn('[SEAL] Failed to release EPC export quota reservation:', releaseErr);
          }
        }
        throw workErr;
      }
    } catch (err: unknown) {
      const normalizedErr = err instanceof Error ? err : new Error(String(err));
      deps.errorHandler(res, normalizedErr);
    }
  };
}
