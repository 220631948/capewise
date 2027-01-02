/**
 * ============================================================
 * FILE: src/services/locationQueryWorkerClient.ts
 * PURPOSE:
 *   Typed client managing the dedicated locationQueryWorker Web Worker
 *   lifecycle, snapshot synchronization, request-ID tracking, and automatic
 *   synchronous/in-process fallback when Web Workers are unavailable.
 *
 * RESPONSIBILITIES:
 *   - Send feature snapshot geometries to the worker once per snapshot refresh
 *   - Dispatch multi-source spatial queries asynchronously with incrementing request IDs
 *   - Map matched snapshot indices back to original main-thread GeoJSON.Feature references
 *   - Fall back seamlessly to in-process indexed evaluation in Node/SSR environments
 *   - Terminate the worker cleanly on unmount to prevent background memory leaks
 *
 * ARCHITECTURE ROLE:
 *   Bridge between SelectionWorkbench and src/workers/locationQueryWorker.ts.
 *
 * KEY ELEMENTS:
 *   - LocationQueryClient interface
 *   - LocationQueryWorkerClient class
 *   - createLocationQueryWorkerClient() factory
 *
 * DEPENDENCIES:
 *   - @/services/locationQueryService (type-only at module load; dynamically
 *     imported only in the non-Worker fallback branch)
 *   - ../workers/locationQueryWorker (ES module Web Worker)
 *
 * DATA FLOW:
 *   Input:  setSnapshot(features[]) once per refresh; query(params) per Preview/Apply
 *   Output: Promise<LocationQueryWorkerResult> with original Feature[] references
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Replaced static runtime import of `locationQueryService.ts`
 *     with type-only imports and a dynamic `import('@/services/locationQueryService')`
 *     in the non-Worker fallback so `SelectionWorkbench` does not statically
 *     import `vendor-turf` or inline fallback query code.
 * ============================================================
 */

import type {
  SpatialFeatureIndex,
  SpatialRelation,
} from '@/services/locationQueryService';
import type {
  IncomingLocationWorkerMessage,
  OutgoingLocationWorkerMessage,
} from '@/workers/locationQueryWorker';

export interface LocationQueryWorkerRequest {
  snapshotId: number;
  sources: GeoJSON.Geometry[];
  relation: SpatialRelation;
  distanceMeters?: number;
  bufferMeters?: number;
  excludedIndices?: number[];
}

export interface LocationQueryWorkerResult {
  features: GeoJSON.Feature[];
  totalCount: number;
  relation: SpatialRelation;
  error: string | null;
}

export interface WorkerLike {
  postMessage: (message: IncomingLocationWorkerMessage) => void;
  terminate: () => void;
  onmessage: ((event: MessageEvent<OutgoingLocationWorkerMessage>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

export interface LocationQueryClient {
  setSnapshot: (features: GeoJSON.Feature[]) => number;
  query: (params: LocationQueryWorkerRequest) => Promise<LocationQueryWorkerResult>;
  terminate: () => void;
}

interface PendingQuery {
  snapshotId: number;
  relation: SpatialRelation;
  resolve: (result: LocationQueryWorkerResult) => void;
}

export interface LocationQueryWorkerClientOptions {
  /** Optional custom worker factory for deterministic unit tests. */
  workerFactory?: () => WorkerLike | null;
}

function defaultWorkerFactory(): WorkerLike | null {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(
      new URL('../workers/locationQueryWorker.ts', import.meta.url),
      { type: 'module' }
    ) as unknown as WorkerLike;
  } catch {
    return null;
  }
}

export class LocationQueryWorkerClient implements LocationQueryClient {
  private worker: WorkerLike | null = null;
  private workerInitialized = false;
  private terminated = false;
  private snapshotId = 0;
  private snapshotFeatures: GeoJSON.Feature[] = [];
  private fallbackIndex: SpatialFeatureIndex | null = null;
  private fallbackSnapshotId: number | null = null;
  private nextRequestId = 1;
  private pending = new Map<number, PendingQuery>();
  private readonly workerFactory: () => WorkerLike | null;

  constructor(options?: LocationQueryWorkerClientOptions) {
    this.workerFactory = options?.workerFactory ?? defaultWorkerFactory;
  }

  private ensureWorker(): WorkerLike | null {
    if (this.terminated) return null;
    if (this.workerInitialized) return this.worker;
    this.workerInitialized = true;

    const created = this.workerFactory();
    if (!created) {
      this.worker = null;
      return null;
    }

    this.worker = created;
    this.worker.onmessage = (event: MessageEvent<OutgoingLocationWorkerMessage>) => {
      this.handleWorkerMessage(event.data);
    };
    this.worker.onerror = () => {
      this.handleWorkerFailure('Spatial query worker encountered an unexpected error.');
    };

    return this.worker;
  }

  private handleWorkerMessage(data: OutgoingLocationWorkerMessage): void {
    if (!data || this.terminated) return;

    if (data.type === 'QUERY_RESULT') {
      const entry = this.pending.get(data.requestId);
      if (!entry) return;
      this.pending.delete(data.requestId);

      // Guard against snapshot mismatch so indices never map into a newer snapshot.
      if (data.snapshotId !== this.snapshotId) {
        entry.resolve({
          features: [],
          totalCount: data.totalCount,
          relation: data.relation,
          error: data.error ?? null,
        });
        return;
      }

      const matchedFeatures: GeoJSON.Feature[] = [];
      for (let i = 0; i < data.matchedIndices.length; i += 1) {
        const feature = this.snapshotFeatures[data.matchedIndices[i]];
        if (feature) matchedFeatures.push(feature);
      }

      entry.resolve({
        features: matchedFeatures,
        totalCount: data.totalCount,
        relation: data.relation,
        error: data.error ?? null,
      });
      return;
    }

    if (data.type === 'ERROR' && typeof data.requestId === 'number') {
      const entry = this.pending.get(data.requestId);
      if (!entry) return;
      this.pending.delete(data.requestId);
      entry.resolve({
        features: [],
        totalCount: this.snapshotFeatures.length,
        relation: entry.relation,
        error: data.error,
      });
    }
  }

  private handleWorkerFailure(message: string): void {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore termination errors
      }
      this.worker = null;
    }

    const entries = Array.from(this.pending.values());
    this.pending.clear();
    for (const entry of entries) {
      entry.resolve({
        features: [],
        totalCount: this.snapshotFeatures.length,
        relation: entry.relation,
        error: message,
      });
    }
  }

