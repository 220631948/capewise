/**
 * ============================================================
 * FILE: src/services/planning/signageSpatialAdapter.ts
 * PURPOSE:
 *   Pure-TypeScript bounded spatial query adapter for Cape Town Outdoor
 *   Advertising & DOOH pre-screening. Queries City of Cape Town ArcGIS
 *   FeatureServers using strictly bounded WGS84 EPSG:4326 envelopes with
 *   record caps, byte-size budgets, timeouts, and 15-minute TTL caching.
 *
 * RESPONSIBILITIES:
 *   - Run strictly bounded spatial envelope queries against
 *     COCT_ODP_LAYERS.roadCenterline (ODP_SPLIT_6/FeatureServer/8) to extract
 *     MNT_AUTH, OWNRSHP, PROW_CLSF_CODE, SPD_LMT, and RTE_NR attributes for
 *     SANRAL and arterial frontage without ever bulk-proxying the 110k layer.
 *   - Run bounded spatial queries against COCT_ODP_LAYERS.scenicDrives
 *     (ODP_SPLIT_12/34), COCT_ODP_LAYERS.scenicRoutes (ODP_SPLIT_6/5),
 *     COCT_ODP_LAYERS.parks (ODP_SPLIT_2/3), and COCT_AGOL_LAYERS.zoning
 *     (nearby Single Residential & General Residential parcels).
 *   - Enforce EPSG:4326 [longitude, latitude] coordinate order and reject
 *     Null-Island [0, 0] and out-of-range inputs before issuing any query.
 *   - Fail closed with explicit coverage status ('LIVE' | 'UNKNOWN_COVERAGE')
 *     on upstream timeout, HTTP error, or oversized payload.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-TS spatial adapter consumed by SignageControlAreaService,
 *   server endpoints, and agent tools. Strictly free of browser DOM, Express,
 *   and Firebase imports.
 *
 * KEY ELEMENTS:
 *   - buildBoundedEnvelopeAroundPoint()
 *   - queryBoundedRoadCenterlines()
 *   - queryBoundedScenicOverlays()
 *   - queryBoundedParksOverlay()
 *   - queryBoundedNearbyResidentialZones()
 *   - clearSignageSpatialCache()
 *
 * DEPENDENCIES:
 *   - @turf/bbox, @turf/buffer, @turf/helpers (subpackages only)
 *   - ../../registry/gisEndpoints (COCT_ODP_LAYERS, COCT_AGOL_LAYERS)
 *   - ../../utils/coordinateGuards (assertValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input:  Validated EPSG:4326 [lng, lat], radiusMeters, optional SignageSpatialDeps
 *   Output: BoundedQueryResult<T> with coverage status, records, and provenance
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added optional AbortSignal forwarding to SignageSpatialDeps
 *     and RD_NAME fallback in queryBoundedRoadCenterlines so all signage
 *     surfaces share this single bounded spatial query pipeline.
 *   - 2026-12-31: Initial implementation for Outdoor Advertising & DOOH siting workbench.
 *
 * AI AGENT NOTES:
 *   - Never execute an unbounded where=1=1 query against ODP_SPLIT_6/8.
 *   - Keep this module free of window/document, Express, and Firebase imports.
 * ============================================================
 */

import bbox from '@turf/bbox';
import buffer from '@turf/buffer';
import { point } from '@turf/helpers';
import type { Feature, FeatureCollection, Geometry, LineString, MultiLineString, MultiPolygon, Polygon } from 'geojson';
import {
  COCT_AGOL_LAYERS,
  COCT_ODP_LAYERS,
  fetchWithCoctFailover,
} from '../../registry/gisEndpoints';
import {
  NULL_ISLAND_EPSILON_1E4,
  assertValidLngLat,
  type Wgs84Bbox,
} from '../../utils/coordinateGuards';

export const SIGNAGE_DEFAULT_TIMEOUT_MS = 10_000;
export const SIGNAGE_MAX_RESPONSE_BYTES = 2_000_000;
export const SIGNAGE_CACHE_TTL_MS = 15 * 60 * 1000;
export const SIGNAGE_MAX_ROAD_RECORDS = 150;
export const SIGNAGE_MAX_OVERLAY_RECORDS = 100;
export const SIGNAGE_MAX_RESIDENTIAL_RECORDS = 120;

