/**
 * ============================================================
 * FILE: src/server/routes/openDataCatalogRoutes.ts
 * PURPOSE:
 *   Backend Express route for curated Open Data Portal queries:
 *   GET /api/open-data/datasets/:datasetId/query.
 *   Resolves curated dataset IDs server-side to verified CoCT /agsext/,
 *   CoCT ArcGIS Online, and WCG /server2/ endpoints, joins suburb-keyed
 *   tabular datasets to CapeWise's canonical EPSG:4326 suburb polygons,
 *   preserves unjoinable tabular rows with geometry: null, caches responses
 *   with a short in-memory TTL, and returns redacted 502/503 JSON errors.
 *
 * RESPONSIBILITIES:
 *   - Resolve curated dataset IDs strictly from CURATED_OPEN_DATASETS
 *   - Validate and clamp query parameters (limit, bbox, where)
 *   - Join suburb-keyed tables (cct-valuations-2022-2025, cct-suburb-water-billing)
 *     to public/data/suburb-choropleth.geojson polygons with join-coverage metadata
 *   - Preserve tabular rows (geometry: null) for geometryType === 'table' datasets
 *   - Enforce proxy security hygiene (manual redirect block, JSON content-type
 *     check, ArcGIS error detection, redacted 502/503 responses)
 *   - Cache successful query payloads in memory with short TTL and bounded size
 *
 * ARCHITECTURE ROLE:
 *   Server-side route module mounted in server.ts alongside registerSuburbRoutes.
 *   Public route (no requireAuth) to preserve guest map access and landing-page
 *   SpatialStorySection deep links.
 *
 * KEY ELEMENTS:
 *   - SUBURB_JOIN_CONFIG
 *   - joinRowsToSuburbPolygons()
 *   - createOpenDataCatalogQueryHandler()
 *   - registerOpenDataCatalogRoutes()
 *   - clearOpenDataCatalogCache()
 *
 * DEPENDENCIES:
 *   - express, express-rate-limit, geojson
 *   - ../../services/openDataCatalogService.ts (CURATED_OPEN_DATASETS, getOpenDatasetById)
 *   - ./suburbRoutes.ts (loadChoroplethArtifact, normalizeSuburbName)
 *   - ../../types/openData.ts (OpenDatasetFeaturePayload, OpenDatasetJoinCoverage)
 *
 * DATA FLOW:
 *   Input: GET /api/open-data/datasets/:datasetId/query?limit=&bbox=&where=
 *   Output: OpenDatasetFeaturePayload JSON or redacted 4xx/502/503 error JSON
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial implementation to restore all 16 curated open datasets
 *     and preserve suburb choropleth rendering for valuation and water-billing tables.
 *
 * AI AGENT NOTES:
 *   - Never echo raw upstream HTML bodies or raw exception messages to clients.
 *   - Never fabricate coordinates for table datasets.
 *   - Keep this route public (rate-limited) so guest map deep links work.
 * ============================================================
 */

import type { Express, RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Feature, Geometry, Position } from 'geojson';
import {
  CURATED_OPEN_DATASETS,
  getOpenDatasetById,
} from '../../services/openDataCatalogService.ts';
import type {
  OpenDatasetFeaturePayload,
  OpenDatasetItem,
  OpenDatasetJoinCoverage,
} from '../../types/openData.ts';
import {
  loadChoroplethArtifact,
  normalizeSuburbName,
} from './suburbRoutes.ts';

export interface SuburbJoinConfig {
  joinKeyField: string;
}

export const SUBURB_JOIN_CONFIG: Readonly<Record<string, SuburbJoinConfig>> = Object.freeze({
  'cct-valuations-2022-2025': { joinKeyField: 'OFFICIAL_SUBURB' },
  'cct-suburb-water-billing': { joinKeyField: 'SUBURB' },
});

export interface SuburbBoundaryFeature {
  properties: Record<string, unknown>;
  geometry: unknown;
}

