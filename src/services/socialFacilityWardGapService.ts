/**
 * ============================================================
 * FILE: src/services/socialFacilityWardGapService.ts
 * PURPOSE:
 *   Aggregates live City of Cape Town Open Data Portal health facilities
 *   (ODP_SPLIT_2/13), schools (Community_Services/6), and suburb/ward
 *   polygons (ODP_SPLIT_5/6) with residential denominators from
 *   suburbStressService.ts to identify underserved wards for ECD centres
 *   and primary healthcare clinics.
 *
 * RESPONSIBILITIES:
 *   - Query live CoCT ODP health, schools, and suburbWards layers via
 *     fetchWithCoctFailover() with EPSG:4326 [lng, lat] output
 *   - Validate every spatial coordinate with isValidLngLat() and reject
 *     Null-Island [0, 0] via SpatialThresholdFailure
 *   - Enforce SMALL_SAMPLE_SUPPRESSION_THRESHOLD (n < 5) and
 *     INDUSTRIAL_QUARANTINE_SUBURBS from suburbStressService.ts
 *   - Fail closed (provenance: 'upstream-unavailable', rows: []) when any
 *     required live GIS feed is unreachable — zero fabricated ward counts
 *   - Provide deterministic pure aggregator buildWardGapRows() for unit tests
 *
 * ARCHITECTURE ROLE:
 *   Server-side spatial intelligence service consumed by
 *   src/server/routes/socialFacilityRoutes.ts and unit test suites.
 *
 * KEY ELEMENTS:
 *   - buildWardGapRows()
 *   - getSocialFacilityWardGapSnapshot()
 *   - resetWardGapCache()
 *   - WardGapRow, SocialFacilityWardGapSnapshot, WardGapTier
 *
 * DEPENDENCIES:
 *   - ../registry/gisEndpoints (COCT_ODP_LAYERS, fetchWithCoctFailover)
 *   - ./suburbStressService (getSuburbStressSnapshot, SMALL_SAMPLE_SUPPRESSION_THRESHOLD, INDUSTRIAL_QUARANTINE_SUBURBS, isIndustrialQuarantined)
 *   - ../utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ./ZoningEnvelopeMassingService (SpatialThresholdFailure)
 *
 * DATA FLOW:
 *   Input: optional query filters (search, facilityFocus, limit)
 *   Output: SocialFacilityWardGapSnapshot with live ward density metrics or
 *           explicit fail-closed upstream-unavailable provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial authoring for CapeWise ECD & Primary Clinic Siting Workbench.
 *
 * AI AGENT NOTES:
 *   - Never fabricate fallback ward counts, facility counts, or synthetic coordinates.
 *   - Always check ArcGIS JSON `error` payloads even on HTTP 200 responses.
 * ============================================================
 */

import {
  COCT_ODP_LAYERS,
  fetchWithCoctFailover,
} from '../registry/gisEndpoints.ts';
import {
  getSuburbStressSnapshot,
  SMALL_SAMPLE_SUPPRESSION_THRESHOLD,
  INDUSTRIAL_QUARANTINE_SUBURBS,
  isIndustrialQuarantined,
  type SuburbStressRow,
} from './suburbStressService.ts';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '../utils/coordinateGuards.ts';
import { SpatialThresholdFailure } from './ZoningEnvelopeMassingService.ts';

export type WardGapTier =
  | 'CRITICAL_GAP'
  | 'UNDERSERVED'
  | 'ADEQUATE'
  | 'SUPPRESSED'
  | 'QUARANTINED';

export type WardGapFocus = 'all' | 'ecd' | 'clinic';

export interface WardGapRawWard {
  wardId: string;
  wardName: string;
  suburbName: string;
  centroid: [number, number];
  residentialProperties: number;
  healthFacilityCount: number;
  schoolCount: number;
}

export interface WardGapRow {
  wardId: string;
  wardName: string;
  suburbName: string;
  centroid: [number, number];
  residentialProperties: number;
  healthFacilityCount: number;
  schoolCount: number;
  clinicsPer1000Homes: number | null;
  schoolsPer1000Homes: number | null;
  combinedDensityPer1000Homes: number | null;
  gapTier: WardGapTier;
  suppressed: boolean;
  suppressionReason: 'sample_below_5_suppressed' | null;
  industrialQuarantined: boolean;
  provenance: 'live-coct-odp' | 'upstream-unavailable';
}

export interface SocialFacilityWardGapQuery {
  search?: string;
  facilityFocus?: WardGapFocus;
  includeIndustrial?: boolean;
  includeSuppressed?: boolean;
  limit?: number;
}

