/**
 * ============================================================
 * FILE: src/services/spatialNeighborCoordinator.ts
 * PURPOSE:
 *   Shared in-flight deduplication, reference-counted cancellation, and
 *   bounded short-TTL in-memory cache for CoCT spatial neighbor queries.
 *   Prevents redundant FeatureServer requests when users drag radius
 *   sliders, toggle between recently inspected parcels, or narrow a
 *   previously fetched search radius.
 *
 * RESPONSIBILITIES:
 *   - Key spatial queries by rounded EPSG:4326 [lng, lat] coordinates
 *     and clamped remote radius in meters.
 *   - Maintain a bounded LRU in-memory cache with a short TTL so long
 *     map sessions neither leak memory nor serve stale data indefinitely.
 *   - Satisfy narrower-radius requests on the same parcel from a valid
 *     cached wider-radius response only when that entry is verified complete.
 *   - Deduplicate concurrent in-flight requests for the same parcel and
 *     exact radius with reference-counted AbortController cancellation so
 *     one unmounting subscriber does not abort another.
 *   - Provide a deterministic reset helper for unit tests.
 *
 * ARCHITECTURE ROLE:
 *   Framework-free client service consumed by src/hooks/useCadastreComparables.ts
 *   to coordinate Phase 2 CoCT FeatureServer spatial neighbor fetches across
 *   ValuationTab and ComparableSalesPanel.
 *
 * KEY ELEMENTS:
 *   - createSpatialNeighborCoordinator(options?)
 *   - querySpatialNeighbors(request)
 *   - resetSpatialNeighborCoordinator()
 *   - DEFAULT_SPATIAL_CACHE_MAX_ENTRIES, DEFAULT_SPATIAL_CACHE_TTL_MS
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript / Web AbortController API)
 *
 * DATA FLOW:
 *   Input:
 *     center [lng, lat], radiusMeters, optional AbortSignal, queryFn
 *   Output:
 *     { neighbors, fromCache } resolved from cache, shared in-flight
 *     request, or a newly initiated upstream fetch.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added complete and completeUpToRadiusMeters coverage bounds
 *     to CacheEntry, gated wider-radius cache reuse on verified coverage, and
 *     restricted in-flight deduplication to exact coordKey + radiusMeters.
 *   - 2026-12-30: Initial creation implementing bounded LRU/TTL cache,
 *     wider-radius reuse, in-flight deduplication, and ref-counted aborts.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of React or browser-only DOM APIs.
 *   - Always call resetSpatialNeighborCoordinator() in unit test teardown
 *     when testing remote fetch behavior deterministically.
 * ============================================================
 */

export const DEFAULT_SPATIAL_CACHE_MAX_ENTRIES = 64;
export const DEFAULT_SPATIAL_CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes
const COORD_PRECISION_DIGITS = 5; // ~1.1 m precision at Cape Town latitudes

export interface SpatialNeighborCoordinatorOptions {
  maxEntries?: number;
  ttlMs?: number;
  now?: () => number;
}

export interface SpatialNeighborCoverageResult<T> {
  neighbors: T[];
  complete: boolean;
  completeUpToRadiusMeters: number;
}

export interface SpatialNeighborFetchResponse<T> {
  neighbors: T[];
  complete: boolean;
  completeUpToRadiusMeters?: number;
}

export interface SpatialNeighborQueryRequest<T> {
  center: readonly [number, number];
  radiusMeters: number;
  signal?: AbortSignal;
  queryFn: (
    center: [number, number],
    radiusMeters: number,
    signal: AbortSignal
  ) => Promise<SpatialNeighborCoverageResult<T> | SpatialNeighborFetchResponse<T> | T[]>;
}

export interface SpatialNeighborQueryResult<T> {
  neighbors: T[];
  fromCache: boolean;
  complete: boolean;
  completeUpToRadiusMeters: number;
}

interface CacheEntry<T> {
  key: string;
  coordKey: string;
  radiusMeters: number;
  neighbors: T[];
  complete: boolean;
  completeUpToRadiusMeters: number;
  expiresAt: number;
}

interface InFlightEntry<T> {
  key: string;
  coordKey: string;
  radiusMeters: number;
  controller: AbortController;
  subscribers: number;
  promise: Promise<SpatialNeighborCoverageResult<T>>;
}

export interface SpatialNeighborCoordinator {
  query: <T>(
    request: SpatialNeighborQueryRequest<T>
  ) => Promise<SpatialNeighborQueryResult<T>>;
  reset: () => void;
  getStats: () => { cacheSize: number; inFlightCount: number };
}

