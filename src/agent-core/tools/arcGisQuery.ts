/**
 * ============================================================
 * FILE: src/agent-core/tools/arcGisQuery.ts
 * PURPOSE:
 *   Shared helper for issuing FeatureServer (ArcGIS REST) queries from
 *   agent tools against City of Cape Town (CoCT) Open Data Portal
 *   endpoints, always requesting WGS84 (outSR=4326) GeoJSON output.
 *   Encapsulates URL construction, query parameter encoding, and the
 *   null-island / range guardrails mandated by AGENTS.md section 2.
 *
 * RESPONSIBILITIES:
 *   - Build ArcGIS REST FeatureServer query URLs with geometry filters.
 *   - Enforce EPSG:4326 output (outSR=4326, f=geojson, geometryType).
 *   - Provide a curated CoCT endpoint map for the agent tool registry.
 *   - Validate [lng,lat] centers against [-180,180] x [-90,90] and
 *     reject the Null-Island [0,0] degenerate center.
 *
 * ARCHITECTURE ROLE:
 *   Imported only by src/agent-core/tools/* that talk to CoCT ODP.
 *   Uses the injected fetch from AgentEngineDeps so no global/fetch
 *   assumptions leak into the shared package. Egress hosts are declared
 *   in the egress field of each tool (CapeWise egress allowlist).
 *
 * KEY ELEMENTS:
 *   - COCT_FEATURE_ENDPOINTS: canonical Property/Zoning layer URLs.
 *   - assertValidCenter(): EPSG:4326 + Null-Island guardrails.
 *   - queryFeatureServer(): generic GET query returning GeoJSON.
 *
 * DEPENDENCIES:
 *   - geojson types
 *   - ../types (LngLat, AgentEngineDeps)
 *
 * DATA FLOW:
 *   Input:
 *     endpoint string, query params (geometry, outFields, limit), deps.fetch
 *   Output:
 *     Parsed GeoJSON FeatureCollection JSON (raw unknown, typed at call site)
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added optional orderByFields support to FeatureQueryParams
 *     and queryFeatureServer, and validated HTTP 200 JSON responses so ArcGIS
 *     { error } payloads and missing features arrays throw immediately.
 *   - 2026-12-30: Added optional caller AbortSignal support to FeatureQueryParams
 *     and queryFeatureServer, composing caller cancellation with the 8-second
 *     default timeout via AbortSignal.any (with an AbortController + setTimeout
 *     fallback).
 *   - 2026-09-06: Initial extraction for the agent-core tool skeleton.
 *     Uses direct FeatureServer URLs (public, CORS-open) rather than the
 *     /api/proxy contract, which is not yet documented for agent use.
 *
 * AI AGENT NOTES:
 *   - ArcGIS REST returns [x, y] = [lng, lat] when outSR=4326; never
 *     transpose.
 *   - resultRecordCount is capped here to protect demo budgets; raise the
 *     caller-supplied limit, not this floor.
 *   - geometryType=esriGeometryPolygon requires an esri polygon ({rings,
 *     spatialReference:{wkid:4326}}); toEsriPolygonGeometry converts GeoJSON
 *     coordinates. ArcGIS also requires a where clause (1=1 is emitted).
 * ============================================================
 */
import type { FeatureCollection, Position } from 'geojson';
import type { LngLat } from '../types';
import {
  NULL_ISLAND_EPSILON_EXACT,
  assertValidLngLat as assertValidLngLatGuard,
  validateWgs84Bbox,
  type Wgs84Bbox,
} from '../../utils/coordinateGuards';

export const COCT_FEATURE_ENDPOINTS = {
  parcels:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0',
  zoning:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0',
} as const;

const DEFAULT_FEATURE_QUERY_TIMEOUT_MS = 8_000;

function assertValidCenter(lngLat: LngLat): void {
  assertValidLngLatGuard(lngLat, {
    tolerance: NULL_ISLAND_EPSILON_EXACT,
    order: 'null-first',
    messages: {
      nullIsland: () =>
        'Null-Island guardrail: refusing to run spatial analysis centered on [0,0]',
      nonFinite: () => 'center must contain finite numbers',
      outOfBounds: (lng, lat) =>
        `center out of range: lng ${lng} ([-180,180]), lat ${lat} ([-90,90])`,
    },
  });
}

function toEsriPolygonGeometry(polygonJson: unknown): string {
  if (!polygonJson || typeof polygonJson !== 'object') {
    throw new Error('polygonJson must be a polygon geometry object');
  }
  const poly = polygonJson as {
    rings?: Position[][];
    coordinates?: Position[][];
  };
  const rings = poly.rings ?? poly.coordinates;
  if (!Array.isArray(rings) || rings.length === 0) {
    throw new Error('polygon geometry must contain non-empty rings');
  }
  return JSON.stringify({ rings, spatialReference: { wkid: 4326 } });
}

export interface ArcGisFeatureCollection extends FeatureCollection {
  exceededTransferLimit?: boolean;
  properties?: {
    exceededTransferLimit?: boolean;
    [key: string]: unknown;
  };
}

