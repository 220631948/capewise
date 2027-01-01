/**
 * ============================================================
 * FILE: src/workers/locationQueryWorker.ts
 * PURPOSE:
 *   Dedicated ES module Web Worker executing indexed multi-source
 *   select-by-location queries off the main thread with on-demand lazy loading
 *   of heavy Turf geometry engines (`@turf/buffer`, `@turf/difference`,
 *   `@turf/intersect`).
 *
 * RESPONSIBILITIES:
 *   - Cache a uniform-grid AABB SpatialFeatureIndex per feature snapshot revision
 *   - Dynamically import and cache heavy Turf overlay engines in worker scope
 *     only when a query requires buffering (`bufferMeters > 0`) or polygon
 *     clipping (`within`, `contains`, `touches`, `overlaps`)
 *   - Serialize `SET_SNAPSHOT` and `QUERY` messages in strict arrival order
 *     while dynamic imports resolve so stale snapshots never corrupt results
 *   - Return matched snapshot indices and explicit EPSG:4326 validation errors
 *   - Expose a pure message handler for direct unit testing without DOM/Worker APIs
 *
 * ARCHITECTURE ROLE:
 *   Background execution worker owned by LocationQueryWorkerClient and
 *   SelectionWorkbench. Zero DOM manipulation inside worker scope.
 *
 * KEY ELEMENTS:
 *   - SetSnapshotMessage / RunLocationQueryMessage / OutgoingLocationWorkerMessage
 *   - createLocationQueryWorkerHandler(options?)
 *   - handleWorkerMessage(data, post)
 *   - self.onmessage bootstrap
 *
 * DEPENDENCIES:
 *   - ../services/locationQueryCore (lightweight `@turf/*` predicates only)
 *   - Dynamic `import()` for `@turf/buffer`, `@turf/difference`, `@turf/intersect`
 *
 * DATA FLOW:
 *   Input:  SET_SNAPSHOT (geometries[]) once per snapshot refresh;
 *           QUERY (sources[], relation, distanceMeters, bufferMeters, excludedIndices)
 *   Output: SNAPSHOT_READY / QUERY_RESULT (matchedIndices[], totalCount, error?)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Switched to `locationQueryCore` + cached worker-scope dynamic
 *     imports for `@turf/buffer`, `@turf/difference`, and `@turf/intersect`,
 *     and added a Promise queue to preserve strict `SET_SNAPSHOT`/`QUERY`
 *     arrival ordering across async chunk loads.
 * ============================================================
 */

import {
  buildSpatialFeatureIndex,
  evaluateIndexedLocationQueryAsync,
  type SpatialFeatureIndex,
  type SpatialOverlayEngineLoader,
  type SpatialRelation,
  type TurfBufferFn,
  type TurfDifferenceFn,
  type TurfIntersectFn,
} from '../services/locationQueryCore';

export interface SetSnapshotMessage {
  type: 'SET_SNAPSHOT';
  snapshotId: number;
  geometries: Array<GeoJSON.Geometry | null>;
}

export interface RunLocationQueryMessage {
  type: 'QUERY';
  requestId: number;
  snapshotId: number;
  sources: GeoJSON.Geometry[];
  relation: SpatialRelation;
  distanceMeters?: number;
  bufferMeters?: number;
  excludedIndices?: number[];
}

export type IncomingLocationWorkerMessage =
  | SetSnapshotMessage
  | RunLocationQueryMessage;

export interface SnapshotReadyMessage {
  type: 'SNAPSHOT_READY';
  snapshotId: number;
  featureCount: number;
}

export interface QueryResultMessage {
  type: 'QUERY_RESULT';
  requestId: number;
  snapshotId: number;
  matchedIndices: number[];
  totalCount: number;
  relation: SpatialRelation;
  error?: string;
}

export interface WorkerErrorMessage {
  type: 'ERROR';
  requestId?: number;
  error: string;
}

export type OutgoingLocationWorkerMessage =
  | SnapshotReadyMessage
  | QueryResultMessage
  | WorkerErrorMessage;

export interface LocationQueryWorkerHandlerOptions {
  /** Optional custom dynamic Turf loader for deterministic unit tests. */
  engineLoader?: SpatialOverlayEngineLoader;
}

export interface LocationQueryWorkerHandler {
  handleMessage: (
    data: IncomingLocationWorkerMessage,
    post: (msg: OutgoingLocationWorkerMessage) => void
  ) => Promise<void>;
  getCachedSnapshotId: () => number | null;
  getIndexBuildCount: () => number;
}

// Worker-scoped dynamic import cache so heavy Turf chunks are fetched and parsed at most once.
let cachedBufferPromise: Promise<TurfBufferFn> | null = null;
let cachedDifferencePromise: Promise<TurfDifferenceFn> | null = null;
let cachedIntersectPromise: Promise<TurfIntersectFn> | null = null;

function loadCachedBuffer(): Promise<TurfBufferFn> {
  if (!cachedBufferPromise) {
    cachedBufferPromise = import('@turf/buffer')
      .then((mod) => mod.default)
      .catch((error) => {
        cachedBufferPromise = null;
        throw error;
      });
  }
  return cachedBufferPromise;
}

