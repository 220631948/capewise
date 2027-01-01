/**
 * ============================================================
 * FILE: src/server/routes/planningDossierRoutes.ts
 * PURPOSE:
 *   Handler factory for POST /api/planning/dossier/generate, extracted
 *   verbatim from server.ts as modularization slice S3. Tenant resolution,
 *   input defaults, Null-Island rejection, statutory-rate delegation,
 *   suitability scoring, SHA-256 attestation, PDF layout, seal persistence,
 *   ledger write and response shape are unchanged.
 *
 * RESPONSIBILITIES:
 *   - Resolve tenant identity via the injected claims-first helper
 *   - Validate/deduce dossier inputs and reject Null-Island anchors
 *   - Compute suitability and CoCT statutory rates via canonical services
 *   - Render the certified A4 dossier with pdf-lib and hash its canonical JSON
 *   - Persist the seal and export usage, and record the verification ledger
 *
 * ARCHITECTURE ROLE:
 *   Backend route module for the Express host in server.ts. Registration,
 *   planningLimiter, requireAuth and dossierEntitlementMiddleware stay inline
 *   so the 24-hour HMAC token gate and middleware order are untouched.
 *
 * KEY ELEMENTS:
 *   - PlanningDossierDependencies
 *   - createPlanningDossierHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler), node:crypto, pdf-lib (dynamic import)
 *   - ../../services/planning/HousingSuitabilityService.ts
 *   - ../../services/SpatialComputationService.ts (coctFY2025)
 *   - ../../services/branding/TenantBrandingStore.ts
 *   - ../../services/branding/pdfBrandingAdapter.ts (computeContrastRatio, buildBrandedFilename, embedBrandingLogoInPdf)
 *   - ../../services/pdf/pdfTextLayout.ts (sanitizePdfText, wrapTextLines)
 *   - ../../services/reports/{ReportSealStore,ReportSealEngine}.ts
 *   - ../../services/billing/SubscriptionStore.ts
 *   - injected: getDb, sanitizeAgentText, clampInt, planningError,
 *     resolvePlanningTenant, verificationLedger
 *
 * DATA FLOW:
 *   Input: authenticated, entitlement-gated JSON dossier request.
 *   Output: attested PDF base64 plus SHA-256 digest, seal and metadata.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Patched provincial farm branch in createPlanningDossierHandler
 *     to resolve Enterprise branding, use buildBrandedFilename, enforce atomic
 *     export quota (with isSuperAdmin check) ahead of seal persistence, and fail
 *     closed with HTTP 503 on Firestore quota/seal errors.
 *   - 2026-12-30: Validated and bounded client-supplied ndvi and wildfire
 *     telemetry fields on provincial farm dossier generation requests.
 *   - 2026-12-29: Hardened PDF generation in createPlanningDossierHandler with
 *     sanitizePdfText, WCAG 2.1 AA banner/card contrast tokens, wrapTextLines
 *     disclaimer wrapping, and multi-page overflow/footer guards.
 *   - 2026-12-29: Added validated optional strHospitality appendix parameters to
 *     createPermitwiseDossierCompileHandler for Tier 2 STR compliance & rates appendices.
 *   - 2026-12-25: Added createPermitwiseDossierCompileHandler for
 *     POST /api/permitwise/parcels/:sg26/dossier/compile so feasibility dossier
 *     compilation and SHA-256 sealing run exclusively server-side under Node.js.
 *   - 2026-12-24: Widened PlanningDossierDependencies.verificationLedger to
 *     VerificationLedgerWritable so both DossierVerificationLedger and Map
 *     callers/tests remain compatible without changing runtime behavior.
 *   - Body is byte-identical to the original; only the wrapper is new.
 *   - The in-memory verification ledger is shared with the verify routes that
 *     remain in server.ts, so it is injected rather than duplicated.
 *   - Never hardcode a statutory rate; coctFY2025() is the sole source.
 *
 * AI AGENT NOTES:
 *   - Tenant identity must come from resolvePlanningTenant, never headers.
 *   - Keep the NULL_ISLAND error string and the exact canonical payload keys;
 *     changing them changes the attested digest.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import crypto from 'crypto';
import { HousingSuitabilityService, DEFAULT_HOUSING_WEIGHTS } from '../../services/planning/HousingSuitabilityService.ts';
import { coctFY2025 } from '../../services/SpatialComputationService.ts';
import { resolveServerTenantBranding } from '../../services/branding/enterpriseEligibility.ts';
import {
  buildBrandedFilename,
  computeContrastRatio,
  embedBrandingLogoInPdf,
} from '../../services/branding/pdfBrandingAdapter.ts';
import {
  sanitizePdfText,
  wrapTextLines,
} from '../../services/pdf/pdfTextLayout.ts';
import { ReportSealStore } from '../../services/reports/ReportSealStore.ts';
import { SubscriptionStore } from '../../services/billing/SubscriptionStore.ts';
import { CreditBalanceStore } from '../../services/billing/CreditBalanceStore.ts';
import { deriveShortCode } from '../../services/reports/ReportSealEngine.ts';
import { buildAndSealProvincialFarmDossier } from '../../services/reports/provincialFarmDossierSeal.ts';
import type {
  ProvincialFarmNdviSnapshot,
  ProvincialFarmWildfireSnapshot,
} from '../../services/dossierPdfService.ts';
import { buildAndSealLiquorSitingDossier } from '../../services/reports/liquorSitingDossierSeal.ts';
import {
  evaluateLiquorCompliance,
  type LiquorLicenceType,
  type LiquorVenueSubtype,
} from '../../services/permitwise/LiquorComplianceService.ts';
import { screenLiquorSensitiveSites } from '../../services/permitwise/LiquorSensitiveSiteScreener.ts';
import {
  FeasibilityDossierService,
  type DossierProfile,
  type FeasibilityDossierPayload,
  type StrDossierAppendixOptions,
} from '../../services/permitwise/FeasibilityDossierService.ts';
import {
  doesProfileCover,
  type TokenVerificationResult,
} from '../../services/commercial/PaymentGatewayService.ts';
import {
  isNullIsland,
  isWithinWgs84Bounds,
  NULL_ISLAND_EPSILON_EXACT,
} from '../../utils/coordinateGuards.ts';
import type { ErfRecord } from '../../types/spatial.ts';
import type { VerificationLedgerWritable } from './dossierVerificationLedger.ts';

const SANITIZED_WILDFIRE_RISK_TIERS = new Set(['LOW', 'MODERATE', 'HIGH', 'EXTREME']);

function sanitizeBoundedString(value: unknown, maxLen: number): string | null {
  if (typeof value !== 'string') return null;
  let cleaned = '';
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    cleaned += code < 0x20 || code === 0x7f ? ' ' : value[i];
  }
  const trimmed = cleaned.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function sanitizeFiniteRange(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < min || value > max) return null;
  return value;
}

function sanitizeNonNegativeInt(value: unknown, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded < 0 || rounded > max) return null;
  return rounded;
}

export function sanitizeProvincialFarmNdviInput(raw: unknown): ProvincialFarmNdviSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const sceneId = sanitizeBoundedString(obj.sceneId, 120);
  const acquisitionDate = sanitizeBoundedString(obj.acquisitionDate, 40);
  if (!acquisitionDate && !sceneId) {
    return null;
  }

  return {
    sceneId,
    acquisitionDate,
    cloudCoverPercent: sanitizeFiniteRange(obj.cloudCoverPercent, 0, 100),
    ndviScore: sanitizeFiniteRange(obj.ndviScore, -1, 1),
    sceneCount: sanitizeNonNegativeInt(obj.sceneCount, 10_000),
    previousAcquisitionDate: sanitizeBoundedString(obj.previousAcquisitionDate, 40),
    retrievedAt: sanitizeBoundedString(obj.retrievedAt, 40),
  };
}

export function sanitizeProvincialFarmWildfireInput(raw: unknown): ProvincialFarmWildfireSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const rawTier = sanitizeBoundedString(obj.riskTier, 24)?.toUpperCase() ?? null;
  if (!rawTier || !SANITIZED_WILDFIRE_RISK_TIERS.has(rawTier)) {
    return null;
  }

  return {
    riskTier: rawTier,
    activeFiresWithin10km: sanitizeNonNegativeInt(obj.activeFiresWithin10km, 100_000),
    historicalFiresWithin5km: sanitizeNonNegativeInt(obj.historicalFiresWithin5km, 100_000),
    nearestFireDistanceMeters: sanitizeFiniteRange(obj.nearestFireDistanceMeters, 0, 5_000_000),
    wuiDistanceMeters: sanitizeFiniteRange(obj.wuiDistanceMeters, 0, 5_000_000),
    queriedAt: sanitizeBoundedString(obj.queriedAt, 40),
  };
}

export interface PlanningDossierDependencies {
  getDb: () => any;
  sanitizeAgentText: (value: string, max?: number) => string;
  clampInt: (value: unknown, fallback: number, min: number, max: number) => number;
  planningError: (res: any, err: any) => void;
  resolvePlanningTenant: (req: any) => Promise<{ tenantId: string }>;
  verificationLedger: VerificationLedgerWritable;
}

const ALLOWED_WILDFIRE_RISK_TIERS = new Set([
  'LOW',
  'MODERATE',
  'HIGH',
  'EXTREME',
  'UNAVAILABLE',
]);

const ISO_DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-](\d{2}):(\d{2}))$/;

function isValidIsoDateParts(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function isValidIsoDateOrTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;

  const dateOnly = ISO_DATE_ONLY_PATTERN.exec(trimmed);
  if (dateOnly) {
    return isValidIsoDateParts(
      Number(dateOnly[1]),
      Number(dateOnly[2]),
      Number(dateOnly[3])
    );
  }

  const tsMatch = ISO_TIMESTAMP_PATTERN.exec(trimmed);
  if (!tsMatch) return false;
  if (!isValidIsoDateParts(Number(tsMatch[1]), Number(tsMatch[2]), Number(tsMatch[3]))) {
    return false;
  }
  const hour = Number(tsMatch[4]);
  const minute = Number(tsMatch[5]);
  const second = Number(tsMatch[6]);
  if (hour > 23 || minute > 59 || second > 59) return false;
  if (tsMatch[8] !== 'Z') {
    const tzHour = Number(tsMatch[9]);
    const tzMinute = Number(tsMatch[10]);
    if (tzHour > 23 || tzMinute > 59) return false;
  }
  return Number.isFinite(Date.parse(trimmed));
}

type EoValidationResult<T> =
  | { ok: true; value: T | null }
  | { ok: false; error: string };

export function validateProvincialFarmNdviPayload(
  rawNdvi: unknown
): EoValidationResult<ProvincialFarmNdviSnapshot> {
  if (rawNdvi === undefined || rawNdvi === null) {
    return { ok: true, value: null };
  }
  if (typeof rawNdvi !== 'object' || Array.isArray(rawNdvi)) {
    return { ok: false, error: 'ndvi payload must be a JSON object or null.' };
  }

  const obj = rawNdvi as Record<string, unknown>;
  let sceneId: string | null = null;
  if (obj.sceneId !== undefined && obj.sceneId !== null) {
    if (typeof obj.sceneId !== 'string' || obj.sceneId.trim().length === 0 || obj.sceneId.trim().length > 128) {
      return { ok: false, error: 'ndvi.sceneId must be a non-empty string up to 128 characters.' };
    }
    sceneId = obj.sceneId.trim();
  }

  let acquisitionDate: string | null = null;
  if (obj.acquisitionDate !== undefined && obj.acquisitionDate !== null) {
    if (!isValidIsoDateOrTimestamp(obj.acquisitionDate)) {
      return { ok: false, error: 'ndvi.acquisitionDate must be a valid ISO-8601 date or timestamp.' };
    }
    acquisitionDate = obj.acquisitionDate.trim();
  }

  let cloudCoverPercent: number | null = null;
  if (obj.cloudCoverPercent !== undefined && obj.cloudCoverPercent !== null) {
    if (
      typeof obj.cloudCoverPercent !== 'number' ||
      !Number.isFinite(obj.cloudCoverPercent) ||
      obj.cloudCoverPercent < 0 ||
      obj.cloudCoverPercent > 100
    ) {
      return { ok: false, error: 'ndvi.cloudCoverPercent must be a finite number between 0 and 100.' };
    }
    cloudCoverPercent = obj.cloudCoverPercent;
  }

  let ndviScore: number | null = null;
  if (obj.ndviScore !== undefined && obj.ndviScore !== null) {
    if (
      typeof obj.ndviScore !== 'number' ||
      !Number.isFinite(obj.ndviScore) ||
      obj.ndviScore < -1 ||
      obj.ndviScore > 1
    ) {
      return { ok: false, error: 'ndvi.ndviScore must be a finite number between -1 and 1.' };
    }
    ndviScore = obj.ndviScore;
  }

  let sceneCount: number | null = null;
  if (obj.sceneCount !== undefined && obj.sceneCount !== null) {
    if (
      typeof obj.sceneCount !== 'number' ||
      !Number.isInteger(obj.sceneCount) ||
      obj.sceneCount < 0 ||
      obj.sceneCount > 10_000
    ) {
      return { ok: false, error: 'ndvi.sceneCount must be a non-negative integer.' };
    }
    sceneCount = obj.sceneCount;
  }

  let previousAcquisitionDate: string | null = null;
  if (obj.previousAcquisitionDate !== undefined && obj.previousAcquisitionDate !== null) {
    if (!isValidIsoDateOrTimestamp(obj.previousAcquisitionDate)) {
      return { ok: false, error: 'ndvi.previousAcquisitionDate must be a valid ISO-8601 date or timestamp.' };
    }
    previousAcquisitionDate = obj.previousAcquisitionDate.trim();
  }

  let retrievedAt: string | null = null;
  if (obj.retrievedAt !== undefined && obj.retrievedAt !== null) {
    if (!isValidIsoDateOrTimestamp(obj.retrievedAt)) {
      return { ok: false, error: 'ndvi.retrievedAt must be a valid ISO-8601 date or timestamp.' };
    }
    retrievedAt = obj.retrievedAt.trim();
  }

  return {
    ok: true,
    value: {
      sceneId,
      acquisitionDate,
      cloudCoverPercent,
      ndviScore,
      sceneCount,
      previousAcquisitionDate,
      retrievedAt,
    },
  };
}

export function validateProvincialFarmWildfirePayload(
  rawWildfire: unknown
): EoValidationResult<ProvincialFarmWildfireSnapshot> {
  if (rawWildfire === undefined || rawWildfire === null) {
    return { ok: true, value: null };
  }
  if (typeof rawWildfire !== 'object' || Array.isArray(rawWildfire)) {
    return { ok: false, error: 'wildfire payload must be a JSON object or null.' };
  }

  const obj = rawWildfire as Record<string, unknown>;
  let riskTier: string | null = null;
  if (obj.riskTier !== undefined && obj.riskTier !== null) {
    if (typeof obj.riskTier !== 'string' || !ALLOWED_WILDFIRE_RISK_TIERS.has(obj.riskTier)) {
      return {
        ok: false,
        error: 'wildfire.riskTier must be one of LOW, MODERATE, HIGH, EXTREME, or UNAVAILABLE.',
      };
    }
    riskTier = obj.riskTier;
  }

  let activeFiresWithin10km: number | null = null;
  if (obj.activeFiresWithin10km !== undefined && obj.activeFiresWithin10km !== null) {
    if (
      typeof obj.activeFiresWithin10km !== 'number' ||
      !Number.isInteger(obj.activeFiresWithin10km) ||
      obj.activeFiresWithin10km < 0
    ) {
      return { ok: false, error: 'wildfire.activeFiresWithin10km must be a non-negative integer.' };
    }
    activeFiresWithin10km = obj.activeFiresWithin10km;
  }

  let historicalFiresWithin5km: number | null = null;
  if (obj.historicalFiresWithin5km !== undefined && obj.historicalFiresWithin5km !== null) {
    if (
      typeof obj.historicalFiresWithin5km !== 'number' ||
      !Number.isInteger(obj.historicalFiresWithin5km) ||
      obj.historicalFiresWithin5km < 0
    ) {
      return { ok: false, error: 'wildfire.historicalFiresWithin5km must be a non-negative integer.' };
    }
    historicalFiresWithin5km = obj.historicalFiresWithin5km;
  }

  let nearestFireDistanceMeters: number | null = null;
  if (obj.nearestFireDistanceMeters !== undefined && obj.nearestFireDistanceMeters !== null) {
    if (
      typeof obj.nearestFireDistanceMeters !== 'number' ||
      !Number.isFinite(obj.nearestFireDistanceMeters) ||
      obj.nearestFireDistanceMeters < 0
    ) {
      return { ok: false, error: 'wildfire.nearestFireDistanceMeters must be a non-negative finite number.' };
    }
    nearestFireDistanceMeters = obj.nearestFireDistanceMeters;
  }

  let wuiDistanceMeters: number | null = null;
  if (obj.wuiDistanceMeters !== undefined && obj.wuiDistanceMeters !== null) {
    if (
      typeof obj.wuiDistanceMeters !== 'number' ||
      !Number.isFinite(obj.wuiDistanceMeters) ||
      obj.wuiDistanceMeters < 0
    ) {
      return { ok: false, error: 'wildfire.wuiDistanceMeters must be a non-negative finite number.' };
    }
    wuiDistanceMeters = obj.wuiDistanceMeters;
  }

  let queriedAt: string | null = null;
  if (obj.queriedAt !== undefined && obj.queriedAt !== null) {
    if (!isValidIsoDateOrTimestamp(obj.queriedAt)) {
      return { ok: false, error: 'wildfire.queriedAt must be a valid ISO-8601 date or timestamp.' };
    }
    queriedAt = obj.queriedAt.trim();
  }

  return {
    ok: true,
    value: {
      riskTier,
      activeFiresWithin10km,
      historicalFiresWithin5km,
      nearestFireDistanceMeters,
      wuiDistanceMeters,
      queriedAt,
    },
  };
}

export function createPlanningDossierHandler(deps: PlanningDossierDependencies): RequestHandler {
  const { getDb, sanitizeAgentText, clampInt, planningError, resolvePlanningTenant, verificationLedger } = deps;
  return async (req, res) => {
    let activeCreditReservation: {
      db: any;
      tenantId: string;
      operationId: string;
      actorId?: string;
    } | null = null;

    try {
      const { tenantId } = await resolvePlanningTenant(req);
      const raw = req.body || {};
      const erfNumber = String(raw.erfNumber || raw.parcelId || '1042').replace(/^erf\s*/i, '').trim();
      const suburb = sanitizeAgentText(raw.suburb || 'Cape Town Metro', 80);
      const zoningCode = String(raw.zoningCode || 'GB1').toUpperCase();
      const extentM2 = clampInt(raw.extentM2, 750, 10, 5000000);
      const valuationZar = clampInt(raw.valuationZar, 3500000, 10000, 1000000000);
      
      let coordLng = 18.4241;
      let coordLat = -33.9249;
      if (Array.isArray(raw.coordinates) && raw.coordinates.length === 2) {
        coordLng = Number(raw.coordinates[0]);
        coordLat = Number(raw.coordinates[1]);
      } else if (raw.coordinates && typeof raw.coordinates === 'object') {
        coordLng = Number(raw.coordinates.lng ?? raw.coordinates.lon ?? 18.4241);
        coordLat = Number(raw.coordinates.lat ?? -33.9249);
      }

      if (coordLng === 0 && coordLat === 0) {
        return res.status(400).json({ success: false, error: 'Spatial operations cannot be anchored on Null Island [0,0]', code: 'NULL_ISLAND' });
      }

      const isProvincialFarmRequest =
        raw.jurisdictionMode === 'provincial_farm' ||
        raw.isProvincialFarm === true ||
        Boolean(raw.PRCL_KEY || raw.prclKey || raw.FARM_NAME || raw.farmName);

      let validatedProvincialFarmNdvi: ProvincialFarmNdviSnapshot | null = null;
      let validatedProvincialFarmWildfire: ProvincialFarmWildfireSnapshot | null = null;
      if (isProvincialFarmRequest) {
        const ndviValidation = validateProvincialFarmNdviPayload(raw.ndvi);
        if (ndviValidation.ok === false) {
          return res.status(400).json({
            success: false,
            error: ndviValidation.error,
            code: 'INVALID_EO_PAYLOAD',
          });
        }
        validatedProvincialFarmNdvi = ndviValidation.value;

        const wildfireValidation = validateProvincialFarmWildfirePayload(raw.wildfire);
        if (wildfireValidation.ok === false) {
          return res.status(400).json({
            success: false,
            error: wildfireValidation.error,
            code: 'INVALID_EO_PAYLOAD',
          });
        }
        validatedProvincialFarmWildfire = wildfireValidation.value;
      }

      const dbForPreReserve = getDb();
      const isSuperAdminRequester =
        (req as any).auth?.identity?.role === 'super_admin' ||
        Boolean((req as any).auth?.identity?.isSuperAdmin);
      const actorId = (req as any).auth?.identity?.uid
        ? String((req as any).auth.identity.uid)
        : undefined;

      // Atomically reserve 1 prepaid credit BEFORE generating the dossier when using credit_pack entitlement
      if (
        dbForPreReserve &&
        !isSuperAdminRequester &&
        !(req as any).isTokenEntitled &&
        (req as any).entitlementSource === 'credit_pack' &&
        typeof dbForPreReserve.runTransaction === 'function'
      ) {
        const creditStore = new CreditBalanceStore({ db: dbForPreReserve });
        const operationId = `dossier_${tenantId}_${crypto.randomUUID()}`;
        const reserveRes = await creditStore.reserveCredit({
          tenantId,
          operationId,
          units: 1,
          actorId,
          correlationId: operationId,
        });
        if (!reserveRes.reserved) {
          return res.status(402).json({
            error: 'Monthly dossier export quota and prepaid dossier credits have been exhausted. Upgrade your plan or purchase a credit pack in Billing & Plans.',
            code: 'QUOTA_EXHAUSTED',
            creditBalance: reserveRes.remainingBalance,
            upgradeUrl: '/app/settings?tab=billing',
          });
        }
        activeCreditReservation = {
          db: dbForPreReserve,
          tenantId,
          operationId,
          actorId,
        };
      }

      if (isProvincialFarmRequest) {
        const timestamp = new Date().toISOString();
        const db = getDb();
        const resolvedBranding = await resolveServerTenantBranding(db, tenantId);
        const farmProperties: Record<string, unknown> = {
          ...(raw.properties && typeof raw.properties === 'object' ? raw.properties : {}),
          PRCL_KEY: raw.PRCL_KEY ?? raw.prclKey ?? raw.parcelId,
          FARM_NAME: raw.FARM_NAME ?? raw.farmName,
          PORTION_NO: raw.PORTION_NO ?? raw.portionNo ?? erfNumber,
          RD_name: raw.RD_name ?? raw.rdName,
          DISTRICT: raw.DISTRICT ?? raw.district,
          MUNICNAME: raw.MUNICNAME ?? raw.municipality ?? raw.suburb,
          CSG_link: raw.CSG_link ?? raw.csgLink,
          AREA_M2: raw.AREA_M2 ?? raw.areaM2 ?? extentM2,
          ZONING: raw.zoningCode ?? raw.zoning ?? 'Agricultural',
          isProvincialFarm: true,
          jurisdictionMode: 'provincial_farm',
        };

        const sealed = await buildAndSealProvincialFarmDossier(
          {
            properties: farmProperties,
            coordinates: [coordLng, coordLat],
            ndvi: validatedProvincialFarmNdvi,
            wildfire: validatedProvincialFarmWildfire,
            generatedAt: timestamp,
            branding: resolvedBranding,
          },
          {
            tenantId,
            generatedByUserId: (req as any).auth?.identity?.uid,
          },
        );

        // Atomically deduct subscription quota before persisting seal or returning PDF (prepaid credit reservations finalize right before response)
        if (db) {
          if (!isSuperAdminRequester && !(req as any).isTokenEntitled && !activeCreditReservation) {
            let usage: Awaited<ReturnType<SubscriptionStore['recordExportUsage']>>;
            try {
              const subStore = new SubscriptionStore({ db });
              usage = await subStore.recordExportUsage(tenantId);
            } catch (quotaErr) {
              console.error('[QUOTA] Failed to deduct provincial farm export quota in Firestore:', quotaErr);
              return res.status(503).json({
                success: false,
                error: 'Export quota verification is temporarily unavailable. Please retry shortly.',
                code: 'QUOTA_STORE_UNAVAILABLE',
              });
            }
            if (!usage.allowed) {
              // Race fallback: check prepaid credit pack balance if monthly quota ran out concurrently
              if (typeof db.runTransaction === 'function') {
                const creditStore = new CreditBalanceStore({ db });
                const fallbackOpId = `dossier_${tenantId}_${crypto.randomUUID()}`;
                let reserveRes: Awaited<ReturnType<CreditBalanceStore['reserveCredit']>>;
                try {
                  reserveRes = await creditStore.reserveCredit({
                    tenantId,
                    operationId: fallbackOpId,
                    units: 1,
                    actorId,
                    correlationId: fallbackOpId,
                  });
                } catch (creditErr) {
                  console.error('[QUOTA] Failed to verify prepaid credit balance for provincial farm export:', creditErr);
                  return res.status(503).json({
                    success: false,
                    error: 'Export quota verification is temporarily unavailable. Please retry shortly.',
                    code: 'QUOTA_STORE_UNAVAILABLE',
                  });
                }
                if (reserveRes.reserved) {
                  activeCreditReservation = {
                    db,
                    tenantId,
                    operationId: fallbackOpId,
                    actorId,
                  };
                } else {
                  return res.status(402).json({
                    error: `Monthly dossier export quota (${usage.exportQuota ?? 0}) has been exhausted. Upgrade your workspace plan or purchase a prepaid credit pack in Billing & Plans.`,
                    code: 'QUOTA_EXHAUSTED',
                    planId: usage.planId,
                    exportsUsed: usage.exportsUsed,
                    exportQuota: usage.exportQuota,
                    creditBalance: reserveRes.remainingBalance,
                    currentPeriodEnd: usage.currentPeriodEnd,
                    upgradeUrl: '/app/settings?tab=billing',
                  });
                }
              } else {
                return res.status(402).json({
                  error: `Monthly dossier export quota (${usage.exportQuota ?? 0}) has been exhausted. Upgrade your workspace plan or purchase a prepaid credit pack in Billing & Plans.`,
                  code: 'QUOTA_EXHAUSTED',
                  planId: usage.planId,
                  exportsUsed: usage.exportsUsed,
                  exportQuota: usage.exportQuota,
                  currentPeriodEnd: usage.currentPeriodEnd,
                  upgradeUrl: '/app/settings?tab=billing',
                });
              }
            }
          }

          try {
            const sealStore = new ReportSealStore({ db });
            await sealStore.saveSeal(sealed.sealRecord);
          } catch (sealErr) {
            if (activeCreditReservation) {
              try {
                const creditStore = new CreditBalanceStore({ db: activeCreditReservation.db });
                await creditStore.reverseReservation({
                  tenantId: activeCreditReservation.tenantId,
                  operationId: activeCreditReservation.operationId,
                  reason: 'SEAL_PERSISTENCE_UNAVAILABLE',
                  actorId: activeCreditReservation.actorId,
                  correlationId: activeCreditReservation.operationId,
                });
                activeCreditReservation = null;
              } catch (revErr) {
                console.error('[Billing] Failed to reverse reserved credit after provincial farm seal error:', revErr);
              }
            }
            console.error('[SEAL] Failed to persist provincial farm report seal to Firestore:', sealErr);
            return res.status(503).json({
              success: false,
              error: 'Cryptographic seal ledger is temporarily unavailable. Export could not be certified.',
              code: 'SEAL_PERSISTENCE_UNAVAILABLE',
            });
          }
        }

        const dossierId = `CW-FARM-${sealed.sealRecord.shortCode}`;
        const safeFarmSlug = (sealed.model.farmMetadata?.prclKey || erfNumber || 'farm')
          .replace(/[^a-zA-Z0-9_-]/g, '_');
        const filename = buildBrandedFilename(
          resolvedBranding,
          `Provincial_Farm_Dossier_${safeFarmSlug}.pdf`,
          {
            defaultFilename: `CapeWise_Provincial_Farm_Dossier_${safeFarmSlug}.pdf`,
          }
        );
        const pdfBase64 = Buffer.from(sealed.pdfBytes).toString('base64');

        verificationLedger.set(sealed.sealRecord.id.toLowerCase(), {
          dossierId,
          sha256Digest: sealed.sealRecord.id.toUpperCase(),
          canonicalPayload: sealed.sealRecord.canonicalJson,
          metadata: {
            jurisdictionMode: 'provincial_farm',
            prclKey: sealed.model.farmMetadata?.prclKey ?? null,
            farmName: sealed.model.farmMetadata?.farmName ?? null,
            pdfBinarySha256: sealed.sealRecord.pdfBinarySha256 ?? null,
          },
          createdAt: timestamp,
          tenantId,
        });

        if (activeCreditReservation) {
          const creditStore = new CreditBalanceStore({ db: activeCreditReservation.db });
          await creditStore.consumeReservation({
            tenantId: activeCreditReservation.tenantId,
            operationId: activeCreditReservation.operationId,
            actorId: activeCreditReservation.actorId,
            correlationId: activeCreditReservation.operationId,
          });
          activeCreditReservation = null;
        }

        return res.json({
          success: true,
          jurisdictionMode: 'provincial_farm',
          dossierId,
          sha256Digest: sealed.sealRecord.id.toUpperCase(),
          pdfBinarySha256: sealed.sealRecord.pdfBinarySha256 ?? null,
          shortCode: sealed.sealRecord.shortCode,
          filename,
          certificate: {
            sha256Digest: sealed.sealRecord.id.toUpperCase(),
            pdfBinarySha256: sealed.sealRecord.pdfBinarySha256 ?? null,
            dossierId,
            shortCode: sealed.sealRecord.shortCode,
            status: 'valid',
            verifiedAt: timestamp,
            payloadFingerprint: sealed.sealRecord.id.slice(0, 16).toUpperCase(),
            attestationText: 'Cryptographically registered and verified in CapeWise Ledger',
          },
          pdfBase64,
        });
      }

      if (raw.reportType === 'liquor_siting_dossier') {
        const timestamp = new Date().toISOString();
        const licenceType: LiquorLicenceType =
          raw.licenceType === 'off_consumption' ? 'off_consumption' : 'on_consumption';
        const allowedSubtypes = new Set<LiquorVenueSubtype>([
          'restaurant_bar',
          'hotel_lounge',
          'place_of_entertainment',
          'tavern',
          'liquor_shop',
          'micro_manufacturer_taproom',
        ]);
        const venueSubtype: LiquorVenueSubtype | undefined =
          typeof raw.venueSubtype === 'string' && allowedSubtypes.has(raw.venueSubtype as LiquorVenueSubtype)
            ? (raw.venueSubtype as LiquorVenueSubtype)
            : undefined;
        const compliance = evaluateLiquorCompliance({
          zoningCode: raw.zoningCode ?? null,
          licenceType,
          venueSubtype,
          proposedTradingWindow:
            raw.proposedTradingWindow && typeof raw.proposedTradingWindow === 'object'
              ? {
                  closingHour24: clampInt(raw.proposedTradingWindow.closingHour24, 23, 0, 28),
                  sundayTradingRequested: Boolean(raw.proposedTradingWindow.sundayTradingRequested),
                }
              : undefined,
        });
        const sensitiveScreening =
          raw.sensitiveScreening && typeof raw.sensitiveScreening === 'object'
            ? raw.sensitiveScreening
            : await screenLiquorSensitiveSites([coordLng, coordLat], { timeoutMs: 4000 });

        const authReq = req as {
          auth?: { identity?: { uid?: string; role?: string } };
          isTokenEntitled?: boolean;
        };

        const sealed = await buildAndSealLiquorSitingDossier(
          {
            parcelId: String(raw.parcelId || `cct-${erfNumber}`),
            erfNumber,
            allotmentArea: suburb,
            zoningCode: compliance.normalizedZoneCode ?? zoningCode,
            coordinates: [coordLng, coordLat],
            compliance,
            sensitiveScreening,
            generatedAt: timestamp,
          },
          {
            tenantId,
            valuationZar,
            monthlyRatesZar: 0,
            generatedByUserId: authReq.auth?.identity?.uid,
          },
        );

        const db = getDb();
        if (db) {
          try {
            const sealStore = new ReportSealStore({ db });
            await sealStore.saveSeal(sealed.sealRecord);
            if (authReq.auth?.identity?.role !== 'super_admin' && !authReq.isTokenEntitled) {
              const subStore = new SubscriptionStore({ db });
              await subStore.recordExportUsage(tenantId);
            }
          } catch (sealErr) {
            console.warn('[SEAL] Failed to persist liquor siting dossier seal to Firestore:', sealErr);
          }
        }

        const dossierId = `CW-WCLA-${sealed.sealRecord.shortCode}`;
        const safeErfSlug = (erfNumber || 'parcel').replace(/[^a-zA-Z0-9_-]/g, '_');
        const filename = `CapeWise_WCLA_Liquor_Siting_Dossier_Erf_${safeErfSlug}.pdf`;
        const pdfBase64 = Buffer.from(sealed.pdfBytes).toString('base64');

        verificationLedger.set(sealed.sealRecord.id.toLowerCase(), {
          dossierId,
          sha256Digest: sealed.sealRecord.id.toUpperCase(),
          canonicalPayload: sealed.sealRecord.canonicalJson,
          metadata: {
            reportType: 'liquor_siting_dossier',
            licenceType,
            completenessStatus: sensitiveScreening?.completenessStatus ?? 'UNVERIFIED',
            pdfBinarySha256: sealed.sealRecord.pdfBinarySha256 ?? null,
          },
          createdAt: timestamp,
          tenantId,
        });

        return res.json({
          success: true,
          reportType: 'liquor_siting_dossier',
          dossierId,
          sha256Digest: sealed.sealRecord.id.toUpperCase(),
          pdfBinarySha256: sealed.sealRecord.pdfBinarySha256 ?? null,
          shortCode: sealed.sealRecord.shortCode,
          filename,
          certificate: {
            sha256Digest: sealed.sealRecord.id.toUpperCase(),
            pdfBinarySha256: sealed.sealRecord.pdfBinarySha256 ?? null,
            dossierId,
            shortCode: sealed.sealRecord.shortCode,
            status: 'valid',
            verifiedAt: timestamp,
            payloadFingerprint: sealed.sealRecord.id.slice(0, 16).toUpperCase(),
            attestationText: 'Cryptographically registered and verified in CapeWise Ledger',
          },
          pdfBase64,
        });
      }

      const mergedWeights = {
        ...DEFAULT_HOUSING_WEIGHTS,
        ...(raw.weights || {})
      };

      const parcelRecord: any = {
        id: raw.parcelId || `erf-${erfNumber}`,
        erfNumber,
        suburb,
        allotmentArea: suburb,
        address: `${erfNumber} ${suburb}`,
        areaSqm: extentM2,
        zoning: zoningCode,
        zoningCategory: zoningCode,
        valuation: valuationZar,
        center: { lng: coordLng, lat: coordLat },
        coordinates: []
      };

      const score = HousingSuitabilityService.evaluateParcelSuitability(parcelRecord, mergedWeights);

      const valuationMatrix = coctFY2025(valuationZar, zoningCode);
      const monthlyRatesZar = valuationMatrix.monthlyPropertyRatesZar;
      const utilityEstimateZar = valuationMatrix.totalMonthlyUtilityEstimateZar;

      const dossierId = `dossier-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const timestamp = new Date().toISOString().split('.')[0] + 'Z';

      const canonicalObject = {
        dossierId,
        erfNumber,
        suburb,
        extentM2,
        zoningCode,
        valuationZar,
        monthlyRatesZar,
        suitabilityScore: score.compositeScore,
        suitabilityTier: score.tier,
        coordinates: [coordLng, coordLat],
        tenantId,
        timestamp
      };

      const canonicalJson = JSON.stringify(canonicalObject, Object.keys(canonicalObject).sort());
      const sha256Digest = crypto.createHash('sha256').update(canonicalJson).digest('hex');

      // Generate Certified PDF Document via pdf-lib
      const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
      const pdfDoc = await PDFDocument.create();
      let page = pdfDoc.addPage([595, 842]); // A4 portrait
      const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

      // Fetch Tenant White-Label Branding with Enterprise tier enforcement
      const resolvedBranding = await resolveServerTenantBranding(getDb(), tenantId);
      const primary = rgb(
        resolvedBranding.primaryRgb.r,
        resolvedBranding.primaryRgb.g,
        resolvedBranding.primaryRgb.b
      );
      const bannerPrimaryInk = rgb(
        resolvedBranding.primaryOnColorRgb.r,
        resolvedBranding.primaryOnColorRgb.g,
        resolvedBranding.primaryOnColorRgb.b
      );
      const bannerMutedInk = rgb(
        resolvedBranding.primaryOnColorMutedRgb.r,
        resolvedBranding.primaryOnColorMutedRgb.g,
        resolvedBranding.primaryOnColorMutedRgb.b
      );
      const agencyDisplayName = resolvedBranding.displayName;

      const surface900 = rgb(0.06, 0.09, 0.16);
      const surface500 = rgb(0.39, 0.45, 0.55);
      const border = rgb(0.85, 0.88, 0.92);
      const cardBgRgb = { r: 0.96, g: 0.97, b: 0.98 };
      const cardBg = rgb(cardBgRgb.r, cardBgRgb.g, cardBgRgb.b);
      const cardAccentInk =
        computeContrastRatio(resolvedBranding.primaryRgb, cardBgRgb) >= 4.5
          ? primary
          : surface900;
      const successColor = rgb(0.02, 0.47, 0.34);

      const margin = 28;
      const contentWidth = 595 - margin * 2;
      const footerBandHeight = 26;
      const minContentY = footerBandHeight + 12;
      const drawText = (txt: string, x: number, y: number, size = 8, color = surface900, f = font) => {
        const safeText = sanitizePdfText(txt);
        if (!safeText) return;
        page.drawText(safeText, { x, y, size, font: f, color });
      };

      // Header Banner
      page.drawRectangle({ x: 0, y: 842 - 56, width: 595, height: 56, color: primary });
      const embeddedLogo = await embedBrandingLogoInPdf(pdfDoc, resolvedBranding, {
        maxWidth: 34,
        maxHeight: 34,
      });
      let headerTextX = margin;
      if (embeddedLogo) {
        page.drawImage(embeddedLogo.image, {
          x: margin,
          y: 842 - 28 - embeddedLogo.height / 2,
          width: embeddedLogo.width,
          height: embeddedLogo.height,
        });
        headerTextX = margin + embeddedLogo.width + 10;
      }
      drawText(agencyDisplayName.toUpperCase(), headerTextX, 842 - 24, 13, bannerPrimaryInk, fontBold);
      drawText('CRYPTOGRAPHIC DUE DILIGENCE DOSSIER & STATUTORY PLANNING ASSESSMENT', headerTextX, 842 - 40, 7.5, bannerMutedInk, fontBold);

      let cursorY = 842 - 76;
      const ensurePageSpace = (requiredHeight: number) => {
        if (cursorY - requiredHeight < minContentY) {
          page = pdfDoc.addPage([595, 842]);
          cursorY = 842 - margin;
        }
      };

      // Cryptographic Attestation Block
      page.drawRectangle({ x: margin, y: cursorY - 58, width: contentWidth, height: 58, color: cardBg, borderColor: border, borderWidth: 1 });
      drawText('IMMUTABLE CRYPTOGRAPHIC VERIFICATION SEAL (SHA-256)', margin + 12, cursorY - 14, 7.5, cardAccentInk, fontBold);
      drawText(`DIGEST: ${sha256Digest}`, margin + 12, cursorY - 27, 6.5, surface900, fontMono);
      drawText(`ATTESTATION: VERIFIED AUTHENTIC · ISSUED AT: ${timestamp} · TENANT: ${tenantId}`, margin + 12, cursorY - 40, 6, successColor, fontBold);
      drawText(`Verify integrity: /api/planning/dossier/verify/${sha256Digest.slice(0, 16)}...`, margin + 12, cursorY - 50, 5.5, surface500, fontMono);
      cursorY -= 72;

      // Section 1: Cadastral & Statutory Property Profile
      drawText('1. CADASTRAL & STATUTORY PROFILE', margin, cursorY, 9, surface900, fontBold);
      cursorY -= 8;
      page.drawLine({ start: { x: margin, y: cursorY }, end: { x: 595 - margin, y: cursorY }, color: border, thickness: 1 });
      cursorY -= 14;

      const cadastreGrid = [
        { label: 'ERF NUMBER', val: `Erf ${erfNumber}` },
        { label: 'SUBURB / METRO', val: suburb },
        { label: 'PARCEL EXTENT', val: `${extentM2.toLocaleString()} m² (${(extentM2 / 10000).toFixed(2)} ha)` },
        { label: 'ZONING CODE', val: zoningCode },
        { label: 'VALUATION (GV2025)', val: `R ${valuationZar.toLocaleString()}` },
        { label: 'EST. RATES / MO', val: `R ${monthlyRatesZar.toLocaleString()}` },
        { label: 'EST. UTILITIES / MO', val: `R ${utilityEstimateZar.toLocaleString()}` },
        { label: 'COORDINATES', val: `[${coordLng.toFixed(4)}, ${coordLat.toFixed(4)}] EPSG:4326` },
      ];

      const colW = (595 - margin * 2) / 2;
      cadastreGrid.forEach((item, idx) => {
        const cX = margin + (idx % 2) * colW;
        const cY = cursorY - Math.floor(idx / 2) * 22;
        drawText(item.label, cX, cY, 6, surface500, fontBold);
        drawText(item.val, cX, cY - 10, 8, surface900, font);
      });
      cursorY -= Math.ceil(cadastreGrid.length / 2) * 22 + 14;

      // Section 2: Multi-Criteria Suitability (MCDA) Scorecard
      drawText('2. MULTI-CRITERIA DECISION ANALYSIS (MCDA) SUITABILITY', margin, cursorY, 9, surface900, fontBold);
      cursorY -= 8;
      page.drawLine({ start: { x: margin, y: cursorY }, end: { x: 595 - margin, y: cursorY }, color: border, thickness: 1 });
      cursorY -= 18;

      // Score highlight box
      page.drawRectangle({ x: margin, y: cursorY - 42, width: contentWidth, height: 42, color: cardBg, borderColor: border, borderWidth: 1 });
      drawText(`COMPOSITE SCORE: ${score.compositeScore}/100`, margin + 12, cursorY - 16, 12, cardAccentInk, fontBold);
      drawText(`TIER: ${score.tier.toUpperCase()}  ·  PROJECTED YIELD: ${score.estimatedHousingYieldUnits} UNITS`, margin + 12, cursorY - 32, 8, surface900, fontBold);
      cursorY -= 54;

      // Criteria Breakdown
      drawText('CRITERIA CONTRIBUTIONS & CONSTRAINT EVALUATION:', margin, cursorY, 7, surface500, fontBold);
      cursorY -= 12;

      score.breakdown.forEach((b) => {
        ensurePageSpace(21);
        page.drawRectangle({ x: margin, y: cursorY - 18, width: contentWidth, height: 18, color: cardBg, borderColor: border, borderWidth: 0.5 });
        drawText(String(b.criterion).toUpperCase(), margin + 8, cursorY - 12, 6.5, surface900, fontBold);
        drawText(`Score: ${b.rawScore}/100 (Wt: ${b.weight})`, margin + 180, cursorY - 12, 6.5, surface500);
        drawText(b.contributionNote.slice(0, 52), margin + 280, cursorY - 12, 6, surface900);
        cursorY -= 21;
      });

      cursorY -= 12;

      // Section 3: Statutory Compliance & Legal Disclaimer
      ensurePageSpace(36);
      drawText('3. STATUTORY COMPLIANCE & LEGAL NOTICE', margin, cursorY, 9, surface900, fontBold);
      cursorY -= 8;
      page.drawLine({ start: { x: margin, y: cursorY }, end: { x: 595 - margin, y: cursorY }, color: border, thickness: 1 });
      cursorY -= 14;

      const disclaimerLineHeight = 8;
      const statutoryDisclaimer = 'STATUTORY ADVISORY: This cryptographic dossier compiles statutory municipal data under the City of Cape Town Municipal Planning By-Law (MPBL 2015/2019) and Surveyor-General cadastre records. All calculations reflect City of Cape Town sliding statutory tariff bands. This document constitutes an analytical planning pre-feasibility report and does not substitute for formal statutory council approval.';
      const statutoryLines = wrapTextLines(statutoryDisclaimer, font, 5.5, contentWidth);
      for (const line of statutoryLines) {
        ensurePageSpace(disclaimerLineHeight);
        drawText(line, margin, cursorY, 5.5, surface500);
        cursorY -= disclaimerLineHeight;
      }
      if (resolvedBranding.customDisclaimer) {
        cursorY -= 4;
        const customLines = wrapTextLines(resolvedBranding.customDisclaimer, font, 5.5, contentWidth);
        for (const line of customLines) {
          ensurePageSpace(disclaimerLineHeight);
          drawText(line, margin, cursorY, 5.5, surface900);
          cursorY -= disclaimerLineHeight;
        }
      }

      // Footer with Non-Negotiable Cryptographic Seal Attestation Badge across all pages
      const pages = pdfDoc.getPages();
      pages.forEach((pg, idx) => {
        pg.drawRectangle({ x: 0, y: 0, width: 595, height: footerBandHeight, color: surface900 });
        const footerText = sanitizePdfText(
          `${agencyDisplayName.toUpperCase()}  ·  VERIFIED BY CAPEWISE TRUST LEDGER (SHA-256: ${sha256Digest.slice(0, 16)}...)  ·  PAGE ${idx + 1} OF ${pages.length}`
        );
        pg.drawText(footerText, { x: margin, y: 10, size: 6, font: fontMono, color: rgb(0.8, 0.84, 0.88) });
      });

      const pdfBytes = await pdfDoc.save();
      const pdfBase64 = Buffer.from(pdfBytes).toString('base64');
      const filename = buildBrandedFilename(
        resolvedBranding,
        `dossier_erf_${erfNumber}_${Date.now()}.pdf`,
        {
          defaultFilename: `capewise_dossier_erf_${erfNumber}_${Date.now()}.pdf`,
          lowercase: true,
        }
      );

      // Record in persistent Firestore /report_seals and deduct entitlement quota
      const db = getDb();
      const isSuperAdmin =
        (req as any).auth?.identity?.role === "super_admin" ||
        Boolean((req as any).auth?.identity?.isSuperAdmin);

      // Atomically deduct subscription quota before persisting seal or returning PDF (prepaid credit reservations finalize right before response)
      if (db && !isSuperAdmin && !(req as any).isTokenEntitled && typeof db.runTransaction === 'function') {
        if (!activeCreditReservation) {
          const subStore = new SubscriptionStore({ db });
          const usage = await subStore.recordExportUsage(tenantId);
          if (!usage.allowed) {
            // Race fallback: check prepaid credit pack balance if monthly quota ran out concurrently
            const creditStore = new CreditBalanceStore({ db });
            const fallbackOpId = `dossier_${tenantId}_${crypto.randomUUID()}`;
            const reserveRes = await creditStore.reserveCredit({
              tenantId,
              operationId: fallbackOpId,
              units: 1,
              actorId,
              correlationId: fallbackOpId,
            });
            if (!reserveRes.reserved) {
              return res.status(402).json({
                error: `Monthly dossier export quota (${usage.exportQuota ?? 0}) has been exhausted. Upgrade your workspace plan or purchase a prepaid credit pack in Billing & Plans.`,
                code: 'QUOTA_EXHAUSTED',
                planId: usage.planId,
                exportsUsed: usage.exportsUsed,
                exportQuota: usage.exportQuota,
                creditBalance: reserveRes.remainingBalance,
                currentPeriodEnd: usage.currentPeriodEnd,
                upgradeUrl: '/app/settings?tab=billing',
              });
            }
            activeCreditReservation = {
              db,
              tenantId,
              operationId: fallbackOpId,
              actorId,
            };
          }
        }
      }

      if (db) {
        try {
          const sealStore = new ReportSealStore({ db });
          const shortCode = deriveShortCode(sha256Digest);
          await sealStore.saveSeal({
            id: sha256Digest.toLowerCase(),
            shortCode,
            parcelId: String(raw.parcelId || erfNumber),
            erfNumber,
            allotmentArea: suburb,
            valuationZar,
            monthlyRatesZar,
            zoningCode,
            coordinates: [coordLng, coordLat],
            tenantId,
            generatedByUserId: (req as any).auth?.identity?.uid,
            generatedAt: timestamp,
            expiresAt: null,
            reportType: "due_diligence_dossier",
            canonicalJson,
          });
        } catch (sealErr) {
          console.warn("[SEAL] Failed to persist report seal to Firestore:", sealErr);
        }
      }

      // Record in memory ledger for backward compatibility
      const record = {
        dossierId,
        sha256Digest,
        canonicalPayload: canonicalJson,
        metadata: canonicalObject,
        createdAt: timestamp,
        tenantId
      };
      verificationLedger.set(sha256Digest.toLowerCase(), record);

      if (activeCreditReservation) {
        const creditStore = new CreditBalanceStore({ db: activeCreditReservation.db });
        await creditStore.consumeReservation({
          tenantId: activeCreditReservation.tenantId,
          operationId: activeCreditReservation.operationId,
          actorId: activeCreditReservation.actorId,
          correlationId: activeCreditReservation.operationId,
        });
        activeCreditReservation = null;
      }

      res.json({
        success: true,
        dossierId,
        sha256Digest,
        filename,
        certificate: {
          sha256Digest,
          dossierId,
          status: 'valid',
          verifiedAt: new Date().toISOString(),
          payloadFingerprint: sha256Digest.slice(0, 16),
          attestationText: 'Cryptographically registered and verified in CapeWise Ledger'
        },
        metadata: canonicalObject,
        suitabilityScore: score,
        pdfBase64
      });
    } catch (err: any) {
      if (activeCreditReservation) {
        try {
          const creditStore = new CreditBalanceStore({ db: activeCreditReservation.db });
          await creditStore.reverseReservation({
            tenantId: activeCreditReservation.tenantId,
            operationId: activeCreditReservation.operationId,
            reason: 'DOSSIER_GENERATION_FAILED',
            actorId: activeCreditReservation.actorId,
            correlationId: activeCreditReservation.operationId,
          });
        } catch (revErr) {
          console.error('[Billing] Failed to reverse reserved credit after dossier generation error:', revErr);
        }
      }
      planningError(res, err);
    }
  };
}

export interface PermitwiseDossierCompileDependencies {
  planningError: (res: any, err: any) => void;
  verifyAuthToken?: (idToken: string) => Promise<{ uid: string; email?: string | null }>;
  verifyEntitlementToken?: (token: string) => TokenVerificationResult;
}

const VALID_DOSSIER_PROFILES = new Set<DossierProfile>(['TIER_1_FACTUAL', 'TIER_2_FEASIBILITY']);
const VALID_SG26_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;

function sanitizeOptionalString(value: unknown, maxLen: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const trimmed = String(value).trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function extractBearerTokenHeader(rawAuthHeader: unknown): string {
  if (typeof rawAuthHeader !== 'string') return '';
  const trimmed = rawAuthHeader.trim();
  if (trimmed.length <= 6 || trimmed.slice(0, 6).toLowerCase() !== 'bearer') {
    return '';
  }
  const separator = trimmed.charCodeAt(6);
  if (separator !== 0x20 && separator !== 0x09) {
    return '';
  }
  return trimmed.slice(7).trim();
}

export function createPermitwiseDossierCompileHandler(
  deps: PermitwiseDossierCompileDependencies
): RequestHandler {
  const { planningError, verifyAuthToken, verifyEntitlementToken } = deps;

  return async (req, res) => {
    try {
      // Unconditionally evaluate dual-mode credentials before payload checks so
      // no user-controlled branch guards authentication or entitlement verification.
      const bearerToken = extractBearerTokenHeader(req.headers.authorization);
      const raw = req.body;
      const rawEntitlementHeader = req.headers['x-capewise-entitlement-token'];
      const headerEntitlementToken =
        typeof rawEntitlementHeader === 'string' ? rawEntitlementHeader.trim() : '';
      const bodyEntitlementToken =
        raw && typeof raw === 'object' && !Array.isArray(raw) && typeof raw.entitlementToken === 'string'
          ? raw.entitlementToken.trim()
          : '';
      const entitlementToken = headerEntitlementToken || bodyEntitlementToken;

      let authSessionUid: string | null = null;
      if (verifyAuthToken) {
        try {
          const decoded = await verifyAuthToken(bearerToken);
          if (decoded && typeof decoded.uid === 'string' && decoded.uid.trim()) {
            authSessionUid = decoded.uid.trim();
          }
        } catch {
          // Non-empty invalid/expired bearer tokens fail closed with 401 below.
        }
      }

      const entitlementVerification: TokenVerificationResult | null = verifyEntitlementToken
        ? verifyEntitlementToken(entitlementToken)
        : null;

      const sg26 = String(req.params.sg26 || '').trim();
      if (!sg26 || !VALID_SG26_PATTERN.test(sg26)) {
        return res.status(400).json({
          error: 'A valid parcel identifier is required in the route path.',
          code: 'INVALID_SG26',
        });
      }

      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return res.status(400).json({
          error: 'A JSON request body with parcel feature data is required.',
          code: 'INVALID_REQUEST_BODY',
        });
      }

      const rawFeature = raw.feature;
      if (!rawFeature || typeof rawFeature !== 'object' || Array.isArray(rawFeature)) {
        return res.status(400).json({
          error: 'A parcel feature object is required under feature.',
          code: 'INVALID_FEATURE',
        });
      }

      const rawProfile = raw.profile ?? 'TIER_2_FEASIBILITY';
      if (typeof rawProfile !== 'string' || !VALID_DOSSIER_PROFILES.has(rawProfile as DossierProfile)) {
        return res.status(400).json({
          error: 'Dossier profile must be TIER_1_FACTUAL or TIER_2_FEASIBILITY.',
          code: 'INVALID_PROFILE',
        });
      }
      const profile = rawProfile as DossierProfile;

      const declaredSg26 = sanitizeOptionalString(rawFeature.sg26Code, 64);
      if (declaredSg26 && declaredSg26.toUpperCase() !== sg26.toUpperCase()) {
        return res.status(400).json({
          error: 'Feature SG26 code does not match the parcel route.',
          code: 'SG26_MISMATCH',
        });
      }

      // Validate optional coordinates (EPSG:4326 bounds + Null Island rejection)
      let validatedCenter: { lng: number; lat: number } | undefined;
      if (rawFeature.center !== undefined && rawFeature.center !== null) {
        if (typeof rawFeature.center !== 'object' || Array.isArray(rawFeature.center)) {
          return res.status(400).json({
            error: 'Feature center must be an object with finite lng and lat coordinates.',
            code: 'INVALID_COORDINATES',
          });
        }
        const lng = Number(rawFeature.center.lng);
        const lat = Number(rawFeature.center.lat);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
          return res.status(400).json({
            error: 'Feature center must contain finite lng and lat coordinates.',
            code: 'INVALID_COORDINATES',
          });
        }
        if (isNullIsland(lng, lat, NULL_ISLAND_EPSILON_EXACT)) {
          return res.status(400).json({
            error: 'Spatial operations cannot be anchored on Null Island [0,0].',
            code: 'NULL_ISLAND',
          });
        }
        if (!isWithinWgs84Bounds(lng, lat)) {
          return res.status(400).json({
            error: 'Feature center coordinates must lie within WGS84 bounds.',
            code: 'INVALID_COORDINATES',
          });
        }
        validatedCenter = { lng, lat };
      }

      // Validate optional numeric parcel fields
      let areaSqm: number | undefined;
      if (rawFeature.areaSqm !== undefined && rawFeature.areaSqm !== null && rawFeature.areaSqm !== '') {
        const parsedArea = Number(rawFeature.areaSqm);
        if (!Number.isFinite(parsedArea) || parsedArea < 0 || parsedArea > 50_000_000) {
          return res.status(400).json({
            error: 'Feature areaSqm must be a finite number between 0 and 50,000,000.',
            code: 'INVALID_AREA',
          });
        }
        areaSqm = parsedArea;
      }

      let lastValuation: number | undefined;
      if (rawFeature.lastValuation !== undefined && rawFeature.lastValuation !== null && rawFeature.lastValuation !== '') {
        const parsedValuation = Number(rawFeature.lastValuation);
        if (!Number.isFinite(parsedValuation) || parsedValuation < 0 || parsedValuation > 50_000_000_000) {
          return res.status(400).json({
            error: 'Feature lastValuation must be a finite non-negative number.',
            code: 'INVALID_VALUATION',
          });
        }
        lastValuation = parsedValuation;
      }

      let opportunityScore: number | undefined;
      if (raw.opportunityScore !== undefined && raw.opportunityScore !== null) {
        const parsedScore = Number(raw.opportunityScore);
        if (!Number.isFinite(parsedScore) || parsedScore < 0 || parsedScore > 100) {
          return res.status(400).json({
            error: 'opportunityScore must be a finite number between 0 and 100.',
            code: 'INVALID_OPPORTUNITY_SCORE',
          });
        }
        opportunityScore = parsedScore;
      }

      let departuresCount: number | undefined;
      if (raw.departuresCount !== undefined && raw.departuresCount !== null) {
        const parsedDepartures = Number(raw.departuresCount);
        if (!Number.isInteger(parsedDepartures) || parsedDepartures < 0 || parsedDepartures > 1000) {
          return res.status(400).json({
            error: 'departuresCount must be an integer between 0 and 1000.',
            code: 'INVALID_DEPARTURES_COUNT',
          });
        }
        departuresCount = parsedDepartures;
      }

      let hardBlockers: string[] | undefined;
      if (raw.hardBlockers !== undefined && raw.hardBlockers !== null) {
        if (!Array.isArray(raw.hardBlockers) || raw.hardBlockers.length > 50) {
          return res.status(400).json({
            error: 'hardBlockers must be an array of up to 50 strings.',
            code: 'INVALID_HARD_BLOCKERS',
          });
        }
        hardBlockers = [];
        for (const item of raw.hardBlockers) {
          if (typeof item !== 'string') {
            return res.status(400).json({
              error: 'hardBlockers entries must be strings.',
              code: 'INVALID_HARD_BLOCKERS',
            });
          }
          const cleaned = item.trim().slice(0, 200);
          if (cleaned) hardBlockers.push(cleaned);
        }
      }

      // Extract only safe numeric fallback fields from rawFeature.properties
      let safeProperties: Record<string, unknown> | undefined;
      if (rawFeature.properties && typeof rawFeature.properties === 'object' && !Array.isArray(rawFeature.properties)) {
        const extracted: Record<string, unknown> = {};
        const shapeArea = Number((rawFeature.properties as Record<string, unknown>)['SHAPE.STArea()']);
        if (Number.isFinite(shapeArea) && shapeArea > 0 && shapeArea <= 50_000_000) {
          extracted['SHAPE.STArea()'] = shapeArea;
        }
        const currentValuationZar = Number((rawFeature.properties as Record<string, unknown>).currentValuationZar);
        if (Number.isFinite(currentValuationZar) && currentValuationZar >= 0 && currentValuationZar <= 50_000_000_000) {
          extracted.currentValuationZar = currentValuationZar;
        }
        if (Object.keys(extracted).length > 0) {
          safeProperties = extracted;
        }
      }

      const sanitizedFeature: ErfRecord & { sg26Code?: string } = {
        id: sanitizeOptionalString(rawFeature.id, 128) || sg26,
        propertyId: sanitizeOptionalString(rawFeature.propertyId, 128),
        sg26Code: declaredSg26 || sanitizeOptionalString(rawFeature.propertyId, 64) || sg26,
        erfNumber: sanitizeOptionalString(rawFeature.erfNumber, 64),
        suburb: sanitizeOptionalString(rawFeature.suburb, 120),
        allotmentArea: sanitizeOptionalString(rawFeature.allotmentArea, 120),
        address: sanitizeOptionalString(rawFeature.address, 240),
        zoning: sanitizeOptionalString(rawFeature.zoning, 64),
        areaSqm,
        lastValuation,
        center: validatedCenter,
        properties: safeProperties as ErfRecord['properties'],
      };

      let strHospitality: StrDossierAppendixOptions | undefined;
      if (raw.strHospitality && typeof raw.strHospitality === 'object' && !Array.isArray(raw.strHospitality)) {
        const rawStr = raw.strHospitality as Record<string, unknown>;
        if (rawStr.enabled === true) {
          const validParkingAreas = ['Standard', 'PT1', 'PT2'] as const;
          const parkingAreaCandidate =
            typeof rawStr.parkingArea === 'string' &&
            (validParkingAreas as readonly string[]).includes(rawStr.parkingArea)
              ? (rawStr.parkingArea as 'Standard' | 'PT1' | 'PT2')
              : 'Standard';
          const clampStrInt = (val: unknown, fallback: number, min: number, max: number): number => {
            const parsed = Number(val);
            if (!Number.isFinite(parsed)) return fallback;
            return Math.max(min, Math.min(max, Math.floor(parsed)));
          };
          strHospitality = {
            enabled: true,
            guestBedrooms: clampStrInt(rawStr.guestBedrooms, 3, 1, 60),
            payingGuests: clampStrInt(rawStr.payingGuests, 6, 1, 120),
            ownerResidentOnPremises:
              typeof rawStr.ownerResidentOnPremises === 'boolean'
                ? rawStr.ownerResidentOnPremises
                : true,
            parkingArea: parkingAreaCandidate,
          };
        }
      }

      // Dual-mode authorization decision using credentials verified above:
      // full TIER_1_FACTUAL / TIER_2_FEASIBILITY payloads require either a verified
      // Firebase Bearer session or a verified commercial entitlement token bound
      // to this parcel & profile.
      let isFullAuthorized = Boolean(authSessionUid);
      const authAttemptFailed = !isFullAuthorized && Boolean(bearerToken);

      if (!isFullAuthorized && entitlementToken) {
        if (!verifyEntitlementToken) {
          return res.status(403).json({
            error: 'Entitlement token verification is unavailable.',
            code: 'ENTITLEMENT_VERIFICATION_UNAVAILABLE',
          });
        }
        if (!entitlementVerification || !entitlementVerification.valid) {
          return res.status(403).json({
            error: 'Commercial entitlement token is invalid or expired.',
            code: entitlementVerification?.reason || 'ENTITLEMENT_INVALID',
          });
        }
        const tokenSg26 =
          typeof entitlementVerification.sg26 === 'string'
            ? entitlementVerification.sg26.trim()
            : '';
        if (!tokenSg26 || tokenSg26.toUpperCase() !== sg26.toUpperCase()) {
          return res.status(403).json({
            error: 'Entitlement token does not match the requested parcel.',
            code: 'ENTITLEMENT_PARCEL_MISMATCH',
          });
        }
        if (!doesProfileCover(entitlementVerification.profile, profile)) {
          return res.status(403).json({
            error: 'Entitlement token does not cover the requested dossier profile.',
            code: 'ENTITLEMENT_PROFILE_MISMATCH',
          });
        }
        const tokenUid =
          typeof entitlementVerification.uid === 'string'
            ? entitlementVerification.uid.trim()
            : '';
        if (tokenUid && authSessionUid && tokenUid !== authSessionUid) {
          return res.status(403).json({
            error: 'Entitlement token is bound to a different user.',
            code: 'ENTITLEMENT_USER_MISMATCH',
          });
        }
        isFullAuthorized = true;
      }

      if (!isFullAuthorized && authAttemptFailed) {
        return res.status(401).json({
          error: 'Invalid or expired authentication token.',
          code: 'INVALID_AUTH_TOKEN',
        });
      }

      if (!isFullAuthorized) {
        const basePayload = await FeasibilityDossierService.generateDossier(sanitizedFeature, {
          profile: 'TIER_1_FACTUAL',
        });
        const previewPayload: FeasibilityDossierPayload = {
          dossierId: `PREVIEW-${basePayload.property.erfNumber || sg26}`,
          dossierProfile: 'TIER_1_FACTUAL',
          previewOnly: true,
          generatedAt: basePayload.generatedAt,
          property: {
            erfNumber: basePayload.property.erfNumber,
            sg26Code: basePayload.property.sg26Code,
            suburb: basePayload.property.suburb,
            municipality: basePayload.property.municipality,
            extentM2: basePayload.property.extentM2,
            ...(basePayload.property.address ? { address: basePayload.property.address } : {}),
            registeredOwner: 'Redacted (Preview Only)',
          },
          municipalRates: {
            valuationStatus: basePayload.municipalRates.valuationStatus,
            valuationZar: basePayload.municipalRates.valuationZar,
            promulgatedModel: basePayload.municipalRates.promulgatedModel,
            interimUniformModel: basePayload.municipalRates.interimUniformModel,
            judicialNotice: basePayload.municipalRates.judicialNotice,
          },
          zoning: {
            code: basePayload.zoning.code,
            schemeName: basePayload.zoning.schemeName,
            category: basePayload.zoning.category,
            primaryRights: [
              'Upgrade to R199 Snapshot or R450 Feasibility Dossier for full DMS 2015 rights schedule',
            ],
            consentUses: [],
            prohibitedUses: [],
          },
          legalAndProvenance: {
            cryptographicSealSha256: '',
            shortCode: 'PREVIEW-ONLY',
            statutoryDisclaimer: basePayload.legalAndProvenance.statutoryDisclaimer,
            dataLicenseAttribution: basePayload.legalAndProvenance.dataLicenseAttribution,
            cadastralSource: basePayload.legalAndProvenance.cadastralSource,
          },
        };
        return res.json(previewPayload);
      }

      const payload = await FeasibilityDossierService.generateDossier(sanitizedFeature, {
        profile,
        opportunityScore,
        departuresCount,
        hardBlockers,
        ...(strHospitality ? { strHospitality } : {}),
      });

      return res.json(payload);
    } catch (err: any) {
      planningError(res, err);
    }
  };
}