export interface SocialFacilityWardGapSnapshot {
  rows: WardGapRow[];
  totalAvailable: number;
  returnedCount: number;
  underservedCount: number;
  suppressedCount: number;
  quarantinedCount: number;
  suppressionThreshold: number;
  provenance: 'live-coct-odp' | 'upstream-unavailable';
  unavailableReason: string | null;
  layers: {
    health: string;
    schools: string;
    suburbWards: string;
    residentialDenominator: string;
  };
  retrievedAt: string;
  statutoryDisclaimer: string;
}

const CACHE_TTL_MS = 15 * 60 * 1000;
let cachedWardGap: {
  allRows: WardGapRow[];
  expiresAtMs: number;
  retrievedAt: string;
} | null = null;

export const WARD_GAP_DISCLAIMER =
  'Indicative catchment density derived from City of Cape Town Open Data Portal health, schools, ward, and residential valuation feeds. Small samples (n < 5) are suppressed and industrial suburbs are quarantined. Does not constitute a formal municipal zoning certificate, City Health certificate, or fire-safety certificate.';

export function resetWardGapCache(): void {
  cachedWardGap = null;
}

/**
 * Normalizes raw ward/suburb counts into WardGapRow records while enforcing:
 * 1. WGS84 EPSG:4326 [lng, lat] validation & Null-Island [0, 0] rejection
 * 2. Small-sample suppression (n < 5) via SMALL_SAMPLE_SUPPRESSION_THRESHOLD
 * 3. Industrial suburb quarantine via INDUSTRIAL_QUARANTINE_SUBURBS
 */
export function buildWardGapRows(
  rawWards: WardGapRawWard[],
  facilityFocus: WardGapFocus = 'all',
): WardGapRow[] {
  const rows: WardGapRow[] = [];

  for (const raw of rawWards) {
    const [lng, lat] = raw.centroid;
    if (Math.abs(lng) < NULL_ISLAND_EPSILON_1E4 && Math.abs(lat) < NULL_ISLAND_EPSILON_1E4) {
      throw new SpatialThresholdFailure(
        `SpatialThresholdFailure: Ward "${raw.wardName}" has Null-Island [0,0] centroid.`,
      );
    }
    if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      continue;
    }

    const suburbUpper = raw.suburbName.trim().toUpperCase();
    const resCount =
      Number.isFinite(raw.residentialProperties) && raw.residentialProperties > 0
        ? Math.floor(raw.residentialProperties)
        : 0;
    const healthCount =
      Number.isFinite(raw.healthFacilityCount) && raw.healthFacilityCount > 0
        ? Math.floor(raw.healthFacilityCount)
        : 0;
    const schoolCount =
      Number.isFinite(raw.schoolCount) && raw.schoolCount > 0
        ? Math.floor(raw.schoolCount)
        : 0;

    const quarantined = isIndustrialQuarantined(suburbUpper) || INDUSTRIAL_QUARANTINE_SUBURBS.has(suburbUpper);
    const suppressed = resCount < SMALL_SAMPLE_SUPPRESSION_THRESHOLD;

    if (suppressed) {
      rows.push({
        wardId: raw.wardId,
        wardName: raw.wardName,
        suburbName: suburbUpper,
        centroid: [lng, lat],
        residentialProperties: resCount,
        healthFacilityCount: healthCount,
        schoolCount,
        clinicsPer1000Homes: null,
        schoolsPer1000Homes: null,
        combinedDensityPer1000Homes: null,
        gapTier: 'SUPPRESSED',
        suppressed: true,
        suppressionReason: 'sample_below_5_suppressed',
        industrialQuarantined: quarantined,
        provenance: 'live-coct-odp',
      });
      continue;
    }

    if (quarantined) {
      rows.push({
        wardId: raw.wardId,
        wardName: raw.wardName,
        suburbName: suburbUpper,
        centroid: [lng, lat],
        residentialProperties: resCount,
        healthFacilityCount: healthCount,
        schoolCount,
        clinicsPer1000Homes: null,
        schoolsPer1000Homes: null,
        combinedDensityPer1000Homes: null,
        gapTier: 'QUARANTINED',
        suppressed: false,
        suppressionReason: null,
        industrialQuarantined: true,
        provenance: 'live-coct-odp',
      });
      continue;
    }

    const clinicsPer1000 = Number(((healthCount / resCount) * 1000).toFixed(2));
    const schoolsPer1000 = Number(((schoolCount / resCount) * 1000).toFixed(2));
    const combinedPer1000 = Number((((healthCount + schoolCount) / resCount) * 1000).toFixed(2));

    const focusMetric =
      facilityFocus === 'clinic'
        ? clinicsPer1000
        : facilityFocus === 'ecd'
          ? schoolsPer1000
          : combinedPer1000;

    let gapTier: WardGapTier = 'ADEQUATE';
    if (facilityFocus === 'clinic') {
      if (healthCount === 0 && resCount >= 500) gapTier = 'CRITICAL_GAP';
      else if (focusMetric < 0.5) gapTier = 'UNDERSERVED';
    } else if (facilityFocus === 'ecd') {
      if (schoolCount === 0 && resCount >= 500) gapTier = 'CRITICAL_GAP';
      else if (focusMetric < 1.0) gapTier = 'UNDERSERVED';
    } else {
      if ((healthCount === 0 || schoolCount === 0) && resCount >= 500) gapTier = 'CRITICAL_GAP';
      else if (focusMetric < 1.5) gapTier = 'UNDERSERVED';
    }

    rows.push({
      wardId: raw.wardId,
      wardName: raw.wardName,
      suburbName: suburbUpper,
      centroid: [lng, lat],
      residentialProperties: resCount,
      healthFacilityCount: healthCount,
      schoolCount,
      clinicsPer1000Homes: clinicsPer1000,
      schoolsPer1000Homes: schoolsPer1000,
      combinedDensityPer1000Homes: combinedPer1000,
      gapTier,
      suppressed: false,
      suppressionReason: null,
      industrialQuarantined: false,
      provenance: 'live-coct-odp',
    });
  }

  return rows;
}

