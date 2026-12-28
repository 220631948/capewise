/**
 * ============================================================
 * FILE: src/services/solar/screeningTileService.ts
 * PURPOSE:
 *   Nightly batch service for pre-computed solar screening tiles
 *   (PMTiles/vector tiles). Public screening uses these tiles — zero
 *   live PVGIS calls for anonymous users, quota-safe per D-36/cost-1.
 *
 * RESPONSIBILITIES:
 *   - Iterate CoCT suburb polygons (Official Planning Suburbs FeatureServer)
 *   - For each suburb centroid, fetch PVGIS TMY (cached via shared PvgisCache + pvgisAdapter)
 *   - Derive rooftop capacity from roofAreaM2 × packingFactor × panelDensityKwPerM2
 *   - Compute annual yield: systemKwp × annualGhKwhM2 × orientationFactor × (1 - shadingFactor) × performanceRatio
 *   - Store pre-computed suburb metrics in memory until PMTiles serialization is implemented
 *   - Zero Google Solar API dependency; PVGIS + Open Buildings fallback only
 *
 * ARCHITECTURE ROLE:
 *   Pre-compute layer for Screen Tab (/app/solar). Consumed by generate-screening-tiles.ts
 *   nightly batch (cron 02:00 UTC) and served via GET /api/solar/screening.
 *
 * KEY ELEMENTS:
 *   - generateScreeningTiles(): main batch entry point (in-memory storage mode)
 *   - computeSuburbOpportunityScore(): per-suburb scoring algorithm
 *   - getCachedScreeningMetrics(): offline-safe in-memory snapshot reader
 *
 * DEPENDENCIES:
 *   - ./pvgisAdapter (PVGIS TMY fetch)
 *   - ./pvgisCache (deterministic parameter-hash cache)
 *   - ./tariffPlanStore (active tariff rates)
 *   - ./solarProviderKey (provider key resolution)
 *
 * CHANGE NOTES:
 *   - Created for FEAT-SOL-001 S2 (pre-computed screening tiles).
 *   - Open Buildings integration placeholder: roof area estimated from suburb
 *     centroid buffer until Open Buildings footprints are integrated (D-08).
 *   - OQ1 pending: PMTiles vs vector tiles format decision.
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type express from 'express';
import { fetchPvgisTmy, type TmyDataset } from './pvgisAdapter';
import { PvgisCache } from './pvgisCache';
import { TARIFF_PLANS_REGISTRY } from './tariffPlanStore';
import { resolveSolarProviderKey } from './solarProviderKey';
import { safeErrorMessage } from '../../server/http/sendSafeError.ts';

export type ScreeningMetricType = 'roi' | 'capacity' | 'payback' | 'co2';

const VALID_METRICS: ReadonlySet<string> = new Set<ScreeningMetricType>(['roi', 'capacity', 'payback', 'co2']);

export interface SuburbSolarMetric {
  suburbId: string;
  suburbName: string;
  centroid: [number, number]; // [lng, lat]
  metric: ScreeningMetricType;
  value: number;
  unit: string;
  provenance: 'Verified' | 'Modelled' | 'Assumed' | 'Unavailable';
  sourceCitation: string;
  tileVersion: string;
}

export interface ScreeningTileProps {
  z: number;
  x: number;
  y: number;
  data: SuburbSolarMetric[];
}

export interface ScreeningMetricsSnapshot {
  metrics: SuburbSolarMetric[];
  tileVersion: string;
  generatedAt: string;
  suburbCount: number;
}

interface SuburbCentroidEntry {
  suburbId: string;
  suburbName: string;
  centroid: [number, number];
  estimatedRoofAreaM2: number; // placeholder until Open Buildings integration
  referenceStation: { lat: number; lon: number };
}

const CAPE_TOWN_SUBURB_CENTROIDS: readonly SuburbCentroidEntry[] = [
  { suburbId: 'cape_town_cbd', suburbName: 'Cape Town CBD', centroid: [18.4182, -33.9234], estimatedRoofAreaM2: 15000, referenceStation: { lat: -33.9249, lon: 18.4241 } },
  { suburbId: 'sea_point', suburbName: 'Sea Point', centroid: [18.3897, -33.9150], estimatedRoofAreaM2: 8000, referenceStation: { lat: -33.9249, lon: 18.4241 } },
  { suburbId: 'observatory', suburbName: 'Observatory', centroid: [18.4572, -33.9396], estimatedRoofAreaM2: 6000, referenceStation: { lat: -33.9249, lon: 18.4241 } },
  { suburbId: 'woodstock', suburbName: 'Woodstock', centroid: [18.4432, -33.9162], estimatedRoofAreaM2: 5500, referenceStation: { lat: -33.9249, lon: 18.4241 } },
  { suburbId: 'salt_river', suburbName: 'Salt River', centroid: [18.4556, -33.9281], estimatedRoofAreaM2: 7000, referenceStation: { lat: -33.9249, lon: 18.4241 } },
  { suburbId: 'claremont', suburbName: 'Claremont', centroid: [18.4619, -33.9819], estimatedRoofAreaM2: 12000, referenceStation: { lat: -33.9249, lon: 18.4241 } },
  { suburbId: 'wynberg', suburbName: 'Wynberg', centroid: [18.4595, -34.0129], estimatedRoofAreaM2: 9000, referenceStation: { lat: -33.9249, lon: 18.4241 } },
  { suburbId: 'stellenbosch', suburbName: 'Stellenbosch', centroid: [18.8602, -33.9361], estimatedRoofAreaM2: 11000, referenceStation: { lat: -34.0757, lon: 18.8433 } },
] as const;

const ACTIVE_TARIFF = TARIFF_PLANS_REGISTRY['coct-residential-home-user-2024-2025'];
const TILE_VERSION = '2026-11-12-v1';

export const DEFAULT_ROOF_PACKING_FACTOR = 0.7;
export const DEFAULT_PANEL_DENSITY_KW_PER_M2 = 0.21;
export const DEFAULT_PERFORMANCE_RATIO = 0.85;
export const DEFAULT_SHADING_FACTOR = 0.2;
const CAPEX_ZAR_PER_KWP = 15000;
const SA_GRID_EMISSION_FACTOR_KG_PER_KWH = 0.93;

export interface SuburbOpportunityScoreOptions {
  azimuthDegrees?: number;
  shadingFactor?: number;
  packingFactor?: number;
  panelDensityKwPerM2?: number;
  performanceRatio?: number;
}

const pvgisCache = new PvgisCache<TmyDataset>();
let cachedScreeningSnapshot: ScreeningMetricsSnapshot | null = null;

function resolveFixturesDir(): string | undefined {
  const cwdFixtures = resolve(process.cwd(), 'fixtures/pvgis');
  return existsSync(cwdFixtures) ? cwdFixtures : undefined;
}

/**
 * Orientation factor for Southern Hemisphere: cos(abs(azimuth - 0°)),
 * where optimal azimuth = 0° (North).
 */