export interface OpenDataCatalogRouteDeps {
  fetchImpl?: typeof fetch;
  loadSuburbBoundaries?: () => Promise<SuburbBoundaryFeature[]>;
  timeoutMs?: number;
  cacheTtlMs?: number;
  maxCacheEntries?: number;
  now?: () => number;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 1000;
const MAX_WHERE_LENGTH = 500;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_CACHE_TTL_MS = 120_000; // 2 minutes
const DEFAULT_MAX_CACHE_ENTRIES = 100;

interface CacheEntry {
  expiresAt: number;
  payload: OpenDatasetFeaturePayload;
}

const responseCache = new Map<string, CacheEntry>();

export function clearOpenDataCatalogCache(): void {
  responseCache.clear();
}

const openDataCatalogLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 120,
  message: {
    error: 'RATE_LIMITED',
    message: 'Too many open-data catalog requests. Please try again shortly.',
  },
  validate: { trustProxy: false, forwardedHeader: false },
});

function isJsonMediaType(contentType: string): boolean {
  const mediaType = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!mediaType) return false;
  if (mediaType === 'application/json' || mediaType === 'application/geo+json') {
    return true;
  }
  return mediaType.startsWith('application/') && mediaType.endsWith('+json');
}

function isValidPolygonGeometry(geometry: unknown): geometry is Geometry {
  if (!geometry || typeof geometry !== 'object') return false;
  const g = geometry as { type?: unknown; coordinates?: unknown };
  return (
    (g.type === 'Polygon' || g.type === 'MultiPolygon') &&
    Array.isArray(g.coordinates) &&
    g.coordinates.length > 0
  );
}

function isValidWesternCapePoint(coords: unknown): boolean {
  if (!Array.isArray(coords) || coords.length < 2) return false;
  const [lng, lat] = coords;
  if (typeof lng !== 'number' || typeof lat !== 'number' || !Number.isFinite(lng) || !Number.isFinite(lat)) {
    return false;
  }
  if (Math.abs(lng) < 0.001 && Math.abs(lat) < 0.001) return false; // Null Island
  return lng >= 16 && lng <= 21 && lat >= -36 && lat <= -30;
}

function parseBboxParam(raw: unknown): { ok: true; bbox?: [number, number, number, number] } | { ok: false; message: string } {
  if (raw === undefined || raw === '') return { ok: true };
  if (typeof raw !== 'string') {
    return { ok: false, message: 'Invalid bbox parameter format.' };
  }
  const parts = raw.split(',').map((p) => Number(p.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    return { ok: false, message: 'Bounding box must contain four finite numbers: minLng,minLat,maxLng,maxLat.' };
  }
  const [minLng, minLat, maxLng, maxLat] = parts;
  if (minLng < -180 || maxLng > 180 || minLat < -90 || maxLat > 90 || minLng >= maxLng || minLat >= maxLat) {
    return { ok: false, message: 'Bounding box coordinates are out of valid EPSG:4326 range.' };
  }
  return { ok: true, bbox: [minLng, minLat, maxLng, maxLat] };
}

function parseLimitParam(raw: unknown): { ok: true; limit: number } | { ok: false; message: string } {
  if (raw === undefined || raw === '') return { ok: true, limit: DEFAULT_LIMIT };
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) {
    return { ok: false, message: 'Limit must be a positive integer.' };
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return { ok: false, message: 'Limit must be at least 1.' };
  }
  return { ok: true, limit: Math.min(MAX_LIMIT, parsed) };
}

function collectPositions(coords: unknown, out: Position[]): void {
  if (!Array.isArray(coords) || coords.length === 0) return;
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    out.push(coords as Position);
    return;
  }
  for (const child of coords) {
    collectPositions(child, out);
  }
}

function geometryIntersectsBbox(
  geometry: Geometry,
  bbox: [number, number, number, number]
): boolean {
  if (!('coordinates' in geometry)) return false;
  const positions: Position[] = [];
  collectPositions(geometry.coordinates, positions);
  if (positions.length === 0) return false;

  let gMinLng = Infinity;
  let gMinLat = Infinity;
  let gMaxLng = -Infinity;
  let gMaxLat = -Infinity;

  for (const [lng, lat] of positions) {
    if (lng < gMinLng) gMinLng = lng;
    if (lng > gMaxLng) gMaxLng = lng;
    if (lat < gMinLat) gMinLat = lat;
    if (lat > gMaxLat) gMaxLat = lat;
  }

  const [minLng, minLat, maxLng, maxLat] = bbox;
  return gMaxLng >= minLng && gMinLng <= maxLng && gMaxLat >= minLat && gMinLat <= maxLat;
}

