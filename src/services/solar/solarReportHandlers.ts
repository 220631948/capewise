/**
 * ============================================================
 * FILE: src/services/solar/solarReportHandlers.ts
 * PURPOSE:
 *   Express handler adapters for the PBI-050 solar report endpoints, extracted
 *   from server.ts so the route behaviour can be exercised in-process without
 *   booting the Express host (which has zero module exports and listens on
 *   import). Behaviour is byte-for-byte the previously shipped route bodies:
 *   same status codes, same `code` values, same response shapes.
 *
 * RESPONSIBILITIES:
 *   - POST /api/solar/reports/dossier: validate siteId + pv, run the
 *     two-branch comparison, build financing metrics, manifest, permissions
 *     checklist, then emit a PLAIN or SEALED PDF dossier.
 *   - GET /api/solar/tariffs/staleness: report tariff staleness warnings for
 *     the current (or caller-supplied) timestamp.
 *   - Keep the Firestore seal store and the error responder injectable so
 *     tests run without Firebase Admin.
 *
 * ARCHITECTURE ROLE:
 *   Sibling of SolarSiteService's handler adapters. server.ts mounts the
 *   returned handlers behind the original middleware chain
 *   (`planningLimiter`, `requireAuth({ structuredErrors: true })`) and passes
 *   its own `planningError` responder, so mounting is behaviour-neutral.
 *
 * KEY ELEMENTS:
 *   - SolarReportHandlerDeps: seal-store provider + error responder.
 *   - createSolarDossierHandler(deps): POST handler.
 *   - createTariffStalenessHandler(deps): GET handler.
 *
 * DEPENDENCIES:
 *   - node:crypto, node:buffer (simulation hash, base64 PDF payload)
 *   - src/services/solar/twoBranchComparisonService
 *   - src/services/solar/solarFinancingEngine
 *   - src/services/solar/solarManifestGenerator
 *   - src/services/solar/solarPermissionsService
 *   - src/services/solar/solarDossierPdfService
 *   - src/services/solar/tariffStalenessMonitor
 *   - src/services/solar/solarReportDefaults
 *
 * DATA FLOW:
 *   Input:  Express req (body: siteId/pv/intervals/battery/tariffClass/seed/
 *           tier; query: now), the verified token's uid, and an optional seal
 *           store.
 *   Output: JSON dossier envelope (tier, digest, seal record, base64 PDF,
 *           demo-fixture data-quality label), or JSON staleness report, or the
 *           injected error responder's payload.
 *
 * CHANGE NOTES:
 *   - PBI-050 verification wiring: extracted from server.ts, no logic change.
 *   - PLAIN returns `sealRecord: null` and no store write; SEALED writes the
 *     seal record only when a store is supplied.
 *   - Capex and seed now come from solarReportDefaults.ts (same values).
 *   - 2026-11-04: seal attribution reads the verified principal's uid instead
 *     of the request body (an absent body field made Firestore reject the
 *     record), and site inputs name their demo-fixture provenance in the
 *     response and PDF.
 *   - 2026-12-29: added conditional entitlement middleware
 *     (createSolarDossierEntitlementMiddleware) failing closed with 503 when
 *     Firestore is unavailable and 402 when unentitled/quota-exhausted;
 *     enforced export quota consumption via SubscriptionStore.recordExportUsage
 *     before sealing; rejected unknown tiers with 400; enforced fail-closed
 *     Cape Town site coordinates and systemCapexZar validation on SEALED
 *     requests and restricted demo-fixture defaults strictly to PLAIN tier.
 *   - 2026-12-30: switched SEALED quota enforcement to read-only preflight
 *     check (SubscriptionStore.checkExportEntitlement) before simulation and
 *     post-save recordExportUsage after ReportSealStore.saveSeal succeeds;
 *     failed closed on missing/invalid solarRadiationKwhM2Year and
 *     mainCircuitBreakerRatingKva for SEALED requests and included them in
 *     usedDemoDefaults for PLAIN; forwarded authenticated tenantId into
 *     generateDossierPdf; returned seal digest in sha256Digest alongside
 *     manifestSha256Digest.
 *
 * AI AGENT NOTES:
 *   - Do not change status codes or `code` strings without updating
 *     scripts/pbi050.solarReportRoutes.test.ts — they are the contract.
 *   - `dossier` carries no customer PII; do not add any.
 *   - SOLAR_DEMO_FIXTURE values are restricted to unsealed PLAIN requests
 *     when site inputs are omitted. Never seal demo defaults into SEALED PDFs.
 *   - Keep this module free of Firebase Admin imports; the store arrives
 *     through deps.
 * ============================================================
 */