export interface FeatureQueryParams {
  center?: LngLat;
  polygonJson?: unknown;
  bbox?: Wgs84Bbox;
  outFields?: string[];
  orderByFields?: string;
  maxFeatures?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

function createTimeoutError(timeoutMs: number): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException(
      `FeatureServer query timed out after ${timeoutMs}ms`,
      'TimeoutError'
    );
  }
  const err = new Error(`FeatureServer query timed out after ${timeoutMs}ms`);
  err.name = 'TimeoutError';
  return err;
}

function composeFeatureQuerySignal(
  timeoutMs: number,
  callerSignal?: AbortSignal
): { signal?: AbortSignal; cleanup: () => void } {
  const hasTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0;

  if (!hasTimeout) {
    return { signal: callerSignal, cleanup: () => {} };
  }

  if (!callerSignal) {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      return { signal: AbortSignal.timeout(timeoutMs), cleanup: () => {} };
    }
    if (typeof AbortController === 'undefined') {
      return { cleanup: () => {} };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(createTimeoutError(timeoutMs));
    }, timeoutMs);
    return {
      signal: controller.signal,
      cleanup: () => clearTimeout(timer),
    };
  }

  if (
    typeof AbortSignal !== 'undefined' &&
    typeof AbortSignal.timeout === 'function' &&
    typeof AbortSignal.any === 'function'
  ) {
    return {
      signal: AbortSignal.any([callerSignal, AbortSignal.timeout(timeoutMs)]),
      cleanup: () => {},
    };
  }

  if (typeof AbortController === 'undefined') {
    return { signal: callerSignal, cleanup: () => {} };
  }

  const controller = new AbortController();
  if (callerSignal.aborted) {
    controller.abort(callerSignal.reason);
    return { signal: controller.signal, cleanup: () => {} };
  }

  const onCallerAbort = () => {
    clearTimeout(timer);
    controller.abort(callerSignal.reason);
  };
  const timer = setTimeout(() => {
    callerSignal.removeEventListener('abort', onCallerAbort);
    controller.abort(createTimeoutError(timeoutMs));
  }, timeoutMs);

  callerSignal.addEventListener('abort', onCallerAbort, { once: true });

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      callerSignal.removeEventListener('abort', onCallerAbort);
    },
  };
}

export async function queryFeatureServer(
  endpoint: string,
  params: FeatureQueryParams,
  fetcher: typeof fetch
): Promise<ArcGisFeatureCollection> {
  const query = new URLSearchParams();
  query.set('where', '1=1');
  query.set('f', 'geojson');
  query.set('outSR', '4326');
  query.set('inSR', '4326');
  query.set('outFields', params.outFields?.join(',') ?? '*');
  if (params.orderByFields && params.orderByFields.trim()) {
    query.set('orderByFields', params.orderByFields.trim());
  }
  query.set(
    'resultRecordCount',
    String(Math.min(params.maxFeatures ?? 50, 200))
  );

  if (params.bbox !== undefined) {
    const validation = validateWgs84Bbox(params.bbox);
    if (!validation.valid) {
      throw new Error(validation.reason);
    }
    const [xmin, ymin, xmax, ymax] = validation.bbox;
    query.set('geometryType', 'esriGeometryEnvelope');
    query.set('spatialRel', 'esriSpatialRelIntersects');
    query.set(
      'geometry',
      JSON.stringify({ xmin, ymin, xmax, ymax, spatialReference: { wkid: 4326 } })
    );
  } else if (params.polygonJson !== undefined) {
    query.set('geometryType', 'esriGeometryPolygon');
    query.set('spatialRel', 'esriSpatialRelIntersects');
    query.set('geometry', toEsriPolygonGeometry(params.polygonJson));
  } else if (params.center !== undefined) {
    assertValidCenter(params.center);
    query.set('geometryType', 'esriGeometryPoint');
    query.set('geometry', `{"x":${params.center[0]},"y":${params.center[1]}}`);
  }

  const timeoutMs = params.timeoutMs ?? DEFAULT_FEATURE_QUERY_TIMEOUT_MS;
  const { signal, cleanup } = composeFeatureQuerySignal(timeoutMs, params.signal);
  const fetchInit: RequestInit = {
    headers: { Accept: 'application/geo+json, application/json' },
    ...(signal ? { signal } : {}),
  };

  try {
    const response = await fetcher(`${endpoint}/query?${query.toString()}`, fetchInit);
    if (!response.ok) {
      throw new Error(
        `FeatureServer query failed (${response.status}): ${response.statusText}`
      );
    }
    const raw = (await response.json()) as unknown;
    if (!raw || typeof raw !== 'object') {
      throw new Error('FeatureServer query returned an invalid JSON payload');
    }
    const payload = raw as {
      error?: { code?: unknown; message?: unknown };
      features?: unknown;
    };
    if (payload.error) {
      const errCode =
        payload.error.code !== undefined && payload.error.code !== null
          ? String(payload.error.code)
          : 'unknown';
      const errMsg =
        typeof payload.error.message === 'string' && payload.error.message.trim()
          ? payload.error.message.trim()
          : 'Unknown ArcGIS FeatureServer error';
      throw new Error(`FeatureServer query error (${errCode}): ${errMsg}`);
    }
    if (!Array.isArray(payload.features)) {
      throw new Error('FeatureServer query response missing features array');
    }
    return payload as ArcGisFeatureCollection;
  } finally {
    cleanup();
  }
}

export { assertValidCenter };