function extractSuburbKeyValue(properties: Record<string, unknown>, joinKeyField: string): string {
  const direct = properties[joinKeyField];
  if (typeof direct === 'string') return direct;
  if (typeof direct === 'number') return String(direct);

  const lowerTarget = joinKeyField.toLowerCase();
  for (const [key, val] of Object.entries(properties)) {
    if (key.toLowerCase() === lowerTarget) {
      if (typeof val === 'string') return val;
      if (typeof val === 'number') return String(val);
    }
  }
  return '';
}

export interface RawTableRow {
  id?: string | number;
  properties: Record<string, unknown>;
}

export function joinRowsToSuburbPolygons(
  rows: RawTableRow[],
  suburbBoundaries: SuburbBoundaryFeature[],
  joinKeyField: string,
  bbox?: [number, number, number, number]
): { features: Feature[]; joinCoverage: OpenDatasetJoinCoverage } {
  const polygonsByNormalizedName = new Map<string, { suburb: string; geometry: Geometry }>();

  for (const boundary of suburbBoundaries) {
    const rawName =
      typeof boundary.properties?.suburb === 'string'
        ? boundary.properties.suburb
        : typeof boundary.properties?.OFC_SBRB_NAME === 'string'
          ? boundary.properties.OFC_SBRB_NAME
          : '';
    const key = normalizeSuburbName(rawName);
    if (!key || !isValidPolygonGeometry(boundary.geometry)) continue;
    if (!polygonsByNormalizedName.has(key)) {
      polygonsByNormalizedName.set(key, {
        suburb: rawName,
        geometry: boundary.geometry,
      });
    }
  }

  const features: Feature[] = [];
  let matchedRows = 0;
  let unmatchedRows = 0;
  const matchedSuburbs = new Set<string>();
  const unmatchedSuburbs = new Set<string>();

  for (const row of rows) {
    const rawSuburb = extractSuburbKeyValue(row.properties, joinKeyField);
    const normalized = normalizeSuburbName(rawSuburb);
    const polygon = normalized ? polygonsByNormalizedName.get(normalized) : undefined;

    if (!polygon) {
      unmatchedRows += 1;
      unmatchedSuburbs.add(normalized || '(blank)');
      continue;
    }

    matchedRows += 1;
    matchedSuburbs.add(normalized);

    if (bbox && !geometryIntersectsBbox(polygon.geometry, bbox)) {
      continue;
    }

    features.push({
      type: 'Feature',
      ...(row.id !== undefined ? { id: row.id } : {}),
      geometry: polygon.geometry,
      properties: {
        ...row.properties,
        _matchedSuburb: polygon.suburb,
      },
    });
  }

  const totalRows = rows.length;
  const coverageRatio = totalRows > 0 ? Number((matchedRows / totalRows).toFixed(4)) : 0;

  return {
    features,
    joinCoverage: {
      joinKeyField,
      totalRows,
      matchedRows,
      unmatchedRows,
      matchedSuburbs: matchedSuburbs.size,
      unmatchedSuburbs: unmatchedSuburbs.size,
      coverageRatio,
    },
  };
}

function normalizeUpstreamRows(data: unknown): RawTableRow[] | null {
  if (!data || typeof data !== 'object') return null;
  const record = data as { type?: unknown; features?: unknown };
  if (!Array.isArray(record.features)) return null;

  return record.features.map((item: unknown, idx: number) => {
    const f = (item && typeof item === 'object' ? item : {}) as {
      id?: string | number;
      properties?: Record<string, unknown> | null;
      attributes?: Record<string, unknown> | null;
    };
    const props =
      f.properties && typeof f.properties === 'object'
        ? f.properties
        : f.attributes && typeof f.attributes === 'object'
          ? f.attributes
          : {};
    return {
      id: f.id ?? (typeof props.OBJECTID === 'number' || typeof props.OBJECTID === 'string' ? props.OBJECTID : idx),
      properties: props,
    };
  });
}

