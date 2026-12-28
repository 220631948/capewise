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
 *   - Wired omitted-interval dossier generation to TwoBranchComparisonService.buildPvgisAnnualIntervals
 *     (PVGIS v5.3 + POA transposition) and populated manifest.weatherSource with live/cached provenance.
 *
 * AI AGENT NOTES:
 *   - Do not change status codes or `code` strings without updating
 *     scripts/pbi050.solarReportRoutes.test.ts — they are the contract.
 *   - `dossier` carries no customer PII; do not add any.
 *   - Site geometry, solar resource and breaker rating are SOLAR_DEMO_FIXTURE
 *     values. Keep SOLAR_DEMO_FIXTURE_NOTICE on every response and PDF until
 *     caller-supplied geometry replaces the fixture.
 *   - Keep this module free of Firebase Admin imports; the store arrives
 *     through deps.
 * ============================================================
 */

import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import { TwoBranchComparisonService } from './twoBranchComparisonService';
import type { PvgisIntervalSeriesResult } from './twoBranchComparisonService';
import { PvgisCache } from './pvgisCache';
import type { PvgisFetchOptions } from './pvgisAdapter';
import { SolarFinancingEngine } from './solarFinancingEngine';
import { generateManifest } from './solarManifestGenerator';
import { assessPermissions } from './solarPermissionsService';
import { checkTariffStaleness } from './tariffStalenessMonitor';
import { generateDossierPdf } from './solarDossierPdfService';
import type { SolarDossierPdfOptions } from './solarDossierPdfService';
import { resolveServerTenantBranding } from '../branding/enterpriseEligibility';
import {
  DEFAULT_SIMULATION_SEED,
  DEFAULT_SYSTEM_CAPEX_ZAR,
  SOLAR_DEMO_FIXTURE,
  SOLAR_DEMO_FIXTURE_NOTICE,
} from './solarReportDefaults';

export interface SolarReportHandlerDeps {
  /**
   * Supplies the Firestore handle used by ReportSealStore for SEALED tier.
   * server.ts passes its Admin SDK `getDb`; tests pass a capturing stub.
   * Defaults to no store, which leaves SEALED PDFs unsigned-in-storage but
   * still returns the seal record (same as the pre-extraction behaviour when
   * `getDb()` returned null).
   */
  getSealStoreDb?: () => SolarDossierPdfOptions['sealStoreDb'] | null;
  /**
   * Express-compatible error responder. server.ts passes its `planningError`,
   * preserving the `{ success: false, error, code }` contract exactly.
   */
  errorHandler: (res: any, err: any) => void;
  /**
   * Optional bounded PvgisCache instance shared across requests.
   */
  pvgisCache?: PvgisCache;
  /**
   * Optional overrides forwarded to fetchPvgisTmy (e.g. offlineOnly, fetchFn, fixturesDir).
   */
  pvgisOptions?: Partial<Pick<PvgisFetchOptions, 'offlineOnly' | 'timeoutMs' | 'fetchFn' | 'fixturesDir'>>;
}

const DEFAULT_DOSSIER_PVGIS_CACHE = new PvgisCache({ maxEntries: 256 });
const CAPE_TOWN_CITY_BOWL_COORDS = { lat: -33.9249, lon: 18.4241 } as const;

function resolveRequestLatLon(body: any): { lat: number; lon: number; supplied: boolean } {
  if (
    Array.isArray(body?.coordinates) &&
    body.coordinates.length === 2 &&
    typeof body.coordinates[0] === 'number' &&
    typeof body.coordinates[1] === 'number'
  ) {
    // EPSG:4326 [longitude, latitude]
    return { lon: body.coordinates[0], lat: body.coordinates[1], supplied: true };
  }
  if (typeof body?.lat === 'number' && typeof body?.lon === 'number') {
    return { lat: body.lat, lon: body.lon, supplied: true };
  }
  if (typeof body?.latitude === 'number' && typeof body?.longitude === 'number') {
    return { lat: body.latitude, lon: body.longitude, supplied: true };
  }
  return {
    lat: CAPE_TOWN_CITY_BOWL_COORDS.lat,
    lon: CAPE_TOWN_CITY_BOWL_COORDS.lon,
    supplied: false,
  };
}

/**
 * Express handler adapter for POST /api/solar/reports/dossier.
 */