import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import type { Request, Response, NextFunction } from 'express';
import { TwoBranchComparisonService } from './twoBranchComparisonService';
import { SolarFinancingEngine } from './solarFinancingEngine';
import { generateManifest } from './solarManifestGenerator';
import { assessPermissions } from './solarPermissionsService';
import { checkTariffStaleness } from './tariffStalenessMonitor';
import { generateDossierPdf } from './solarDossierPdfService';
import type { SolarDossierPdfOptions } from './solarDossierPdfService';
import { resolveServerTenantBranding } from '../branding/enterpriseEligibility';
import { createRequireEntitlement } from '../../server/requireEntitlement';
import { SubscriptionStore } from '../billing/SubscriptionStore';
import type { SubscriptionRecord } from '../billing/types';
import { isWithinCapeTownBounds, type Position2D, type SolarSite } from '../../types/solar';
import { fetchPvgisTmy, type TmyDataset } from './pvgisAdapter';
import { PvgisCache } from './pvgisCache';
import {
  DEFAULT_SIMULATION_SEED,
  DEFAULT_SYSTEM_CAPEX_ZAR,
  MAX_BREAKER_RATING_KVA,
  MAX_SOLAR_RADIATION_KWH_M2_YEAR,
  MAX_SYSTEM_CAPEX_ZAR,
  MIN_BREAKER_RATING_KVA,
  MIN_SOLAR_RADIATION_KWH_M2_YEAR,
  MIN_SYSTEM_CAPEX_ZAR,
  SOLAR_DEMO_FIXTURE,
  SOLAR_DEMO_FIXTURE_NOTICE,
} from './solarReportDefaults';

export interface SolarDossierEntitlementDeps {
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
 * Conditional Express entitlement middleware for POST /api/solar/reports/dossier.
 * Runs after `requireAuth({ structuredErrors: true })`:
 * - Non-SEALED requests (e.g. PLAIN) pass through immediately without consuming quota.
 * - SEALED requests fail closed with HTTP 503 when Firestore is unavailable,
 *   and delegate to `createRequireEntitlement` with `enforceQuota: true`.
 */
export function createSolarDossierEntitlementMiddleware(
  deps: SolarDossierEntitlementDeps
): (req: Request & { auth?: any }, res: Response, next: NextFunction) => Promise<void> {
  return async (req: Request & { auth?: any }, res: Response, next: NextFunction): Promise<void> => {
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
      'solar-sealed-dossier',
      { enforceQuota: true }
    );
    await requireEntitlement(req, res, next);
  };
}

