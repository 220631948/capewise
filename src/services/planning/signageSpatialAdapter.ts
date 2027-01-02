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
import type { Feature, Geometry, LineString, MultiLineString, MultiPolygon, Polygon } from 'geojson';
import {
  COCT_AGOL_LAYERS,
  COCT_AGSEXT_FAILOVER_BASE,
  COCT_AGSEXT_THEME_BASE,
  COCT_ODP_LAYERS,
  type ArcGisLayerEndpoint,
} from '../../registry/gisEndpoints';
import type { ConnectorFieldProjectionSpec } from '../../source_connectors/cctOpenDataClient';
import {
  NULL_ISLAND_EPSILON_1E4,
  assertValidLngLat,
  type Wgs84Bbox,
} from '../../utils/coordinateGuards';
import {
  DEGRADED_CACHE_TTL_MS,
  createTwoTierTtlCache,
  queryCoctOdpLayer,
  type CoctOdpQueryResult,
} from '../coctOdpQueryClient';

export const SIGNAGE_DEFAULT_TIMEOUT_MS = 10_000;
export const SIGNAGE_MAX_RESPONSE_BYTES = 2_000_000;
export const SIGNAGE_CACHE_TTL_MS = 15 * 60 * 1000;
export const SIGNAGE_MAX_PAGES = 5;
export const SIGNAGE_MAX_ROAD_RECORDS = 150;
export const SIGNAGE_MAX_OVERLAY_RECORDS = 100;
export const SIGNAGE_MAX_RESIDENTIAL_RECORDS = 120;

export const SIGNAGE_ROAD_CENTERLINE_OUT_FIELDS =
  'OBJECTID,ROAD_NAME,RTE_NR,MNT_AUTH,OWNRSHP,PROW_CLSF_CODE,SPD_LMT';
export const SIGNAGE_SCENIC_DRIVES_OUT_FIELDS = 'OBJECTID,SCN_DRV_NM,LYR_NM';
export const SIGNAGE_SCENIC_ROUTES_OUT_FIELDS = 'OBJECTID,STDY_NAME,SGMN_NAME,CTGR';
export const SIGNAGE_PARKS_OUT_FIELDS = 'OBJECTID,PARK_NAME,LU_PARK_TYPE';
export const SIGNAGE_RESIDENTIAL_ZONING_OUT_FIELDS =
  'OBJECTID,INT_ZONE_CODE,INT_ZONE_DESC,INT_ZONE_VALUE';

export const SIGNAGE_FIELD_PROJECTIONS: readonly ConnectorFieldProjectionSpec[] = [
  {
    id: 'signage_road_centerline',
    constantName: 'SIGNAGE_ROAD_CENTERLINE_OUT_FIELDS',
    endpoint: COCT_ODP_LAYERS.roadCenterline.url,
    outFields: SIGNAGE_ROAD_CENTERLINE_OUT_FIELDS,
    requiredFields: [
      'OBJECTID',
      'ROAD_NAME',
      'RTE_NR',
      'MNT_AUTH',
      'OWNRSHP',
      'PROW_CLSF_CODE',
      'SPD_LMT',
    ],
  },
  {
    id: 'signage_scenic_drives',
    constantName: 'SIGNAGE_SCENIC_DRIVES_OUT_FIELDS',
    endpoint: COCT_ODP_LAYERS.scenicDrives.url,
    outFields: SIGNAGE_SCENIC_DRIVES_OUT_FIELDS,
    requiredFields: ['OBJECTID', 'SCN_DRV_NM', 'LYR_NM'],
  },
  {
    id: 'signage_scenic_routes',
    constantName: 'SIGNAGE_SCENIC_ROUTES_OUT_FIELDS',
    endpoint: COCT_ODP_LAYERS.scenicRoutes.url,
    outFields: SIGNAGE_SCENIC_ROUTES_OUT_FIELDS,
    requiredFields: ['OBJECTID', 'STDY_NAME', 'SGMN_NAME', 'CTGR'],
  },
  {
    id: 'signage_parks',
    constantName: 'SIGNAGE_PARKS_OUT_FIELDS',
    endpoint: COCT_ODP_LAYERS.parks.url,
    outFields: SIGNAGE_PARKS_OUT_FIELDS,
    requiredFields: ['OBJECTID', 'PARK_NAME', 'LU_PARK_TYPE'],
  },
  {
    id: 'signage_residential_zoning',
    constantName: 'SIGNAGE_RESIDENTIAL_ZONING_OUT_FIELDS',
    endpoint: COCT_AGOL_LAYERS.zoning.url,
    outFields: SIGNAGE_RESIDENTIAL_ZONING_OUT_FIELDS,
    requiredFields: ['OBJECTID', 'INT_ZONE_CODE', 'INT_ZONE_DESC', 'INT_ZONE_VALUE'],
  },
];

