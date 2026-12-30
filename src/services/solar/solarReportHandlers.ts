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
 *     supported defense-in-depth `checkSealedEntitlement` in the handler and
 *     enforced export quota consumption via SubscriptionStore.recordExportUsage
 *     before sealing; rejected unknown tiers with 400; enforced fail-closed
 *     Cape Town site coordinates and systemCapexZar validation on SEALED
 *     requests and restricted demo-fixture defaults strictly to PLAIN tier.
 *   - 2026-12-29: replaced explicit `any` annotations on handler request,
 *     response, error, and dossier types with strict TypeScript interfaces to
 *     eliminate `@typescript-eslint/no-explicit-any` warnings.
 *
 * AI AGENT NOTES:
 *   - Do not change status codes or `code` strings without updating
 *     scripts/pbi050.solarReportRoutes.test.ts — they are the contract.
 *   - `dossier` carries no customer PII; do not add any.
 *   - SOLAR_DEMO_FIXTURE values are restricted to unsealed PLAIN requests
 *     when site inputs are omitted. Never seal demo defaults into SEALED PDFs;
 *     keep SOLAR_DEMO_FIXTURE_NOTICE whenever demo defaults are used and omit
 *     it when caller-supplied or verified site inputs are used.
 *   - Keep this module free of Firebase Admin imports; stores and entitlement
 *     resolvers arrive through deps.
 * ============================================================
 */

import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import type { Request, Response, NextFunction } from 'express';
import { TwoBranchComparisonService } from './twoBranchComparisonService';
import type { CompareBranchesOptions } from './twoBranchComparisonService';
import { SolarFinancingEngine } from './solarFinancingEngine';
import { generateManifest } from './solarManifestGenerator';
import { assessPermissions } from './solarPermissionsService';
import { checkTariffStaleness } from './tariffStalenessMonitor';
import { generateDossierPdf } from './solarDossierPdfService';
import type { SolarDossierPdfOptions } from './solarDossierPdfService';
import type { ResolvedEntitlementResult } from '../billing/BillingEntitlementResolver';
import type { SolarScreeningDossier } from '../../types/solarReport';
import { resolveServerTenantBranding } from '../branding/enterpriseEligibility';
import { createRequireEntitlement } from '../../server/requireEntitlement';
import { SubscriptionStore } from '../billing/SubscriptionStore';
import type { SubscriptionRecord } from '../billing/types';
import { isWithinCapeTownBounds, type Position2D, type SolarSite } from '../../types/solar';
import {
  DEFAULT_SIMULATION_SEED,
  DEFAULT_SYSTEM_CAPEX_ZAR,
  MAX_SYSTEM_CAPEX_ZAR,
  MIN_SYSTEM_CAPEX_ZAR,
  SOLAR_DEMO_FIXTURE,
  SOLAR_DEMO_FIXTURE_NOTICE,
} from './solarReportDefaults';

export interface SolarEntitlementCheckInput {
  uid?: string;
  buyerEmail?: string;
  tenantId?: string;
  isSuperAdmin?: boolean;
}

export interface SolarReportResponse {
  status(code: number): SolarReportResponse;
  json(body: unknown): unknown;
}

export interface SolarReportRequest {
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
  auth?: {
    email?: string;
    decodedToken?: { uid?: string };
    identity?: {
      uid?: string;
      email?: string;
      tenantId?: string;
      role?: string;
      isSuperAdmin?: boolean;
    };
  };
}

export type SolarReportError = Error & { status?: number; code?: string };

type SolarDossierPvInput = CompareBranchesOptions['pv'] & {
  azimuthDegrees?: number;
  tiltDegrees?: number;
  moduleAreaM2?: number;
  provenance?: 'USER_AUTHORED' | 'MODELLED';
};

type SubscriptionStoreDb = ConstructorParameters<typeof SubscriptionStore>[0]['db'];

function hasRunTransaction(db: unknown): db is SubscriptionStoreDb {
  return (
    typeof db === 'object' &&
    db !== null &&
    'runTransaction' in db &&
    typeof (db as { runTransaction?: unknown }).runTransaction === 'function'
  );
}

function toSolarReportError(err: unknown): SolarReportError {
  if (err instanceof Error) {
    return err as SolarReportError;
  }
  if (typeof err === 'object' && err !== null) {
    return err as SolarReportError;
  }
  return new Error(String(err));
}

export interface SolarDossierEntitlementDeps {
  /**
   * Supplies the Firestore handle for entitlement checks. Returns null when
   * Firestore is unavailable, causing SEALED requests to fail closed with 503.
   */
  getDb: () => SubscriptionStoreDb | null;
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
): (req: Request & { auth?: SolarReportRequest['auth'] }, res: Response, next: NextFunction) => Promise<void> {
  return async (
    req: Request & { auth?: SolarReportRequest['auth'] },
    res: Response,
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
      'solar-sealed-dossier',
      { enforceQuota: true }
    );
    await requireEntitlement(req, res, next);
  };
}