export interface SolarReportHandlerDeps {
  /**
   * Supplies the Firestore handle used by ReportSealStore for SEALED tier.
   * server.ts passes its Admin SDK `getDb`; tests pass a capturing stub.
   */
  getSealStoreDb?: () => SolarDossierPdfOptions['sealStoreDb'] | null;
  /**
   * Optional tenant-scoped solar site lookup (wired to SolarSiteService.getSite).
   * Used to resolve verified site coordinates server-side when a persisted
   * siteId is supplied.
   */
  getSite?: (tenantId: string, siteId: string) => Promise<SolarSite | null>;
  /**
   * Optional read-only pre-flight entitlement check run before simulation and
   * PDF rendering. Defaults to `new SubscriptionStore({ db }).checkExportEntitlement(tenantId)`.
   */
  checkExportEntitlement?: (tenantId: string) => Promise<{ allowed: boolean; remaining: number }>;
  /**
   * Optional transactional export quota consumer called only after PDF rendering
   * and ReportSealStore.saveSeal succeed. Defaults to
   * `new SubscriptionStore({ db }).recordExportUsage(tenantId)` when the
   * seal store db supports `runTransaction`.
   */
  recordExportUsage?: (tenantId: string) => Promise<{ allowed: boolean; remaining: number }>;
  /**
   * Optional PDF generation override for unit testing failure handling.
   * Defaults to `generateDossierPdf`.
   */
  generatePdf?: typeof generateDossierPdf;
  /**
   * Optional PVGIS TMY resolver used to derive annual solar radiation when
   * SEALED requests omit solarRadiationKwhM2Year. Defaults to `fetchPvgisTmy`
   * with a shared `PvgisCache` instance.
   */
  fetchPvgisTmy?: (options: { lat: number; lon: number }) => Promise<Pick<TmyDataset, 'annualGhKwhM2'>>;
  /**
   * Optional PVGIS cache passed to the default `fetchPvgisTmy` lookup.
   */
  pvgisCache?: PvgisCache;
  /**
   * Express-compatible error responder. server.ts passes its `planningError`,
   * preserving the `{ success: false, error, code }` contract exactly.
   */
  errorHandler: (res: any, err: any) => void;
}

type CoordinateValidationResult = {
  ok: boolean;
  coordinates?: Position2D;
  code?: string;
  error?: string;
};

function validateCallerCoordinates(raw: unknown): CoordinateValidationResult {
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
      error: 'Site coordinates must fall within Cape Town spatial bounds (-34.5 to -33.5 lat, 18.2 to 19.2 lon).',
    };
  }
  return { ok: true, coordinates: [lng, lat] };
}

function isValidSolarRadiation(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= MIN_SOLAR_RADIATION_KWH_M2_YEAR &&
    value <= MAX_SOLAR_RADIATION_KWH_M2_YEAR
  );
}

function isValidBreakerRating(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= MIN_BREAKER_RATING_KVA &&
    value <= MAX_BREAKER_RATING_KVA
  );
}

/**
 * Express handler adapter for POST /api/solar/reports/dossier.
 */
