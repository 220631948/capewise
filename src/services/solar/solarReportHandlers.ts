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
 *   - 2026-12-29: gated tier='SEALED' via injected entitlement checker backed
 *     by SubscriptionStore + BillingEntitlementResolver (402 on missing/inactive
 *     subscription or exhausted quota, 503 fail-closed when store unavailable,
 *     super_admin bypass matching createRequireEntitlement). Accepted optional
 *     caller-supplied `coordinates` ([lng, lat]) and `systemCapexZar`, restricted
 *     SOLAR_DEMO_FIXTURE fallback to PLAIN previews only, and emitted DEMO_FIXTURE
 *     / SOLAR_DEMO_FIXTURE_NOTICE only when demo defaults were actually used.
 *   - 2026-12-29: replaced explicit `any` annotations on handler request,
 *     response, error, and dossier types with strict TypeScript interfaces to
 *     eliminate `@typescript-eslint/no-explicit-any` warnings.
 *
 * AI AGENT NOTES:
 *   - Do not change status codes or `code` strings without updating
 *     scripts/pbi050.solarReportRoutes.test.ts — they are the contract.
 *   - `dossier` carries no customer PII; do not add any.
 *   - Fallback to SOLAR_DEMO_FIXTURE / DEFAULT_SYSTEM_CAPEX_ZAR is allowed on
 *     PLAIN previews only; keep SOLAR_DEMO_FIXTURE_NOTICE whenever demo defaults
 *     are used, and omit it when caller-supplied site inputs are used.
 *   - Keep this module free of Firebase Admin imports; stores and entitlement
 *     resolvers arrive through deps.
 * ============================================================
 */

import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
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
import {
  DEFAULT_SIMULATION_SEED,
  DEFAULT_SYSTEM_CAPEX_ZAR,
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

function toSolarReportError(err: unknown): SolarReportError {
  if (err instanceof Error) {
    return err as SolarReportError;
  }
  if (typeof err === 'object' && err !== null) {
    return err as SolarReportError;
  }
  return new Error(String(err));
}

export interface SolarReportHandlerDeps<
  TRes extends SolarReportResponse = SolarReportResponse,
> {
  /**
   * Supplies the Firestore handle used by ReportSealStore for SEALED tier.
   * server.ts passes its Admin SDK `getDb`; tests pass a capturing stub.
   * Defaults to no store, which leaves SEALED PDFs unsigned-in-storage but
   * still returns the seal record (same as the pre-extraction behaviour when
   * `getDb()` returned null).
   */
  getSealStoreDb?: () => SolarDossierPdfOptions['sealStoreDb'] | null;
  /**
   * Resolves whether the requester is entitled to generate a SEALED dossier.
   * server.ts backs this with SubscriptionStore + BillingEntitlementResolver.
   * Fail-closed: if omitted or if it throws, non-super-admin SEALED requests
   * return HTTP 503. Never invoked for PLAIN previews.
   */
  checkSealedEntitlement?: (
    input: SolarEntitlementCheckInput
  ) => Promise<ResolvedEntitlementResult>;
  /**
   * Optional PDF generator override for unit tests; defaults to `generateDossierPdf`.
   */
  generatePdf?: typeof generateDossierPdf;
  /**
   * Express-compatible error responder. server.ts passes its `planningError`,
   * preserving the `{ success: false, error, code }` contract exactly.
   */
  errorHandler: (res: TRes, err: SolarReportError) => void;
}

function validateCoordinates(raw: unknown): [number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 2) {
    return null;
  }
  const [lng, lat] = raw;
  if (
    typeof lng !== 'number' ||
    typeof lat !== 'number' ||
    !Number.isFinite(lng) ||
    !Number.isFinite(lat)
  ) {
    return null;
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    return null;
  }
  if (lng === 0 && lat === 0) {
    return null;
  }
  return [lng, lat];
}

