/**
 * ============================================================
 * FILE: src/services/planning/socialFacilityWardGapService.ts
 * PURPOSE:
 *   Computes underserved-ward and suburb social-infrastructure gap metrics
 *   across Cape Town by combining live CoCT ODP layers (`COCT_ODP_LAYERS.health`,
 *   `COCT_ODP_LAYERS.schools`, `COCT_ODP_LAYERS.suburbWards`) with residential
 *   property denominators from `suburbStressService.ts`.
 *
 * RESPONSIBILITIES:
 *   - Enforce WGS84 EPSG:4326 [lng, lat] validation via isValidLngLat and
 *     reject Null-Island [0, 0] via SpatialThresholdFailure
 *   - Enforce small-sample suppression (n < 5) and industrial suburb quarantine
 *     (INDUSTRIAL_QUARANTINE_SUBURBS) from suburbStressService.ts
 *   - Query live CoCT health, schools, and ward layers through /api/proxy (or
 *     injected fetchImpl in tests) and fail closed with explicit
 *     'upstream-unavailable' provenance and zero fabricated fallback metrics
 *   - Compute clinic and school/ECD density per 1,000 residential properties and
 *     classify underserved wards for primary clinic and ECD siting
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by SocialFacilitySitingStudio in PlanningPage.tsx
 *   and unit tests.
 *
 * KEY ELEMENTS:
 *   - fetchSocialFacilityWardGapSnapshot()
 *   - computeWardGapRows()
 *   - assertValidWgs84Coordinate()
 *   - WardGapRow, WardGapSnapshot, WardFacilityPoint
 *
 * DEPENDENCIES:
 *   - ../../registry/gisEndpoints (COCT_ODP_LAYERS)
 *   - ../suburbStressService (SMALL_SAMPLE_SUPPRESSION_THRESHOLD, isIndustrialQuarantined, SuburbStressRow)
 *   - ../ZoningEnvelopeMassingService (SpatialThresholdFailure)
 *   - ../../utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial authoring for underserved-ward gap map in PlanningPage.
 *
 * AI AGENT NOTES:
 *   - Never invent fallback ward counts or clinic densities when ArcGIS or
 *     suburbStressService is unavailable — always fail closed.
 * ============================================================
 */

import { COCT_ODP_LAYERS } from '../../registry/gisEndpoints';
import {
  SMALL_SAMPLE_SUPPRESSION_THRESHOLD,
  isIndustrialQuarantined,
  type SuburbStressRow,
  type SuburbStressSnapshot,
} from '../suburbStressService';
import { SpatialThresholdFailure } from '../ZoningEnvelopeMassingService';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards';

export type WardGapTier =
  | 'CRITICAL_GAP'
  | 'UNDERSERVED'
  | 'MODERATE'
  | 'WELL_SERVED'
  | 'SUPPRESSED'
  | 'QUARANTINED';

export interface WardFacilityPoint {
  id: string;
  kind: 'health' | 'school';
  name: string;
  suburbOrWard: string | null;
  coordinates: [number, number];
}

export interface WardBoundarySummary {
  wardCode: string;
  suburbName: string;
  centroid: [number, number];
}

export interface WardGapRow {
  id: string;
  wardCode: string;
  suburb: string;
  centroid: [number, number] | null;
  residentialPropertyCount: number;
  clinicCount: number;
  schoolCount: number;
  clinicsPer1000Res: number | null;
  schoolsPer1000Res: number | null;
  gapTier: WardGapTier;
  suppressed: boolean;
  suppressionReason: 'sample_below_5_suppressed' | null;
  industrialQuarantined: boolean;
}

export interface WardGapLayerStatus {
  health: 'available' | 'unavailable';
  schools: 'available' | 'unavailable';
  suburbWards: 'available' | 'unavailable';
  residentialDenominators: 'available' | 'unavailable';
}

export interface WardGapSnapshot {
  provenance: 'live-coct-odp' | 'upstream-unavailable';
  unavailableReason: string | null;
  retrievedAt: string;
  layerStatus: WardGapLayerStatus;
  rows: WardGapRow[];
  facilities: WardFacilityPoint[];
  suppressedCount: number;
  quarantinedCount: number;
  underservedCount: number;
  attribution: string;
}

