/**
 * ============================================================
 * FILE: src/server/routes/environmentalHazardsLayerRoute.ts
 * PURPOSE:
 *   Viewport-scoped Express proxy and GeoJSON aggregator for the
 *   GET /api/layers/environmental-hazards endpoint. Queries verified public
 *   City of Cape Town Open Data Portal layers (Wetlands and Coastal Urban Edge)
 *   for the requested EPSG:4326 viewport bounding box only, merges normalized
 *   live features with promulgated statutory COCT_ENVIRONMENTAL_HAZARDS
 *   polygons, and degrades cleanly via per-upstream timeouts and circuit
 *   breakers.
 *
 * RESPONSIBILITIES:
 *   - Validate optional EPSG:4326 viewport bbox query parameter (rejecting
 *     malformed coordinates, Null Island [0,0], and bulk-harvesting spans)
 *   - Query verified CoCT ODP Wetlands (services6.arcgis.com) and Coastal
 *     Urban Edge (citymaps.capetown.gov.za ODP_SPLIT_3/FeatureServer/10)
 *     strictly per viewport with 4s timeouts and redirect: 'manual'
 *   - Maintain per-upstream circuit breakers to shed load quickly during
 *     upstream ArcGIS slowness or outages
 *   - Merge normalized live ODP polygons/polylines with the 7 promulgated
 *     COCT_ENVIRONMENTAL_HAZARDS statutory polygons, tagging every feature
 *     with sourceAuthority, hazardType, and isStatutory
 *   - Enforce COCT_COMMERCIAL_CLEARANCE_APPROVED=false: zero Firestore or
 *     disk persistence and Cache-Control: private, no-store on responses
 *
 * ARCHITECTURE ROLE:
 *   Extracted Express route module mounted at GET /api/layers/environmental-hazards
 *   in server.ts behind mapsLimiter. Independently unit- and integration-testable
 *   without bootstrapping Firebase/Firestore.
 *
 * KEY ELEMENTS:
 *   - COCT_WETLANDS_QUERY_URL, COCT_COASTAL_URBAN_EDGE_QUERY_URL
 *   - UpstreamCircuitBreaker
 *   - parseViewportBbox(), normalizeWetlandFeature(), normalizeCoastalUrbanEdgeFeature()
 *   - createEnvironmentalHazardsLayerHandler()
 *
 * DEPENDENCIES:
 *   - express (Request, Response, RequestHandler)
 *   - geojson (Feature, FeatureCollection, Geometry)
 *   - ../../data/coctEnvironmentalHazards (COCT_ENVIRONMENTAL_HAZARDS)
 *   - ../../config/complianceFlags (COCT_COMMERCIAL_CLEARANCE_APPROVED)
 *
 * DATA FLOW:
 *   Input:  HTTP GET /api/layers/environmental-hazards[?bbox=minLng,minLat,maxLng,maxLat]
 *   Output: Merged GeoJSON FeatureCollection with metadata & degraded-status headers
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to replace dead Flood_Lines_and_Risk_Areas FeatureServer
 *     endpoint with live viewport-scoped CoCT ODP Wetlands + Coastal Urban Edge
 *     proxy merged with promulgated statutory COCT_ENVIRONMENTAL_HAZARDS.
 *
 * AI AGENT NOTES:
 *   - Never persist upstream CoCT ODP geometries to Firestore or disk while
 *     COCT_COMMERCIAL_CLEARANCE_APPROVED is false.
 *   - Keep upstream base URLs hardcoded constants (never accept caller-supplied URLs).
 *   - Keep indicative ODP overlays clearly distinguished from promulgated floodlines.
 * ============================================================
 */

import type { Request, Response as ExpressResponse, RequestHandler } from 'express';
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import { COCT_ENVIRONMENTAL_HAZARDS } from '../../data/coctEnvironmentalHazards.ts';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../../config/complianceFlags.ts';

export const COCT_WETLANDS_QUERY_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Wetlands/FeatureServer/0/query';