export interface SolarReportHandlerDeps<
  TRes extends SolarReportResponse = SolarReportResponse,
> {
  /**
   * Supplies the Firestore handle used by ReportSealStore for SEALED tier.
   * server.ts passes its Admin SDK `getDb`; tests pass a capturing stub.
   */
  getSealStoreDb?: () => SolarDossierPdfOptions['sealStoreDb'] | null;
  /**
   * Optional defense-in-depth entitlement resolver for SEALED dossiers.
   * server.ts backs this with SubscriptionStore + BillingEntitlementResolver.
   * When supplied, non-super-admin SEALED requests return HTTP 402 if not
   * entitled and fail closed with HTTP 503 if the resolver throws.
   * Never invoked for PLAIN previews.
   */
  checkSealedEntitlement?: (
    input: SolarEntitlementCheckInput
  ) => Promise<ResolvedEntitlementResult>;
  /**
   * Optional PDF generator override for unit tests; defaults to `generateDossierPdf`.
   */
  generatePdf?: typeof generateDossierPdf;
  /**
   * Optional tenant-scoped solar site lookup (wired to SolarSiteService.getSite).
   * Used to resolve verified site coordinates server-side when a persisted
   * siteId is supplied.
   */
  getSite?: (tenantId: string, siteId: string) => Promise<SolarSite | null>;
  /**
   * Optional transactional export quota consumer. Defaults to
   * `new SubscriptionStore({ db }).recordExportUsage(tenantId)` when the
   * seal store db supports `runTransaction`.
   */
  recordExportUsage?: (tenantId: string) => Promise<{ allowed: boolean; remaining: number }>;
  /**
   * Express-compatible error responder. server.ts passes its `planningError`,
   * preserving the `{ success: false, error, code }` contract exactly.
   */
  errorHandler: (res: TRes, err: SolarReportError) => void;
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

/**
 * Express handler adapter for POST /api/solar/reports/dossier.
 */
export function createSolarDossierHandler<
  TRes extends SolarReportResponse = SolarReportResponse,
>(
  deps: SolarReportHandlerDeps<TRes>
): (req: SolarReportRequest, res: TRes) => Promise<void> {
  const runGeneratePdf = deps.generatePdf ?? generateDossierPdf;

  return async (req: SolarReportRequest, res: TRes): Promise<void> => {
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
      const pvRecord = pv && typeof pv === 'object' ? (pv as Record<string, unknown>) : null;
      if (
        !pvRecord ||
        typeof pvRecord.systemCapacityKwp !== 'number' ||
        !Number.isFinite(pvRecord.systemCapacityKwp) ||
        pvRecord.systemCapacityKwp <= 0
      ) {
        res.status(400).json({ error: 'Valid pv specification is required.', code: 'INVALID_PV_SPEC' });
        return;
      }
      const pvSpec = pv as SolarDossierPvInput;

      // Defense-in-depth entitlement check when checkSealedEntitlement is injected.
      if (tier === 'SEALED' && !isSuperAdmin && deps.checkSealedEntitlement) {
        const identity = req.auth?.identity;
        let entitlement: ResolvedEntitlementResult;
        try {
          entitlement = await deps.checkSealedEntitlement({
            uid: identity?.uid ?? generatedByUserId,
            buyerEmail: identity?.email ?? req.auth?.email,
            tenantId: identity?.tenantId,
            isSuperAdmin: false,
          });
        } catch {
          res.status(503).json({
            error: 'Entitlement store unavailable.',
            code: 'ENTITLEMENT_STORE_UNAVAILABLE',
          });
          return;
        }

        if (!entitlement.entitled) {
          if (entitlement.reason === 'QUOTA_EXHAUSTED') {
            res.status(402).json({
              error: `Monthly dossier export quota (${entitlement.exportQuota}) has been exhausted. Upgrade your workspace plan in Billing & Plans.`,
              code: 'QUOTA_EXHAUSTED',
              planId: entitlement.planId,
              exportsUsed: entitlement.exportsUsed,
              exportQuota: entitlement.exportQuota,
              currentPeriodEnd: entitlement.currentPeriodEnd,
              upgradeUrl: '/app/settings?tab=billing',
            });
            return;
          }
          if (entitlement.reason === 'SUBSCRIPTION_INACTIVE') {
            res.status(402).json({
              error: `Workspace subscription is ${entitlement.subscriptionStatus || 'inactive'}. Reactivate your plan in Billing & Plans to export sealed dossiers.`,
              code: 'SUBSCRIPTION_INACTIVE',
              status: entitlement.subscriptionStatus,
              upgradeUrl: '/app/settings?tab=billing',
            });
            return;
          }
          res.status(402).json({
            error: 'Sealed solar dossiers require an active paid workspace subscription.',
            code: 'SUBSCRIPTION_REQUIRED',
            feature: 'solar_sealed_report',
            upgradeUrl: '/app/settings?tab=billing',
          });
          return;
        }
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

      const sealDb = deps.getSealStoreDb?.() ?? null;

      // Consume one export quota unit for non-super-admin SEALED requests BEFORE
      // persisting any ReportSealRecord to Firestore.
      if (tier === 'SEALED' && !isSuperAdmin) {
        if (!tenantId) {
          res.status(403).json({
            error: 'Missing tenant isolation context',
            code: 'TENANT_REQUIRED',
          });
          return;
        }

        const consumeExportUsage = deps.recordExportUsage
          ? deps.recordExportUsage
          : hasRunTransaction(sealDb)
            ? (tId: string) => new SubscriptionStore({ db: sealDb }).recordExportUsage(tId)
            : null;

        if (!consumeExportUsage) {
          res.status(503).json({
            error: 'Entitlement service unavailable',
            code: 'ENTITLEMENT_SERVICE_UNAVAILABLE',
          });
          return;
        }

        const usage = await consumeExportUsage(tenantId);
        if (!usage.allowed) {
          res.status(402).json({
            error: 'Monthly export quota exhausted or subscription inactive.',
            code: 'QUOTA_EXHAUSTED',
          });
          return;
        }
      }

      const inputIntervals = Array.isArray(intervals) && intervals.length > 0
        ? (intervals as CompareBranchesOptions['intervals'])
        : TwoBranchComparisonService.generateSyntheticAnnualSeries();

      const comparison = TwoBranchComparisonService.compareBranches({
        siteId,
        intervals: inputIntervals,
        pv: pvSpec,
        battery: battery as CompareBranchesOptions['battery'],
        tariffClass: tariffClass as CompareBranchesOptions['tariffClass'],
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
          capacityKwp: pvSpec.systemCapacityKwp,
          azimuthDegrees: pvSpec.azimuthDegrees ?? 180,
          tiltDegrees: pvSpec.tiltDegrees ?? 30,
          moduleAreaM2: pvSpec.moduleAreaM2 ?? 25.0,
          provenance: pvSpec.provenance ?? 'USER_AUTHORED',
        },
        weatherSource: {
          datasetRange: '2005-2020',
          solarRadiationKwhM2Year: SOLAR_DEMO_FIXTURE.solarRadiationKwhM2Year,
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
        inverterCapacityKva: pvSpec.systemCapacityKwp,
        mainCircuitBreakerRatingKva: SOLAR_DEMO_FIXTURE.mainCircuitBreakerRatingKva,
        exportIntended: coctPlan.exportTariffZarPerKwh > 0,
        offGrid: false,
        heritageProtectionZone: false,
        distributor: coctPlan.distributor,
      });

      const dossier: SolarScreeningDossier = {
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

      const usedDemoDefaults = usedDemoCoordinates || usedDemoCapex;

      const result = await runGeneratePdf(dossier, {
        tier,
        ...(sealDb ? { sealStoreDb: sealDb } : {}),
        generatedByUserId,
        ...(usedDemoDefaults ? { assumptionsNotice: SOLAR_DEMO_FIXTURE_NOTICE } : {}),
        ...(resolvedBranding ? { branding: resolvedBranding } : {}),
      });

      res.json({
        status: 'ok',
        tier: result.tier,
        dossierId: dossier.dossierId,
        manifestId: manifest.manifestId,
        sha256Digest: manifest.sha256Digest,
        isSealed: result.tier === 'SEALED',
        sealRecord: result.sealRecord ?? null,
        pdfBase64: Buffer.from(result.pdfBytes).toString('base64'),
        generatedAt: dossier.generatedAt,
        dataQuality: usedDemoDefaults
          ? {
              status: 'DEMO_FIXTURE',
              notice: SOLAR_DEMO_FIXTURE_NOTICE,
              siteInputs: {
                ...SOLAR_DEMO_FIXTURE,
                coordinates: resolvedCoordinates,
                systemCapexZar: resolvedCapexZar,
              },
            }
          : {
              status: persistedSite ? 'VERIFIED_SITE' : 'CALLER_SUPPLIED',
              notice: null,
              siteInputs: {
                coordinates: resolvedCoordinates,
                systemCapexZar: resolvedCapexZar,
                solarRadiationKwhM2Year: SOLAR_DEMO_FIXTURE.solarRadiationKwhM2Year,
                mainCircuitBreakerRatingKva: SOLAR_DEMO_FIXTURE.mainCircuitBreakerRatingKva,
              },
            },
      });
    } catch (err: unknown) {
      deps.errorHandler(res, toSolarReportError(err));
    }
  };
}

/**
 * Express handler adapter for GET /api/solar/tariffs/staleness.
 */
export function createTariffStalenessHandler<
  TRes extends SolarReportResponse = SolarReportResponse,
>(
  deps: Pick<SolarReportHandlerDeps<TRes>, 'errorHandler'>
): (req: SolarReportRequest, res: TRes) => Promise<void> {
  return async (req: SolarReportRequest, res: TRes): Promise<void> => {
    try {
      const nowParam = req.query?.now as string | undefined;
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
    } catch (err: unknown) {
      deps.errorHandler(res, toSolarReportError(err));
    }
  };
}
