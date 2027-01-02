/**
 * ============================================================
 * FILE: src/services/planning/transportSpatialAdapter.ts
 * PURPOSE:
 *   Pure-TypeScript bounded spatial query adapter for Cape Town TMH 16/17
 *   transport pre-screening and live DMS Item 137/138 PT1/PT2 parking zone
 *   resolution. Queries City of Cape Town ArcGIS FeatureServers using strictly
 *   bounded WGS84 EPSG:4326 envelopes with record caps, byte-size budgets,
 *   timeouts, and 15-minute TTL caching.
 *
 * RESPONSIBILITIES:
 *   - Query COCT_ODP_LAYERS.parkingPt1 (ODP_SPLIT_6/FeatureServer/6) reading
 *     the verified upstream PRK_ZONE attribute to classify parcels as PT1,
 *     PT2, or Standard.
 *   - Query COCT_ODP_LAYERS.roadCenterline (ODP_SPLIT_6/8), mycitiStops
 *     (ODP_SPLIT_6/10), taxiRoutes (ODP_SPLIT_6/11), and trainStations
 *     (ODP_SPLIT_12/6) within strictly bounded WGS84 envelopes.
 *   - Enforce EPSG:4326 [longitude, latitude] coordinate order and reject
 *     Null-Island [0, 0] and out-of-range coordinates via assertValidLngLat
 *     before issuing any spatial query.
 *   - Fail closed with explicit coverage status ('LIVE' | 'UNKNOWN_COVERAGE')
 *     on upstream timeout, HTTP error, or oversized payload without ever
 *     silently defaulting an unavailable lookup to PT2 or Standard.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-TS spatial adapter consumed by transportImpactRoutes.ts and
 *   TransportImpactWorkbench.tsx. Strictly free of browser DOM, Express,
 *   and Firebase imports.
 *
 * KEY ELEMENTS:
 *   - buildTransportEnvelopeAroundPoint()
 *   - classifyPrkZoneAttribute()
 *   - queryBoundedParkingZone()
 *   - queryBoundedTransportRoads()
 *   - queryBoundedMycitiStops()
 *   - queryBoundedTaxiRoutes()
 *   - queryBoundedTrainStations()
 *   - queryTransportSpatialContext()
 *   - clearTransportSpatialCache()
 *
 * DEPENDENCIES:
 *   - @turf/bbox, @turf/boolean-point-in-polygon, @turf/buffer, @turf/distance,
 *     @turf/helpers, @turf/point-to-line-distance (subpackages only)
 *   - ../../registry/gisEndpoints (COCT_ODP_LAYERS, fetchWithCoctFailover)
 *   - ../../utils/coordinateGuards (assertValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input:  Validated EPSG:4326 [lng, lat] and optional TransportSpatialDeps
 *   Output: TransportSpatialContext with LIVE/UNKNOWN_COVERAGE provenance
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial implementation for TMH 16/17 transport workbench.
 *
 * AI AGENT NOTES:
 *   - Never execute an unbounded where=1=1 query against CoCT ODP layers.
 *   - Never silently default UNKNOWN_COVERAGE to PT2 or Standard.
 *   - Keep this module free of window/document, Express, and Firebase imports.
 * ============================================================
 */

import bbox from '@turf/bbox';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import buffer from '@turf/buffer';
import distance from '@turf/distance';
import { point } from '@turf/helpers';
import pointToLineDistance from '@turf/point-to-line-distance';
import type {
  Feature,
  FeatureCollection,
  Geometry,
  LineString,
  MultiLineString,
  MultiPolygon,
  Point,
  Polygon,
} from 'geojson';
import { COCT_ODP_LAYERS, fetchWithCoctFailover } from '../../registry/gisEndpoints';
import {
  NULL_ISLAND_EPSILON_1E4,
  assertValidLngLat,
  type Wgs84Bbox,
} from '../../utils/coordinateGuards';

export const TRANSPORT_DEFAULT_TIMEOUT_MS = 10_000;
export const TRANSPORT_MAX_RESPONSE_BYTES = 2_000_000;
export const TRANSPORT_CACHE_TTL_MS = 15 * 60 * 1000;
export const TRANSPORT_MAX_PARKING_RECORDS = 50;
export const TRANSPORT_MAX_ROAD_RECORDS = 150;
export const TRANSPORT_MAX_TRANSIT_RECORDS = 100;