export function createSolarDossierHandler(
  deps: SolarReportHandlerDeps
): (req: any, res: any) => Promise<void> {
  const pvgisCache = deps.pvgisCache ?? DEFAULT_DOSSIER_PVGIS_CACHE;

  return async (req: any, res: any): Promise<void> => {
    try {
      const { siteId, intervals, pv, battery, tariffClass, seed, tier = 'PLAIN' } = req.body || {};
      // Attribution comes from the verified token, never from the request body.
      const generatedByUserId = req.auth?.decodedToken?.uid;
      if (!siteId || typeof siteId !== 'string') {
        res.status(400).json({ error: 'siteId string is required.', code: 'MISSING_SITE_ID' });
        return;
      }
      if (!pv || typeof pv !== 'object' || typeof pv.systemCapacityKwp !== 'number') {
        res.status(400).json({ error: 'Valid pv specification is required.', code: 'INVALID_PV_SPEC' });
        return;
      }

      const coords = resolveRequestLatLon(req.body);
      let pvgisResult: PvgisIntervalSeriesResult | null = null;
      let inputIntervals = intervals;

      if (!Array.isArray(inputIntervals) || inputIntervals.length === 0) {
        pvgisResult = await TwoBranchComparisonService.buildPvgisAnnualIntervals({
          lat: coords.lat,
          lon: coords.lon,
          pv,
          cache: pvgisCache,
          ...deps.pvgisOptions,
        });
        inputIntervals = pvgisResult.intervals;
      }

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
        systemCapexZar: DEFAULT_SYSTEM_CAPEX_ZAR,
        year1SavingsZar: year1Savings,
        systemLifespanYears: 20,
      });

      // Build evidence manifest (PII-free)
      const simulationHash = crypto
        .createHash('sha256')
        .update(JSON.stringify(comparison))
        .digest('hex')
        .toLowerCase();

      const weatherSource = pvgisResult
        ? {
            datasetRange: `${pvgisResult.dataset.metadata.startYear ?? 2005}-${pvgisResult.dataset.metadata.endYear ?? 2020}`,
            solarRadiationKwhM2Year: pvgisResult.dataset.annualGhKwhM2,
            sourceHash: `sha256:${pvgisResult.dataset.metadata.parameterHash}`,
          }
        : {
            datasetRange: '2005-2020',
            solarRadiationKwhM2Year: SOLAR_DEMO_FIXTURE.solarRadiationKwhM2Year,
            sourceHash: 'sha256:caller-supplied-intervals',
          };

      const manifestCoordinates: [number, number] = coords.supplied
        ? [coords.lon, coords.lat]
        : SOLAR_DEMO_FIXTURE.coordinates;

      const manifest = generateManifest({
        manifestId: `manifest-${siteId}`,
        siteId,
        coordinates: manifestCoordinates,
        projectedCrs: 'EPSG:32734',
        createdAt: new Date().toISOString(),
        pvSystem: {
          capacityKwp: pv.systemCapacityKwp,
          azimuthDegrees: pv.azimuthDegrees ?? 0,
          tiltDegrees: pv.tiltDegrees ?? 30,
          moduleAreaM2: pv.moduleAreaM2 ?? 25.0,
          provenance: pv.provenance ?? 'USER_AUTHORED',
        },
        weatherSource,
        tariffsApplied: {
          coctTariffPlanId: coctPlan.id,
          eskomTariffPlanId: eskomPlan.id,
          effectiveFiscalYear: coctPlan.effectiveFiscalYear,
          discrepancyFlagged: coctPlan.vatDiscrepancyFlagged ?? false,
        },
        simulationHash,
        datasetLicences: [
          {
            dataset: pvgisResult?.dataset.metadata.meteoDb
              ? `PVGIS TMY v5.3 (${pvgisResult.dataset.metadata.meteoDb})`
              : 'PVGIS TMY v5.3',
            licenceType: 'open-data',
            attributionRequired: true,
          },
        ],
      });

      // Assess permissions (PROPOSED references only)
      const permissions = assessPermissions({
        siteId,
        suburb: 'unknown',
        inverterCapacityKva: pv.systemCapacityKwp,
        mainCircuitBreakerRatingKva: SOLAR_DEMO_FIXTURE.mainCircuitBreakerRatingKva,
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

      const sealDb = deps.getSealStoreDb?.() ?? null;
      const tenantId =
        typeof req.auth?.identity?.tenantId === 'string' && req.auth.identity.tenantId.trim()
          ? req.auth.identity.tenantId.trim()
          : null;
      const resolvedBranding =
        sealDb && tenantId
          ? await resolveServerTenantBranding(sealDb, tenantId)
          : null;

      const result = await generateDossierPdf(dossier, {
        tier: tier as 'PLAIN' | 'SEALED',
        ...(sealDb ? { sealStoreDb: sealDb } : {}),
        generatedByUserId,
        assumptionsNotice: SOLAR_DEMO_FIXTURE_NOTICE,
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
        weatherSource: manifest.weatherSource,
        dataQuality: {
          status: 'DEMO_FIXTURE',
          notice: SOLAR_DEMO_FIXTURE_NOTICE,
          siteInputs: SOLAR_DEMO_FIXTURE,
        },
      });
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