function orientationFactor(azimuthDegrees: number): number {
  const normalized = ((azimuthDegrees % 360) + 360) % 360;
  const deviationFromNorth = Math.min(normalized, 360 - normalized);
  return Math.max(0, Math.cos((deviationFromNorth * Math.PI) / 180));
}

/**
 * Compute opportunity score for a suburb.
 * Capacity = roofAreaM2 × packingFactor × panelDensityKwPerM2
 * Annual yield = systemKwp × annualGhKwhM2 × orientationFactor × (1 - shadingFactor) × performanceRatio
 */
export function computeSuburbOpportunityScore(
  suburb: Pick<SuburbCentroidEntry, 'suburbId' | 'suburbName' | 'centroid' | 'estimatedRoofAreaM2'>,
  tmy: Pick<TmyDataset, 'annualGhKwhM2'>,
  options?: SuburbOpportunityScoreOptions
): SuburbSolarMetric[] {
  const roofAreaM2 = Math.max(0, suburb.estimatedRoofAreaM2);
  const annualGhKwhM2 = Math.max(0, tmy.annualGhKwhM2);
  const activeRateZarPerKwh = ACTIVE_TARIFF.flatEnergyRateZarPerKwh ?? 3.42;

  const packingFactor = Math.max(0, options?.packingFactor ?? DEFAULT_ROOF_PACKING_FACTOR);
  const panelDensityKwPerM2 = Math.max(0, options?.panelDensityKwPerM2 ?? DEFAULT_PANEL_DENSITY_KW_PER_M2);
  const performanceRatio = Math.max(0, options?.performanceRatio ?? DEFAULT_PERFORMANCE_RATIO);

  // Orientation factor using assumed default azimuth (North = 0°, optimal for Southern Hemisphere)
  const orientation = orientationFactor(options?.azimuthDegrees ?? 0);

  // Shading factor: 0 (no shade) to 1 (fully shaded)
  // Placeholder: 0.2 average shading until astronomy core shading mask is integrated
  const shadingFactor = Math.min(1, Math.max(0, options?.shadingFactor ?? DEFAULT_SHADING_FACTOR));

  const systemKwp = roofAreaM2 * packingFactor * panelDensityKwPerM2;
  const annualYieldKwh = systemKwp * annualGhKwhM2 * orientation * (1 - shadingFactor) * performanceRatio;
  const annualRoiZar = annualYieldKwh * activeRateZarPerKwh;
  const paybackYears = systemKwp > 0 && annualRoiZar > 0 ? (systemKwp * CAPEX_ZAR_PER_KWP) / annualRoiZar : 0;
  const co2OffsetT = (annualYieldKwh * SA_GRID_EMISSION_FACTOR_KG_PER_KWH) / 1000;

  return [
    {
      suburbId: suburb.suburbId,
      suburbName: suburb.suburbName,
      centroid: suburb.centroid,
      metric: 'roi',
      value: Math.round(annualRoiZar * 100) / 100,
      unit: 'ZAR/yr',
      provenance: 'Modelled',
      sourceCitation: 'PVGIS TMY v6 · CoCT Home User tariff · estimated suburb roof area',
      tileVersion: TILE_VERSION,
    },
    {
      suburbId: suburb.suburbId,
      suburbName: suburb.suburbName,
      centroid: suburb.centroid,
      metric: 'capacity',
      value: Math.round(systemKwp * 10) / 10,
      unit: 'kWp',
      provenance: 'Modelled',
      sourceCitation: 'PVGIS TMY v6 · CoCT Home User tariff · estimated suburb roof area',
      tileVersion: TILE_VERSION,
    },
    {
      suburbId: suburb.suburbId,
      suburbName: suburb.suburbName,
      centroid: suburb.centroid,
      metric: 'payback',
      value: Math.round(paybackYears * 10) / 10,
      unit: 'years',
      provenance: 'Modelled',
      sourceCitation: 'PVGIS TMY v6 · CoCT Home User tariff · estimated suburb roof area',
      tileVersion: TILE_VERSION,
    },
    {
      suburbId: suburb.suburbId,
      suburbName: suburb.suburbName,
      centroid: suburb.centroid,
      metric: 'co2',
      value: Math.round(co2OffsetT * 10) / 10,
      unit: 't/yr',
      provenance: 'Modelled',
      sourceCitation: 'PVGIS TMY v6 · SA grid emission factor 0.93 kg/kWh',
      tileVersion: TILE_VERSION,
    },
  ];
}