export type TransportCoverageStatus = 'LIVE' | 'UNKNOWN_COVERAGE';
export type ParkingZoneClassification = 'Standard' | 'PT1' | 'PT2';

export interface TransportSpatialDeps {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  bypassCache?: boolean;
  /** Optional URL wrapper (e.g., /api/proxy?url=... for browser clients). */
  urlTransformer?: (targetUrl: string) => string;
}

export interface TransportBoundedQueryResult<T> {
  status: TransportCoverageStatus;
  records: T[];
  endpointUrl: string;
  envelope: Wgs84Bbox;
  retrievedAt: string;
  fromCache: boolean;
  failureReason: string | null;
}

export interface ParkingZonePolygonRecord {
  objectId: string;
  prkZone: string | null;
  classification: ParkingZoneClassification;
  comment: string | null;
  status: string | null;
  areaHectares: number | null;
  containsPoint: boolean;
  geometry: Polygon | MultiPolygon | null;
}

export interface ParkingZoneLookupResult {
  coverageStatus: TransportCoverageStatus;
  /** Resolved parking zone when LIVE; strictly null when UNKNOWN_COVERAGE. */
  zone: ParkingZoneClassification | null;
  rawPrkZone: string | null;
  matchedComment: string | null;
  endpointUrl: string;
  envelope: Wgs84Bbox;
  retrievedAt: string;
  fromCache: boolean;
  failureReason: string | null;
  matchedRecords: ParkingZonePolygonRecord[];
}

export interface TransportRoadSegment {
  objectId: string;
  streetName: string | null;
  routeNumber: string | null;
  maintenanceAuthority: string | null;
  ownership: string | null;
  prowClassCode: string | null;
  speedLimitKmh: number | null;
  isArterialOrHigherOrder: boolean;
  distanceMeters: number | null;
}

export interface TransitStopFeature {
  objectId: string;
  name: string;
  mode: 'MYCITI' | 'TRAIN';
  stopType: string | null;
  status: string | null;
  distanceMeters: number | null;
  coordinates: [number, number] | null;
}

export interface TaxiRouteSegment {
  objectId: string;
  routeName: string;
  origin: string | null;
  destination: string | null;
  distanceMeters: number | null;
}

export interface TransportSpatialContext {
  coordinates: [number, number];
  parkingZone: ParkingZoneLookupResult;
  roads: TransportBoundedQueryResult<TransportRoadSegment>;
  mycitiStops: TransportBoundedQueryResult<TransitStopFeature>;
  taxiRoutes: TransportBoundedQueryResult<TaxiRouteSegment>;
  trainStations: TransportBoundedQueryResult<TransitStopFeature>;
  nearestArterialRoad: TransportRoadSegment | null;
  nearestMycitiStop: TransitStopFeature | null;
  nearestTrainStation: TransitStopFeature | null;
  hasArterialFrontage: boolean;
  warnings: string[];
  retrievedAt: string;
}

interface CacheEntry<T> {
  records: T[];
  fetchedAtMs: number;
  retrievedAtIso: string;
}

const transportSpatialCache = new Map<string, CacheEntry<unknown>>();

export function clearTransportSpatialCache(): void {
  transportSpatialCache.clear();
}

function cleanStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

function parseOptionalPositiveNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Normalizes upstream CoCT `PRK_ZONE` (and fallback metadata) into a canonical
 * DMS Item 137 parking zone tier (`PT2`, `PT1`, or `Standard`).
 */
export function classifyPrkZoneAttribute(
  rawPrkZone: string | null | undefined,
  fallbackText?: string | null,
): ParkingZoneClassification {
  const combined = `${rawPrkZone ?? ''} ${fallbackText ?? ''}`.toUpperCase();
  if (/\bPT\s*2\b/.test(combined) || combined.includes('PT2')) {
    return 'PT2';
  }
  if (/\bPT\s*1\b/.test(combined) || combined.includes('PT1')) {
    return 'PT1';
  }
  return 'Standard';
}

/**
 * Validates [longitude, latitude] in EPSG:4326 and builds a bounded WGS84
 * envelope around the point for the specified radius in meters (clamped to
 * [25m, 2500m] so queries never expand into bulk metro-wide downloads).
 */