function loadCachedDifference(): Promise<TurfDifferenceFn> {
  if (!cachedDifferencePromise) {
    cachedDifferencePromise = import('@turf/difference')
      .then((mod) => mod.default)
      .catch((error) => {
        cachedDifferencePromise = null;
        throw error;
      });
  }
  return cachedDifferencePromise;
}

function loadCachedIntersect(): Promise<TurfIntersectFn> {
  if (!cachedIntersectPromise) {
    cachedIntersectPromise = import('@turf/intersect')
      .then((mod) => mod.default)
      .catch((error) => {
        cachedIntersectPromise = null;
        throw error;
      });
  }
  return cachedIntersectPromise;
}

const DEFAULT_ENGINE_LOADER: SpatialOverlayEngineLoader = {
  loadBuffer: loadCachedBuffer,
  loadDifference: loadCachedDifference,
  loadIntersect: loadCachedIntersect,
};

/**
 * Creates a stateful worker message handler that caches the spatial index per
 * snapshot revision, lazily loads heavy Turf engines on demand, and processes
 * incoming messages in strict arrival order.
 */
export function createLocationQueryWorkerHandler(
  options?: LocationQueryWorkerHandlerOptions
): LocationQueryWorkerHandler {
  const engineLoader = options?.engineLoader ?? DEFAULT_ENGINE_LOADER;
  let cachedSnapshotId: number | null = null;
  let cachedIndex: SpatialFeatureIndex | null = null;
  let indexBuildCount = 0;
  let messageQueue: Promise<void> = Promise.resolve();

  const processMessage = async (
    data: IncomingLocationWorkerMessage,
    post: (msg: OutgoingLocationWorkerMessage) => void
  ): Promise<void> => {
    try {
      switch (data.type) {
        case 'SET_SNAPSHOT': {
          const { snapshotId, geometries } = data;
          if (cachedSnapshotId !== snapshotId || !cachedIndex) {
            cachedIndex = buildSpatialFeatureIndex(geometries);
            cachedSnapshotId = snapshotId;
            indexBuildCount += 1;
          }
          post({
            type: 'SNAPSHOT_READY',
            snapshotId,
            featureCount: cachedIndex.count,
          });
          break;
        }

        case 'QUERY': {
          const {
            requestId,
            snapshotId,
            sources,
            relation,
            distanceMeters,
            bufferMeters,
            excludedIndices,
          } = data;

          if (!cachedIndex || cachedSnapshotId !== snapshotId) {
            post({
              type: 'QUERY_RESULT',
              requestId,
              snapshotId,
              matchedIndices: [],
              totalCount: cachedIndex?.count ?? 0,
              relation,
              error: 'Feature snapshot is out of date. Reload features and try again.',
            });
            break;
          }

          const result = await evaluateIndexedLocationQueryAsync(
            cachedIndex,
            {
              sources,
              relation,
              distanceMeters,
              bufferMeters,
              excludedIndices,
            },
            engineLoader
          );

          post({
            type: 'QUERY_RESULT',
            requestId,
            snapshotId,
            matchedIndices: result.matchedIndices,
            totalCount: result.totalCount,
            relation: result.relation,
            ...(result.error ? { error: result.error } : {}),
          });
          break;
        }

        default:
          post({
            type: 'ERROR',
            error: `Unknown location query worker action: ${(data as { type: string }).type}`,
          });
      }
    } catch (error: unknown) {
      const errorMsg =
        error instanceof Error
          ? error.message
          : 'Worker error occurred during spatial location query.';
      post({
        type: 'ERROR',
        ...(data.type === 'QUERY' ? { requestId: data.requestId } : {}),
        error: errorMsg,
      });
    }
  };

  const handleMessage = (
    data: IncomingLocationWorkerMessage,
    post: (msg: OutgoingLocationWorkerMessage) => void
  ): Promise<void> => {
    if (!data || !data.type) return messageQueue;
    const task = messageQueue.then(() => processMessage(data, post));
    messageQueue = task.catch(() => {});
    return task;
  };

  return {
    handleMessage,
    getCachedSnapshotId: () => cachedSnapshotId,
    getIndexBuildCount: () => indexBuildCount,
  };
}

const defaultHandler = createLocationQueryWorkerHandler();

export function handleWorkerMessage(
  data: IncomingLocationWorkerMessage,
  post: (msg: OutgoingLocationWorkerMessage) => void
): Promise<void> {
  return defaultHandler.handleMessage(data, post);
}

if (typeof self !== 'undefined') {
  self.onmessage = (event: MessageEvent<IncomingLocationWorkerMessage>) => {
    // DedicatedWorker messages carry an empty origin string; if an origin is
    // present (e.g. non-worker context), require an exact same-origin match.
    if (event.origin && event.origin !== self.location?.origin) {
      return;
    }
    void handleWorkerMessage(event.data, (msg) => self.postMessage(msg));
  };
}