interface GeoJsonFeature {
  geometry?: { type?: string; coordinates?: unknown };
  properties?: Record<string, unknown>;
}

function extractPointCentroid(geometry: GeoJsonFeature['geometry']): [number, number] | null {
  if (!geometry || !geometry.coordinates) return null;
  if (geometry.type === 'Point' && Array.isArray(geometry.coordinates)) {
    const [lng, lat] = geometry.coordinates;
    if (typeof lng === 'number' && typeof lat === 'number' && isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      return [lng, lat];
    }
    return null;
  }

  // Approximate centroid for Polygon / MultiPolygon by averaging outer ring vertices
  const ring =
    geometry.type === 'Polygon' && Array.isArray(geometry.coordinates)
      ? (geometry.coordinates[0] as unknown)
      : geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)
        ? ((geometry.coordinates[0] as unknown[])?.[0] as unknown)
        : null;

  if (!Array.isArray(ring) || ring.length === 0) return null;
  let sumLng = 0;
  let sumLat = 0;
  let count = 0;
  for (const pt of ring) {
    if (Array.isArray(pt) && typeof pt[0] === 'number' && typeof pt[1] === 'number') {
      sumLng += pt[0];
      sumLat += pt[1];
      count += 1;
    }
  }
  if (count === 0) return null;
  const lng = Number((sumLng / count).toFixed(5));
  const lat = Number((sumLat / count).toFixed(5));
  return isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4) ? [lng, lat] : null;
}

async function fetchCoctGeoJsonFeatures(
  layerUrl: string,
  outFields: string,
  fetchImpl: typeof fetch,
  nowMs: number,
): Promise<{ ok: true; features: GeoJsonFeature[] } | { ok: false; reason: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7_000);
  try {
    const url =
      `${layerUrl}/query?where=1%3D1&outFields=${encodeURIComponent(outFields)}` +
      `&outSR=4326&f=geojson&resultRecordCount=1000`;
    const res = await fetchWithCoctFailover(url, { signal: controller.signal }, fetchImpl, nowMs);
    if (!res.ok) {
      return { ok: false, reason: `http_${res.status}` };
    }
    const json = (await res.json()) as {
      error?: { code?: number; message?: string };
      features?: GeoJsonFeature[];
    };
    if (json.error) {
      return { ok: false, reason: `arcgis_error_${json.error.code ?? 'unknown'}` };
    }
    return { ok: true, features: Array.isArray(json.features) ? json.features : [] };
  } catch (err) {
    const msg = err instanceof Error ? err.name : 'network_error';
    return { ok: false, reason: msg === 'AbortError' ? 'timeout' : 'network_error' };
  } finally {
    clearTimeout(timer);
  }
}