export function buildTransportEnvelopeAroundPoint(
  lngLat: readonly [number, number],
  radiusMeters: number,
): Wgs84Bbox {
  assertValidLngLat(lngLat, {
    tolerance: NULL_ISLAND_EPSILON_1E4,
    order: 'null-first',
    requireTuple: true,
    messages: {
      invalidTuple: () => 'Transport spatial query requires a [longitude, latitude] tuple.',
      nullIsland: () => 'Null-Island guardrail: refusing transport spatial query at [0, 0].',
      nonFinite: () => 'Transport spatial query coordinates must be finite numbers.',
      outOfBounds: (lng, lat) =>
        `Transport spatial query coordinates [${lng}, ${lat}] out of EPSG:4326 bounds.`,
    },
  });

  if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) {
    throw new RangeError('radiusMeters must be a positive finite number.');
  }

  const clampedRadius = Math.min(2500, Math.max(25, radiusMeters));
  const buffered = buffer(point([lngLat[0], lngLat[1]]), clampedRadius, { units: 'meters' });
  if (!buffered) {
    throw new Error('Failed to construct bounded spatial envelope around coordinate.');
  }

  const [minLng, minLat, maxLng, maxLat] = bbox(buffered);
  return [
    Number(minLng.toFixed(6)),
    Number(minLat.toFixed(6)),
    Number(maxLng.toFixed(6)),
    Number(maxLat.toFixed(6)),
  ];
}

function buildEnvelopeCacheKey(layerKey: string, envelope: Wgs84Bbox): string {
  const rounded = envelope.map((v) => v.toFixed(4)).join(',');
  return `transport:${layerKey}:${rounded}`;
}

