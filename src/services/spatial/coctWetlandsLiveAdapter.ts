/**
 * ============================================================
 * FILE: src/services/spatial/coctWetlandsLiveAdapter.ts
 * PURPOSE:
 *   Live metro-wide City of Cape Town Open Data Portal Wetlands
 *   spatial screening adapter (ODP_SPLIT_3 / FeatureServer / 15,
 *   8,329 municipal wetland polygons).
 *
 * RESPONSIBILITIES:
 *   - Query the verified CoCT Wetlands FeatureServer on esapqa.capetown.gov.za
 *     exclusively (strictly excludes the false-positive US NWI service on
 *     services6.arcgis.com).
 *   - Enforce EPSG:4326 [longitude, latitude] ordering and reject Null Island [0, 0].
 *   - Evaluate direct wetland intersection and 100m metric buffer proximity using
 *     modular @turf/* spatial functions.
 *   - Cache responses with a bounded TTL and degrade cleanly on upstream timeout
 *     or network error without throwing.
 *
 * ARCHITECTURE ROLE:
 *   Pure-TS domain adapter consumed by EnvironmentalHazardService route handlers
 *   and spatial screening pipelines.
 *
 * KEY ELEMENTS:
 *   - ODP_SPLIT_3_WETLANDS_URL
 *   - evaluateWetlandsLive()
 *   - clearWetlandsCache()
 *
 * DEPENDENCIES:
 *   - @turf/boolean-point-in-polygon
 *   - @turf/boolean-intersects
 *   - @turf/point-to-polygon-distance
 *   - @turf/helpers
 *   - @/utils/coordinateGuards
 *   - @/types/environmentalHazard
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to provide metro-wide City of Cape Town wetlands
 *     intersection and 100m proximity screening across all Cape Town erven.
 *   - 2026-12-28: Replaced substring endpoint check with strict URL parser
 *     allowlist (HTTPS + esapqa.capetown.gov.za + ODP_SPLIT_3/15 path) to
 *     eliminate incomplete URL substring sanitization (CodeQL).
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import booleanIntersects from '@turf/boolean-intersects';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import { multiPolygon, point, polygon } from '@turf/helpers';
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import type {
  WetlandFeatureMatch,
  WetlandScreeningResult,
} from '@/types/environmentalHazard';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';

const AUTHORITATIVE_WETLANDS_HOST = 'esapqa.capetown.gov.za';
const AUTHORITATIVE_WETLANDS_PATH =
  '/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/15/query';

/**
 * Authoritative City of Cape Town Open Data Portal Wetlands layer (8,329 polygons).
 * Explicitly uses esapqa ODP_SPLIT_3/FeatureServer/15 and NEVER services6.arcgis.com US NWI.
 */
export const ODP_SPLIT_3_WETLANDS_URL = `https://${AUTHORITATIVE_WETLANDS_HOST}${AUTHORITATIVE_WETLANDS_PATH}`;

function isAuthoritativeCoctWetlandsEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === AUTHORITATIVE_WETLANDS_HOST &&
      parsed.pathname === AUTHORITATIVE_WETLANDS_PATH
    );
  } catch {
    return false;
  }
}

export const COCT_WETLANDS_SOURCE_LABEL =
  'City of Cape Town Open Data Portal — Wetlands (ODP_SPLIT_3/15)';

const DEFAULT_TIMEOUT_MS = 5_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const MAX_RESPONSE_BYTES = 2_000_000;
const WETLAND_BUFFER_METERS = 100;

export interface CoctWetlandsLiveDeps {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  endpoint?: string;
  bypassCache?: boolean;
  signal?: AbortSignal;
}

interface WetlandsCacheEntry {
  result: WetlandScreeningResult;
  cachedAtMs: number;
}

const wetlandsCache = new Map<string, WetlandsCacheEntry>();

export function clearWetlandsCache(): void {
  wetlandsCache.clear();
}

function cleanStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const trimmed = String(val).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isValidRing(ring: Position[]): boolean {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  for (const pt of ring) {
    if (!Array.isArray(pt) || pt.length < 2) return false;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
    if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
  }
  return true;
}

function normalizeWetlandGeometry(
  rawGeom: unknown
): Polygon | MultiPolygon | null {
  if (!rawGeom || typeof rawGeom !== 'object') return null;
  const geom = rawGeom as { type?: unknown; coordinates?: unknown };
  if (geom.type === 'Polygon' && Array.isArray(geom.coordinates)) {
    const rings = geom.coordinates as Position[][];
    if (rings.length > 0 && rings.every(isValidRing)) {
      return { type: 'Polygon', coordinates: rings };
    }
  }
  if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
    const polys = geom.coordinates as Position[][][];
    if (polys.length > 0 && polys.every((rings) => Array.isArray(rings) && rings.length > 0 && rings.every(isValidRing))) {
      return { type: 'MultiPolygon', coordinates: polys };
    }
  }
  return null;
}