function validateSystemCapexZar(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return null;
  }
  return raw;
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
      const {
        siteId,
        intervals,
        pv,
        battery,
        tariffClass,
        seed,
        tier = 'PLAIN',
        coordinates,
        systemCapexZar,
      } = req.body || {};

      // Attribution comes from the verified token, never from the request body.
      const generatedByUserId = req.auth?.decodedToken?.uid ?? req.auth?.identity?.uid;

      if (!siteId || typeof siteId !== 'string') {
        res.status(400).json({ error: 'siteId string is required.', code: 'MISSING_SITE_ID' });
        return;
      }
      if (
        !pv ||
        typeof pv !== 'object' ||
        typeof (pv as Record<string, unknown>).systemCapacityKwp !== 'number'
      ) {
        res.status(400).json({ error: 'Valid pv specification is required.', code: 'INVALID_PV_SPEC' });
        return;
      }
      const pvSpec = pv as SolarDossierPvInput;
      if (tier !== 'PLAIN' && tier !== 'SEALED') {
        res.status(400).json({ error: "tier must be 'PLAIN' or 'SEALED'.", code: 'INVALID_TIER' });
        return;
      }

      let validatedCoordinates: [number, number] | undefined;
      if (coordinates !== undefined) {
        const parsed = validateCoordinates(coordinates);
        if (!parsed) {
          res.status(400).json({
            error: 'Invalid coordinates: expected finite [lng, lat] within [-180..180, -90..90] and not [0, 0].',
            code: 'INVALID_COORDINATES',
          });
          return;
        }
        validatedCoordinates = parsed;
      }

      let validatedCapexZar: number | undefined;
      if (systemCapexZar !== undefined) {
        const parsed = validateSystemCapexZar(systemCapexZar);
        if (parsed === null) {
          res.status(400).json({
            error: 'Invalid systemCapexZar: must be a positive finite number.',
            code: 'INVALID_SYSTEM_CAPEX',
          });
          return;
        }
        validatedCapexZar = parsed;
      }

      if (tier === 'SEALED') {
        const identity = req.auth?.identity;
        // Super-admin bypass matches createRequireEntitlement (src/server/requireEntitlement.ts).
        const isSuperAdmin = Boolean(
          identity?.role === 'super_admin' || identity?.isSuperAdmin
        );

        if (!isSuperAdmin) {
          if (!deps.checkSealedEntitlement) {
            res.status(503).json({
              error: 'Entitlement store unavailable.',
              code: 'ENTITLEMENT_STORE_UNAVAILABLE',
            });
            return;
          }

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

        // Demo-fixture fallback is allowed on PLAIN previews only.
        if (validatedCoordinates === undefined) {
          res.status(400).json({
            error: 'Valid site coordinates [lng, lat] are required for SEALED dossiers.',
            code: 'MISSING_COORDINATES',
          });
          return;
        }
        if (validatedCapexZar === undefined) {
          res.status(400).json({
            error: 'Valid systemCapexZar is required for SEALED dossiers.',
            code: 'MISSING_SYSTEM_CAPEX',
          });
          return;
        }
      }

      const usedDemoCoordinates = validatedCoordinates === undefined;
      const usedDemoCapex = validatedCapexZar === undefined;
      const usedDemoDefaults = usedDemoCoordinates || usedDemoCapex;

      const resolvedCoordinates: [number, number] =
        validatedCoordinates ?? SOLAR_DEMO_FIXTURE.coordinates;
      const resolvedSystemCapexZar: number =
        validatedCapexZar ?? DEFAULT_SYSTEM_CAPEX_ZAR;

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
        systemCapexZar: resolvedSystemCapexZar,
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

      const sealDb = deps.getSealStoreDb?.() ?? null;
      const tenantId =
        typeof req.auth?.identity?.tenantId === 'string' && req.auth.identity.tenantId.trim()
          ? req.auth.identity.tenantId.trim()
          : null;
      const resolvedBranding =
        sealDb && tenantId
          ? await resolveServerTenantBranding(sealDb, tenantId)
          : null;

      const result = await runGeneratePdf(dossier, {
        tier: tier as 'PLAIN' | 'SEALED',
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
                systemCapexZar: resolvedSystemCapexZar,
              },
            }
          : {
              status: 'CLIENT_SUPPLIED',
              notice: null,
              siteInputs: {
                coordinates: resolvedCoordinates,
                solarRadiationKwhM2Year: SOLAR_DEMO_FIXTURE.solarRadiationKwhM2Year,
                mainCircuitBreakerRatingKva: SOLAR_DEMO_FIXTURE.mainCircuitBreakerRatingKva,
                systemCapexZar: resolvedSystemCapexZar,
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