export type SpatialQueryCoverageStatus = 'LIVE' | 'UNKNOWN_COVERAGE';

export interface SignageSpatialDeps {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  maxPages?: number;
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

const spatialQueryCache = createTwoTierTtlCache<BoundedQueryResult<unknown>>({
  healthyTtlMs: SIGNAGE_CACHE_TTL_MS,
  degradedTtlMs: DEGRADED_CACHE_TTL_MS,
});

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

function resolveEndpointHosts(endpoint: ArcGisLayerEndpoint): readonly string[] {
  if (endpoint.serviceUrl.startsWith(COCT_AGSEXT_THEME_BASE)) {
    return [
      endpoint.serviceUrl,
      `${COCT_AGSEXT_FAILOVER_BASE}${endpoint.serviceUrl.slice(COCT_AGSEXT_THEME_BASE.length)}`,
    ];
  }
  return [endpoint.serviceUrl];
}

async function queryBoundedSignageLayer(
  endpoint: ArcGisLayerEndpoint,
  envelope: Wgs84Bbox,
  options: {
    outFields: string;
    resultRecordCount: number;
    where?: string;
    returnGeometry?: boolean;
  },
  deps: SignageSpatialDeps,
  nowMs: number,
): Promise<CoctOdpQueryResult<Feature>> {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      features: [],
      truncated: false,
      pagesFetched: 0,
      reason: 'upstream_error',
      errorMessage: 'fetch implementation is not available',
    };
  }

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

  return queryCoctOdpLayer<Feature>({
    hosts: resolveEndpointHosts(endpoint),
    layerId: endpoint.layerId,
    params,
    fetchImpl,
    timeoutMs: deps.timeoutMs ?? SIGNAGE_DEFAULT_TIMEOUT_MS,
    maxResponseBytes: SIGNAGE_MAX_RESPONSE_BYTES,
    maxPages: deps.maxPages ?? SIGNAGE_MAX_PAGES,
    nowMs,
    urlTransformer: deps.urlTransformer,
  });
}

function buildDegradedResult<T>(
  endpointUrl: string,
  envelope: Wgs84Bbox,
  retrievedAt: string,
  failureReason: string,
): BoundedQueryResult<T> {
  return {
    status: 'UNKNOWN_COVERAGE',
    records: [],
    endpointUrl,
    envelope,
    retrievedAt,
    fromCache: false,
    failureReason,
  };
}