function extractWetlandProps(
  props: Record<string, unknown> | null | undefined,
  fallbackIdx: number
): { wetlandId: string; name: string; wetlandType: string | null; ecosystemStatus: string | null } {
  const p = props ?? {};
  const wetlandId =
    cleanStr(p.OBJECTID) ??
    cleanStr(p.FID) ??
    cleanStr(p.WETLAND_ID) ??
    cleanStr(p.ID) ??
    `coct-wetland-${fallbackIdx + 1}`;
  const name =
    cleanStr(p.WETLAND_NAME) ??
    cleanStr(p.NAME) ??
    cleanStr(p.SUB_CATCHMENT) ??
    cleanStr(p.CATCHMENT) ??
    cleanStr(p.WETLAND_TYPE) ??
    cleanStr(p.HGM_TYPE) ??
    `Municipal Wetland #${wetlandId}`;
  const wetlandType =
    cleanStr(p.WETLAND_TYPE) ??
    cleanStr(p.HGM_TYPE) ??
    cleanStr(p.CLASS) ??
    cleanStr(p.TYPE) ??
    null;
  const ecosystemStatus =
    cleanStr(p.ECOLOGICAL_CONDITION) ??
    cleanStr(p.PES) ??
    cleanStr(p.CONSERVATION_STATUS) ??
    cleanStr(p.STATUS) ??
    null;
  return { wetlandId, name, wetlandType, ecosystemStatus };
}

function computeDistanceMeters(
  evalPt: ReturnType<typeof point>,
  geom: Polygon | MultiPolygon,
  parcelGeometry?: Feature<Polygon | MultiPolygon> | null
): { intersects: boolean; distanceMeters: number } {
  const turfFeature =
    geom.type === 'Polygon'
      ? polygon(geom.coordinates)
      : multiPolygon(geom.coordinates);

  const intersects = parcelGeometry
    ? booleanIntersects(parcelGeometry, turfFeature)
    : geom.type === 'Polygon'
      ? booleanPointInPolygon(evalPt, polygon(geom.coordinates))
      : geom.coordinates.some((polyCoords) => booleanPointInPolygon(evalPt, polygon(polyCoords)));

  if (intersects) {
    return { intersects: true, distanceMeters: 0 };
  }

  let minDist = Infinity;
  if (geom.type === 'Polygon') {
    minDist = pointToPolygonDistance(evalPt, polygon(geom.coordinates), { units: 'meters' });
  } else {
    for (const polyCoords of geom.coordinates) {
      const d = pointToPolygonDistance(evalPt, polygon(polyCoords), { units: 'meters' });
      if (d < minDist) minDist = d;
    }
  }

  return {
    intersects: false,
    distanceMeters: Number.isFinite(minDist) ? Math.max(1, Math.round(minDist)) : WETLAND_BUFFER_METERS,
  };
}

function buildDegradedResult(
  endpoint: string,
  evaluatedAt: string,
  reason: string
): WetlandScreeningResult {
  return {
    verdict: 'UNAVAILABLE',
    wetlandIntersects: false,
    within100mBuffer: false,
    nearestDistanceMeters: null,
    matches: [],
    source: COCT_WETLANDS_SOURCE_LABEL,
    sourceUrl: endpoint,
    coverageScope: 'METRO_WIDE',
    degraded: true,
    degradedReason: reason,
    evaluatedAt,
  };
}

/**
 * Evaluates a parcel coordinate (and optional parcel polygon) against the live
 * metro-wide City of Cape Town Wetlands FeatureServer (ODP_SPLIT_3/15).
 * Never throws: returns a structured degraded result if upstream times out or fails.
 */
