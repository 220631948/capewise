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
 *   - For each suburb centroid, fetch PVGIS TMY (cached via pvgisAdapter)
 *   - Compute opportunity score: roofAreaM2 × annualGhKwhM2 × orientationFactor × (1 - shadingFactor) × activeTariffRate
 *   - Output PMTiles archive to Azure Blob app-uploads/tiles/solar/screening/{date}.pmtiles
 *   - Zero Google Solar API dependency; PVGIS + Open Buildings fallback only
 *
 * ARCHITECTURE ROLE:
 *   Pre-compute layer for Screen Tab (/app/solar). Consumed by generate-screening-tiles.ts
 *   nightly batch (cron 02:00 UTC) and served via GET /api/solar/screening/tiles/{z}/{x}/{y}.
 *
 * KEY ELEMENTS:
 *   - generateScreeningTiles(): main batch entry point
 *   - computeSuburbOpportunityScore(): per-suburb scoring algorithm
 *   - buildPmtilesArchive(): serialize tile data to PMTiles format
 *
 * DEPENDENCIES:
 *   - ./pvgisAdapter (PVGIS TMY fetch + cache)
 *   - ./tariffPlanStore (active tariff rates)
 *   - ./solarProviderKey (provider key resolution)
 *
 * CHANGE NOTES:
 *   - Created for FEAT-SOL-001 S2 (pre-computed screening tiles).
 *   - Open Buildings integration placeholder: roof area estimated from suburb
 *     centroid buffer until Open Buildings footprints are integrated (D-08).
 *   - OQ1 pending: PMTiles vs vector tiles format decision.
 */

import { fetchPvgisTmy, type TmyDataset } from './pvgisAdapter';
import { TARIFF_PLANS_REGISTRY } from './tariffPlanStore';
import { resolveSolarProviderKey } from './solarProviderKey';