interface ArcGisGeoJsonResponse {
  error?: { code?: number; message?: string };
  features?: Array<{
    id?: string | number;
    geometry?: { type?: string; coordinates?: unknown } | null;
    properties?: Record<string, unknown> | null;
  }>;
}

/**
 * Enforces EPSG:4326 [lng, lat] and rejects Null-Island [0, 0] with SpatialThresholdFailure.
 */
export function assertValidWgs84Coordinate(coords: [number, number]): [number, number] {
  const [lng, lat] = coords;
  if (
    typeof lng !== 'number' ||
    typeof lat !== 'number' ||
    !Number.isFinite(lng) ||
    !Number.isFinite(lat) ||
    (Math.abs(lng) < NULL_ISLAND_EPSILON_1E4 && Math.abs(lat) < NULL_ISLAND_EPSILON_1E4)
  ) {
    throw new SpatialThresholdFailure(
      'SpatialThresholdFailure: Invalid or origin [0,0] coordinate rejected for social facility ward gap calculation.',
    );
  }
  if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
    throw new SpatialThresholdFailure(
      `SpatialThresholdFailure: Coordinate [${lng}, ${lat}] falls outside valid WGS84 EPSG:4326 bounds.`,
    );
  }
  return [lng, lat];
}

function haversineMeters(a: [number, number], b: [number, number]): number {
  const R = 6_371_000;
  const dLat = ((b[1] - a[1]) * Math.PI) / 180;
  const dLon = ((b[0] - a[0]) * Math.PI) / 180;
  const lat1 = (a[1] * Math.PI) / 180;
  const lat2 = (b[1] * Math.PI) / 180;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function extractGeometryCentroid(geometry: { type?: string; coordinates?: unknown } | null | undefined): [number, number] | null {
  if (!geometry || !geometry.type || !geometry.coordinates) return null;

  if (geometry.type === 'Point' && Array.isArray(geometry.coordinates)) {
    const [lng, lat] = geometry.coordinates;
    if (typeof lng === 'number' && typeof lat === 'number' && isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      return [lng, lat];
    }
    return null;
  }

  let ring: unknown = null;
  if (geometry.type === 'Polygon' && Array.isArray(geometry.coordinates)) {
    ring = geometry.coordinates[0];
  } else if (
    geometry.type === 'MultiPolygon' &&
    Array.isArray(geometry.coordinates) &&
    Array.isArray(geometry.coordinates[0])
  ) {
    ring = (geometry.coordinates[0] as unknown[])[0];
  }

  if (!Array.isArray(ring) || ring.length === 0) return null;
  let sumLng = 0;
  let sumLat = 0;
  let count = 0;
  for (const pt of ring) {
    if (Array.isArray(pt) && typeof pt[0] === 'number' && typeof pt[1] === 'number') {
      if (isValidLngLat(pt[0], pt[1], NULL_ISLAND_EPSILON_1E4)) {
        sumLng += pt[0];
        sumLat += pt[1];
        count += 1;
      }
    }
  }
  if (count === 0) return null;
  const centroid: [number, number] = [sumLng / count, sumLat / count];
  return isValidLngLat(centroid[0], centroid[1], NULL_ISLAND_EPSILON_1E4) ? centroid : null;
}

function normalizeName(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase();
}

function pickFirstString(props: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const val = props[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return null;
}

/**
 * Pure aggregation engine combining ward boundaries, live health/school facility points,
 * and residential property counts from suburbStressService with strict n < 5 suppression
 * and industrial suburb quarantine.
 */
export function computeWardGapRows(options: {
  wards: WardBoundarySummary[];
  facilities: WardFacilityPoint[];
  stressRows: Pick<SuburbStressRow, 'suburb' | 'propertyCount'>[];
}): {
  rows: WardGapRow[];
  suppressedCount: number;
  quarantinedCount: number;
  underservedCount: number;
} {
  const stressBySuburb = new Map<string, number>();
  for (const row of options.stressRows) {
    const key = normalizeName(row.suburb);
    if (!key) continue;
    const count = Number.isFinite(row.propertyCount) && row.propertyCount > 0
      ? Math.floor(row.propertyCount)
      : 0;
    stressBySuburb.set(key, (stressBySuburb.get(key) ?? 0) + count);
  }

  // Validate all ward centroids and facility points strictly
  const validWards = options.wards.filter((w) =>
    isValidLngLat(w.centroid[0], w.centroid[1], NULL_ISLAND_EPSILON_1E4),
  );
  const validFacilities = options.facilities.filter((f) =>
    isValidLngLat(f.coordinates[0], f.coordinates[1], NULL_ISLAND_EPSILON_1E4),
  );

  // Build lookup buckets keyed by ward/suburb
  const buckets = new Map<
    string,
    {
      wardCode: string;
      suburb: string;
      centroid: [number, number] | null;
      residentialPropertyCount: number;
      clinicCount: number;
      schoolCount: number;
    }
  >();

  for (const w of validWards) {
    const suburbKey = normalizeName(w.suburbName || w.wardCode);
    if (!suburbKey) continue;
    const id = `${w.wardCode || 'WARD'}:${suburbKey}`;
    if (!buckets.has(id)) {
      buckets.set(id, {
        wardCode: w.wardCode || 'Unassigned',
        suburb: suburbKey,
        centroid: w.centroid,
        residentialPropertyCount: stressBySuburb.get(suburbKey) ?? 0,
        clinicCount: 0,
        schoolCount: 0,
      });
    }
  }

  // Include stress suburbs that were not directly named on a ward polygon so denominators are preserved
  for (const [suburbKey, resCount] of stressBySuburb.entries()) {
    const existing = Array.from(buckets.values()).find((b) => b.suburb === suburbKey);
    if (!existing) {
      buckets.set(`SUBURB:${suburbKey}`, {
        wardCode: 'Suburb Catchment',
        suburb: suburbKey,
        centroid: null,
        residentialPropertyCount: resCount,
        clinicCount: 0,
        schoolCount: 0,
      });
    }
  }

  const bucketList = Array.from(buckets.values());
  const bucketsWithCentroids = bucketList.filter(
    (b): b is typeof b & { centroid: [number, number] } => b.centroid !== null,
  );

  // Attribute each facility point to matching suburb/ward name first, or nearest ward centroid (<= 5 km)
  for (const facility of validFacilities) {
    const facSuburb = normalizeName(facility.suburbOrWard);
    let target = facSuburb
      ? bucketList.find((b) => b.suburb === facSuburb || normalizeName(b.wardCode) === facSuburb)
      : undefined;

    if (!target && bucketsWithCentroids.length > 0) {
      let bestDist = Infinity;
      for (const candidate of bucketsWithCentroids) {
        const dist = haversineMeters(facility.coordinates, candidate.centroid);
        if (dist < bestDist) {
          bestDist = dist;
          target = candidate;
        }
      }
      if (bestDist > 5_000) {
        target = undefined;
      }
    }

    if (target) {
      if (facility.kind === 'health') {
        target.clinicCount += 1;
      } else {
        target.schoolCount += 1;
      }
    }
  }

  let suppressedCount = 0;
  let quarantinedCount = 0;
  let underservedCount = 0;

  const rows: WardGapRow[] = [];
  for (const [id, bucket] of buckets.entries()) {
    const industrialQuarantined = isIndustrialQuarantined(bucket.suburb);
    const suppressed = bucket.residentialPropertyCount < SMALL_SAMPLE_SUPPRESSION_THRESHOLD;

    if (industrialQuarantined) {
      quarantinedCount += 1;
      rows.push({
        id,
        wardCode: bucket.wardCode,
        suburb: bucket.suburb,
        centroid: bucket.centroid,
        residentialPropertyCount: bucket.residentialPropertyCount,
        clinicCount: bucket.clinicCount,
        schoolCount: bucket.schoolCount,
        clinicsPer1000Res: null,
        schoolsPer1000Res: null,
        gapTier: 'QUARANTINED',
        suppressed,
        suppressionReason: suppressed ? 'sample_below_5_suppressed' : null,
        industrialQuarantined: true,
      });
      continue;
    }

    if (suppressed) {
      suppressedCount += 1;
      rows.push({
        id,
        wardCode: bucket.wardCode,
        suburb: bucket.suburb,
        centroid: bucket.centroid,
        residentialPropertyCount: bucket.residentialPropertyCount,
        clinicCount: bucket.clinicCount,
        schoolCount: bucket.schoolCount,
        clinicsPer1000Res: null,
        schoolsPer1000Res: null,
        gapTier: 'SUPPRESSED',
        suppressed: true,
        suppressionReason: 'sample_below_5_suppressed',
        industrialQuarantined: false,
      });
      continue;
    }

    const clinicsPer1000Res = Number(
      ((bucket.clinicCount / bucket.residentialPropertyCount) * 1000).toFixed(2),
    );
    const schoolsPer1000Res = Number(
      ((bucket.schoolCount / bucket.residentialPropertyCount) * 1000).toFixed(2),
    );

    let gapTier: WardGapTier = 'WELL_SERVED';
    if (bucket.clinicCount === 0 && bucket.residentialPropertyCount >= 500) {
      gapTier = 'CRITICAL_GAP';
      underservedCount += 1;
    } else if (clinicsPer1000Res < 0.25 || (bucket.clinicCount === 0 && bucket.schoolCount === 0)) {
      gapTier = 'UNDERSERVED';
      underservedCount += 1;
    } else if (clinicsPer1000Res < 0.6) {
      gapTier = 'MODERATE';
    }

    rows.push({
      id,
      wardCode: bucket.wardCode,
      suburb: bucket.suburb,
      centroid: bucket.centroid,
      residentialPropertyCount: bucket.residentialPropertyCount,
      clinicCount: bucket.clinicCount,
      schoolCount: bucket.schoolCount,
      clinicsPer1000Res,
      schoolsPer1000Res,
      gapTier,
      suppressed: false,
      suppressionReason: null,
      industrialQuarantined: false,
    });
  }

  const tierPriority: Record<WardGapTier, number> = {
    CRITICAL_GAP: 0,
    UNDERSERVED: 1,
    MODERATE: 2,
    WELL_SERVED: 3,
    SUPPRESSED: 4,
    QUARANTINED: 5,
  };

  rows.sort((a, b) => {
    const tierDiff = tierPriority[a.gapTier] - tierPriority[b.gapTier];
    if (tierDiff !== 0) return tierDiff;
    return b.residentialPropertyCount - a.residentialPropertyCount;
  });

  return { rows, suppressedCount, quarantinedCount, underservedCount };
}

async function fetchLayerGeoJsonViaProxy(
  layerUrl: string,
  outFields: string,
  limit: number,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<ArcGisGeoJsonResponse | null> {
  const queryUrl =
    `${layerUrl}/query?where=1%3D1&outFields=${encodeURIComponent(outFields)}` +
    `&outSR=4326&f=geojson&resultRecordCount=${limit}`;
  const proxyUrl = `/api/proxy?url=${encodeURIComponent(queryUrl)}`;
  try {
    const res = await fetchImpl(proxyUrl, { signal });
    if (!res.ok) return null;
    const json = (await res.json()) as ArcGisGeoJsonResponse;
    if (json.error || !Array.isArray(json.features)) return null;
    return json;
  } catch {
    return null;
  }
}

/**
 * Fetches live CoCT health, schools, and suburbWards layers alongside residential
 * property counts from `/api/suburbs/stress` and computes underserved-ward gap metrics.
 * Fails closed with `provenance: 'upstream-unavailable'` when upstream feeds fail.
 */
export async function fetchSocialFacilityWardGapSnapshot(
  deps: {
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    nowMs?: number;
  } = {},
): Promise<WardGapSnapshot> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const retrievedAt = new Date(deps.nowMs ?? Date.now()).toISOString();
  const attribution =
    'City of Cape Town Open Data Portal (Health Facilities ODP_SPLIT_2/13, Schools Community_Services/6, Suburb Wards ODP_SPLIT_5/6, GV2022/2025 Valuation Roll)';

  const [healthJson, schoolsJson, wardsJson, stressRes] = await Promise.all([
    fetchLayerGeoJsonViaProxy(COCT_ODP_LAYERS.health.url, '*', 300, fetchImpl, deps.signal),
    fetchLayerGeoJsonViaProxy(COCT_ODP_LAYERS.schools.url, '*', 500, fetchImpl, deps.signal),
    fetchLayerGeoJsonViaProxy(COCT_ODP_LAYERS.suburbWards.url, '*', 250, fetchImpl, deps.signal),
    fetchImpl('/api/suburbs/stress?minSample=1&includeIndustrial=true&includeSuppressed=true&limit=1000', {
      signal: deps.signal,
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const body = (await res.json()) as { data?: SuburbStressSnapshot };
        return body.data ?? null;
      })
      .catch(() => null),
  ]);

  const layerStatus: WardGapLayerStatus = {
    health: healthJson ? 'available' : 'unavailable',
    schools: schoolsJson ? 'available' : 'unavailable',
    suburbWards: wardsJson ? 'available' : 'unavailable',
    residentialDenominators:
      stressRes && stressRes.provenance === 'live-arcgis-valuation-roll'
        ? 'available'
        : 'unavailable',
  };

  // Fail closed when critical upstream feeds are unreachable
  if (
    layerStatus.residentialDenominators === 'unavailable' ||
    (layerStatus.health === 'unavailable' && layerStatus.schools === 'unavailable') ||
    layerStatus.suburbWards === 'unavailable'
  ) {
    const missing = Object.entries(layerStatus)
      .filter(([, s]) => s === 'unavailable')
      .map(([k]) => k)
      .join(', ');

    return {
      provenance: 'upstream-unavailable',
      unavailableReason: `Required upstream municipal feeds unavailable: ${missing}`,
      retrievedAt,
      layerStatus,
      rows: [],
      facilities: [],
      suppressedCount: 0,
      quarantinedCount: 0,
      underservedCount: 0,
      attribution,
    };
  }

  const facilities: WardFacilityPoint[] = [];

  for (const [idx, feat] of (healthJson?.features ?? []).entries()) {
    const centroid = extractGeometryCentroid(feat.geometry);
    if (!centroid) continue;
    const props = feat.properties ?? {};
    const name =
      pickFirstString(props, ['NAME', 'FACILITY_NAME', 'CLINIC_NAME', 'ADR_NAME']) ??
      `CoCT Health Facility ${idx + 1}`;
    const suburbOrWard = pickFirstString(props, [
      'SUBURB',
      'OFFICIAL_SUBURB',
      'WARD',
      'WARD_NAME',
      'WARD_NO',
    ]);
    facilities.push({
      id: `health-${feat.id ?? idx}`,
      kind: 'health',
      name,
      suburbOrWard,
      coordinates: centroid,
    });
  }

  for (const [idx, feat] of (schoolsJson?.features ?? []).entries()) {
    const centroid = extractGeometryCentroid(feat.geometry);
    if (!centroid) continue;
    const props = feat.properties ?? {};
    const name =
      pickFirstString(props, ['NAME', 'SCHOOL_NAME', 'INSTITUTION_NAME', 'FACILITY']) ??
      `School / ECD Facility ${idx + 1}`;
    const suburbOrWard = pickFirstString(props, [
      'SUBURB',
      'OFFICIAL_SUBURB',
      'WARD',
      'WARD_NAME',
      'WARD_NO',
    ]);
    facilities.push({
      id: `school-${feat.id ?? idx}`,
      kind: 'school',
      name,
      suburbOrWard,
      coordinates: centroid,
    });
  }

  const wards: WardBoundarySummary[] = [];
  for (const [idx, feat] of (wardsJson?.features ?? []).entries()) {
    const centroid = extractGeometryCentroid(feat.geometry);
    if (!centroid) continue;
    const props = feat.properties ?? {};
    const wardCode =
      pickFirstString(props, ['WARD_NAME', 'WARD_NO', 'WARD_ID', 'WARD']) ??
      `Ward ${idx + 1}`;
    const suburbName =
      pickFirstString(props, ['OFFICIAL_SUBURB', 'OFC_SBRB_NAME', 'SUBURB', 'SUBURB_NAME']) ??
      wardCode;
    wards.push({ wardCode, suburbName, centroid });
  }

  const { rows, suppressedCount, quarantinedCount, underservedCount } = computeWardGapRows({
    wards,
    facilities,
    stressRows: stressRes?.rows ?? [],
  });

  return {
    provenance: 'live-coct-odp',
    unavailableReason: null,
    retrievedAt,
    layerStatus,
    rows,
    facilities,
    suppressedCount,
    quarantinedCount,
    underservedCount,
    attribution,
  };
}