export const COCT_COASTAL_URBAN_EDGE_QUERY_URL =
  'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/10/query';

export const DEFAULT_UPSTREAM_TIMEOUT_MS = 4_000;
export const DEFAULT_CIRCUIT_FAILURE_THRESHOLD = 2;
export const DEFAULT_CIRCUIT_COOLDOWN_MS = 60_000;
export const MAX_VIEWPORT_BBOX_SPAN_DEGREES = 2.0;
export const MAX_UPSTREAM_RECORD_COUNT = 250;

export type ViewportBbox = [number, number, number, number];

export type UpstreamKey = 'wetlands' | 'coastal_urban_edge';

export type UpstreamFetchStatus = 'ok' | 'timeout' | 'error' | 'circuit_open' | 'skipped';

export interface UpstreamStatusSummary {
  status: UpstreamFetchStatus;
  featureCount: number;
}

export interface EnvironmentalHazardsResponseMetadata {
  status: 'live' | 'partial' | 'degraded' | 'statutory-only';
  degraded: boolean;
  notice: string | null;
  statutoryFeatureCount: number;
  liveFeatureCount: number;
  bboxApplied: ViewportBbox | null;
  upstreams: {
    wetlands: UpstreamStatusSummary;
    coastalUrbanEdge: UpstreamStatusSummary;
  };
  commercialClearanceApproved: boolean;
}

export interface MergedEnvironmentalHazardsFeatureCollection extends FeatureCollection {
  metadata: EnvironmentalHazardsResponseMetadata;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<globalThis.Response>;

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  cooldownMs?: number;
  now?: () => number;
}

interface CircuitState {
  consecutiveFailures: number;
  openUntilMs: number;
}

export class UpstreamCircuitBreaker {
  private readonly states = new Map<UpstreamKey, CircuitState>();
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly now: () => number;

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = options.failureThreshold ?? DEFAULT_CIRCUIT_FAILURE_THRESHOLD;
    this.cooldownMs = options.cooldownMs ?? DEFAULT_CIRCUIT_COOLDOWN_MS;
    this.now = options.now ?? Date.now;
  }

  public isOpen(key: UpstreamKey): boolean {
    const state = this.states.get(key);
    if (!state) return false;
    if (state.openUntilMs > this.now()) {
      return true;
    }
    return false;
  }

  public recordSuccess(key: UpstreamKey): void {
    this.states.set(key, { consecutiveFailures: 0, openUntilMs: 0 });
  }

  public recordFailure(key: UpstreamKey): void {
    const current = this.states.get(key) ?? { consecutiveFailures: 0, openUntilMs: 0 };
    const nextFailures = current.consecutiveFailures + 1;
    const shouldOpen = nextFailures >= this.failureThreshold;
    this.states.set(key, {
      consecutiveFailures: nextFailures,
      openUntilMs: shouldOpen ? this.now() + this.cooldownMs : 0,
    });
  }

  public reset(): void {
    this.states.clear();
  }
}

export interface ParsedBboxResult {
  ok: boolean;
  bbox: ViewportBbox | null;
  error: string | null;
  tooWide?: boolean;
}

