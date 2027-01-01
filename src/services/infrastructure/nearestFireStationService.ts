/**
 * ============================================================
 * FILE: src/services/infrastructure/nearestFireStationService.ts
 * PURPOSE:
 *   Looks up the nearest City of Cape Town Fire Station (ODP_SPLIT_5/7)
 *   for an EPSG:4326 coordinate with esapqa <-> citymaps 5-minute failover,
 *   TTL caching, Null-Island rejection, and fail-closed null provenance.
 *
 * RESPONSIBILITIES:
 *   - Validate [lon, lat] EPSG:4326 bounds and reject Null Island [0, 0].
 *   - Query CoCT ODP_SPLIT_5/7 via fetchWithCoctFailover().
 *   - Compute geodesic Haversine distance in metres to the nearest station.
 *   - Return explicit { status: 'unavailable', station: null, reason } on outage.
 *
 * ARCHITECTURE ROLE:
 *   Server-side enrichment helper consumed by /api/context/property-dossier.
 *
 * DEPENDENCIES:
 *   - ../../registry/gisEndpoints (COCT_ODP_LAYERS, fetchWithCoctFailover)
 *   - ../../utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial authoring for Beyond Limits v4 Pillar 2B.
 *   - 2026-12-31: Accept optional caller AbortSignal and timeoutMs budget with
 *     finally cleanup, and expose optional cached provenance flag.
 * ============================================================
 */

import {
  COCT_ODP_LAYERS,
  fetchWithCoctFailover,
} from '../../registry/gisEndpoints.ts';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards.ts';

export interface NearestFireStationSummary {
  status: 'available' | 'unavailable';
  name: string | null;
  distanceMeters: number | null;
  coordinates: [number, number] | null;
  source: string;
  dataset: string;
  retrievedAt: string;
  unavailableReason: string | null;
  cached?: boolean;
}

export interface FindNearestFireStationDeps {
  fetchImpl?: typeof fetch;
  nowMs?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  attemptTimeoutMs?: number;
}

interface FireStationPoint {
  name: string;
  coordinates: [number, number];
}

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_ATTEMPT_TIMEOUT_MS = 5_000;
let cachedStations: { items: FireStationPoint[]; expiresAtMs: number } | null = null;

export function clearNearestFireStationCache(): void {
  cachedStations = null;
}

