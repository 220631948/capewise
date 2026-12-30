/**
 * ============================================================
 * FILE: src/server/services/agentToolAdapters.ts
 * PURPOSE:
 *   Shared server-side dependency adapters injected into AgentEngine
 *   (`POST /api/agent/run` and `POST /api/agent/stream`) for:
 *     - `deps.parcelLookup`: live CoCT Property FeatureServer parcel resolution
 *       by `erfNo` (`PRTY_NMBR`) or `[lng, lat]` WGS84 point.
 *     - `deps.neighborhoodLookup`: in-process server-side Places API (New) and
 *       Firestore `placeCache` lookup reusing `searchNearbyPlacesForEnrichment`
 *       with fixtures disabled and zero loopback HTTP calls.
 *
 * RESPONSIBILITIES:
 *   - Keep `src/agent-core/` free of Express and Firebase imports by hosting
 *     server runtime wiring here.
 *   - Sanitize `erfNo` before constructing ArcGIS REST `where` clauses.
 *   - Propagate `ctx.signal` and enforce request timeouts on CoCT queries.
 *   - Return clean misses (`null`) for zero-feature parcel queries and
 *     fail-closed `status: 'unavailable'` for missing/failing Places providers.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by `server.ts` (`POST /api/agent/run`, `createAgentStreamHandlers`)
 *   and `src/server/routes/agentStreamRoutes.ts`.
 *
 * KEY ELEMENTS:
 *   - createServerParcelLookup
 *   - createServerNeighborhoodLookup
 *
 * DEPENDENCIES:
 *   - firebase-admin/firestore (type Firestore)
 *   - ../../agent-core/types.ts (AgentEngineDeps, Feature, FeatureCollection)
 *   - ../../agent-core/tools/arcGisQuery.ts (COCT_FEATURE_ENDPOINTS, assertValidCenter)
 *   - ../../agent-core/tools/cctFeatureTools.ts (CCT_PARCEL_OUT_FIELDS)
 *   - ../routes/placesRoutes.ts (searchNearbyPlacesForEnrichment)
 * ============================================================
 */

import type { Firestore } from 'firebase-admin/firestore';
import type {
  AgentEngineDeps,
  Feature,
  FeatureCollection,
} from '../../agent-core/types.ts';
import {
  COCT_FEATURE_ENDPOINTS,
  assertValidCenter,
} from '../../agent-core/tools/arcGisQuery.ts';
import { CCT_PARCEL_OUT_FIELDS } from '../../agent-core/tools/cctFeatureTools.ts';
import {
  searchNearbyPlacesForEnrichment,
  type NearbyPlacesEnrichmentOptions,
  type NearbyPlacesEnrichmentResult,
} from '../routes/placesRoutes.ts';

const DEFAULT_PARCEL_LOOKUP_TIMEOUT_MS = 8_000;
const SAFE_ERF_PATTERN = /^[A-Za-z0-9\-/]+$/;

export interface ServerParcelLookupOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface ServerNeighborhoodLookupOptions {
  getDb: () => Firestore | null;
  lookupPlaces?: (
    options: NearbyPlacesEnrichmentOptions
  ) => Promise<NearbyPlacesEnrichmentResult>;
  timeoutMs?: number;
}