export function buildUpstreamDatasetQueryUrl(
  dataset: OpenDatasetItem,
  options: {
    limit: number;
    where: string;
    bbox?: [number, number, number, number];
    isSuburbJoined: boolean;
  }
): string {
  const isTabularUpstream = dataset.geometryType === 'table' || options.isSuburbJoined;
  const queryParams = new URLSearchParams({
    where: options.where,
    outFields: '*',
    f: 'geojson',
    resultRecordCount: String(options.limit),
  });

  if (!isTabularUpstream) {
    queryParams.set('outSR', '4326');
    if (options.bbox) {
      const [minLng, minLat, maxLng, maxLat] = options.bbox;
      queryParams.set('geometry', `${minLng},${minLat},${maxLng},${maxLat}`);
      queryParams.set('geometryType', 'esriGeometryEnvelope');
      queryParams.set('spatialRel', 'esriSpatialRelIntersects');
      queryParams.set('inSR', '4326');
    }
  }

  return `${dataset.serviceUrl}/${dataset.layerId}/query?${queryParams.toString()}`;
}

export function createOpenDataCatalogQueryHandler(
  deps: OpenDataCatalogRouteDeps = {}
): RequestHandler {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cacheTtlMs = deps.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const maxCacheEntries = deps.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES;
  const now = deps.now ?? Date.now;
  const loadBoundaries =
    deps.loadSuburbBoundaries ??
    (async () => {
      const cached = await loadChoroplethArtifact();
      return cached.artifact.features;
    });

  return async (req, res) => {
    const rawDatasetId = typeof req.params.datasetId === 'string' ? req.params.datasetId.trim() : '';
    const dataset = getOpenDatasetById(rawDatasetId);
    if (!dataset) {
      return res.status(404).json({
        error: 'DATASET_NOT_FOUND',
        message: 'Unknown curated open-data dataset identifier.',
      });
    }

    const limitResult = parseLimitParam(req.query.limit);
    if (limitResult.ok === false) {
      return res.status(400).json({
        error: 'INVALID_LIMIT',
        message: limitResult.message,
      });
    }

    const bboxResult = parseBboxParam(req.query.bbox);
    if (bboxResult.ok === false) {
      return res.status(400).json({
        error: 'INVALID_BBOX',
        message: bboxResult.message,
      });
    }

    const rawWhere = typeof req.query.where === 'string' && req.query.where.trim() ? req.query.where.trim() : '1=1';
    if (rawWhere.length > MAX_WHERE_LENGTH) {
      return res.status(400).json({
        error: 'INVALID_WHERE',
        message: 'Filter clause exceeds maximum allowed length.',
      });
    }

    const cacheKey = `${dataset.id}|${limitResult.limit}|${bboxResult.bbox?.join(',') ?? ''}|${rawWhere}`;
    const currentMs = now();
    const cachedEntry = responseCache.get(cacheKey);
    if (cachedEntry && cachedEntry.expiresAt > currentMs) {
      res.setHeader('X-Cache', 'HIT');
      return res.status(200).json(cachedEntry.payload);
    }
    if (cachedEntry) {
      responseCache.delete(cacheKey);
    }

    const suburbJoin = SUBURB_JOIN_CONFIG[dataset.id];
    const upstreamUrl = buildUpstreamDatasetQueryUrl(dataset, {
      limit: limitResult.limit,
      where: rawWhere,
      bbox: bboxResult.bbox,
      isSuburbJoined: Boolean(suburbJoin),
    });

    let response: globalThis.Response;
    try {
      response = await fetchImpl(upstreamUrl, {
        method: 'GET',
        headers: {
          Accept: 'application/geo+json, application/json',
          'User-Agent': 'CapeWise-OpenDataCatalog/1.0',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err: unknown) {
      const isTimeout =
        err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
      return res.status(isTimeout ? 503 : 502).json({
        error: isTimeout ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_FETCH_FAILED',
        message: isTimeout
          ? 'The municipal open-data service did not respond in time.'
          : 'Unable to reach the municipal open-data service.',
      });
    }

    if (response.status >= 300 && response.status < 400) {
      return res.status(502).json({
        error: 'UPSTREAM_REDIRECT',
        message: 'Upstream open-data service returned an unsupported redirect.',
      });
    }

    if (!response.ok) {
      const isUnavailable = response.status === 503 || response.status === 504;
      return res.status(isUnavailable ? 503 : 502).json({
        error: isUnavailable ? 'UPSTREAM_UNAVAILABLE' : 'UPSTREAM_BAD_GATEWAY',
        message: isUnavailable
          ? 'The municipal open-data service is temporarily unavailable.'
          : 'The municipal open-data service returned an error response.',
      });
    }

    const contentType = response.headers.get('content-type') || '';
    if (!isJsonMediaType(contentType)) {
      return res.status(502).json({
        error: 'UPSTREAM_INVALID_CONTENT_TYPE',
        message: 'Upstream open-data service returned a non-JSON response.',
      });
    }

    let parsed: unknown;
    try {
      const text = await response.text();
      parsed = JSON.parse(text);
    } catch {
      return res.status(502).json({
        error: 'UPSTREAM_INVALID_JSON',
        message: 'Upstream open-data service returned malformed JSON.',
      });
    }

    if (parsed && typeof parsed === 'object' && 'error' in parsed && (parsed as { error?: unknown }).error) {
      return res.status(502).json({
        error: 'UPSTREAM_GIS_ERROR',
        message: 'Upstream geospatial service rejected the dataset query.',
      });
    }

    let features: Feature[] = [];
    let joinCoverage: OpenDatasetJoinCoverage | undefined;

    if (suburbJoin) {
      let suburbBoundaries: SuburbBoundaryFeature[];
      try {
        suburbBoundaries = await loadBoundaries();
      } catch {
        return res.status(503).json({
          error: 'SUBURB_BOUNDARIES_UNAVAILABLE',
          message: 'Canonical suburb boundary polygons are currently unavailable.',
        });
      }

      const rawRows = normalizeUpstreamRows(parsed);
      if (!rawRows) {
        return res.status(502).json({
          error: 'UPSTREAM_INVALID_PAYLOAD',
          message: 'Upstream open-data service returned an unexpected tabular payload.',
        });
      }

      const joined = joinRowsToSuburbPolygons(
        rawRows,
        suburbBoundaries,
        suburbJoin.joinKeyField,
        bboxResult.bbox
      );
      features = joined.features;
      joinCoverage = joined.joinCoverage;
    } else if (dataset.geometryType === 'table') {
      const rawRows = normalizeUpstreamRows(parsed);
      if (!rawRows) {
        return res.status(502).json({
          error: 'UPSTREAM_INVALID_PAYLOAD',
          message: 'Upstream open-data service returned an unexpected tabular payload.',
        });
      }

      features = rawRows.map((row) => ({
        type: 'Feature' as const,
        ...(row.id !== undefined ? { id: row.id } : {}),
        geometry: null as unknown as Geometry,
        properties: row.properties,
      }));
    } else {
      const fc = parsed as { type?: unknown; features?: unknown };
      if (!fc || fc.type !== 'FeatureCollection' || !Array.isArray(fc.features)) {
        return res.status(502).json({
          error: 'UPSTREAM_INVALID_GEOJSON',
          message: 'Upstream geospatial service returned an invalid GeoJSON payload.',
        });
      }

      features = (fc.features as Feature[]).filter((f) => {
        if (!f || !f.geometry) return false;
        if (f.geometry.type === 'Point') {
          return isValidWesternCapePoint(f.geometry.coordinates);
        }
        return true;
      });
    }

    const payload: OpenDatasetFeaturePayload = {
      datasetId: dataset.id,
      datasetTitle: dataset.title,
      featureCollection: {
        type: 'FeatureCollection',
        features,
      },
      fetchedAt: new Date(currentMs).toISOString(),
      recordCount: features.length,
      geometryType: dataset.geometryType,
      color: dataset.color,
      ...(joinCoverage ? { joinCoverage } : {}),
    };

    if (cacheTtlMs > 0) {
      if (responseCache.size >= maxCacheEntries) {
        const oldestKey = responseCache.keys().next().value;
        if (oldestKey !== undefined) {
          responseCache.delete(oldestKey);
        }
      }
      responseCache.set(cacheKey, {
        expiresAt: currentMs + cacheTtlMs,
        payload,
      });
    }

    res.setHeader('X-Cache', 'MISS');
    return res.status(200).json(payload);
  };
}

export function registerOpenDataCatalogRoutes(
  app: Express,
  deps: OpenDataCatalogRouteDeps = {}
): void {
  app.get(
    '/api/open-data/datasets/:datasetId/query',
    openDataCatalogLimiter,
    createOpenDataCatalogQueryHandler(deps)
  );
}

export { CURATED_OPEN_DATASETS };