function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error) {
    return reason;
  }
  if (typeof DOMException !== 'undefined') {
    return new DOMException('The operation was aborted.', 'AbortError');
  }
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

export function buildSpatialCoordKey(center: readonly [number, number]): string {
  const [lng, lat] = center;
  return `${lng.toFixed(COORD_PRECISION_DIGITS)},${lat.toFixed(COORD_PRECISION_DIGITS)}`;
}

export function createSpatialNeighborCoordinator(
  options: SpatialNeighborCoordinatorOptions = {}
): SpatialNeighborCoordinator {
  const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_SPATIAL_CACHE_MAX_ENTRIES);
  const ttlMs = Math.max(0, options.ttlMs ?? DEFAULT_SPATIAL_CACHE_TTL_MS);
  const now = options.now ?? (() => Date.now());

  const cache = new Map<string, CacheEntry<unknown>>();
  const inFlight = new Map<string, InFlightEntry<unknown>>();

  const pruneExpired = (currentTime: number): void => {
    for (const [key, entry] of cache.entries()) {
      if (entry.expiresAt <= currentTime) {
        cache.delete(key);
      }
    }
  };

  const touchLru = (key: string, entry: CacheEntry<unknown>): void => {
    cache.delete(key);
    cache.set(key, entry);
  };

  const findCached = <T>(
    coordKey: string,
    radiusMeters: number,
    exactKey: string
  ): CacheEntry<T> | null => {
    const currentTime = now();
    const exact = cache.get(exactKey);
    if (exact) {
      if (exact.expiresAt > currentTime) {
        touchLru(exactKey, exact);
        return exact as CacheEntry<T>;
      }
      cache.delete(exactKey);
    }

    // Reuse a valid cached wider-radius entry only when its verified coverage
    // bounds cover the requested radius.
    let bestKey: string | null = null;
    let bestEntry: CacheEntry<unknown> | null = null;

    for (const [key, entry] of cache.entries()) {
      if (entry.expiresAt <= currentTime) {
        cache.delete(key);
        continue;
      }
      if (
        entry.coordKey === coordKey &&
        entry.radiusMeters >= radiusMeters &&
        (entry.complete === true || entry.completeUpToRadiusMeters >= radiusMeters)
      ) {
        if (!bestEntry || entry.radiusMeters < bestEntry.radiusMeters) {
          bestKey = key;
          bestEntry = entry;
        }
      }
    }

    if (bestKey && bestEntry) {
      touchLru(bestKey, bestEntry);
      return bestEntry as CacheEntry<T>;
    }

    return null;
  };

  const writeCache = <T>(
    key: string,
    coordKey: string,
    radiusMeters: number,
    result: SpatialNeighborCoverageResult<T>
  ): void => {
    if (ttlMs <= 0) return;
    const currentTime = now();
    pruneExpired(currentTime);

    if (cache.has(key)) {
      cache.delete(key);
    } else if (cache.size >= maxEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) {
        cache.delete(oldestKey);
      }
    }

    cache.set(key, {
      key,
      coordKey,
      radiusMeters,
      neighbors: result.neighbors,
      complete: result.complete,
      completeUpToRadiusMeters: result.completeUpToRadiusMeters,
      expiresAt: currentTime + ttlMs,
    });
  };

  const findInFlight = <T>(
    coordKey: string,
    radiusMeters: number,
    exactKey: string
  ): InFlightEntry<T> | null => {
    const exact = inFlight.get(exactKey);
    if (
      exact &&
      !exact.controller.signal.aborted &&
      exact.coordKey === coordKey &&
      exact.radiusMeters === radiusMeters
    ) {
      return exact as InFlightEntry<T>;
    }
    return null;
  };

  const query = <T>(
    request: SpatialNeighborQueryRequest<T>
  ): Promise<SpatialNeighborQueryResult<T>> => {
    const { center, radiusMeters, signal, queryFn } = request;

    if (signal?.aborted) {
      return Promise.reject(createAbortError(signal.reason));
    }

    const roundedRadiusM = Math.round(radiusMeters);
    const coordKey = buildSpatialCoordKey(center);
    const exactKey = `${coordKey}:${roundedRadiusM}`;

    const cached = findCached<T>(coordKey, roundedRadiusM, exactKey);
    if (cached !== null) {
      return Promise.resolve({
        neighbors: cached.neighbors,
        fromCache: true,
        complete: cached.complete,
        completeUpToRadiusMeters: cached.completeUpToRadiusMeters,
      });
    }

    let entry = findInFlight<T>(coordKey, roundedRadiusM, exactKey);
    if (!entry) {
      const controller = new AbortController();
      const centerTuple: [number, number] = [center[0], center[1]];

      const sharedPromise = queryFn(centerTuple, roundedRadiusM, controller.signal).then(
        (rawResult) => {
          const normalized: SpatialNeighborCoverageResult<T> = Array.isArray(rawResult)
            ? {
                neighbors: rawResult,
                complete: true,
                completeUpToRadiusMeters: roundedRadiusM,
              }
            : (() => {
                const isComplete = Boolean(rawResult.complete);
                const coverageMeters =
                  typeof rawResult.completeUpToRadiusMeters === 'number' &&
                  Number.isFinite(rawResult.completeUpToRadiusMeters)
                    ? Math.max(0, rawResult.completeUpToRadiusMeters)
                    : isComplete
                      ? roundedRadiusM
                      : 0;
                return {
                  neighbors: rawResult.neighbors,
                  complete: isComplete,
                  completeUpToRadiusMeters: coverageMeters,
                };
              })();
          if (inFlight.get(exactKey)?.controller === controller) {
            inFlight.delete(exactKey);
          }
          if (!controller.signal.aborted) {
            writeCache(exactKey, coordKey, roundedRadiusM, normalized);
          }
          return normalized;
        },
        (err) => {
          if (inFlight.get(exactKey)?.controller === controller) {
            inFlight.delete(exactKey);
          }
          throw err;
        }
      );

      // Prevent unhandled rejection warnings if all subscribers detach before upstream settles.
      sharedPromise.catch(() => {});

      entry = {
        key: exactKey,
        coordKey,
        radiusMeters: roundedRadiusM,
        controller,
        subscribers: 0,
        promise: sharedPromise,
      };
      inFlight.set(exactKey, entry as InFlightEntry<unknown>);
    }

    const activeEntry = entry;
    activeEntry.subscribers += 1;

    return new Promise<SpatialNeighborQueryResult<T>>((resolve, reject) => {
      let settled = false;

      const detachSubscriber = () => {
        if (settled) return;
        settled = true;
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
        activeEntry.subscribers = Math.max(0, activeEntry.subscribers - 1);
        if (activeEntry.subscribers === 0 && !activeEntry.controller.signal.aborted) {
          if (inFlight.get(activeEntry.key)?.controller === activeEntry.controller) {
            inFlight.delete(activeEntry.key);
          }
          activeEntry.controller.abort(signal?.reason ?? createAbortError());
        }
      };

      const onAbort = () => {
        detachSubscriber();
        reject(createAbortError(signal?.reason));
      };

      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      activeEntry.promise.then(
        (result) => {
          if (settled) return;
          settled = true;
          if (signal) {
            signal.removeEventListener('abort', onAbort);
          }
          activeEntry.subscribers = Math.max(0, activeEntry.subscribers - 1);
          resolve({
            neighbors: result.neighbors,
            fromCache: false,
            complete: result.complete,
            completeUpToRadiusMeters: result.completeUpToRadiusMeters,
          });
        },
        (err) => {
          if (settled) return;
          settled = true;
          if (signal) {
            signal.removeEventListener('abort', onAbort);
          }
          activeEntry.subscribers = Math.max(0, activeEntry.subscribers - 1);
          reject(err);
        }
      );
    });
  };

  const reset = (): void => {
    cache.clear();
    for (const entry of inFlight.values()) {
      if (!entry.controller.signal.aborted) {
        entry.controller.abort(createAbortError());
      }
    }
    inFlight.clear();
  };

  const getStats = () => ({
    cacheSize: cache.size,
    inFlightCount: inFlight.size,
  });

  return { query, reset, getStats };
}

const defaultSpatialNeighborCoordinator = createSpatialNeighborCoordinator();

export function querySpatialNeighbors<T>(
  request: SpatialNeighborQueryRequest<T>
): Promise<SpatialNeighborQueryResult<T>> {
  return defaultSpatialNeighborCoordinator.query(request);
}

export function resetSpatialNeighborCoordinator(): void {
  defaultSpatialNeighborCoordinator.reset();
}

export function getSpatialNeighborCoordinatorStats(): {
  cacheSize: number;
  inFlightCount: number;
} {
  return defaultSpatialNeighborCoordinator.getStats();
}