/**
 * Fetch PVGIS TMY for a suburb centroid with cache + golden fixture fallback.
 * When offlineOnly is true, uses checked-in Cape Town reference station fixtures
 * and makes zero live PVGIS network calls.
 */
async function fetchSuburbTmy(
  suburb: SuburbCentroidEntry,
  options: { offlineOnly: boolean }
): Promise<TmyDataset | null> {
  resolveSolarProviderKey(process.env);
  const fixturesDir = resolveFixturesDir();
  const [lon, lat] = suburb.centroid;

  try {
    return await fetchPvgisTmy({
      lat,
      lon,
      startyear: 2005,
      endyear: 2020,
      cache: pvgisCache,
      offlineOnly: options.offlineOnly,
      fixturesDir,
    });
  } catch {
    // Fall back to nearest Cape Town checked-in PVGIS TMY reference station fixture
    try {
      return await fetchPvgisTmy({
        lat: suburb.referenceStation.lat,
        lon: suburb.referenceStation.lon,
        startyear: 2005,
        endyear: 2020,
        cache: pvgisCache,
        offlineOnly: true,
        fixturesDir,
      });
    } catch {
      // PVGIS unavailable — return null; caller marks as Unavailable
      return null;
    }
  }
}

async function computeAllSuburbMetrics(options: { offlineOnly: boolean }): Promise<{
  metrics: SuburbSolarMetric[];
  pvgisCalls: number;
  pvgisCacheHits: number;
}> {
  const metrics: SuburbSolarMetric[] = [];
  let pvgisCalls = 0;
  let pvgisCacheHits = 0;

  for (const suburb of CAPE_TOWN_SUBURB_CENTROIDS) {
    const tmy = await fetchSuburbTmy(suburb, options);
    pvgisCalls++;

    if (tmy) {
      if (tmy.metadata.cached) {
        pvgisCacheHits++;
      }
      metrics.push(...computeSuburbOpportunityScore(suburb, tmy));
    } else {
      // PVGIS unavailable — emit Unavailable metrics
      const unavailableMetrics = (['roi', 'capacity', 'payback', 'co2'] as const).map(
        (metric) => ({
          suburbId: suburb.suburbId,
          suburbName: suburb.suburbName,
          centroid: suburb.centroid,
          metric,
          value: 0,
          unit: metric === 'co2' ? 't/yr' : metric === 'capacity' ? 'kWp' : metric === 'payback' ? 'years' : 'ZAR/yr',
          provenance: 'Unavailable',
          sourceCitation: 'PVGIS TMY unavailable — no modelled data',
          tileVersion: TILE_VERSION,
        }) as SuburbSolarMetric
      );
      metrics.push(...unavailableMetrics);
    }
  }

  return { metrics, pvgisCalls, pvgisCacheHits };
}