export type SpatialQueryCoverageStatus = 'LIVE' | 'UNKNOWN_COVERAGE';

export interface SignageSpatialDeps {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  signal?: AbortSignal;
  bypassCache?: boolean;
  /** Optional URL wrapper (e.g., /api/proxy?url=... for browser clients). */
  urlTransformer?: (targetUrl: string) => string;
}

export interface RoadCenterlineSegment {
  objectId: string;
  streetName: string | null;
  routeNumber: string | null;
  maintenanceAuthority: string | null;
  ownership: string | null;
  prowClassCode: string | null;
  speedLimitKmh: number | null;
  isSanral: boolean;
  isArterialOrFreeway: boolean;
  geometry: LineString | MultiLineString | null;
}

export interface ScenicOverlayFeature {
  objectId: string;
  name: string;
  category: 'SCENIC_DRIVE' | 'SCENIC_ROUTE';
  routeClass: string | null;
  sourceUrl: string;
  geometry: LineString | MultiLineString | Polygon | MultiPolygon | null;
}

export interface ParkOverlayFeature {
  objectId: string;
  name: string;
  parkType: string | null;
  geometry: Polygon | MultiPolygon | null;
}

export interface ResidentialParcelZoneFeature {
  objectId: string;
  zoningCode: string;
  zoneCategory: 'SINGLE_RESIDENTIAL' | 'GENERAL_RESIDENTIAL';
  geometry: Polygon | MultiPolygon | null;
}

export interface BoundedQueryResult<T> {
  status: SpatialQueryCoverageStatus;
  records: T[];
  endpointUrl: string;
  envelope: Wgs84Bbox;
  retrievedAt: string;
  fromCache: boolean;
  failureReason: string | null;
}

interface CacheEntry<T> {
  records: T[];
  fetchedAtMs: number;
  retrievedAtIso: string;
}

const spatialQueryCache = new Map<string, CacheEntry<unknown>>();