function formatTruncationReason(layerLabel: string, queryRes: CoctOdpQueryResult<Feature>): string {
  const detail = queryRes.errorMessage ? ` (${queryRes.errorMessage})` : '';
  return `${layerLabel} envelope query truncated after ${queryRes.pagesFetched} page(s); exceeded transfer limit${detail}.`;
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
  const retrievedAt = nowDate.toISOString();
  const envelope = buildBoundedEnvelopeAroundPoint(lngLat, radiusMeters);
  const endpoint = COCT_ODP_LAYERS.roadCenterline;
  const endpointUrl = endpoint.url;
  const cacheKey = buildEnvelopeCacheKey('roadCenterline', envelope);

  if (!deps.bypassCache) {
    const cached = spatialQueryCache.get(cacheKey, nowMs) as
      | BoundedQueryResult<RoadCenterlineSegment>
      | undefined;
    if (cached) {
      return { ...cached, fromCache: true };
    }
  }

  const queryRes = await queryBoundedSignageLayer(
    endpoint,
    envelope,
    {
      outFields: SIGNAGE_ROAD_CENTERLINE_OUT_FIELDS,
      resultRecordCount: SIGNAGE_MAX_ROAD_RECORDS,
    },
    deps,
    nowMs,
  );

  if (!queryRes.ok) {
    const degraded = buildDegradedResult<RoadCenterlineSegment>(
      endpointUrl,
      envelope,
      retrievedAt,
      queryRes.errorMessage ?? 'Upstream ArcGIS road centerline query failed.',
    );
    spatialQueryCache.set(cacheKey, degraded, nowMs, { degraded: true });
    return degraded;
  }

  if (queryRes.truncated) {
    const degraded = buildDegradedResult<RoadCenterlineSegment>(
      endpointUrl,
      envelope,
      retrievedAt,
      formatTruncationReason('Road centerline', queryRes),
    );
    spatialQueryCache.set(cacheKey, degraded, nowMs, { degraded: true });
    return degraded;
  }

  const records: RoadCenterlineSegment[] = queryRes.features.map((f: Feature, idx: number) => {
    const p = (f.properties ?? {}) as Record<string, unknown>;
    const maintenanceAuthority = cleanStr(p.MNT_AUTH);
    const ownership = cleanStr(p.OWNRSHP);
    const prowClassCode = cleanStr(p.PROW_CLSF_CODE);
    const routeNumber = cleanStr(p.RTE_NR);
    const speedLimitKmh = parseOptionalPositiveNumber(p.SPD_LMT);

    return {
      objectId: cleanStr(p.OBJECTID) ?? String(idx + 1),
      streetName: cleanStr(p.ROAD_NAME),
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

  const liveResult: BoundedQueryResult<RoadCenterlineSegment> = {
    status: 'LIVE',
    records,
    endpointUrl,
    envelope,
    retrievedAt,
    fromCache: false,
    failureReason: null,
  };
  spatialQueryCache.set(cacheKey, liveResult, nowMs, { degraded: false });
  return liveResult;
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
  const retrievedAt = nowDate.toISOString();
  const envelope = buildBoundedEnvelopeAroundPoint(lngLat, radiusMeters);
  const drivesEndpoint = COCT_ODP_LAYERS.scenicDrives;
  const routesEndpoint = COCT_ODP_LAYERS.scenicRoutes;
  const drivesUrl = drivesEndpoint.url;
  const routesUrl = routesEndpoint.url;
  const combinedEndpoint = `${drivesUrl} + ${routesUrl}`;
  const cacheKey = buildEnvelopeCacheKey('scenicOverlays', envelope);

  if (!deps.bypassCache) {
    const cached = spatialQueryCache.get(cacheKey, nowMs) as
      | BoundedQueryResult<ScenicOverlayFeature>
      | undefined;
    if (cached) {
      return { ...cached, fromCache: true };
    }
  }

  const [drivesRes, routesRes] = await Promise.all([
    queryBoundedSignageLayer(
      drivesEndpoint,
      envelope,
      {
        outFields: SIGNAGE_SCENIC_DRIVES_OUT_FIELDS,
        resultRecordCount: SIGNAGE_MAX_OVERLAY_RECORDS,
      },
      deps,
      nowMs,
    ),
    queryBoundedSignageLayer(
      routesEndpoint,
      envelope,
      {
        outFields: SIGNAGE_SCENIC_ROUTES_OUT_FIELDS,
        resultRecordCount: SIGNAGE_MAX_OVERLAY_RECORDS,
      },
      deps,
      nowMs,
    ),
  ]);

  if (!drivesRes.ok || !routesRes.ok) {
    const reasons: string[] = [];
    if (!drivesRes.ok) {
      reasons.push(`Scenic Drives: ${drivesRes.errorMessage ?? 'upstream error'}`);
    }
    if (!routesRes.ok) {
      reasons.push(`Scenic Routes: ${routesRes.errorMessage ?? 'upstream error'}`);
    }
    const degraded = buildDegradedResult<ScenicOverlayFeature>(
      combinedEndpoint,
      envelope,
      retrievedAt,
      reasons.join('; '),
    );
    spatialQueryCache.set(cacheKey, degraded, nowMs, { degraded: true });
    return degraded;
  }

  if (drivesRes.truncated || routesRes.truncated) {
    const reasons: string[] = [];
    if (drivesRes.truncated) {
      reasons.push(formatTruncationReason('Scenic Drives', drivesRes));
    }
    if (routesRes.truncated) {
      reasons.push(formatTruncationReason('Scenic Routes', routesRes));
    }
    const degraded = buildDegradedResult<ScenicOverlayFeature>(
      combinedEndpoint,
      envelope,
      retrievedAt,
      reasons.join(' '),
    );
    spatialQueryCache.set(cacheKey, degraded, nowMs, { degraded: true });
    return degraded;
  }

  const records: ScenicOverlayFeature[] = [
    ...drivesRes.features.map((f: Feature, idx: number): ScenicOverlayFeature => {
      const p = (f.properties ?? {}) as Record<string, unknown>;
      return {
        objectId: cleanStr(p.OBJECTID) ?? `sd-${idx + 1}`,
        name: cleanStr(p.SCN_DRV_NM) ?? cleanStr(p.LYR_NM) ?? `Scenic Drive #${idx + 1}`,
        category: 'SCENIC_DRIVE',
        routeClass: cleanStr(p.LYR_NM) ?? 'Scenic Drive',
        sourceUrl: drivesUrl,
        geometry: asLineGeometry(f.geometry) ?? asPolygonGeometry(f.geometry),
      };
    }),
    ...routesRes.features.map((f: Feature, idx: number): ScenicOverlayFeature => {
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const studyName = cleanStr(p.STDY_NAME);
      const segmentName = cleanStr(p.SGMN_NAME);
      const routeName =
        studyName && segmentName && studyName !== segmentName
          ? `${studyName} — ${segmentName}`
          : (segmentName ?? studyName ?? `Scenic Route #${idx + 1}`);
      return {
        objectId: cleanStr(p.OBJECTID) ?? `sr-${idx + 1}`,
        name: routeName,
        category: 'SCENIC_ROUTE',
        routeClass: cleanStr(p.CTGR) ?? 'S1/S2',
        sourceUrl: routesUrl,
        geometry: asLineGeometry(f.geometry) ?? asPolygonGeometry(f.geometry),
      };
    }),
  ];

  const liveResult: BoundedQueryResult<ScenicOverlayFeature> = {
    status: 'LIVE',
    records,
    endpointUrl: combinedEndpoint,
    envelope,
    retrievedAt,
    fromCache: false,
    failureReason: null,
  };
  spatialQueryCache.set(cacheKey, liveResult, nowMs, { degraded: false });
  return liveResult;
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
  const retrievedAt = nowDate.toISOString();
  const envelope = buildBoundedEnvelopeAroundPoint(lngLat, radiusMeters);
  const endpoint = COCT_ODP_LAYERS.parks;
  const endpointUrl = endpoint.url;
  const cacheKey = buildEnvelopeCacheKey('parksOverlay', envelope);

  if (!deps.bypassCache) {
    const cached = spatialQueryCache.get(cacheKey, nowMs) as
      | BoundedQueryResult<ParkOverlayFeature>
      | undefined;
    if (cached) {
      return { ...cached, fromCache: true };
    }
  }

  const queryRes = await queryBoundedSignageLayer(
    endpoint,
    envelope,
    {
      outFields: SIGNAGE_PARKS_OUT_FIELDS,
      resultRecordCount: SIGNAGE_MAX_OVERLAY_RECORDS,
    },
    deps,
    nowMs,
  );

  if (!queryRes.ok) {
    const degraded = buildDegradedResult<ParkOverlayFeature>(
      endpointUrl,
      envelope,
      retrievedAt,
      queryRes.errorMessage ?? 'Upstream ArcGIS parks query failed.',
    );
    spatialQueryCache.set(cacheKey, degraded, nowMs, { degraded: true });
    return degraded;
  }

  if (queryRes.truncated) {
    const degraded = buildDegradedResult<ParkOverlayFeature>(
      endpointUrl,
      envelope,
      retrievedAt,
      formatTruncationReason('Parks overlay', queryRes),
    );
    spatialQueryCache.set(cacheKey, degraded, nowMs, { degraded: true });
    return degraded;
  }

  const records: ParkOverlayFeature[] = queryRes.features.map((f: Feature, idx: number) => {
    const p = (f.properties ?? {}) as Record<string, unknown>;
    return {
      objectId: cleanStr(p.OBJECTID) ?? `park-${idx + 1}`,
      name: cleanStr(p.PARK_NAME) ?? `Public Park #${idx + 1}`,
      parkType: cleanStr(p.LU_PARK_TYPE),
      geometry: asPolygonGeometry(f.geometry),
    };
  });

  const liveResult: BoundedQueryResult<ParkOverlayFeature> = {
    status: 'LIVE',
    records,
    endpointUrl,
    envelope,
    retrievedAt,
    fromCache: false,
    failureReason: null,
  };
  spatialQueryCache.set(cacheKey, liveResult, nowMs, { degraded: false });
  return liveResult;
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
  const retrievedAt = nowDate.toISOString();
  const envelope = buildBoundedEnvelopeAroundPoint(lngLat, radiusMeters);
  const endpoint = COCT_AGOL_LAYERS.zoning;
  const endpointUrl = endpoint.url;
  const cacheKey = buildEnvelopeCacheKey('nearbyResidentialZones', envelope);

  if (!deps.bypassCache) {
    const cached = spatialQueryCache.get(cacheKey, nowMs) as
      | BoundedQueryResult<ResidentialParcelZoneFeature>
      | undefined;
    if (cached) {
      return { ...cached, fromCache: true };
    }
  }

  const queryRes = await queryBoundedSignageLayer(
    endpoint,
    envelope,
    {
      outFields: SIGNAGE_RESIDENTIAL_ZONING_OUT_FIELDS,
      resultRecordCount: SIGNAGE_MAX_RESIDENTIAL_RECORDS,
    },
    deps,
    nowMs,
  );

  if (!queryRes.ok) {
    const degraded = buildDegradedResult<ResidentialParcelZoneFeature>(
      endpointUrl,
      envelope,
      retrievedAt,
      queryRes.errorMessage ?? 'Upstream ArcGIS zoning query failed.',
    );
    spatialQueryCache.set(cacheKey, degraded, nowMs, { degraded: true });
    return degraded;
  }

  if (queryRes.truncated) {
    const degraded = buildDegradedResult<ResidentialParcelZoneFeature>(
      endpointUrl,
      envelope,
      retrievedAt,
      formatTruncationReason('Residential zoning', queryRes),
    );
    spatialQueryCache.set(cacheKey, degraded, nowMs, { degraded: true });
    return degraded;
  }

  const records: ResidentialParcelZoneFeature[] = [];
  for (let idx = 0; idx < queryRes.features.length; idx++) {
    const f = queryRes.features[idx];
    const p = (f.properties ?? {}) as Record<string, unknown>;
    const classified =
      classifyResidentialZoneCode(cleanStr(p.INT_ZONE_CODE)) ??
      classifyResidentialZoneCode(cleanStr(p.INT_ZONE_DESC));
    if (!classified) continue;
    records.push({
      objectId: cleanStr(p.OBJECTID) ?? `res-${idx + 1}`,
      zoningCode: classified.code,
      zoneCategory: classified.category,
      geometry: asPolygonGeometry(f.geometry),
    });
  }

  const liveResult: BoundedQueryResult<ResidentialParcelZoneFeature> = {
    status: 'LIVE',
    records,
    endpointUrl,
    envelope,
    retrievedAt,
    fromCache: false,
    failureReason: null,
  };
  spatialQueryCache.set(cacheKey, liveResult, nowMs, { degraded: false });
  return liveResult;
}