async function fetchBoundedArcGisGeoJson(
  layerUrl: string,
  envelope: Wgs84Bbox,
  options: {
    outFields: string;
    resultRecordCount: number;
    where?: string;
    returnGeometry?: boolean;
  },
  deps: TransportSpatialDeps,
): Promise<FeatureCollection> {
  const params = new URLSearchParams({
    where: options.where ?? '1=1',
    geometry: JSON.stringify({
      xmin: envelope[0],
      ymin: envelope[1],
      xmax: envelope[2],
      ymax: envelope[3],
      spatialReference: { wkid: 4326 },
    }),
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: options.outFields,
    returnGeometry: options.returnGeometry === false ? 'false' : 'true',
    outSR: '4326',
    geometryPrecision: '6',
    resultRecordCount: String(options.resultRecordCount),
    f: 'geojson',
  });

  const targetUrl = `${layerUrl}/query?${params.toString()}`;
  const requestUrl = deps.urlTransformer ? deps.urlTransformer(targetUrl) : targetUrl;
  const timeoutMs = deps.timeoutMs ?? TRANSPORT_DEFAULT_TIMEOUT_MS;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;

  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch implementation is not available');
  }

  const init: RequestInit = {
    method: 'GET',
    headers: { Accept: 'application/geo+json, application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  };

  const res = deps.urlTransformer
    ? await fetchImpl(requestUrl, init)
    : await fetchWithCoctFailover(requestUrl, init, fetchImpl, (deps.now?.() ?? new Date()).getTime());

  if (!res.ok) {
    throw new Error(`Upstream ArcGIS HTTP ${res.status}`);
  }

  const rawText = await res.text();
  if (rawText.length > TRANSPORT_MAX_RESPONSE_BYTES) {
    throw new Error('Upstream ArcGIS response exceeded bounded size budget');
  }

  const parsed = JSON.parse(rawText) as {
    type?: string;
    features?: unknown[];
    error?: { message?: string; code?: number };
  };

  if (parsed?.error) {
    throw new Error(parsed.error.message || `ArcGIS query error ${parsed.error.code ?? ''}`.trim());
  }

  if (!parsed || !Array.isArray(parsed.features)) {
    throw new Error('ArcGIS response missing GeoJSON features array');
  }

  return parsed as unknown as FeatureCollection;
}

function asPolygonGeometry(geom: Geometry | null | undefined): Polygon | MultiPolygon | null {
  if (!geom) return null;
  if (geom.type === 'Polygon' || geom.type === 'MultiPolygon') {
    return geom;
  }
  return null;
}

function asLineGeometry(geom: Geometry | null | undefined): LineString | MultiLineString | null {
  if (!geom) return null;
  if (geom.type === 'LineString' || geom.type === 'MultiLineString') {
    return geom;
  }
  return null;
}

function asPointCoordinates(geom: Geometry | null | undefined): [number, number] | null {
  if (!geom) return null;
  if (geom.type === 'Point' && Array.isArray((geom as Point).coordinates) && (geom as Point).coordinates.length >= 2) {
    const [lng, lat] = (geom as Point).coordinates;
    if (Number.isFinite(lng) && Number.isFinite(lat)) {
      return [lng, lat];
    }
  }
  return null;
}

function computeDistanceToLineMeters(
  origin: [number, number],
  geom: LineString | MultiLineString | null,
): number | null {
  if (!geom) return null;
  try {
    const pt = point(origin);
    if (geom.type === 'LineString') {
      const km = pointToLineDistance(pt, geom, { units: 'kilometers' });
      return Number.isFinite(km) ? Math.round(km * 1000) : null;
    }
    let bestKm = Number.POSITIVE_INFINITY;
    for (const coords of geom.coordinates) {
      if (coords.length < 2) continue;
      const km = pointToLineDistance(
        pt,
        { type: 'LineString', coordinates: coords },
        { units: 'kilometers' },
      );
      if (Number.isFinite(km) && km < bestKm) {
        bestKm = km;
      }
    }
    return Number.isFinite(bestKm) ? Math.round(bestKm * 1000) : null;
  } catch {
    return null;
  }
}

function isArterialOrHigherOrderRoad(
  prowClassCode: string | null,
  routeNumber: string | null,
  speedLimitKmh: number | null,
): boolean {
  const cls = (prowClassCode ?? '').toUpperCase();
  if (
    cls.includes('CLASS 1') ||
    cls.includes('CLASS 2') ||
    cls.includes('CLASS 3') ||
    cls.includes('FREEWAY') ||
    cls.includes('ARTERIAL') ||
    cls === '1' ||
    cls === '2' ||
    cls === '3' ||
    cls === 'C1' ||
    cls === 'C2' ||
    cls === 'C3'
  ) {
    return true;
  }
  if (routeNumber && /^(N|M|R)\d+/i.test(routeNumber.trim())) {
    return true;
  }
  if (speedLimitKmh !== null && speedLimitKmh >= 70) {
    return true;
  }
  return false;
}

/**
 * Queries COCT_ODP_LAYERS.parkingPt1 (ODP_SPLIT_6/FeatureServer/6) using a
 * tight WGS84 envelope around the parcel coordinate, reading the verified
 * upstream `PRK_ZONE` attribute to classify the parcel as `PT1`, `PT2`, or
 * `Standard`. Fails closed with `UNKNOWN_COVERAGE` and `zone: null` on error.
 */
export async function queryBoundedParkingZone(
  lngLat: readonly [number, number],
  deps: TransportSpatialDeps = {},
): Promise<ParkingZoneLookupResult> {
  const nowDate = deps.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const envelope = buildTransportEnvelopeAroundPoint(lngLat, 30);
  const endpointUrl = COCT_ODP_LAYERS.parkingPt1.url;
  const cacheKey = buildEnvelopeCacheKey('parkingPt1', envelope);
  const queryPoint = point([lngLat[0], lngLat[1]]);

  const summarize = (
    records: ParkingZonePolygonRecord[],
    retrievedAt: string,
    fromCache: boolean,
  ): ParkingZoneLookupResult => {
    const containing = records.filter((r) => r.containsPoint);
    const activeSet = containing.length > 0 ? containing : records.filter((r) => r.geometry === null);

    let resolved: ParkingZoneClassification = 'Standard';
    let rawPrkZone: string | null = null;
    let matchedComment: string | null = null;

    for (const rec of activeSet) {
      if (rec.classification === 'PT2') {
        resolved = 'PT2';
        rawPrkZone = rec.prkZone;
        matchedComment = rec.comment;
        break;
      }
      if (rec.classification === 'PT1') {
        resolved = 'PT1';
        rawPrkZone = rec.prkZone;
        matchedComment = rec.comment;
      } else if (!rawPrkZone && rec.prkZone) {
        rawPrkZone = rec.prkZone;
        matchedComment = rec.comment;
      }
    }

    return {
      coverageStatus: 'LIVE',
      zone: resolved,
      rawPrkZone,
      matchedComment,
      endpointUrl,
      envelope,
      retrievedAt,
      fromCache,
      failureReason: null,
      matchedRecords: activeSet,
    };
  };

  if (!deps.bypassCache) {
    const cached = transportSpatialCache.get(cacheKey) as CacheEntry<ParkingZonePolygonRecord> | undefined;
    if (cached && nowMs - cached.fetchedAtMs < TRANSPORT_CACHE_TTL_MS) {
      return summarize(cached.records, cached.retrievedAtIso, true);
    }
  }

  try {
    const fc = await fetchBoundedArcGisGeoJson(
      endpointUrl,
      envelope,
      {
        outFields: 'OBJECTID,PRK_ZONE,AREA_HCTR,ST,CMT',
        resultRecordCount: TRANSPORT_MAX_PARKING_RECORDS,
      },
      deps,
    );

    const records: ParkingZonePolygonRecord[] = fc.features.map((f: Feature, idx: number) => {
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const prkZone = cleanStr(p.PRK_ZONE ?? p.ZONE_NAME ?? p.PT_ZONE ?? p.NAME);
      const comment = cleanStr(p.CMT);
      const status = cleanStr(p.ST);
      const geom = asPolygonGeometry(f.geometry);
      let containsPoint = false;
      if (geom) {
        try {
          containsPoint = booleanPointInPolygon(queryPoint, geom);
        } catch {
          containsPoint = false;
        }
      }

      return {
        objectId: cleanStr(p.OBJECTID) ?? String(idx + 1),
        prkZone,
        classification: classifyPrkZoneAttribute(prkZone, `${comment ?? ''} ${status ?? ''}`),
        comment,
        status,
        areaHectares: parseOptionalPositiveNumber(p.AREA_HCTR),
        containsPoint,
        geometry: geom,
      };
    });

    const retrievedAt = nowDate.toISOString();
    transportSpatialCache.set(cacheKey, {
      records,
      fetchedAtMs: nowMs,
      retrievedAtIso: retrievedAt,
    });

    return summarize(records, retrievedAt, false);
  } catch (err) {
    return {
      coverageStatus: 'UNKNOWN_COVERAGE',
      zone: null,
      rawPrkZone: null,
      matchedComment: null,
      endpointUrl,
      envelope,
      retrievedAt: nowDate.toISOString(),
      fromCache: false,
      failureReason: err instanceof Error ? err.message : 'Parking zone spatial lookup failed',
      matchedRecords: [],
    };
  }
}

/**
 * Bounded query against COCT_ODP_LAYERS.roadCenterline (ODP_SPLIT_6/8) to
 * identify fronting and nearby arterial roads for DMS Item 140 access checks.
 */
export async function queryBoundedTransportRoads(
  lngLat: readonly [number, number],
  radiusMeters = 200,
  deps: TransportSpatialDeps = {},
): Promise<TransportBoundedQueryResult<TransportRoadSegment>> {
  const nowDate = deps.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const envelope = buildTransportEnvelopeAroundPoint(lngLat, radiusMeters);
  const endpointUrl = COCT_ODP_LAYERS.roadCenterline.url;
  const cacheKey = buildEnvelopeCacheKey('roadCenterline', envelope);

  if (!deps.bypassCache) {
    const cached = transportSpatialCache.get(cacheKey) as CacheEntry<TransportRoadSegment> | undefined;
    if (cached && nowMs - cached.fetchedAtMs < TRANSPORT_CACHE_TTL_MS) {
      return {
        status: 'LIVE',
        records: cached.records,
        endpointUrl,
        envelope,
        retrievedAt: cached.retrievedAtIso,
        fromCache: true,
        failureReason: null,
      };
    }
  }

  try {
    const fc = await fetchBoundedArcGisGeoJson(
      endpointUrl,
      envelope,
      {
        outFields: 'OBJECTID,STR_NAME,RTE_NR,MNT_AUTH,OWNRSHP,PROW_CLSF_CODE,SPD_LMT',
        resultRecordCount: TRANSPORT_MAX_ROAD_RECORDS,
      },
      deps,
    );

    const origin: [number, number] = [lngLat[0], lngLat[1]];
    const records: TransportRoadSegment[] = fc.features
      .map((f: Feature, idx: number) => {
        const p = (f.properties ?? {}) as Record<string, unknown>;
        const prowClassCode = cleanStr(p.PROW_CLSF_CODE);
        const routeNumber = cleanStr(p.RTE_NR);
        const speedLimitKmh = parseOptionalPositiveNumber(p.SPD_LMT);
        const geom = asLineGeometry(f.geometry);

        return {
          objectId: cleanStr(p.OBJECTID) ?? String(idx + 1),
          streetName: cleanStr(p.STR_NAME),
          routeNumber,
          maintenanceAuthority: cleanStr(p.MNT_AUTH),
          ownership: cleanStr(p.OWNRSHP),
          prowClassCode,
          speedLimitKmh,
          isArterialOrHigherOrder: isArterialOrHigherOrderRoad(prowClassCode, routeNumber, speedLimitKmh),
          distanceMeters: computeDistanceToLineMeters(origin, geom),
        };
      })
      .sort((a, b) => (a.distanceMeters ?? 999_999) - (b.distanceMeters ?? 999_999));

    const retrievedAt = nowDate.toISOString();
    transportSpatialCache.set(cacheKey, {
      records,
      fetchedAtMs: nowMs,
      retrievedAtIso: retrievedAt,
    });

    return {
      status: 'LIVE',
      records,
      endpointUrl,
      envelope,
      retrievedAt,
      fromCache: false,
      failureReason: null,
    };
  } catch (err) {
    return {
      status: 'UNKNOWN_COVERAGE',
      records: [],
      endpointUrl,
      envelope,
      retrievedAt: nowDate.toISOString(),
      fromCache: false,
      failureReason: err instanceof Error ? err.message : 'Road centerline spatial query failed',
    };
  }
}

/**
 * Bounded query against COCT_ODP_LAYERS.mycitiStops (ODP_SPLIT_6/10).
 */
export async function queryBoundedMycitiStops(
  lngLat: readonly [number, number],
  radiusMeters = 800,
  deps: TransportSpatialDeps = {},
): Promise<TransportBoundedQueryResult<TransitStopFeature>> {
  const nowDate = deps.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const envelope = buildTransportEnvelopeAroundPoint(lngLat, radiusMeters);
  const endpointUrl = COCT_ODP_LAYERS.mycitiStops.url;
  const cacheKey = buildEnvelopeCacheKey('mycitiStops', envelope);

  if (!deps.bypassCache) {
    const cached = transportSpatialCache.get(cacheKey) as CacheEntry<TransitStopFeature> | undefined;
    if (cached && nowMs - cached.fetchedAtMs < TRANSPORT_CACHE_TTL_MS) {
      return {
        status: 'LIVE',
        records: cached.records,
        endpointUrl,
        envelope,
        retrievedAt: cached.retrievedAtIso,
        fromCache: true,
        failureReason: null,
      };
    }
  }

  try {
    const fc = await fetchBoundedArcGisGeoJson(
      endpointUrl,
      envelope,
      {
        outFields: 'OBJECTID,STOP_NAME,STOP_DSCR,STOP_STS,STOP_TYPE',
        resultRecordCount: TRANSPORT_MAX_TRANSIT_RECORDS,
      },
      deps,
    );

    const originPt = point([lngLat[0], lngLat[1]]);
    const records: TransitStopFeature[] = fc.features
      .map((f: Feature, idx: number) => {
        const p = (f.properties ?? {}) as Record<string, unknown>;
        const coords = asPointCoordinates(f.geometry);
        const distM = coords
          ? Math.round(distance(originPt, point(coords), { units: 'kilometers' }) * 1000)
          : null;

        return {
          objectId: cleanStr(p.OBJECTID) ?? String(idx + 1),
          name: cleanStr(p.STOP_NAME ?? p.STOP_DSCR) ?? 'MyCiTi Stop',
          mode: 'MYCITI' as const,
          stopType: cleanStr(p.STOP_TYPE),
          status: cleanStr(p.STOP_STS),
          distanceMeters: distM,
          coordinates: coords,
        };
      })
      .sort((a, b) => (a.distanceMeters ?? 999_999) - (b.distanceMeters ?? 999_999));

    const retrievedAt = nowDate.toISOString();
    transportSpatialCache.set(cacheKey, {
      records,
      fetchedAtMs: nowMs,
      retrievedAtIso: retrievedAt,
    });

    return {
      status: 'LIVE',
      records,
      endpointUrl,
      envelope,
      retrievedAt,
      fromCache: false,
      failureReason: null,
    };
  } catch (err) {
    return {
      status: 'UNKNOWN_COVERAGE',
      records: [],
      endpointUrl,
      envelope,
      retrievedAt: nowDate.toISOString(),
      fromCache: false,
      failureReason: err instanceof Error ? err.message : 'MyCiTi stops spatial query failed',
    };
  }
}

/**
 * Bounded query against COCT_ODP_LAYERS.taxiRoutes (ODP_SPLIT_6/11).
 */
export async function queryBoundedTaxiRoutes(
  lngLat: readonly [number, number],
  radiusMeters = 500,
  deps: TransportSpatialDeps = {},
): Promise<TransportBoundedQueryResult<TaxiRouteSegment>> {
  const nowDate = deps.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const envelope = buildTransportEnvelopeAroundPoint(lngLat, radiusMeters);
  const endpointUrl = COCT_ODP_LAYERS.taxiRoutes.url;
  const cacheKey = buildEnvelopeCacheKey('taxiRoutes', envelope);

  if (!deps.bypassCache) {
    const cached = transportSpatialCache.get(cacheKey) as CacheEntry<TaxiRouteSegment> | undefined;
    if (cached && nowMs - cached.fetchedAtMs < TRANSPORT_CACHE_TTL_MS) {
      return {
        status: 'LIVE',
        records: cached.records,
        endpointUrl,
        envelope,
        retrievedAt: cached.retrievedAtIso,
        fromCache: true,
        failureReason: null,
      };
    }
  }

  try {
    const fc = await fetchBoundedArcGisGeoJson(
      endpointUrl,
      envelope,
      {
        outFields: '*',
        resultRecordCount: TRANSPORT_MAX_TRANSIT_RECORDS,
      },
      deps,
    );

    const origin: [number, number] = [lngLat[0], lngLat[1]];
    const records: TaxiRouteSegment[] = fc.features
      .map((f: Feature, idx: number) => {
        const p = (f.properties ?? {}) as Record<string, unknown>;
        const geom = asLineGeometry(f.geometry);
        const routeName =
          cleanStr(p.ROUTE_NAME ?? p.RTE_NAME ?? p.NAME ?? p.ORGN_DSTN ?? p.DESCR) ??
          `Minibus Taxi Route ${idx + 1}`;
        return {
          objectId: cleanStr(p.OBJECTID) ?? String(idx + 1),
          routeName,
          origin: cleanStr(p.ORIGIN ?? p.ORGN),
          destination: cleanStr(p.DESTINATION ?? p.DSTN),
          distanceMeters: computeDistanceToLineMeters(origin, geom),
        };
      })
      .sort((a, b) => (a.distanceMeters ?? 999_999) - (b.distanceMeters ?? 999_999));

    const retrievedAt = nowDate.toISOString();
    transportSpatialCache.set(cacheKey, {
      records,
      fetchedAtMs: nowMs,
      retrievedAtIso: retrievedAt,
    });

    return {
      status: 'LIVE',
      records,
      endpointUrl,
      envelope,
      retrievedAt,
      fromCache: false,
      failureReason: null,
    };
  } catch (err) {
    return {
      status: 'UNKNOWN_COVERAGE',
      records: [],
      endpointUrl,
      envelope,
      retrievedAt: nowDate.toISOString(),
      fromCache: false,
      failureReason: err instanceof Error ? err.message : 'Taxi routes spatial query failed',
    };
  }
}

/**
 * Bounded query against COCT_ODP_LAYERS.trainStations (ODP_SPLIT_12/6).
 */
export async function queryBoundedTrainStations(
  lngLat: readonly [number, number],
  radiusMeters = 1500,
  deps: TransportSpatialDeps = {},
): Promise<TransportBoundedQueryResult<TransitStopFeature>> {
  const nowDate = deps.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const envelope = buildTransportEnvelopeAroundPoint(lngLat, radiusMeters);
  const endpointUrl = COCT_ODP_LAYERS.trainStations.url;
  const cacheKey = buildEnvelopeCacheKey('trainStations', envelope);

  if (!deps.bypassCache) {
    const cached = transportSpatialCache.get(cacheKey) as CacheEntry<TransitStopFeature> | undefined;
    if (cached && nowMs - cached.fetchedAtMs < TRANSPORT_CACHE_TTL_MS) {
      return {
        status: 'LIVE',
        records: cached.records,
        endpointUrl,
        envelope,
        retrievedAt: cached.retrievedAtIso,
        fromCache: true,
        failureReason: null,
      };
    }
  }

  try {
    const fc = await fetchBoundedArcGisGeoJson(
      endpointUrl,
      envelope,
      {
        outFields: '*',
        resultRecordCount: TRANSPORT_MAX_TRANSIT_RECORDS,
      },
      deps,
    );

    const originPt = point([lngLat[0], lngLat[1]]);
    const records: TransitStopFeature[] = fc.features
      .map((f: Feature, idx: number) => {
        const p = (f.properties ?? {}) as Record<string, unknown>;
        const coords = asPointCoordinates(f.geometry);
        const distM = coords
          ? Math.round(distance(originPt, point(coords), { units: 'kilometers' }) * 1000)
          : null;

        return {
          objectId: cleanStr(p.OBJECTID) ?? String(idx + 1),
          name: cleanStr(p.STN_NAME ?? p.STATION_NAME ?? p.NAME ?? p.STOP_NAME) ?? 'Metrorail Station',
          mode: 'TRAIN' as const,
          stopType: cleanStr(p.LINE_NAME ?? p.CORRIDOR ?? p.TYPE),
          status: cleanStr(p.STATUS ?? p.ST),
          distanceMeters: distM,
          coordinates: coords,
        };
      })
      .sort((a, b) => (a.distanceMeters ?? 999_999) - (b.distanceMeters ?? 999_999));

    const retrievedAt = nowDate.toISOString();
    transportSpatialCache.set(cacheKey, {
      records,
      fetchedAtMs: nowMs,
      retrievedAtIso: retrievedAt,
    });

    return {
      status: 'LIVE',
      records,
      endpointUrl,
      envelope,
      retrievedAt,
      fromCache: false,
      failureReason: null,
    };
  } catch (err) {
    return {
      status: 'UNKNOWN_COVERAGE',
      records: [],
      endpointUrl,
      envelope,
      retrievedAt: nowDate.toISOString(),
      fromCache: false,
      failureReason: err instanceof Error ? err.message : 'Train stations spatial query failed',
    };
  }
}

/**
 * Executes all five bounded CoCT transport spatial queries in parallel and
 * aggregates PT1/PT2 parking zone, arterial road frontage, and public transit
 * proximity with explicit fail-closed coverage reporting.
 */
export async function queryTransportSpatialContext(
  lngLat: readonly [number, number],
  deps: TransportSpatialDeps = {},
): Promise<TransportSpatialContext> {
  // Validate coordinates upfront before fanning out queries.
  buildTransportEnvelopeAroundPoint(lngLat, 30);

  const [parkingZone, roads, mycitiStops, taxiRoutes, trainStations] = await Promise.all([
    queryBoundedParkingZone(lngLat, deps),
    queryBoundedTransportRoads(lngLat, 200, deps),
    queryBoundedMycitiStops(lngLat, 800, deps),
    queryBoundedTaxiRoutes(lngLat, 500, deps),
    queryBoundedTrainStations(lngLat, 1500, deps),
  ]);

  const nearestArterialRoad = roads.records.find((r) => r.isArterialOrHigherOrder) ?? null;
  const hasArterialFrontage =
    nearestArterialRoad !== null &&
    (nearestArterialRoad.distanceMeters === null || nearestArterialRoad.distanceMeters <= 75);

  const warnings: string[] = [];
  if (parkingZone.coverageStatus === 'UNKNOWN_COVERAGE') {
    warnings.push(
      `Live PT1/PT2 parking zone coverage unavailable (${parkingZone.failureReason ?? 'upstream error'}). PT1/PT2 reductions are disabled until an explicit manual override is confirmed.`,
    );
  }
  if (roads.status === 'UNKNOWN_COVERAGE') {
    warnings.push(
      `Road centerline lookup unavailable (${roads.failureReason ?? 'upstream error'}); verify DMS Item 140 arterial frontage manually.`,
    );
  }
  if (mycitiStops.status === 'UNKNOWN_COVERAGE') {
    warnings.push(`MyCiTi stop proximity lookup unavailable (${mycitiStops.failureReason ?? 'upstream error'}).`);
  }
  if (taxiRoutes.status === 'UNKNOWN_COVERAGE') {
    warnings.push(`Minibus taxi route lookup unavailable (${taxiRoutes.failureReason ?? 'upstream error'}).`);
  }
  if (trainStations.status === 'UNKNOWN_COVERAGE') {
    warnings.push(`Metrorail station proximity lookup unavailable (${trainStations.failureReason ?? 'upstream error'}).`);
  }

  return {
    coordinates: [lngLat[0], lngLat[1]],
    parkingZone,
    roads,
    mycitiStops,
    taxiRoutes,
    trainStations,
    nearestArterialRoad,
    nearestMycitiStop: mycitiStops.records[0] ?? null,
    nearestTrainStation: trainStations.records[0] ?? null,
    hasArterialFrontage,
    warnings,
    retrievedAt: (deps.now ? deps.now() : new Date()).toISOString(),
  };
}