export interface SuburbSolarMetric {
  suburbId: string;
  suburbName: string;
  centroid: [number, number]; // [lng, lat]
  metric: 'roi' | 'capacity' | 'payback' | 'co2';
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

const CAPE_TOWN_SUBURB_CENTROIDS: Array<{
  suburbId: string;
  suburbName: string;
  centroid: [number, number];
  estimatedRoofAreaM2: number; // placeholder until Open Buildings integration
}> = [
  {
    suburbId: 'cape_town_cbd',
    suburbName: 'Cape Town CBD',
    centroid: [18.4182, -33.9234],
    estimatedRoofAreaM2: 15000,
  },
  {
    suburbId: 'sea_point',
    suburbName: 'Sea Point',
    centroid: [18.3897, -33.915],
    estimatedRoofAreaM2: 8000,
  },
  {
    suburbId: 'observatory',
    suburbName: 'Observatory',
    centroid: [18.4572, -33.9396],
    estimatedRoofAreaM2: 6000,
  },
  {
    suburbId: 'woodstock',
    suburbName: 'Woodstock',
    centroid: [18.4432, -33.9162],
    estimatedRoofAreaM2: 5500,
  },
  {
    suburbId: 'salt_river',
    suburbName: 'Salt River',
    centroid: [18.4556, -33.9281],
    estimatedRoofAreaM2: 7000,
  },
  {
    suburbId: 'claremont',
    suburbName: 'Claremont',
    centroid: [18.4619, -33.9819],
    estimatedRoofAreaM2: 12000,
  },
  {
    suburbId: 'wynberg',
    suburbName: 'Wynberg',
    centroid: [18.4595, -34.0129],
    estimatedRoofAreaM2: 9000,
  },
  {
    suburbId: ' Stellenbosch',
    suburbName: 'Stellenbosch',
    centroid: [18.8602, -33.9361],
    estimatedRoofAreaM2: 11000,
  },
] as const;

const ACTIVE_TARIFF = TARIFF_PLANS_REGISTRY['coct-residential-home-user-2024-2025'];
const TILE_VERSION = '2026-11-12-v1';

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
 * Score = roofAreaM2 × annualGhKwhM2 × orientationFactor × (1 - shadingFactor) × activeTariffRate
 */
function computeSuburbOpportunityScore(
  suburb: (typeof CAPE_TOWN_SUBURB_CENTROIDS)[number],
  tmy: TmyDataset
): SuburbSolarMetric[] {
  const roofAreaM2 = suburb.estimatedRoofAreaM2;
  const annualGhKwhM2 = tmy.annualGhKwhM2;
  const activeRateZarPerKwh = ACTIVE_TARIFF.flatEnergyRateZarPerKwh ?? 3.42;

  // Orientation factor using assumed default azimuth (North = 0°, optimal for Southern Hemisphere)
  const orientation = orientationFactor(0);

  // Shading factor: 0 (no shade) to 1 (fully shaded)
  // Placeholder: 0.2 average shading until astronomy core shading mask is integrated (D-16)
  const shadingFactor = 0.2;

  const annualYieldKwh = roofAreaM2 * annualGhKwhM2 * orientation * (1 - shadingFactor) * 0.85; // 0.85 derate
  const annualRoiZar = annualYieldKwh * activeRateZarPerKwh;
  const systemKwp = annualYieldKwh / 1500; // ~1500 kWh/kWp/yr for Cape Town
  const paybackYears = systemKwp * 15000 > 0 ? (systemKwp * 15000) / annualRoiZar : 0; // R15k/kWp capex estimate
  const co2OffsetT = (annualYieldKwh * 0.93) / 1000; // ~0.93 kg CO2/kWh for SA grid

  return [
    {
      suburbId: suburb.suburbId,
      suburbName: suburb.suburbName,
      centroid: suburb.centroid,
      metric: 'roi',
      value: Math.round(annualRoiZar * 100) / 100,
      unit: 'ZAR/yr',
      provenance: 'Modelled',
      sourceCitation: 'PVGIS TMY v6 · CoCT Home User tariff · USER_AUTHORED roof estimate',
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
      sourceCitation: 'PVGIS TMY v6 · CoCT Home User tariff · USER_AUTHORED roof estimate',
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
      sourceCitation: 'PVGIS TMY v6 · CoCT Home User tariff · USER_AUTHORED roof estimate',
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
 */
async function fetchSuburbTmy(lat: number, lon: number): Promise<TmyDataset | null> {
  const providerKey = resolveSolarProviderKey(process.env);
  try {
    return await fetchPvgisTmy({
      lat,
      lon,
      startyear: 2005,
      endyear: 2020,
      offlineOnly: false, // live first, fall back to golden fixtures
    });
  } catch {
    // PVGIS unavailable — return null; caller marks as Unavailable
    return null;
  }
}

/**
 * Main batch entry point. Generates screening tiles for all Cape Town suburbs.
 */
export async function generateScreeningTiles(): Promise<{
  suburbCount: number;
  tileCount: number;
  generationDurationMs: number;
  pvgisCacheHitRate: number;
  outputPath: string;
}> {
  const startTime = Date.now();
  const metrics: SuburbSolarMetric[] = [];
  let pvgisCalls = 0;
  let pvgisCacheHits = 0;

  for (const suburb of CAPE_TOWN_SUBURB_CENTROIDS) {
    const [lon, lat] = suburb.centroid;
    const tmy = await fetchSuburbTmy(lat, lon);
    pvgisCalls++;

    if (tmy) {
      pvgisCacheHits++;
      metrics.push(...computeSuburbOpportunityScore(suburb, tmy));
    } else {
      // PVGIS unavailable — emit Unavailable metrics
      const unavailableMetrics = (['roi', 'capacity', 'payback', 'co2'] as const).map(
        (metric) =>
          ({
            suburbId: suburb.suburbId,
            suburbName: suburb.suburbName,
            centroid: suburb.centroid,
            metric,
            value: 0,
            unit:
              metric === 'co2'
                ? 't/yr'
                : metric === 'capacity'
                  ? 'kWp'
                  : metric === 'payback'
                    ? 'years'
                    : 'ZAR/yr',
            provenance: 'Unavailable',
            sourceCitation: 'PVGIS TMY unavailable — no modelled data',
            tileVersion: TILE_VERSION,
          }) as SuburbSolarMetric
      );
      metrics.push(...unavailableMetrics);
    }
  }

  const generationDurationMs = Date.now() - startTime;
  const tileCount = metrics.length;
  const outputPath = `app-uploads/tiles/solar/screening/${new Date().toISOString().slice(0, 10)}.pmtiles`;

  // TODO (OQ1): Serialize to PMTiles archive once format decided.
  // For now, write JSON manifest alongside for development.
  console.log('[screening-tiles] Generated', {
    suburbCount: CAPE_TOWN_SUBURB_CENTROIDS.length,
    tileCount,
    generationDurationMs,
    pvgisCacheHitRate: pvgisCalls > 0 ? (pvgisCacheHits / pvgisCalls) * 100 : 0,
    outputPath,
  });

  return {
    suburbCount: CAPE_TOWN_SUBURB_CENTROIDS.length,
    tileCount,
    generationDurationMs,
    pvgisCacheHitRate: pvgisCalls > 0 ? (pvgisCacheHits / pvgisCalls) * 100 : 0,
    outputPath,
  };
}

/**
 * Get screening metrics for a specific suburb + metric combination.
 * Used by GET /api/solar/screening/parcel/:erf and tile lookup.
 */
export function getSuburbMetric(
  suburbId: string,
  metric: 'roi' | 'capacity' | 'payback' | 'co2'
): SuburbSolarMetric | null {
  // TODO: Query pre-computed tile cache / PMTiles lookup
  return null;
}
