/**
 * ============================================================
 * FILE: src/workers/spatial.worker.ts
 * PURPOSE:
 *   Dedicated Web Worker for offloading intensive geospatial math
 *   (Turf.js parametric buffering, polygon intersection, bounding box,
 *   area calculation) from the main browser UI thread.
 *
 * RESPONSIBILITIES:
 *   - Execute Turf calculations off-thread to eliminate UI freeze & reduce TBT
 *   - Support cancellation of stale requests (e.g. rapid buffer slider drags)
 *   - Process parametric distance buffers (meters/kilometers)
 *   - Compute polygon-in-polygon and geometric intersections
 *
 * ARCHITECTURE ROLE:
 *   Background calculation engine consumed via spatialWorkerBridge.ts.
 *
 * KEY ELEMENTS:
 *   - onmessage handler with typed SpatialWorkerRequest
 *   - Abort tracking by requestId
 *
 * DEPENDENCIES:
 *   - @turf/buffer, @turf/intersect, @turf/bbox, @turf/area, @turf/centroid
 *
 * DATA FLOW:
 *   Input: { id, type: 'BUFFER' | 'INTERSECT' | 'BBOX' | 'AREA', payload }
 *   Output: { id, success: boolean, result?: any, error?: string }
 *
 * CHANGE NOTES:
 *   - 2026-10-04: Initial worker implementation for Core Web Vitals hardening.
 *
 * AI AGENT NOTES:
 *   - Keep Turf imports modular to minimize worker bundle size.
 *   - Never mutate incoming GeoJSON inputs in place.
 * ============================================================
 */

import buffer from '@turf/buffer';
import { intersect } from '@turf/turf';
import { featureCollection } from '@turf/helpers';
import bbox from '@turf/bbox';
import area from '@turf/area';
import centroid from '@turf/centroid';

interface WorkerRequest {
  id: string;
  type: 'BUFFER' | 'INTERSECT' | 'BBOX' | 'AREA' | 'CENTROID' | 'ABORT';
  payload?: any;
}

const activeRequests = new Set<string>();

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { id, type, payload } = e.data;

  if (type === 'ABORT') {
    activeRequests.delete(id);
    return;
  }

  activeRequests.add(id);

  try {
    let result: any = null;

    switch (type) {
      case 'BUFFER': {
        const { feature, radiusMeters, steps = 64, units = 'meters' } = payload;
        result = buffer(feature, radiusMeters, { steps, units });
        break;
      }
      case 'INTERSECT': {
        const { feature1, feature2 } = payload;
        result = intersect(featureCollection([feature1, feature2]));
        break;
      }
      case 'BBOX': {
        const { geojson } = payload;
        result = bbox(geojson);
        break;
      }
      case 'AREA': {
        const { geojson } = payload;
        result = area(geojson);
        break;
      }
      case 'CENTROID': {
        const { geojson } = payload;
        result = centroid(geojson);
        break;
      }
      default:
        throw new Error(`Unknown spatial worker action: ${type}`);
    }

    if (activeRequests.has(id)) {
      activeRequests.delete(id);
      self.postMessage({ id, success: true, result });
    }
  } catch (err: any) {
    if (activeRequests.has(id)) {
      activeRequests.delete(id);
      self.postMessage({
        id,
        success: false,
        error: err?.message || 'Spatial worker computation failed',
      });
    }
  }
};