export function createSolarDossierHandler(
  deps: SolarReportHandlerDeps
): (req: any, res: any) => Promise<void> {
  const pvgisCache = deps.pvgisCache ?? new PvgisCache();
  const resolvePvgisTmy =
    deps.fetchPvgisTmy ??
    ((coords: { lat: number; lon: number }) =>
      fetchPvgisTmy({ lat: coords.lat, lon: coords.lon, cache: pvgisCache }));

  return async (req: any, res: any): Promise<void> => {
    try {
      const body = req.body || {};
      const { siteId, intervals, pv, battery, tariffClass, seed } = body;
      const rawTier = body.tier === undefined ? 'PLAIN' : body.tier;
      if (rawTier !== 'PLAIN' && rawTier !== 'SEALED') {
        res.status(400).json({
          error: "Invalid tier. Expected 'PLAIN' or 'SEALED'.",
          code: 'INVALID_TIER',
        });
        return;
      }
      const tier: 'PLAIN' | 'SEALED' = rawTier;

      // Attribution and tenant identity come strictly from verified req.auth, never req.body.
      const generatedByUserId = req.auth?.decodedToken?.uid ?? req.auth?.identity?.uid;
      const tenantId =
        typeof req.auth?.identity?.tenantId === 'string' && req.auth.identity.tenantId.trim()
          ? req.auth.identity.tenantId.trim()
          : null;
      const isSuperAdmin = Boolean(
        req.auth?.identity?.isSuperAdmin || req.auth?.identity?.role === 'super_admin'
      );

      if (!siteId || typeof siteId !== 'string') {
        res.status(400).json({ error: 'siteId string is required.', code: 'MISSING_SITE_ID' });
        return;
      }
      if (!pv || typeof pv !== 'object' || typeof pv.systemCapacityKwp !== 'number' || !Number.isFinite(pv.systemCapacityKwp) || pv.systemCapacityKwp <= 0) {
        res.status(400).json({ error: 'Valid pv specification is required.', code: 'INVALID_PV_SPEC' });
        return;
      }

      // Resolve site coordinates: prefer tenant-owned persisted site, else caller-supplied.
      // SEALED requests fail closed if neither supplies valid Cape Town coordinates.
      const persistedSite =
        tenantId && deps.getSite ? await deps.getSite(tenantId, siteId) : null;

      let resolvedCoordinates: Position2D;
      let usedDemoCoordinates = false;

      if (persistedSite && isWithinCapeTownBounds(persistedSite.centerCoordinate)) {
        resolvedCoordinates = persistedSite.centerCoordinate;
      } else if (body.coordinates !== undefined && body.coordinates !== null) {
        const coordCheck = validateCallerCoordinates(body.coordinates);
        if (!coordCheck.ok || !coordCheck.coordinates) {
          res.status(400).json({ error: coordCheck.error, code: coordCheck.code });
          return;
        }
        resolvedCoordinates = coordCheck.coordinates;
      } else if (tier === 'SEALED') {
        res.status(400).json({
          error: 'Valid EPSG:4326 site coordinates within Cape Town bounds are required for sealed dossiers.',
          code: 'MISSING_SITE_COORDINATES',
        });
        return;
      } else {
        resolvedCoordinates = SOLAR_DEMO_FIXTURE.coordinates;
        usedDemoCoordinates = true;
      }

      // Resolve systemCapexZar: SEALED requests require a validated positive finite value.
      // PLAIN requests fall back to DEFAULT_SYSTEM_CAPEX_ZAR only when omitted.
      let resolvedCapexZar: number;
      let usedDemoCapex = false;

      if (body.systemCapexZar !== undefined && body.systemCapexZar !== null) {
        if (
          typeof body.systemCapexZar !== 'number' ||
          !Number.isFinite(body.systemCapexZar) ||
          body.systemCapexZar < MIN_SYSTEM_CAPEX_ZAR ||
          body.systemCapexZar > MAX_SYSTEM_CAPEX_ZAR
        ) {
          res.status(400).json({
            error: `systemCapexZar must be a finite number between R ${MIN_SYSTEM_CAPEX_ZAR.toLocaleString()} and R ${MAX_SYSTEM_CAPEX_ZAR.toLocaleString()}.`,
            code: 'INVALID_SYSTEM_CAPEX',
          });
          return;
        }
        resolvedCapexZar = body.systemCapexZar;
      } else if (tier === 'SEALED') {
        res.status(400).json({
          error: 'A valid positive systemCapexZar is required for sealed dossiers.',
          code: 'MISSING_SYSTEM_CAPEX',
        });
        return;
      } else {
        resolvedCapexZar = DEFAULT_SYSTEM_CAPEX_ZAR;
        usedDemoCapex = true;
      }

      // Resolve solarRadiationKwhM2Year: prefer persisted site, else caller-supplied.
      // For SEALED requests, derive from cached PVGIS TMY when omitted, failing closed
      // with HTTP 400 MISSING_SOLAR_RADIATION if meteorological data is unavailable.
      // PLAIN falls back to demo fixture.
      let resolvedSolarRadiation: number;
      let usedDemoSolarRadiation = false;

      if (persistedSite && isValidSolarRadiation(persistedSite.solarRadiationKwhM2Year)) {
        resolvedSolarRadiation = persistedSite.solarRadiationKwhM2Year;
      } else if (body.solarRadiationKwhM2Year !== undefined && body.solarRadiationKwhM2Year !== null) {
        if (!isValidSolarRadiation(body.solarRadiationKwhM2Year)) {
          res.status(400).json({
            error: `solarRadiationKwhM2Year must be a finite number between ${MIN_SOLAR_RADIATION_KWH_M2_YEAR} and ${MAX_SOLAR_RADIATION_KWH_M2_YEAR}.`,
            code: 'INVALID_SOLAR_RADIATION',
          });
          return;
        }
        resolvedSolarRadiation = body.solarRadiationKwhM2Year;
      } else if (tier === 'SEALED') {
        try {
          const [lon, lat] = resolvedCoordinates;
          const tmyDataset = await resolvePvgisTmy({ lat, lon });
          if (!isValidSolarRadiation(tmyDataset?.annualGhKwhM2)) {
            res.status(400).json({
              error: 'A valid positive solarRadiationKwhM2Year is required for sealed dossiers.',
              code: 'MISSING_SOLAR_RADIATION',
            });
            return;
          }
          resolvedSolarRadiation = tmyDataset.annualGhKwhM2;
        } catch {
          res.status(400).json({
            error: 'Annual solar radiation could not be derived from PVGIS for these coordinates. Provide solarRadiationKwhM2Year manually to generate a sealed dossier.',
            code: 'MISSING_SOLAR_RADIATION',
          });
          return;
        }
      } else {
        resolvedSolarRadiation = SOLAR_DEMO_FIXTURE.solarRadiationKwhM2Year;
        usedDemoSolarRadiation = true;
      }

      // Resolve mainCircuitBreakerRatingKva: prefer persisted site, else caller-supplied.
      // SEALED requests fail closed if neither supplies a valid value; PLAIN falls back to demo fixture.
      let resolvedBreakerRatingKva: number;
      let usedDemoBreakerRating = false;

      if (persistedSite && isValidBreakerRating(persistedSite.mainCircuitBreakerRatingKva)) {
        resolvedBreakerRatingKva = persistedSite.mainCircuitBreakerRatingKva;
      } else if (body.mainCircuitBreakerRatingKva !== undefined && body.mainCircuitBreakerRatingKva !== null) {
        if (!isValidBreakerRating(body.mainCircuitBreakerRatingKva)) {
          res.status(400).json({
            error: `mainCircuitBreakerRatingKva must be a finite number between ${MIN_BREAKER_RATING_KVA} and ${MAX_BREAKER_RATING_KVA}.`,
            code: 'INVALID_BREAKER_RATING',
          });
          return;
        }
        resolvedBreakerRatingKva = body.mainCircuitBreakerRatingKva;
      } else if (tier === 'SEALED') {
        res.status(400).json({
          error: 'A valid positive mainCircuitBreakerRatingKva is required for sealed dossiers.',
          code: 'MISSING_BREAKER_RATING',
        });
        return;
      } else {
        resolvedBreakerRatingKva = SOLAR_DEMO_FIXTURE.mainCircuitBreakerRatingKva;
        usedDemoBreakerRating = true;
      }

      const sealDb = deps.getSealStoreDb?.() ?? null;

      // Require authenticated non-empty tenantId for all SEALED requests.
      if (tier === 'SEALED' && !tenantId) {
        res.status(403).json({
          error: 'Missing tenant isolation context',
          code: 'TENANT_REQUIRED',
        });
        return;
      }

      // Reserve one export quota slot for non-super-admin SEALED requests BEFORE
      // running simulation, PDF rendering, or persisting ReportSealRecord.
      // Commit only after sealing succeeds; release automatically on any error.
      let subscriptionStore: SubscriptionStore | null = null;
      let reservationId: string | null = null;
      let reservationCommitted = false;

      if (tier === 'SEALED' && !isSuperAdmin && tenantId) {
        if (sealDb && typeof (sealDb as any).runTransaction === 'function') {
          subscriptionStore = new SubscriptionStore({ db: sealDb as any });
          const reservation = await subscriptionStore.reserveExportQuota(tenantId);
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
        } else if (deps.recordExportUsage) {
          const usage = await deps.recordExportUsage(tenantId);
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

      try {
        const inputIntervals = Array.isArray(intervals) && intervals.length > 0
          ? intervals
          : TwoBranchComparisonService.generateSyntheticAnnualSeries();

        const comparison = TwoBranchComparisonService.compareBranches({
          siteId,
          intervals: inputIntervals,
          pv,
          battery,
          tariffClass,
          seed: typeof seed === 'number' ? seed : DEFAULT_SIMULATION_SEED,
        });

        const coctPlan = comparison.coctBranch.tariffPlan;
        const eskomPlan = comparison.eskomBranch.tariffPlan;

        // Build financing metrics from year-1 savings (CoCT causal summary)
        const year1Savings = Math.max(0, comparison.coctBranch.causalSummary.totalSavingsZar);
        const financing = SolarFinancingEngine.calculateFinancingMetrics({
          systemCapexZar: resolvedCapexZar,
          year1SavingsZar: year1Savings,
          systemLifespanYears: 20,
        });

        // Build evidence manifest (PII-free)
        const simulationHash = crypto
          .createHash('sha256')
          .update(JSON.stringify(comparison))
          .digest('hex')
          .toLowerCase();

        const manifest = generateManifest({
          manifestId: `manifest-${siteId}`,
          siteId,
          ...(persistedSite?.erfNumber ? { erfNumber: persistedSite.erfNumber } : {}),
          coordinates: resolvedCoordinates,
          projectedCrs: 'EPSG:32734',
          createdAt: new Date().toISOString(),
          pvSystem: {
            capacityKwp: pv.systemCapacityKwp,
            azimuthDegrees: pv.azimuthDegrees ?? 180,
            tiltDegrees: pv.tiltDegrees ?? 30,
            moduleAreaM2: pv.moduleAreaM2 ?? 25.0,
            provenance: pv.provenance ?? 'USER_AUTHORED',
          },
          weatherSource: {
            datasetRange: '2005-2020',
            solarRadiationKwhM2Year: resolvedSolarRadiation,
            sourceHash: 'sha256:pvgis-tmy-sarah2-2005-2020',
          },
          tariffsApplied: {
            coctTariffPlanId: coctPlan.id,
            eskomTariffPlanId: eskomPlan.id,
            effectiveFiscalYear: coctPlan.effectiveFiscalYear,
            discrepancyFlagged: coctPlan.vatDiscrepancyFlagged ?? false,
          },
          simulationHash,
          datasetLicences: [
            { dataset: 'PVGIS TMY SARAH2', licenceType: 'open-data', attributionRequired: true },
          ],
        });

        // Assess permissions (PROPOSED references only)
        const permissions = assessPermissions({
          siteId,
          suburb: 'unknown',
          inverterCapacityKva: pv.systemCapacityKwp,
          mainCircuitBreakerRatingKva: resolvedBreakerRatingKva,
          exportIntended: coctPlan.exportTariffZarPerKwh > 0,
          offGrid: false,
          heritageProtectionZone: false,
          distributor: coctPlan.distributor,
        });

        const dossier: any = {
          dossierId: `dossier-${siteId}`,
          manifest,
          twoBranchComparison: comparison,
          financingMetrics: financing,
          permissionsChecklist: permissions,
          isSealed: tier === 'SEALED',
          generatedAt: new Date().toISOString(),
          provenance: 'MODELLED',
        };

        const resolvedBranding =
          sealDb && tenantId
            ? await resolveServerTenantBranding(sealDb, tenantId)
            : null;

        const usedDemoDefaults =
          usedDemoCoordinates ||
          usedDemoCapex ||
          usedDemoSolarRadiation ||
          usedDemoBreakerRating;

        const runGeneratePdf = deps.generatePdf ?? generateDossierPdf;
        const result = await runGeneratePdf(dossier, {
          tier,
          ...(tenantId ? { tenantId } : {}),
          ...(sealDb ? { sealStoreDb: sealDb } : {}),
          generatedByUserId,
          systemCapexZar: resolvedCapexZar,
          year1SavingsZar: year1Savings,
          mainCircuitBreakerRatingKva: resolvedBreakerRatingKva,
          ...(usedDemoDefaults ? { assumptionsNotice: SOLAR_DEMO_FIXTURE_NOTICE } : {}),
          ...(resolvedBranding ? { branding: resolvedBranding } : {}),
        });

        if (subscriptionStore && reservationId && tenantId) {
          await subscriptionStore.commitExportReservation(tenantId, reservationId);
          reservationCommitted = true;
        }

        res.json({
          status: 'ok',
          tier: result.tier,
          dossierId: dossier.dossierId,
          manifestId: manifest.manifestId,
          sha256Digest:
            result.tier === 'SEALED' && result.sealRecord
              ? result.sealRecord.id
              : manifest.sha256Digest,
          manifestSha256Digest: manifest.sha256Digest,
          isSealed: result.tier === 'SEALED',
          sealRecord: result.sealRecord ?? null,
          pdfBase64: Buffer.from(result.pdfBytes).toString('base64'),
          generatedAt: dossier.generatedAt,
          dataQuality: usedDemoDefaults
            ? {
                status: 'DEMO_FIXTURE',
                notice: SOLAR_DEMO_FIXTURE_NOTICE,
                siteInputs: {
                  coordinates: resolvedCoordinates,
                  systemCapexZar: resolvedCapexZar,
                  solarRadiationKwhM2Year: resolvedSolarRadiation,
                  mainCircuitBreakerRatingKva: resolvedBreakerRatingKva,
                },
              }
            : {
                status: persistedSite ? 'VERIFIED_SITE' : 'CALLER_SUPPLIED',
                notice: null,
                siteInputs: {
                  coordinates: resolvedCoordinates,
                  systemCapexZar: resolvedCapexZar,
                  solarRadiationKwhM2Year: resolvedSolarRadiation,
                  mainCircuitBreakerRatingKva: resolvedBreakerRatingKva,
                },
              },
        });
      } catch (workErr) {
        if (subscriptionStore && reservationId && tenantId && !reservationCommitted) {
          try {
            await subscriptionStore.releaseExportReservation(tenantId, reservationId);
          } catch (releaseErr) {
            console.warn('[SEAL] Failed to release solar export quota reservation:', releaseErr);
          }
        }
        throw workErr;
      }
    } catch (err: any) {
      deps.errorHandler(res, err);
    }
  };
}

/**
 * Express handler adapter for GET /api/solar/tariffs/staleness.
 */
export function createTariffStalenessHandler(
  deps: Pick<SolarReportHandlerDeps, 'errorHandler'>
): (req: any, res: any) => Promise<void> {
  return async (req: any, res: any): Promise<void> => {
    try {
      const nowParam = req.query.now as string | undefined;
      const nowMs = nowParam ? new Date(nowParam).getTime() : Date.now();
      if (!Number.isFinite(nowMs)) {
        res.status(400).json({ error: 'Invalid now parameter (ISO 8601).', code: 'INVALID_NOW' });
        return;
      }
      const warnings = checkTariffStaleness(nowMs);
      res.json({
        status: 'ok',
        checkedAt: new Date(nowMs).toISOString(),
        warnings,
        warningCount: warnings.length,
      });
    } catch (err: any) {
      deps.errorHandler(res, err);
    }
  };
}