function haversineKm(a: [number, number], b: [number, number]): number {
  const R = 6371;
  const dLat = ((b[1] - a[1]) * Math.PI) / 180;
  const dLon = ((b[0] - a[0]) * Math.PI) / 180;
  const lat1 = (a[1] * Math.PI) / 180;
  const lat2 = (b[1] * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function applyQueryFilters(
  allRows: WardGapRow[],
  options: SocialFacilityWardGapQuery,
): WardGapRow[] {
  const search = options.search?.trim().toUpperCase() ?? '';
  const includeIndustrial = options.includeIndustrial ?? false;
  const includeSuppressed = options.includeSuppressed ?? false;
  const limit = options.limit && options.limit > 0 ? Math.min(200, Math.floor(options.limit)) : 60;

  let filtered = allRows.filter((row) => {
    if (!includeIndustrial && row.industrialQuarantined) return false;
    if (!includeSuppressed && row.suppressed) return false;
    if (search) {
      return (
        row.wardName.toUpperCase().includes(search) ||
        row.suburbName.toUpperCase().includes(search) ||
        row.wardId.toUpperCase().includes(search)
      );
    }
    return true;
  });

  // Sort most underserved first (CRITICAL_GAP -> UNDERSERVED -> ADEQUATE -> QUARANTINED -> SUPPRESSED)
  const tierRank: Record<WardGapTier, number> = {
    CRITICAL_GAP: 0,
    UNDERSERVED: 1,
    ADEQUATE: 2,
    QUARANTINED: 3,
    SUPPRESSED: 4,
  };
  filtered = [...filtered].sort((a, b) => {
    const rankDiff = tierRank[a.gapTier] - tierRank[b.gapTier];
    if (rankDiff !== 0) return rankDiff;
    return b.residentialProperties - a.residentialProperties;
  });

  return filtered.slice(0, limit);
}

/**
 * Fetches live CoCT health, schools, suburbWards, and residential property
 * denominators and computes ward-level social-facility gap ratios.
 * Fails closed with `provenance: 'upstream-unavailable'` and empty rows on any outage.
 */
export async function getSocialFacilityWardGapSnapshot(
  options: SocialFacilityWardGapQuery = {},
  deps: { fetchImpl?: typeof fetch; nowMs?: number } = {},
): Promise<SocialFacilityWardGapSnapshot> {
  const nowMs = deps.nowMs ?? Date.now();
  const retrievedAt = new Date(nowMs).toISOString();
  const facilityFocus: WardGapFocus = options.facilityFocus ?? 'all';

  const layerMetadata = {
    health: 'CoCT ODP_SPLIT_2/13 (Health Facilities)',
    schools: 'CoCT Community_Services/6 (Schools)',
    suburbWards: 'CoCT ODP_SPLIT_5/6 (Suburb & Ward Boundaries)',
    residentialDenominator: 'CoCT GV2022/GV2025 Suburb Residential Counts',
  };

  const buildUnavailable = (reason: string): SocialFacilityWardGapSnapshot => ({
    rows: [],
    totalAvailable: 0,
    returnedCount: 0,
    underservedCount: 0,
    suppressedCount: 0,
    quarantinedCount: 0,
    suppressionThreshold: SMALL_SAMPLE_SUPPRESSION_THRESHOLD,
    provenance: 'upstream-unavailable',
    unavailableReason: reason,
    layers: layerMetadata,
    retrievedAt,
    statutoryDisclaimer: WARD_GAP_DISCLAIMER,
  });

  if (!deps.fetchImpl && cachedWardGap && cachedWardGap.expiresAtMs > nowMs && facilityFocus === 'all') {
    const allRows = cachedWardGap.allRows;
    const filtered = applyQueryFilters(allRows, options);
    return {
      rows: filtered,
      totalAvailable: allRows.length,
      returnedCount: filtered.length,
      underservedCount: allRows.filter((r) => r.gapTier === 'CRITICAL_GAP' || r.gapTier === 'UNDERSERVED').length,
      suppressedCount: allRows.filter((r) => r.suppressed).length,
      quarantinedCount: allRows.filter((r) => r.industrialQuarantined).length,
      suppressionThreshold: SMALL_SAMPLE_SUPPRESSION_THRESHOLD,
      provenance: 'live-coct-odp',
      unavailableReason: null,
      layers: layerMetadata,
      retrievedAt: cachedWardGap.retrievedAt,
      statutoryDisclaimer: WARD_GAP_DISCLAIMER,
    };
  }

  const fetchImpl = deps.fetchImpl ?? fetch;

  const [healthRes, schoolsRes, wardsRes, stressSnapshot] = await Promise.all([
    fetchCoctGeoJsonFeatures(COCT_ODP_LAYERS.health.url, '*', fetchImpl, nowMs),
    fetchCoctGeoJsonFeatures(COCT_ODP_LAYERS.schools.url, '*', fetchImpl, nowMs),
    fetchCoctGeoJsonFeatures(COCT_ODP_LAYERS.suburbWards.url, '*', fetchImpl, nowMs),
    getSuburbStressSnapshot(
      { minSample: 1, includeIndustrial: true, includeSuppressed: true, limit: 1000 },
      { fetchImpl, nowMs },
    ),
  ]);

  if (healthRes.ok === false) {
    return buildUnavailable(`health_layer_${healthRes.reason}`);
  }
  if (schoolsRes.ok === false) {
    return buildUnavailable(`schools_layer_${schoolsRes.reason}`);
  }
  if (wardsRes.ok === false) {
    return buildUnavailable(`wards_layer_${wardsRes.reason}`);
  }
  if (stressSnapshot.provenance !== 'live-arcgis-valuation-roll') {
    return buildUnavailable(`suburb_stress_${stressSnapshot.unavailableReason ?? 'unavailable'}`);
  }

  const stressBySuburb = new Map<string, SuburbStressRow>();
  for (const row of stressSnapshot.rows) {
    stressBySuburb.set(row.suburb.trim().toUpperCase(), row);
  }

  const healthPoints: [number, number][] = [];
  for (const f of healthRes.features) {
    const pt = extractPointCentroid(f.geometry);
    if (pt) healthPoints.push(pt);
  }

  const schoolPoints: [number, number][] = [];
  for (const f of schoolsRes.features) {
    const pt = extractPointCentroid(f.geometry);
    if (pt) schoolPoints.push(pt);
  }

  // Extract valid ward/suburb anchors
  const rawWards: WardGapRawWard[] = [];
  for (let i = 0; i < wardsRes.features.length; i += 1) {
    const f = wardsRes.features[i];
    const centroid = extractPointCentroid(f.geometry);
    if (!centroid) continue;
    const p = f.properties ?? {};
    const suburbName = String(
      p.OFC_SBRB_NAME ?? p.OFFICIAL_SUBURB ?? p.SUBURB_NAME ?? p.WARD_NAME ?? `Ward ${i + 1}`,
    ).trim();
    const wardId = String(p.WARD_NO ?? p.WARD_ID ?? p.OBJECTID ?? `W-${i + 1}`).trim();
    const wardName = p.WARD_NO
      ? `Ward ${String(p.WARD_NO).trim()} — ${suburbName}`
      : String(p.WARD_NAME ?? suburbName).trim();

    const stressMatch = stressBySuburb.get(suburbName.toUpperCase());
    const residentialProperties = stressMatch ? stressMatch.propertyCount : 0;

    rawWards.push({
      wardId,
      wardName,
      suburbName,
      centroid,
      residentialProperties,
      healthFacilityCount: 0,
      schoolCount: 0,
    });
  }

  if (rawWards.length === 0) {
    return buildUnavailable('empty_wards_upstream');
  }

  // Assign each health & school point to its nearest ward centroid (within 10 km)
  const assignPointsToNearestWard = (
    points: [number, number][],
    field: 'healthFacilityCount' | 'schoolCount',
  ) => {
    for (const pt of points) {
      let bestIdx = -1;
      let bestKm = 10;
      for (let i = 0; i < rawWards.length; i += 1) {
        const d = haversineKm(pt, rawWards[i].centroid);
        if (d < bestKm) {
          bestKm = d;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        rawWards[bestIdx][field] += 1;
      }
    }
  };

  assignPointsToNearestWard(healthPoints, 'healthFacilityCount');
  assignPointsToNearestWard(schoolPoints, 'schoolCount');

  const allRows = buildWardGapRows(rawWards, facilityFocus);

  if (!deps.fetchImpl && facilityFocus === 'all') {
    cachedWardGap = {
      allRows,
      expiresAtMs: nowMs + CACHE_TTL_MS,
      retrievedAt,
    };
  }

  const filtered = applyQueryFilters(allRows, options);
  return {
    rows: filtered,
    totalAvailable: allRows.length,
    returnedCount: filtered.length,
    underservedCount: allRows.filter((r) => r.gapTier === 'CRITICAL_GAP' || r.gapTier === 'UNDERSERVED').length,
    suppressedCount: allRows.filter((r) => r.suppressed).length,
    quarantinedCount: allRows.filter((r) => r.industrialQuarantined).length,
    suppressionThreshold: SMALL_SAMPLE_SUPPRESSION_THRESHOLD,
    provenance: 'live-coct-odp',
    unavailableReason: null,
    layers: layerMetadata,
    retrievedAt,
    statutoryDisclaimer: WARD_GAP_DISCLAIMER,
  };
}