  setSnapshot(features: GeoJSON.Feature[]): number {
    this.snapshotId += 1;
    this.snapshotFeatures = features;
    this.fallbackIndex = null;
    this.fallbackSnapshotId = null;

    const worker = this.ensureWorker();
    if (worker) {
      worker.postMessage({
        type: 'SET_SNAPSHOT',
        snapshotId: this.snapshotId,
        geometries: features.map((feature) => feature?.geometry ?? null),
      });
    }

    return this.snapshotId;
  }

  query(params: LocationQueryWorkerRequest): Promise<LocationQueryWorkerResult> {
    if (this.terminated) {
      return Promise.resolve({
        features: [],
        totalCount: this.snapshotFeatures.length,
        relation: params.relation,
        error: null,
      });
    }

    const worker = this.ensureWorker();
    if (worker) {
      const requestId = this.nextRequestId;
      this.nextRequestId += 1;

      return new Promise<LocationQueryWorkerResult>((resolve) => {
        this.pending.set(requestId, {
          snapshotId: params.snapshotId,
          relation: params.relation,
          resolve,
        });

        worker.postMessage({
          type: 'QUERY',
          requestId,
          snapshotId: params.snapshotId,
          sources: params.sources,
          relation: params.relation,
          distanceMeters: params.distanceMeters,
          bufferMeters: params.bufferMeters,
          excludedIndices: params.excludedIndices,
        });
      });
    }

    // In-process fallback when Web Worker is unavailable (Node tests, SSR).
    return this.runFallbackQuery(params);
  }

  private async runFallbackQuery(
    params: LocationQueryWorkerRequest
  ): Promise<LocationQueryWorkerResult> {
    if (params.snapshotId !== this.snapshotId) {
      return {
        features: [],
        totalCount: this.snapshotFeatures.length,
        relation: params.relation,
        error: 'Feature snapshot is out of date. Reload features and try again.',
      };
    }

    const { buildSpatialFeatureIndex, evaluateIndexedLocationQuery } = await import(
      '@/services/locationQueryService'
    );

    if (this.terminated) {
      return {
        features: [],
        totalCount: this.snapshotFeatures.length,
        relation: params.relation,
        error: null,
      };
    }

    if (params.snapshotId !== this.snapshotId) {
      return {
        features: [],
        totalCount: this.snapshotFeatures.length,
        relation: params.relation,
        error: 'Feature snapshot is out of date. Reload features and try again.',
      };
    }

    if (!this.fallbackIndex || this.fallbackSnapshotId !== this.snapshotId) {
      this.fallbackIndex = buildSpatialFeatureIndex(
        this.snapshotFeatures.map((feature) => feature?.geometry ?? null)
      );
      this.fallbackSnapshotId = this.snapshotId;
    }

    const indexed = evaluateIndexedLocationQuery(this.fallbackIndex, {
      sources: params.sources,
      relation: params.relation,
      distanceMeters: params.distanceMeters,
      bufferMeters: params.bufferMeters,
      excludedIndices: params.excludedIndices,
    });

    const matchedFeatures: GeoJSON.Feature[] = [];
    for (let i = 0; i < indexed.matchedIndices.length; i += 1) {
      const feature = this.snapshotFeatures[indexed.matchedIndices[i]];
      if (feature) matchedFeatures.push(feature);
    }

    return {
      features: matchedFeatures,
      totalCount: indexed.totalCount,
      relation: indexed.relation,
      error: indexed.error ?? null,
    };
  }

  terminate(): void {
    this.terminated = true;
    this.pending.clear();
    this.snapshotFeatures = [];
    this.fallbackIndex = null;
    this.fallbackSnapshotId = null;
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore termination errors
      }
      this.worker = null;
    }
  }
}

export function createLocationQueryWorkerClient(
  options?: LocationQueryWorkerClientOptions
): LocationQueryClient {
  return new LocationQueryWorkerClient(options);
}