export function parseViewportBbox(rawBbox: unknown): ParsedBboxResult {
  if (rawBbox === undefined || rawBbox === null || rawBbox === '') {
    return { ok: true, bbox: null, error: null };
  }
  if (typeof rawBbox !== 'string') {
    return { ok: false, bbox: null, error: 'Invalid bbox parameter. Expected minLng,minLat,maxLng,maxLat.' };
  }

  const parts = rawBbox.split(',').map((part) => Number(part.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    return { ok: false, bbox: null, error: 'Invalid bbox parameter. Expected 4 finite numbers.' };
  }

  const [minLng, minLat, maxLng, maxLat] = parts;
  if (minLng < -180 || maxLng > 180 || minLat < -90 || maxLat > 90) {
    return { ok: false, bbox: null, error: 'Bbox coordinates out of EPSG:4326 range.' };
  }
  if (minLng >= maxLng || minLat >= maxLat) {
    return { ok: false, bbox: null, error: 'Bbox min coordinates must be less than max coordinates.' };
  }
  if (minLng === 0 && minLat === 0 && maxLng === 0 && maxLat === 0) {
    return { ok: false, bbox: null, error: 'Invalid zero bounding box.' };
  }

  const lngSpan = maxLng - minLng;
  const latSpan = maxLat - minLat;
  if (lngSpan > MAX_VIEWPORT_BBOX_SPAN_DEGREES || latSpan > MAX_VIEWPORT_BBOX_SPAN_DEGREES) {
    return {
      ok: true,
      bbox: null,
      error: null,
      tooWide: true,
    };
  }

  return { ok: true, bbox: [minLng, minLat, maxLng, maxLat], error: null };
}

function isValidPosition(pos: unknown): pos is Position {
  if (!Array.isArray(pos) || pos.length < 2) return false;
  const lng = Number(pos[0]);
  const lat = Number(pos[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (Math.abs(lng) < 1e-6 && Math.abs(lat) < 1e-6) return false;
  return lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90;
}

function hasValidCoordinates(geometry: Geometry | null | undefined, allowedTypes: ReadonlySet<string>): boolean {
  if (!geometry || !allowedTypes.has(geometry.type)) return false;
  if (geometry.type === 'Polygon') {
    return (
      Array.isArray(geometry.coordinates) &&
      geometry.coordinates.length > 0 &&
      Array.isArray(geometry.coordinates[0]) &&
      geometry.coordinates[0].length >= 4 &&
      geometry.coordinates[0].every(isValidPosition)
    );
  }
  if (geometry.type === 'MultiPolygon') {
    return (
      Array.isArray(geometry.coordinates) &&
      geometry.coordinates.length > 0 &&
      geometry.coordinates.every(
        (poly) =>
          Array.isArray(poly) &&
          poly.length > 0 &&
          Array.isArray(poly[0]) &&
          poly[0].length >= 4 &&
          poly[0].every(isValidPosition)
      )
    );
  }
  if (geometry.type === 'LineString') {
    return (
      Array.isArray(geometry.coordinates) &&
      geometry.coordinates.length >= 2 &&
      geometry.coordinates.every(isValidPosition)
    );
  }
  if (geometry.type === 'MultiLineString') {
    return (
      Array.isArray(geometry.coordinates) &&
      geometry.coordinates.length > 0 &&
      geometry.coordinates.every(
        (line) => Array.isArray(line) && line.length >= 2 && line.every(isValidPosition)
      )
    );
  }
  return false;
}

function pickFirstString(props: Record<string, unknown>, keys: readonly string[], fallback: string): string {
  for (const key of keys) {
    const val = props[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return fallback;
}

const POLYGON_GEOMETRY_TYPES: ReadonlySet<string> = new Set(['Polygon', 'MultiPolygon']);
const POLYLINE_GEOMETRY_TYPES: ReadonlySet<string> = new Set(['LineString', 'MultiLineString']);

export function normalizeStatutoryFeature(feature: Feature): Feature {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  return {
    type: 'Feature',
    id: feature.id ?? String(props.hazardId ?? ''),
    properties: {
      ...props,
      sourceAuthority: String(props.sourceAuthority ?? 'City of Cape Town'),
      hazardType: String(props.hazardType ?? 'flood_1_100'),
      isStatutory: true,
      layerClassification: 'promulgated_statutory',
    },
    geometry: feature.geometry,
  };
}

export function normalizeWetlandFeature(raw: unknown, index: number): Feature | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as { id?: unknown; properties?: unknown; geometry?: Geometry | null };
  if (!hasValidCoordinates(candidate.geometry, POLYGON_GEOMETRY_TYPES)) {
    return null;
  }

  const rawProps =
    candidate.properties && typeof candidate.properties === 'object'
      ? (candidate.properties as Record<string, unknown>)
      : {};
  const objectId = rawProps.OBJECTID ?? rawProps.objectid ?? candidate.id ?? index + 1;
  const hazardId = `coct-odp-wetland-${String(objectId)}`;
  const wetlandName = pickFirstString(
    rawProps,
    ['WETLAND_NAME', 'NAME', 'WET_NAME', 'HGM_TYPE', 'WET_TYPE', 'TYPE'],
    'CoCT Mapped Wetland (Indicative)'
  );

  return {
    type: 'Feature',
    id: hazardId,
    properties: {
      hazardId,
      hazardType: 'wetland_indicative',
      category: 'WETLAND_INDICATIVE',
      recurrenceIntervalYears: null,
      watercourseOrReach: wetlandName,
      sourceAuthority: 'City of Cape Town Open Data Portal (Indicative Wetlands)',
      gazetteRef: 'CoCT Open Data Portal — Wetlands FeatureServer (Indicative)',
      regulatoryNotice:
        'Indicative City of Cape Town Open Data Portal wetland boundary. Not a promulgated 1:50 or 1:100-year floodline.',
      developmentRestricted: false,
      isStatutory: false,
      layerClassification: 'indicative_odp',
    },
    geometry: candidate.geometry as Geometry,
  };
}

export function normalizeCoastalUrbanEdgeFeature(raw: unknown, index: number): Feature | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as { id?: unknown; properties?: unknown; geometry?: Geometry | null };
  if (!hasValidCoordinates(candidate.geometry, POLYLINE_GEOMETRY_TYPES)) {
    return null;
  }

  const rawProps =
    candidate.properties && typeof candidate.properties === 'object'
      ? (candidate.properties as Record<string, unknown>)
      : {};
  const objectId = rawProps.OBJECTID ?? rawProps.objectid ?? candidate.id ?? index + 1;
  const hazardId = `coct-odp-coastal-edge-${String(objectId)}`;
  const edgeLabel = pickFirstString(
    rawProps,
    ['NAME', 'LABEL', 'DESC', 'DESCRIPTION', 'EDGE_TYPE', 'TYPE'],
    'CoCT Coastal Urban Edge (Indicative)'
  );

  return {
    type: 'Feature',
    id: hazardId,
    properties: {
      hazardId,
      hazardType: 'coastal_urban_edge',
      category: 'COASTAL_URBAN_EDGE',
      recurrenceIntervalYears: null,
      watercourseOrReach: edgeLabel,
      sourceAuthority: 'City of Cape Town Open Data Portal (Indicative Coastal Urban Edge)',
      gazetteRef: 'CoCT Open Data Portal — Coastal Urban Edge (Indicative)',
      regulatoryNotice:
        'Indicative City of Cape Town Coastal Urban Edge line. Distinct from promulgated statutory coastal setback lines and floodlines.',
      developmentRestricted: false,
      isStatutory: false,
      layerClassification: 'indicative_odp',
    },
    geometry: candidate.geometry as Geometry,
  };
}

function buildArcGisViewportQueryUrl(baseUrl: string, bbox: ViewportBbox): string {
  const url = new URL(baseUrl);
  url.searchParams.set('f', 'geojson');
  url.searchParams.set('where', '1=1');
  url.searchParams.set('geometry', bbox.join(','));
  url.searchParams.set('geometryType', 'esriGeometryEnvelope');
  url.searchParams.set('inSR', '4326');
  url.searchParams.set('outSR', '4326');
  url.searchParams.set('spatialRel', 'esriSpatialRelIntersects');
  url.searchParams.set('outFields', '*');
  url.searchParams.set('resultRecordCount', String(MAX_UPSTREAM_RECORD_COUNT));
  return url.toString();
}

function isJsonOrGeoJsonContentType(contentType: string): boolean {
  const mediaType = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!mediaType) return true;
  return (
    mediaType === 'application/json' ||
    mediaType === 'application/geo+json' ||
    (mediaType.startsWith('application/') && mediaType.endsWith('+json'))
  );
}

interface UpstreamQueryOutcome {
  status: UpstreamFetchStatus;
  features: Feature[];
}

async function queryUpstreamGeoJson(
  key: UpstreamKey,
  baseUrl: string,
  bbox: ViewportBbox,
  normalizer: (raw: unknown, index: number) => Feature | null,
  deps: {
    fetchImpl: FetchLike;
    timeoutMs: number;
    circuitBreaker: UpstreamCircuitBreaker;
  }
): Promise<UpstreamQueryOutcome> {
  if (deps.circuitBreaker.isOpen(key)) {
    return { status: 'circuit_open', features: [] };
  }

  const targetUrl = buildArcGisViewportQueryUrl(baseUrl, bbox);

  try {
    const response = await deps.fetchImpl(targetUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/geo+json, application/json',
        'User-Agent': 'CapeWise-GIS/1.0 (CoCT-ODP-Viewport-Proxy)',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(deps.timeoutMs),
    });

    if (response.status >= 300 && response.status < 400) {
      deps.circuitBreaker.recordFailure(key);
      return { status: 'error', features: [] };
    }

    if (!response.ok) {
      deps.circuitBreaker.recordFailure(key);
      return { status: 'error', features: [] };
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!isJsonOrGeoJsonContentType(contentType)) {
      deps.circuitBreaker.recordFailure(key);
      return { status: 'error', features: [] };
    }

    const payload = (await response.json()) as {
      error?: unknown;
      features?: unknown[];
    };

    if (!payload || typeof payload !== 'object' || payload.error || !Array.isArray(payload.features)) {
      deps.circuitBreaker.recordFailure(key);
      return { status: 'error', features: [] };
    }

    const normalized: Feature[] = [];
    for (let i = 0; i < payload.features.length && normalized.length < MAX_UPSTREAM_RECORD_COUNT; i++) {
      const feature = normalizer(payload.features[i], i);
      if (feature) {
        normalized.push(feature);
      }
    }

    deps.circuitBreaker.recordSuccess(key);
    return { status: 'ok', features: normalized };
  } catch (err: unknown) {
    deps.circuitBreaker.recordFailure(key);
    const isTimeout =
      err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
    return { status: isTimeout ? 'timeout' : 'error', features: [] };
  }
}

export interface EnvironmentalHazardsLayerDeps {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  circuitBreaker?: UpstreamCircuitBreaker;
  wetlandsUrl?: string;
  coastalUrbanEdgeUrl?: string;
}

export function createEnvironmentalHazardsLayerHandler(
  deps: EnvironmentalHazardsLayerDeps = {}
): RequestHandler {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const circuitBreaker = deps.circuitBreaker ?? new UpstreamCircuitBreaker();
  const wetlandsUrl = deps.wetlandsUrl ?? COCT_WETLANDS_QUERY_URL;
  const coastalUrbanEdgeUrl = deps.coastalUrbanEdgeUrl ?? COCT_COASTAL_URBAN_EDGE_QUERY_URL;

  const statutoryFeatures: Feature[] = COCT_ENVIRONMENTAL_HAZARDS.features.map((feature) =>
    normalizeStatutoryFeature(feature)
  );

  return async (req: Request, res: ExpressResponse) => {
    // Enforce COCT_COMMERCIAL_CLEARANCE_APPROVED=false: never cache or persist bulk ODP data.
    res.setHeader('Cache-Control', COCT_COMMERCIAL_CLEARANCE_APPROVED ? 'private, max-age=120' : 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const parsedBbox = parseViewportBbox((req.query as Record<string, unknown>)?.bbox);
    if (parsedBbox.ok === false) {
      return res.status(400).json({
        error: parsedBbox.error ?? 'Invalid bbox parameter.',
        code: 'INVALID_BBOX',
      });
    }

    const bbox = parsedBbox.bbox;
    if (!bbox) {
      res.setHeader('X-Capewise-Layer-Status', 'statutory-only');
      res.setHeader('X-Capewise-Degraded', 'false');
      const body: MergedEnvironmentalHazardsFeatureCollection = {
        type: 'FeatureCollection',
        features: statutoryFeatures,
        metadata: {
          status: 'statutory-only',
          degraded: false,
          notice: parsedBbox.tooWide
            ? 'Zoom in to load live City of Cape Town wetlands and coastal urban edge overlays; showing promulgated statutory hazard zones.'
            : null,
          statutoryFeatureCount: statutoryFeatures.length,
          liveFeatureCount: 0,
          bboxApplied: null,
          upstreams: {
            wetlands: { status: 'skipped', featureCount: 0 },
            coastalUrbanEdge: { status: 'skipped', featureCount: 0 },
          },
          commercialClearanceApproved: COCT_COMMERCIAL_CLEARANCE_APPROVED,
        },
      };
      return res.status(200).json(body);
    }

    const [wetlandsOutcome, coastalEdgeOutcome] = await Promise.all([
      queryUpstreamGeoJson('wetlands', wetlandsUrl, bbox, normalizeWetlandFeature, {
        fetchImpl,
        timeoutMs,
        circuitBreaker,
      }),
      queryUpstreamGeoJson(
        'coastal_urban_edge',
        coastalUrbanEdgeUrl,
        bbox,
        normalizeCoastalUrbanEdgeFeature,
        {
          fetchImpl,
          timeoutMs,
          circuitBreaker,
        }
      ),
    ]);

    const wetlandsOk = wetlandsOutcome.status === 'ok';
    const coastalEdgeOk = coastalEdgeOutcome.status === 'ok';

    const degradedReasons: string[] = [];
    if (!wetlandsOk) degradedReasons.push(`wetlands:${wetlandsOutcome.status}`);
    if (!coastalEdgeOk) degradedReasons.push(`coastal_urban_edge:${coastalEdgeOutcome.status}`);

    let layerStatus: 'live' | 'partial' | 'degraded';
    let degraded = false;
    let notice: string | null = null;

    if (wetlandsOk && coastalEdgeOk) {
      layerStatus = 'live';
    } else if (wetlandsOk || coastalEdgeOk) {
      layerStatus = 'partial';
      degraded = true;
      notice =
        'One live City of Cape Town Open Data Portal overlay is temporarily unavailable; promulgated statutory hazard zones remain active.';
    } else {
      layerStatus = 'degraded';
      degraded = true;
      notice =
        'Live City of Cape Town Open Data Portal overlays are temporarily unavailable; showing promulgated statutory hazard zones.';
    }

    res.setHeader('X-Capewise-Layer-Status', layerStatus);
    res.setHeader('X-Capewise-Degraded', degraded ? 'true' : 'false');
    if (degradedReasons.length > 0) {
      res.setHeader('X-Capewise-Degraded-Reason', degradedReasons.join(','));
    }

    const liveFeatures = [...wetlandsOutcome.features, ...coastalEdgeOutcome.features];
    const merged: MergedEnvironmentalHazardsFeatureCollection = {
      type: 'FeatureCollection',
      features: [...statutoryFeatures, ...liveFeatures],
      metadata: {
        status: layerStatus,
        degraded,
        notice,
        statutoryFeatureCount: statutoryFeatures.length,
        liveFeatureCount: liveFeatures.length,
        bboxApplied: bbox,
        upstreams: {
          wetlands: {
            status: wetlandsOutcome.status,
            featureCount: wetlandsOutcome.features.length,
          },
          coastalUrbanEdge: {
            status: coastalEdgeOutcome.status,
            featureCount: coastalEdgeOutcome.features.length,
          },
        },
        commercialClearanceApproved: COCT_COMMERCIAL_CLEARANCE_APPROVED,
      },
    };

    return res.status(200).json(merged);
  };
}