function normalizeErfNumber(raw: string): string | null {
  const stripped = raw.trim().replace(/^erf[\s#:-]*/i, '').trim();
  if (!stripped || stripped.length > 64) {
    return null;
  }
  if (!SAFE_ERF_PATTERN.test(stripped)) {
    return null;
  }
  return stripped;
}

function combineAbortSignals(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number
): AbortSignal | undefined {
  const hasTimeout =
    typeof AbortSignal !== 'undefined' &&
    typeof AbortSignal.timeout === 'function' &&
    timeoutMs > 0;
  const timeoutSignal = hasTimeout ? AbortSignal.timeout(timeoutMs) : undefined;

  if (callerSignal && timeoutSignal) {
    if (typeof AbortSignal.any === 'function') {
      return AbortSignal.any([callerSignal, timeoutSignal]);
    }
    return callerSignal;
  }
  return callerSignal ?? timeoutSignal;
}

async function queryCoctParcelFeature(
  query: URLSearchParams,
  fetchImpl: typeof fetch,
  signal: AbortSignal | undefined
): Promise<Feature | null> {
  const init: RequestInit = {
    headers: { Accept: 'application/geo+json, application/json' },
    ...(signal ? { signal } : {}),
  };
  const response = await fetchImpl(
    `${COCT_FEATURE_ENDPOINTS.parcels}/query?${query.toString()}`,
    init
  );
  if (!response.ok) {
    throw new Error(
      `CoCT parcel lookup failed (${response.status}): ${response.statusText}`
    );
  }
  const fc = (await response.json()) as FeatureCollection | null;
  if (!fc || !Array.isArray(fc.features) || fc.features.length === 0) {
    return null;
  }
  return fc.features[0] ?? null;
}

/**
 * Creates a server-side `deps.parcelLookup` adapter backed by the live City of
 * Cape Town Property FeatureServer (`COCT_FEATURE_ENDPOINTS.parcels`).
 */
export function createServerParcelLookup(
  options: ServerParcelLookupOptions = {}
): NonNullable<AgentEngineDeps['parcelLookup']> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options.timeoutMs ?? DEFAULT_PARCEL_LOOKUP_TIMEOUT_MS;

  return async (input, ctx) => {
    const signal = combineAbortSignals(ctx.signal, timeoutMs);

    if (typeof input.erfNo === 'string' && input.erfNo.trim().length > 0) {
      const normalizedErf = normalizeErfNumber(input.erfNo);
      if (normalizedErf) {
        const erfQuery = new URLSearchParams({
          where: `PRTY_NMBR='${normalizedErf}'`,
          f: 'geojson',
          outSR: '4326',
          inSR: '4326',
          outFields: CCT_PARCEL_OUT_FIELDS.join(','),
          resultRecordCount: '1',
        });
        const erfHit = await queryCoctParcelFeature(erfQuery, fetchImpl, signal);
        if (erfHit) {
          return erfHit;
        }
      }
    }

    if (input.lngLat) {
      assertValidCenter(input.lngLat);
      const pointQuery = new URLSearchParams({
        where: '1=1',
        f: 'geojson',
        outSR: '4326',
        inSR: '4326',
        outFields: CCT_PARCEL_OUT_FIELDS.join(','),
        resultRecordCount: '1',
        geometryType: 'esriGeometryPoint',
        geometry: `{"x":${input.lngLat[0]},"y":${input.lngLat[1]}}`,
      });
      return queryCoctParcelFeature(pointQuery, fetchImpl, signal);
    }

    return null;
  };
}

/**
 * Creates an in-process `deps.neighborhoodLookup` adapter backed by the server's
 * Places API (New) and Firestore `placeCache` lookup logic. Never performs
 * loopback HTTP calls and strictly disables `CAPE_TOWN_RECORDED_PLACES` fixtures.
 */
export function createServerNeighborhoodLookup(
  options: ServerNeighborhoodLookupOptions
): NonNullable<AgentEngineDeps['neighborhoodLookup']> {
  const lookupPlaces = options.lookupPlaces ?? searchNearbyPlacesForEnrichment;

  return async (input, ctx) => {
    const result = await lookupPlaces({
      lat: input.center[1],
      lng: input.center[0],
      tenantId: ctx.tenantId || 'default',
      parcelId: input.parcelId,
      radiusMeters: input.radiusMeters,
      categories: input.categories,
      db: options.getDb(),
      timeoutMs: options.timeoutMs,
      allowFixture: false,
    });

    if (
      result.status !== 'available' ||
      result.provider === 'none' ||
      result.provider === 'fixture'
    ) {
      return {
        status: 'unavailable',
        places: [],
        provider: 'none',
        cached: false,
        reason: result.reason || 'Live places provider unavailable.',
      };
    }

    return {
      status: 'available',
      places: result.places.filter((p) => p.source !== 'fixture'),
      provider: result.provider,
      cached: result.cached,
    };
  };
}
