/**
 * ============================================================
 * FILE: src/workers/cadastreHydrationWorker.ts
 * PURPOSE:
 *   Dedicated Web Worker executing progressive background hydration of Cape Town
 *   cadastre parcels and suburb shards into IndexedDB, ensuring zero main-thread
 *   contention and unblocking the UI event loop.
 *
 * RESPONSIBILITIES:
 *   - Process cadastre shard batches in the background.
 *   - Execute spatial bounding box validation and token indexing off the main thread.
 *   - Validate polygon and MultiPolygon coordinate vertex arrays against EPSG:4326,
 *     Cape Town BBox ([18.2, 19.1] lon, [-34.4, -33.5] lat), and Null-Island guardrails.
 *   - Emit progressive hydration status and error events to coordinating services.
 *
 * ARCHITECTURE ROLE:
 *   Background execution worker summoned by offlineCadastreService during idle periods.
 *
 * KEY ELEMENTS:
 *   - onmessage event handler
 *   - HYDRATE_BATCH, VALIDATE_RECORDS, HYDRATION_PROGRESS, HYDRATION_COMPLETE message contracts
 *   - isValidLngLat, arePolygonCoordinatesValid spatial validators
 *
 * DEPENDENCIES:
 *   - Web Worker global context (self)
 *
 * DATA FLOW:
 *   Input:
 *     Raw cadastre shard JSON payloads and suburb seed configurations
 *   Output:
 *     Pre-indexed OfflineParcelMetadata entries and progress metrics posted back to main thread
 *
 * CHANGE NOTES:
 *   - Enhanced with polygon coordinate recursion verifying all polygon vertices are valid EPSG:4326.
 *   - Integrated with offlineCadastreService.startProgressiveHydration for zero main-thread contention.
 *
 * AI AGENT NOTES:
 *   - Zero DOM manipulation inside this worker context.
 *   - Enforce EPSG:4326 coordinate ranges and Null-Island rejection before returning.
 * ============================================================
 */

import {
  NULL_ISLAND_EPSILON_1E4,
  isValidLngLat as isValidLngLatGuard,
} from '../utils/coordinateGuards';

export interface CadastreCandidate {
  id?: string;
  erfNumber?: string;
  suburb?: string;
  address?: string;
  center?: { lng: number; lat: number };
  lng?: number;
  lat?: number;
  coordinates?: number[][][] | number[][][][];
  recordProvenance?: 'synthetic_seed' | 'live_synced_cache';
  syncedAt?: number;
  [key: string]: unknown;
}

export interface WorkerHydrateMessage {
  type: 'HYDRATE_BATCH';
  payload: {
    requestId?: string;
    shardKey: string;
    suburb: string;
    records: CadastreCandidate[];
    recordProvenance?: 'synthetic_seed' | 'live_synced_cache';
    syncedAt?: number;
    maxRecords?: number;
  };
}

export interface WorkerValidateMessage {
  type: 'VALIDATE_RECORDS';
  payload: {
    requestId?: string;
    records: CadastreCandidate[];
    recordProvenance?: 'synthetic_seed' | 'live_synced_cache';
    syncedAt?: number;
    maxRecords?: number;
  };
}

export type IncomingWorkerMessage = WorkerHydrateMessage | WorkerValidateMessage;

export const CAPE_TOWN_BBOX = {
  minLng: 18.2,
  maxLng: 19.1,
  minLat: -34.4,
  maxLat: -33.5,
};

export function isValidLngLat(lng: number, lat: number): boolean {
  if (!isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_1E4)) return false;
  return lng >= CAPE_TOWN_BBOX.minLng && lng <= CAPE_TOWN_BBOX.maxLng && lat >= CAPE_TOWN_BBOX.minLat && lat <= CAPE_TOWN_BBOX.maxLat;
}

export function arePolygonCoordinatesValid(coords: unknown): boolean {
  if (!Array.isArray(coords) || coords.length === 0) return true;
  // If ring of coordinates: [ [lng, lat], [lng, lat], ... ]
  if (Array.isArray(coords[0]) && typeof coords[0][0] === 'number') {
    for (const pt of coords as number[][]) {
      if (typeof pt[0] !== 'number' || typeof pt[1] !== 'number' || !isValidLngLat(pt[0], pt[1])) {
        return false;
      }
    }
    return true;
  }
  // Nested rings (Polygon) or nested polygons (MultiPolygon)
  for (const child of coords) {
    if (!arePolygonCoordinatesValid(child)) return false;
  }
  return true;
}

