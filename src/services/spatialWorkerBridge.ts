/**
 * ============================================================
 * FILE: src/services/spatialWorkerBridge.ts
 * PURPOSE:
 *   Type-safe client bridge connecting MapPage UI components to the
 *   spatial.worker.ts Web Worker. Provides Promise-based APIs with
 *   automatic request cancellation via AbortSignal.
 *
 * RESPONSIBILITIES:
 *   - Manage lazy singleton Web Worker lifecycle
 *   - Dispatch typed calculation tasks with correlation IDs
 *   - Support in-flight cancellation when sliders or inputs change
 *   - Provide transparent main-thread fallback if Web Workers are unavailable
 *
 * ARCHITECTURE ROLE:
 *   Service adapter between React workspace components and background GIS calculations.
 *
 * KEY ELEMENTS:
 *   - runSpatialBuffer (async parametric buffer)
 *   - runSpatialIntersection (async geometric intersection)
 *   - runSpatialBbox (async bounding box calculation)
 *
 * DEPENDENCIES:
 *   - GeoJSON types
 *   - @turf/buffer, @turf/intersect, @turf/bbox (for SSR / node test fallbacks)
 *
 * DATA FLOW:
 *   Input: GeoJSON Features and parameter options
 *   Output: Promise resolving to computed GeoJSON Feature or geometry
 *
 * CHANGE NOTES:
 *   - 2026-10-04: Initial implementation per Phase 1 Workspace Composition Plan.
 *
 * AI AGENT NOTES:
 *   - Always forward AbortSignal when wiring sliders (e.g. buffer distance).
 * ============================================================
 */

import { buffer, intersect, bbox, featureCollection } from '@turf/turf';

let workerInstance: Worker | null = null;
const pendingPromises = new Map<
  string,
  { resolve: (val: any) => void; reject: (err: any) => void }
>();

function getWorker(): Worker | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') {
    return null;
  }
  if (!workerInstance) {
    try {
      workerInstance = new Worker(
        new URL('../workers/spatial.worker.ts', import.meta.url),
        { type: 'module' }
      );
      workerInstance.onmessage = (e: MessageEvent) => {
        const { id, success, result, error } = e.data;
        const pending = pendingPromises.get(id);
        if (!pending) return;

        pendingPromises.delete(id);
        if (success) {
          pending.resolve(result);
        } else {
          pending.reject(new Error(error || 'Worker computation error'));
        }
      };
    } catch {
      workerInstance = null;
    }
  }
  return workerInstance;
}

function dispatchToWorker<T>(
  type: 'BUFFER' | 'INTERSECT' | 'BBOX' | 'AREA' | 'CENTROID',
  payload: any,
  signal?: AbortSignal
): Promise<T> {
  const worker = getWorker();
  const id = `req_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

  // If worker not available or already aborted, handle appropriately
  if (!worker) {
    // Synchronous fallback
    return new Promise((resolve, reject) => {
      try {
        if (type === 'BUFFER') {
          resolve(buffer(payload.feature, payload.radiusMeters, { steps: payload.steps || 64, units: payload.units || 'meters' }) as unknown as T);
        } else if (type === 'INTERSECT') {
          if (!payload.feature1 || !payload.feature2) {
            resolve(null as unknown as T);
          } else {
            resolve(intersect(featureCollection([payload.feature1, payload.feature2])) as unknown as T);
          }
        } else if (type === 'BBOX') {
          resolve(bbox(payload.geojson) as unknown as T);
        } else {
          reject(new Error(`Unsupported fallback operation: ${type}`));
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }

  return new Promise<T>((resolve, reject) => {
    pendingPromises.set(id, { resolve, reject });

    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          pendingPromises.delete(id);
          worker.postMessage({ id, type: 'ABORT' });
          reject(new DOMException('Aborted', 'AbortError'));
        },
        { once: true }
      );
    }

    worker.postMessage({ id, type, payload });
  });
}

export async function runSpatialBuffer(
  feature: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon | GeoJSON.Point | GeoJSON.LineString>,
  radiusMeters: number,
  steps: number = 64,
  signal?: AbortSignal
): Promise<GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>> {
  return dispatchToWorker<GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>>(
    'BUFFER',
    { feature, radiusMeters, steps, units: 'meters' },
    signal
  );
}

export async function runSpatialIntersection(
  feature1: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
  feature2: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
  signal?: AbortSignal
): Promise<GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null> {
  return dispatchToWorker<GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null>(
    'INTERSECT',
    { feature1, feature2 },
    signal
  );
}

export async function runSpatialBbox(
  geojson: GeoJSON.GeoJSON,
  signal?: AbortSignal
): Promise<[number, number, number, number]> {
  return dispatchToWorker<[number, number, number, number]>('BBOX', { geojson }, signal);
}
