/**
 * ============================================================
 * FILE: src/workers/locationQueryWorker.ts
 * PURPOSE:
 *   Dedicated Web Worker executing indexed multi-source select-by-location
 *   queries off the main thread so large citywide parcel snapshots never
 *   block map pan, zoom, or workbench controls.
 *
 * RESPONSIBILITIES:
 *   - Cache a uniform-grid AABB SpatialFeatureIndex per feature snapshot revision
 *   - Evaluate multi-source spatial queries against the cached index using
 *     AABB candidate pre-filtering, hoisted query anchors, and O(1) deduplication
 *   - Return matched snapshot indices and explicit EPSG:4326 validation errors
 *   - Expose a pure message handler for direct unit testing without DOM/Worker APIs
 *
 * ARCHITECTURE ROLE:
 *   Background execution worker owned by LocationQueryWorkerClient and
 *   SelectionWorkbench. Zero DOM manipulation inside worker scope.
 *
 * KEY ELEMENTS:
 *   - SetSnapshotMessage / RunLocationQueryMessage / OutgoingLocationWorkerMessage
 *   - createLocationQueryWorkerHandler()
 *   - handleWorkerMessage(data, post)
 *   - self.onmessage bootstrap
 *
 * DEPENDENCIES:
 *   - ../services/locationQueryService (modular @turf/* imports only)
 *
 * DATA FLOW:
 *   Input:  SET_SNAPSHOT (geometries[]) once per snapshot refresh;
 *           QUERY (sources[], relation, distanceMeters, bufferMeters, excludedIndices)
 *   Output: SNAPSHOT_READY / QUERY_RESULT (matchedIndices[], totalCount, error?)
 * ============================================================
 */

import {
  buildSpatialFeatureIndex,
  evaluateIndexedLocationQuery,
  type SpatialFeatureIndex,
  type SpatialRelation,
} from '../services/locationQueryService';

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

export interface LocationQueryWorkerHandler {
  handleMessage: (
    data: IncomingLocationWorkerMessage,
    post: (msg: OutgoingLocationWorkerMessage) => void
  ) => void;
  getCachedSnapshotId: () => number | null;
  getIndexBuildCount: () => number;
}

/**
 * Creates a stateful worker message handler that caches the spatial index per
 * snapshot revision so repeated queries reuse the index without rebuilding it.
 */
export function createLocationQueryWorkerHandler(): LocationQueryWorkerHandler {
  let cachedSnapshotId: number | null = null;
  let cachedIndex: SpatialFeatureIndex | null = null;
  let indexBuildCount = 0;

  const handleMessage = (
    data: IncomingLocationWorkerMessage,
    post: (msg: OutgoingLocationWorkerMessage) => void
  ): void => {
    if (!data || !data.type) return;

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

          const result = evaluateIndexedLocationQuery(cachedIndex, {
            sources,
            relation,
            distanceMeters,
            bufferMeters,
            excludedIndices,
          });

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
): void {
  defaultHandler.handleMessage(data, post);
}

if (typeof self !== 'undefined') {
  self.onmessage = (event: MessageEvent<IncomingLocationWorkerMessage>) => {
    // DedicatedWorker messages carry an empty origin string; if an origin is
    // present (e.g. non-worker context), require an exact same-origin match.
    if (event.origin && event.origin !== self.location?.origin) {
      return;
    }
    handleWorkerMessage(event.data, (msg) => self.postMessage(msg));
  };
}