export function clearSignageSpatialCache(): void {
  spatialQueryCache.clear();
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
 * Validates [longitude, latitude] in EPSG:4326 and builds a bounded WGS84
 * envelope around the point for the specified radius in meters (clamped to
 * [25m, 2500m] so queries never expand into bulk metro-wide downloads).
 */
export function buildBoundedEnvelopeAroundPoint(
  lngLat: readonly [number, number],
  radiusMeters: number,
): Wgs84Bbox {
  assertValidLngLat(lngLat, {
    tolerance: NULL_ISLAND_EPSILON_1E4,
    order: 'null-first',
    requireTuple: true,
    messages: {
      invalidTuple: () => 'Signage spatial query requires a [longitude, latitude] tuple.',
      nullIsland: () => 'Null-Island guardrail: refusing signage spatial query at [0, 0].',
      nonFinite: () => 'Signage spatial query coordinates must be finite numbers.',
      outOfBounds: (lng, lat) =>
        `Signage spatial query coordinates [${lng}, ${lat}] out of EPSG:4326 bounds.`,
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

function buildEnvelopeCacheKey(layerKey: string, envelope: Wgs84Bbox, extra = ''): string {
  const rounded = envelope.map((v) => v.toFixed(4)).join(',');
  return `${layerKey}:${rounded}:${extra}`;
}

function createCombinedSignal(timeoutMs: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) return timeoutSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([externalSignal, timeoutSignal]);
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (externalSignal.aborted || timeoutSignal.aborted) {
    controller.abort();
  } else {
    externalSignal.addEventListener('abort', abort, { once: true });
    timeoutSignal.addEventListener('abort', abort, { once: true });
  }
  return controller.signal;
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
  deps: SignageSpatialDeps,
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
  const timeoutMs = deps.timeoutMs ?? SIGNAGE_DEFAULT_TIMEOUT_MS;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;

  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch implementation is not available');
  }

  const init: RequestInit = {
    method: 'GET',
    headers: { Accept: 'application/geo+json, application/json' },
    signal: createCombinedSignal(timeoutMs, deps.signal),
  };

  const res = deps.urlTransformer
    ? await fetchImpl(requestUrl, init)
    : await fetchWithCoctFailover(requestUrl, init, fetchImpl, (deps.now?.() ?? new Date()).getTime());

  if (!res.ok) {
    throw new Error(`Upstream ArcGIS HTTP ${res.status}`);
  }

  const rawText = await res.text();
  if (rawText.length > SIGNAGE_MAX_RESPONSE_BYTES) {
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

function isSanralRoad(
  maintenanceAuthority: string | null,
  ownership: string | null,
  routeNumber: string | null,
): boolean {
  const combined = `${maintenanceAuthority ?? ''} ${ownership ?? ''}`.toUpperCase();
  if (combined.includes('SANRAL') || combined.includes('NATIONAL ROAD')) {
    return true;
  }
  if (routeNumber && /^N\d{1,2}\b/i.test(routeNumber.trim())) {
    return true;
  }
  return false;
}

function isArterialOrFreewayRoad(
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

function asLineGeometry(geom: Geometry | null | undefined): LineString | MultiLineString | null {
  if (!geom) return null;
  if (geom.type === 'LineString' || geom.type === 'MultiLineString') {
    return geom;
  }
  return null;
}

function asPolygonGeometry(geom: Geometry | null | undefined): Polygon | MultiPolygon | null {
  if (!geom) return null;
  if (geom.type === 'Polygon' || geom.type === 'MultiPolygon') {
    return geom;
  }
  return null;
}

/**
 * Runs a strictly bounded envelope query against COCT_ODP_LAYERS.roadCenterline
 * (ODP_SPLIT_6/FeatureServer/8) to inspect MNT_AUTH, OWNRSHP, PROW_CLSF_CODE,
 * SPD_LMT, and RTE_NR for SANRAL and arterial frontage.
 */
export async function queryBoundedRoadCenterlines(
  lngLat: readonly [number, number],
  radiusMeters = 250,
  deps: SignageSpatialDeps = {},
): Promise<BoundedQueryResult<RoadCenterlineSegment>> {
  const nowDate = deps.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const envelope = buildBoundedEnvelopeAroundPoint(lngLat, radiusMeters);
  const endpointUrl = COCT_ODP_LAYERS.roadCenterline.url;
  const cacheKey = buildEnvelopeCacheKey('roadCenterline', envelope);

  if (!deps.bypassCache) {
    const cached = spatialQueryCache.get(cacheKey) as CacheEntry<RoadCenterlineSegment> | undefined;
    if (cached && nowMs - cached.fetchedAtMs < SIGNAGE_CACHE_TTL_MS) {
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
        resultRecordCount: SIGNAGE_MAX_ROAD_RECORDS,
      },
      deps,
    );

    const records: RoadCenterlineSegment[] = fc.features.map((f: Feature, idx: number) => {
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const maintenanceAuthority = cleanStr(p.MNT_AUTH);
      const ownership = cleanStr(p.OWNRSHP);
      const prowClassCode = cleanStr(p.PROW_CLSF_CODE);
      const routeNumber = cleanStr(p.RTE_NR);
      const speedLimitKmh = parseOptionalPositiveNumber(p.SPD_LMT);

      return {
        objectId: cleanStr(p.OBJECTID) ?? String(idx + 1),
        streetName: cleanStr(p.STR_NAME) ?? cleanStr(p.RD_NAME),
        routeNumber,
        maintenanceAuthority,
        ownership,
        prowClassCode,
        speedLimitKmh,
        isSanral: isSanralRoad(maintenanceAuthority, ownership, routeNumber),
        isArterialOrFreeway: isArterialOrFreewayRoad(prowClassCode, routeNumber, speedLimitKmh),
        geometry: asLineGeometry(f.geometry),
      };
    });

    const retrievedAt = nowDate.toISOString();
    spatialQueryCache.set(cacheKey, {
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
      failureReason: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Runs strictly bounded envelope queries against both Scenic Drives
 * (ODP_SPLIT_12/FeatureServer/34) and Scenic Routes (ODP_SPLIT_6/FeatureServer/5).
 */
export async function queryBoundedScenicOverlays(
  lngLat: readonly [number, number],
  radiusMeters = 150,
  deps: SignageSpatialDeps = {},
): Promise<BoundedQueryResult<ScenicOverlayFeature>> {
  const nowDate = deps.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const envelope = buildBoundedEnvelopeAroundPoint(lngLat, radiusMeters);
  const drivesUrl = COCT_ODP_LAYERS.scenicDrives.url;
  const routesUrl = COCT_ODP_LAYERS.scenicRoutes.url;
  const combinedEndpoint = `${drivesUrl} + ${routesUrl}`;
  const cacheKey = buildEnvelopeCacheKey('scenicOverlays', envelope);

  if (!deps.bypassCache) {
    const cached = spatialQueryCache.get(cacheKey) as CacheEntry<ScenicOverlayFeature> | undefined;
    if (cached && nowMs - cached.fetchedAtMs < SIGNAGE_CACHE_TTL_MS) {
      return {
        status: 'LIVE',
        records: cached.records,
        endpointUrl: combinedEndpoint,
        envelope,
        retrievedAt: cached.retrievedAtIso,
        fromCache: true,
        failureReason: null,
      };
    }
  }

  try {
    const [drivesFc, routesFc] = await Promise.all([
      fetchBoundedArcGisGeoJson(
        drivesUrl,
        envelope,
        { outFields: '*', resultRecordCount: SIGNAGE_MAX_OVERLAY_RECORDS },
        deps,
      ),
      fetchBoundedArcGisGeoJson(
        routesUrl,
        envelope,
        { outFields: '*', resultRecordCount: SIGNAGE_MAX_OVERLAY_RECORDS },
        deps,
      ),
    ]);

    const records: ScenicOverlayFeature[] = [
      ...drivesFc.features.map((f: Feature, idx: number): ScenicOverlayFeature => {
        const p = (f.properties ?? {}) as Record<string, unknown>;
        return {
          objectId: cleanStr(p.OBJECTID) ?? `sd-${idx + 1}`,
          name:
            cleanStr(p.NAME) ??
            cleanStr(p.RD_NAME) ??
            cleanStr(p.STR_NAME) ??
            cleanStr(p.SCENIC_DRV) ??
            `Scenic Drive #${idx + 1}`,
          category: 'SCENIC_DRIVE',
          routeClass: cleanStr(p.CLASS) ?? cleanStr(p.RTE_CLASS) ?? 'Scenic Drive',
          sourceUrl: drivesUrl,
          geometry:
            asLineGeometry(f.geometry) ?? asPolygonGeometry(f.geometry),
        };
      }),
      ...routesFc.features.map((f: Feature, idx: number): ScenicOverlayFeature => {
        const p = (f.properties ?? {}) as Record<string, unknown>;
        return {
          objectId: cleanStr(p.OBJECTID) ?? `sr-${idx + 1}`,
          name:
            cleanStr(p.NAME) ??
            cleanStr(p.ROUTE_NAME) ??
            cleanStr(p.STR_NAME) ??
            `Scenic Route #${idx + 1}`,
          category: 'SCENIC_ROUTE',
          routeClass: cleanStr(p.CLASS) ?? cleanStr(p.SCENIC_CLS) ?? cleanStr(p.TYPE) ?? 'S1/S2',
          sourceUrl: routesUrl,
          geometry:
            asLineGeometry(f.geometry) ?? asPolygonGeometry(f.geometry),
        };
      }),
    ];

    const retrievedAt = nowDate.toISOString();
    spatialQueryCache.set(cacheKey, {
      records,
      fetchedAtMs: nowMs,
      retrievedAtIso: retrievedAt,
    });

    return {
      status: 'LIVE',
      records,
      endpointUrl: combinedEndpoint,
      envelope,
      retrievedAt,
      fromCache: false,
      failureReason: null,
    };
  } catch (err) {
    return {
      status: 'UNKNOWN_COVERAGE',
      records: [],
      endpointUrl: combinedEndpoint,
      envelope,
      retrievedAt: nowDate.toISOString(),
      fromCache: false,
      failureReason: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Runs a strictly bounded envelope query against COCT_ODP_LAYERS.parks
 * (ODP_SPLIT_2/FeatureServer/3).
 */
export async function queryBoundedParksOverlay(
  lngLat: readonly [number, number],
  radiusMeters = 75,
  deps: SignageSpatialDeps = {},
): Promise<BoundedQueryResult<ParkOverlayFeature>> {
  const nowDate = deps.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const envelope = buildBoundedEnvelopeAroundPoint(lngLat, radiusMeters);
  const endpointUrl = COCT_ODP_LAYERS.parks.url;
  const cacheKey = buildEnvelopeCacheKey('parksOverlay', envelope);

  if (!deps.bypassCache) {
    const cached = spatialQueryCache.get(cacheKey) as CacheEntry<ParkOverlayFeature> | undefined;
    if (cached && nowMs - cached.fetchedAtMs < SIGNAGE_CACHE_TTL_MS) {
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
      { outFields: '*', resultRecordCount: SIGNAGE_MAX_OVERLAY_RECORDS },
      deps,
    );

    const records: ParkOverlayFeature[] = fc.features.map((f: Feature, idx: number) => {
      const p = (f.properties ?? {}) as Record<string, unknown>;
      return {
        objectId: cleanStr(p.OBJECTID) ?? `park-${idx + 1}`,
        name:
          cleanStr(p.PARK_NAME) ??
          cleanStr(p.NAME) ??
          cleanStr(p.ACS_NAME) ??
          `Public Park #${idx + 1}`,
        parkType: cleanStr(p.PARK_TYPE) ?? cleanStr(p.TYPE) ?? null,
        geometry: asPolygonGeometry(f.geometry),
      };
    });

    const retrievedAt = nowDate.toISOString();
    spatialQueryCache.set(cacheKey, {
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
      failureReason: err instanceof Error ? err.message : String(err),
    };
  }
}

function classifyResidentialZoneCode(raw: string | null): {
  code: string;
  category: 'SINGLE_RESIDENTIAL' | 'GENERAL_RESIDENTIAL';
} | null {
  if (!raw) return null;
  const upper = raw.toUpperCase();
  const srMatch = upper.match(/\b(SR[12]|SINGLE\s+RESIDENTIAL(?:\s+[12])?)\b/);
  if (srMatch) {
    return {
      code: srMatch[1].startsWith('SR') ? srMatch[1] : 'SR1',
      category: 'SINGLE_RESIDENTIAL',
    };
  }
  const grMatch = upper.match(/\b(GR[1-6]|GENERAL\s+RESIDENTIAL(?:\s+[1-6])?)\b/);
  if (grMatch) {
    return {
      code: grMatch[1].startsWith('GR') ? grMatch[1] : 'GR2',
      category: 'GENERAL_RESIDENTIAL',
    };
  }
  return null;
}

/**
 * Runs a bounded envelope query against COCT_AGOL_LAYERS.zoning to locate
 * nearby Single Residential (SR1/SR2) and General Residential (GR1-GR6)
 * parcels for DOOH LED light-trespass setback evaluation.
 */
export async function queryBoundedNearbyResidentialZones(
  lngLat: readonly [number, number],
  radiusMeters = 150,
  deps: SignageSpatialDeps = {},
): Promise<BoundedQueryResult<ResidentialParcelZoneFeature>> {
  const nowDate = deps.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const envelope = buildBoundedEnvelopeAroundPoint(lngLat, radiusMeters);
  const endpointUrl = COCT_AGOL_LAYERS.zoning.url;
  const cacheKey = buildEnvelopeCacheKey('nearbyResidentialZones', envelope);

  if (!deps.bypassCache) {
    const cached = spatialQueryCache.get(cacheKey) as CacheEntry<ResidentialParcelZoneFeature> | undefined;
    if (cached && nowMs - cached.fetchedAtMs < SIGNAGE_CACHE_TTL_MS) {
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
        outFields: 'OBJECTID,INT_ZONE_DESC,ZONING,ZONE_CODE',
        resultRecordCount: SIGNAGE_MAX_RESIDENTIAL_RECORDS,
      },
      deps,
    );

    const records: ResidentialParcelZoneFeature[] = [];
    for (let idx = 0; idx < fc.features.length; idx++) {
      const f = fc.features[idx];
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const rawZone =
        cleanStr(p.ZONE_CODE) ?? cleanStr(p.ZONING) ?? cleanStr(p.INT_ZONE_DESC);
      const classified = classifyResidentialZoneCode(rawZone);
      if (!classified) continue;
      records.push({
        objectId: cleanStr(p.OBJECTID) ?? `res-${idx + 1}`,
        zoningCode: classified.code,
        zoneCategory: classified.category,
        geometry: asPolygonGeometry(f.geometry),
      });
    }

    const retrievedAt = nowDate.toISOString();
    spatialQueryCache.set(cacheKey, {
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
      failureReason: err instanceof Error ? err.message : String(err),
    };
  }
}