/**
 * Main batch entry point. Generates screening metrics for all Cape Town suburbs
 * and populates the in-memory cache until PMTiles serialization is complete.
 */
export async function generateScreeningTiles(options?: { offlineOnly?: boolean }): Promise<{
  suburbCount: number;
  tileCount: number;
  generationDurationMs: number;
  pvgisCacheHitRate: number;
  outputPath: string | null;
  storageMode: 'in-memory';
}> {
  const startTime = Date.now();
  const { metrics, pvgisCalls, pvgisCacheHits } = await computeAllSuburbMetrics({
    offlineOnly: options?.offlineOnly ?? false,
  });

  cachedScreeningSnapshot = {
    metrics,
    tileVersion: TILE_VERSION,
    generatedAt: new Date().toISOString(),
    suburbCount: CAPE_TOWN_SUBURB_CENTROIDS.length,
  };

  const generationDurationMs = Date.now() - startTime;
  const tileCount = metrics.length;
  const pvgisCacheHitRate = pvgisCalls > 0 ? (pvgisCacheHits / pvgisCalls) * 100 : 0;
  const storageMode = 'in-memory' as const;
  const outputPath: string | null = null;

  console.log('[screening-tiles] Generated', {
    suburbCount: CAPE_TOWN_SUBURB_CENTROIDS.length,
    tileCount,
    generationDurationMs,
    pvgisCacheHitRate,
    storageMode,
    outputPath,
  });

  return {
    suburbCount: CAPE_TOWN_SUBURB_CENTROIDS.length,
    tileCount,
    generationDurationMs,
    pvgisCacheHitRate,
    outputPath,
    storageMode,
  };
}

/**
 * Returns pre-computed screening metrics from the in-memory cache, computing
 * them once from offline PVGIS fixtures on first read (zero live PVGIS traffic).
 */
export async function getCachedScreeningMetrics(options?: {
  metric?: ScreeningMetricType;
}): Promise<ScreeningMetricsSnapshot> {
  if (!cachedScreeningSnapshot) {
    const { metrics } = await computeAllSuburbMetrics({ offlineOnly: true });
    cachedScreeningSnapshot = {
      metrics,
      tileVersion: TILE_VERSION,
      generatedAt: new Date().toISOString(),
      suburbCount: CAPE_TOWN_SUBURB_CENTROIDS.length,
    };
  }

  const filtered = options?.metric
    ? cachedScreeningSnapshot.metrics.filter((item) => item.metric === options.metric)
    : cachedScreeningSnapshot.metrics;

  return {
    metrics: filtered,
    tileVersion: cachedScreeningSnapshot.tileVersion,
    generatedAt: cachedScreeningSnapshot.generatedAt,
    suburbCount: cachedScreeningSnapshot.suburbCount,
  };
}

/**
 * Clears the in-memory screening metrics cache and shared PVGIS cache (useful in tests).
 */
export function clearScreeningMetricsCache(): void {
  cachedScreeningSnapshot = null;
  pvgisCache.clear();
}

/**
 * Get screening metrics for a specific suburb + metric combination from cache.
 */
export function getSuburbMetric(
  suburbId: string,
  metric: ScreeningMetricType
): SuburbSolarMetric | null {
  if (!cachedScreeningSnapshot || !suburbId) {
    return null;
  }
  const normalizedId = suburbId.trim().toLowerCase();
  return (
    cachedScreeningSnapshot.metrics.find(
      (item) => item.suburbId.trim().toLowerCase() === normalizedId && item.metric === metric
    ) ?? null
  );
}

/**
 * Express handler adapter for GET /api/solar/screening.
 */
export async function handleGetScreeningMetricsRequest(
  req: express.Request,
  res: express.Response
): Promise<void> {
  try {
    const rawMetric = req.query?.metric;
    let metricFilter: ScreeningMetricType | undefined;

    if (rawMetric !== undefined && rawMetric !== '') {
      const normalized = String(rawMetric).trim().toLowerCase();
      if (!VALID_METRICS.has(normalized)) {
        res.status(400).json({
          error: 'Invalid metric parameter. Expected one of: roi, capacity, payback, co2.',
          code: 'INVALID_METRIC',
        });
        return;
      }
      metricFilter = normalized as ScreeningMetricType;
    }

    const snapshot = await getCachedScreeningMetrics({ metric: metricFilter });
    res.status(200).json({
      status: 'ok',
      tileVersion: snapshot.tileVersion,
      generatedAt: snapshot.generatedAt,
      suburbCount: snapshot.suburbCount,
      metrics: snapshot.metrics,
    });
  } catch (err: unknown) {
    res.status(500).json({
      error: safeErrorMessage(err, { status: 500, message: 'Failed to load solar screening metrics' }),
      code: 'SOLAR_SCREENING_ERROR',
    });
  }
}