export function handleWorkerMessage(
  data: IncomingWorkerMessage,
  post: (msg: unknown) => void
): void {
  if (!data || !data.type) return;

  try {
    switch (data.type) {
      case 'HYDRATE_BATCH': {
        const {
          requestId,
          shardKey,
          suburb,
          records,
          recordProvenance,
          syncedAt,
          maxRecords,
        } = data.payload;
        let validCount = 0;
        const validRecords: CadastreCandidate[] = [];
        const limit =
          typeof maxRecords === 'number' && Number.isFinite(maxRecords) && maxRecords > 0
            ? Math.floor(maxRecords)
            : Number.POSITIVE_INFINITY;
        const batchSyncedAt =
          typeof syncedAt === 'number' && Number.isFinite(syncedAt) ? syncedAt : undefined;

        for (let i = 0; i < records.length; i++) {
          const rec = records[i];
          const lng = rec.center?.lng ?? rec.lng;
          const lat = rec.center?.lat ?? rec.lat;

          const centerValid = typeof lng === 'number' && typeof lat === 'number' && isValidLngLat(lng, lat);
          const geomValid = arePolygonCoordinatesValid(rec.coordinates);

          if (centerValid && geomValid && validRecords.length < limit) {
            const normalizedRec: CadastreCandidate =
              recordProvenance !== undefined || batchSyncedAt !== undefined
                ? {
                    ...rec,
                    ...(recordProvenance !== undefined
                      ? { recordProvenance: rec.recordProvenance ?? recordProvenance }
                      : {}),
                    ...(batchSyncedAt !== undefined
                      ? { syncedAt: typeof rec.syncedAt === 'number' ? rec.syncedAt : batchSyncedAt }
                      : {}),
                  }
                : rec;
            validRecords.push(normalizedRec);
            validCount++;
          }

          if (i % 50 === 0 || i === records.length - 1) {
            post({
              type: 'HYDRATION_PROGRESS',
              requestId,
              shardKey,
              suburb,
              current: i + 1,
              total: records.length,
              validCount,
            });
          }
        }

        post({
          type: 'HYDRATION_COMPLETE',
          requestId,
          shardKey,
          suburb,
          total: records.length,
          validCount,
          records: validRecords,
        });
        break;
      }

      case 'VALIDATE_RECORDS': {
        const { requestId, records, recordProvenance, syncedAt, maxRecords } = data.payload;
        const limit =
          typeof maxRecords === 'number' && Number.isFinite(maxRecords) && maxRecords > 0
            ? Math.floor(maxRecords)
            : Number.POSITIVE_INFINITY;
        const batchSyncedAt =
          typeof syncedAt === 'number' && Number.isFinite(syncedAt) ? syncedAt : undefined;
        const validated: CadastreCandidate[] = [];

        for (const r of records) {
          if (validated.length >= limit) break;
          const lng = r.center?.lng ?? r.lng;
          const lat = r.center?.lat ?? r.lat;
          if (
            typeof lng === 'number' &&
            typeof lat === 'number' &&
            isValidLngLat(lng, lat) &&
            arePolygonCoordinatesValid(r.coordinates)
          ) {
            validated.push(
              recordProvenance !== undefined || batchSyncedAt !== undefined
                ? {
                    ...r,
                    ...(recordProvenance !== undefined
                      ? { recordProvenance: r.recordProvenance ?? recordProvenance }
                      : {}),
                    ...(batchSyncedAt !== undefined
                      ? { syncedAt: typeof r.syncedAt === 'number' ? r.syncedAt : batchSyncedAt }
                      : {}),
                  }
                : r
            );
          }
        }

        post({
          type: 'VALIDATION_COMPLETE',
          requestId,
          total: records.length,
          validCount: validated.length,
          records: validated,
        });
        break;
      }

      default:
        post({
          type: 'ERROR',
          error: `Unknown worker action: ${(data as { type: string }).type}`,
        });
    }
  } catch (error: unknown) {
    const errorMsg = error instanceof Error ? error.message : 'Worker error occurred during cadastre hydration';
    const requestId = (data as { payload?: { requestId?: string } })?.payload?.requestId;
    post({
      type: 'ERROR',
      requestId,
      error: errorMsg,
    });
  }
}

if (typeof self !== 'undefined') {
  self.onmessage = (event: MessageEvent<IncomingWorkerMessage>) => {
    handleWorkerMessage(event.data, (msg) => self.postMessage(msg));
  };
}