export async function evaluateWetlandsLive(
  lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
  parcelGeometry?: Feature<Polygon | MultiPolygon> | null,
  deps: CoctWetlandsLiveDeps = {}
): Promise<WetlandScreeningResult> {
  const nowFn = deps.now ?? (() => new Date());
  const nowDate = nowFn();
  const nowMs = nowDate.getTime();
  const evaluatedAt = nowDate.toISOString();
  const endpoint = deps.endpoint ?? ODP_SPLIT_3_WETLANDS_URL;

  // Enforce authoritative HTTPS CoCT ODP_SPLIT_3/15 endpoint via URL parser
  if (!isAuthoritativeCoctWetlandsEndpoint(endpoint)) {
    return buildDegradedResult(
      ODP_SPLIT_3_WETLANDS_URL,
      evaluatedAt,
      'Rejected non-authoritative wetlands endpoint; only City of Cape Town ODP_SPLIT_3/15 is permitted.'
    );
  }

  const coords = extractValidLngLat(lngLat, NULL_ISLAND_EPSILON_1E4);
  if (!coords) {
    return buildDegradedResult(
      endpoint,
      evaluatedAt,
      'Coordinates outside valid EPSG:4326 bounds or uninitialized [0, 0].'
    );
  }

  const [lng, lat] = coords;
  const cacheKey = `${lng.toFixed(4)},${lat.toFixed(4)}`;

  if (!deps.bypassCache && !deps.endpoint && !parcelGeometry) {
    const cached = wetlandsCache.get(cacheKey);
    if (cached && nowMs - cached.cachedAtMs < CACHE_TTL_MS) {
      return cached.result;
    }
  }

  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return buildDegradedResult(
      endpoint,
      evaluatedAt,
      'HTTP client unavailable for City of Cape Town wetlands query.'
    );
  }

  const params = new URLSearchParams({
    geometry: `${lng},${lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    distance: String(WETLAND_BUFFER_METERS),
    units: 'esriSRUnit_Meter',
    outFields: '*',
    returnGeometry: 'true',
    outSR: '4326',
    geometryPrecision: '6',
    f: 'geojson',
  });

  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    const timeoutErr = new Error('Wetlands query timed out');
    timeoutErr.name = 'TimeoutError';
    controller.abort(timeoutErr);
  }, timeoutMs);

  const onParentAbort = () => {
    controller.abort(deps.signal?.reason);
  };
  if (deps.signal) {
    if (deps.signal.aborted) {
      clearTimeout(timeoutHandle);
      return buildDegradedResult(
        endpoint,
        evaluatedAt,
        'City of Cape Town wetlands query was cancelled.'
      );
    }
    deps.signal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    const res = await fetchImpl(`${endpoint}?${params.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/geo+json, application/json' },
      signal: controller.signal,
    });

    if (!res.ok) {
      return buildDegradedResult(
        endpoint,
        evaluatedAt,
        `City of Cape Town wetlands service returned HTTP ${res.status}.`
      );
    }

    const rawText = await res.text();
    if (rawText.length > MAX_RESPONSE_BYTES) {
      return buildDegradedResult(
        endpoint,
        evaluatedAt,
        'City of Cape Town wetlands response exceeded size limit.'
      );
    }

    const parsed = JSON.parse(rawText) as { features?: unknown; error?: { message?: string } };
    if (parsed?.error) {
      return buildDegradedResult(
        endpoint,
        evaluatedAt,
        parsed.error.message || 'City of Cape Town wetlands service reported an upstream error.'
      );
    }

    const rawFeatures = Array.isArray(parsed?.features) ? parsed.features : [];
    const evalPt = point([lng, lat]);
    const matches: WetlandFeatureMatch[] = [];

    for (let i = 0; i < rawFeatures.length; i++) {
      const feat = rawFeatures[i] as { geometry?: unknown; properties?: Record<string, unknown> };
      const geom = normalizeWetlandGeometry(feat?.geometry);
      if (!geom) continue;
      const meta = extractWetlandProps(feat?.properties, i);
      const { intersects, distanceMeters } = computeDistanceMeters(evalPt, geom, parcelGeometry);

      if (intersects || distanceMeters <= WETLAND_BUFFER_METERS) {
        matches.push({
          ...meta,
          distanceMeters: intersects ? 0 : distanceMeters,
        });
      }
    }

    matches.sort((a, b) => a.distanceMeters - b.distanceMeters);

    const hasIntersection = matches.some((m) => m.distanceMeters === 0);
    const hasProximity = !hasIntersection && matches.length > 0;
    const nearestDistanceMeters = matches.length > 0 ? matches[0].distanceMeters : null;

    const result: WetlandScreeningResult = {
      verdict: hasIntersection
        ? 'WETLAND_INTERSECTS'
        : hasProximity
          ? 'WETLAND_BUFFER_PROXIMITY'
          : 'NO_WETLAND_WITHIN_100M',
      wetlandIntersects: hasIntersection,
      within100mBuffer: hasProximity,
      nearestDistanceMeters,
      matches,
      source: COCT_WETLANDS_SOURCE_LABEL,
      sourceUrl: endpoint,
      coverageScope: 'METRO_WIDE',
      degraded: false,
      degradedReason: null,
      evaluatedAt,
    };

    if (!deps.endpoint && !parcelGeometry) {
      if (wetlandsCache.size >= MAX_CACHE_ENTRIES) {
        const firstKey = wetlandsCache.keys().next().value;
        if (firstKey) wetlandsCache.delete(firstKey);
      }
      wetlandsCache.set(cacheKey, { result, cachedAtMs: nowMs });
    }

    return result;
  } catch (err: unknown) {
    const isTimeout =
      timedOut ||
      (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'));
    return buildDegradedResult(
      endpoint,
      evaluatedAt,
      isTimeout
        ? 'City of Cape Town wetlands service timed out; floodline corridor screening remains displayed.'
        : 'City of Cape Town wetlands service is temporarily unreachable.'
    );
  } finally {
    clearTimeout(timeoutHandle);
    if (deps.signal) {
      deps.signal.removeEventListener('abort', onParentAbort);
    }
  }
}