function isTimeoutOrAbortError(err: unknown): boolean {
  if (err instanceof Error) {
    return err.name === 'AbortError' || err.name === 'TimeoutError';
  }
  if (typeof err === 'object' && err !== null && 'name' in err) {
    const name = String((err as { name: unknown }).name);
    return name === 'AbortError' || name === 'TimeoutError';
  }
  return false;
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
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

export async function findNearestFireStation(
  coordinates: [number, number],
  deps: FindNearestFireStationDeps = {},
): Promise<NearestFireStationSummary> {
  const nowMs = deps.nowMs ?? Date.now();
  const retrievedAt = new Date(nowMs).toISOString();
  const [lon, lat] = coordinates;

  if (!isValidLngLat(lon, lat, NULL_ISLAND_EPSILON_1E4)) {
    return {
      status: 'unavailable',
      name: null,
      distanceMeters: null,
      coordinates: null,
      source: 'City of Cape Town Open Data Portal',
      dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
      retrievedAt,
      unavailableReason: 'invalid_coordinates',
    };
  }

  let stations = cachedStations && cachedStations.expiresAtMs > nowMs ? cachedStations.items : null;
  const fromCache = stations !== null;

  if (!stations) {
    if (deps.signal?.aborted) {
      return {
        status: 'unavailable',
        name: null,
        distanceMeters: null,
        coordinates: null,
        source: 'City of Cape Town Open Data Portal',
        dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
        retrievedAt,
        unavailableReason: 'aborted',
      };
    }

    let effectiveTimeoutMs: number | undefined;
    if (deps.timeoutMs !== undefined) {
      if (!Number.isFinite(deps.timeoutMs) || deps.timeoutMs <= 0) {
        return {
          status: 'unavailable',
          name: null,
          distanceMeters: null,
          coordinates: null,
          source: 'City of Cape Town Open Data Portal',
          dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
          retrievedAt,
          unavailableReason: 'timeout',
        };
      }
      effectiveTimeoutMs = Math.max(1, Math.floor(deps.timeoutMs));
    }
    const attemptTimeoutMs =
      effectiveTimeoutMs !== undefined
        ? Math.min(deps.attemptTimeoutMs ?? effectiveTimeoutMs, effectiveTimeoutMs)
        : (deps.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS);
    const fetchImpl = deps.fetchImpl ?? fetch;
    const controller = new AbortController();
    let timedOut = false;
    const timer =
      effectiveTimeoutMs !== undefined
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, effectiveTimeoutMs)
        : null;
    const onCallerAbort = () => controller.abort(deps.signal?.reason);
    if (deps.signal) {
      deps.signal.addEventListener('abort', onCallerAbort, { once: true });
    }
    try {
      const url =
        `${COCT_ODP_LAYERS.fireStations.url}/query` +
        `?where=1%3D1&outFields=FIRE_STN_NAME&outSR=4326&f=geojson&resultRecordCount=100`;
      const res = await fetchWithCoctFailover(
        url,
        {
          attemptTimeoutMs,
          callerSignal: controller.signal,
          fetchImpl,
          nowMs,
        },
      );
      if (!res.ok) {
        return {
          status: 'unavailable',
          name: null,
          distanceMeters: null,
          coordinates: null,
          source: 'City of Cape Town Open Data Portal',
          dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
          retrievedAt,
          unavailableReason: `http_${res.status}`,
        };
      }
      const json = (await res.json()) as {
        error?: { code?: number; message?: string };
        features?: Array<{
          geometry?: { type?: string; coordinates?: unknown };
          properties?: Record<string, unknown>;
        }>;
      };
      if (json.error) {
        return {
          status: 'unavailable',
          name: null,
          distanceMeters: null,
          coordinates: null,
          source: 'City of Cape Town Open Data Portal',
          dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
          retrievedAt,
          unavailableReason: `arcgis_error_${json.error.code ?? 'unknown'}`,
        };
      }
      const items: FireStationPoint[] = [];
      for (const f of json.features ?? []) {
        const coords = f.geometry?.type === 'Point' && Array.isArray(f.geometry.coordinates)
          ? f.geometry.coordinates
          : null;
        if (!coords || typeof coords[0] !== 'number' || typeof coords[1] !== 'number') continue;
        if (!isValidLngLat(coords[0], coords[1], NULL_ISLAND_EPSILON_1E4)) continue;
        const p = f.properties ?? {};
        const name = String(p.FIRE_STN_NAME ?? 'CoCT Fire Station').trim();
        items.push({ name: name || 'CoCT Fire Station', coordinates: [coords[0], coords[1]] });
      }
      if (items.length === 0) {
        return {
          status: 'unavailable',
          name: null,
          distanceMeters: null,
          coordinates: null,
          source: 'City of Cape Town Open Data Portal',
          dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
          retrievedAt,
          unavailableReason: 'empty_upstream',
        };
      }
      stations = items;
      if (!deps.fetchImpl) {
        cachedStations = { items, expiresAtMs: nowMs + CACHE_TTL_MS };
      }
    } catch (err) {
      const unavailableReason = timedOut
        ? 'timeout'
        : deps.signal?.aborted
          ? 'aborted'
          : isTimeoutOrAbortError(err) || controller.signal.aborted
            ? 'timeout'
            : 'upstream_error';
      return {
        status: 'unavailable',
        name: null,
        distanceMeters: null,
        coordinates: null,
        source: 'City of Cape Town Open Data Portal',
        dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
        retrievedAt,
        unavailableReason,
      };
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
      if (deps.signal) {
        deps.signal.removeEventListener('abort', onCallerAbort);
      }
    }
  }

  let best = stations[0];
  let bestDist = haversineMeters([lon, lat], best.coordinates);
  for (let i = 1; i < stations.length; i += 1) {
    const d = haversineMeters([lon, lat], stations[i].coordinates);
    if (d < bestDist) {
      bestDist = d;
      best = stations[i];
    }
  }

  return {
    status: 'available',
    name: best.name,
    distanceMeters: bestDist,
    coordinates: best.coordinates,
    source: 'City of Cape Town Open Data Portal',
    dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
    retrievedAt,
    unavailableReason: null,
    cached: fromCache,
  };
}
