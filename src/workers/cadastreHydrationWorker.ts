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
 *   - HYDRATE_BATCH, VALIDATE_RECORDS, SYNC_SHARD, ABORT_SYNC message contracts
 *   - HYDRATION_PROGRESS, HYDRATION_COMPLETE, SYNC_ABORTED, ERROR outgoing events
 *   - isValidLngLat, arePolygonCoordinatesValid spatial validators
 *
 * DEPENDENCIES:
 *   - Web Worker global context (self)
 *   - ../utils/coordinateGuards
 *   - ../types/cadastreShards
 *
 * DATA FLOW:
 *   Input:
 *     Raw cadastre shard JSON payloads, suburb shard URLs, and abort signals
 *   Output:
 *     Pre-indexed OfflineParcelMetadata entries and progress metrics posted back to main thread
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Hardened SYNC_SHARD URL handling to reject non-canonical/cross-origin
 *     URLs fail-closed and always construct same-origin /api/cadastre/shards/<encodedKey>
 *     paths from an allowlisted shardKey (CodeQL js/client-side-request-forgery).
 *   - 2026-12-28: Added asynchronous SYNC_SHARD and ABORT_SYNC handlers with
 *     AbortController cancellation, manifest version/checksum verification,
 *     EPSG:4326 bounding-box validation, and HYDRATION_PROGRESS reporting.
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
import {
  COCT_CADASTRE_ATTRIBUTION,
  COCT_CADASTRE_CACHE_POLICY,
  COCT_CADASTRE_SOURCE_LICENSE,
  isValidSuburbShardKey,
  parseSuburbShardPayload,
} from '../types/cadastreShards';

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

export interface WorkerSyncShardMessage {
  type: 'SYNC_SHARD';
  payload: {
    requestId?: string;
    shardKey: string;
    suburb: string;
    url: string;
    expectedVersion?: number;
    expectedChecksum?: string;
    sourceLicense?: string;
    updatedAt?: string;
    attribution?: string;
    cachePolicy?: string;
  };
}

export interface WorkerAbortSyncMessage {
  type: 'ABORT_SYNC';
  payload: {
    shardKey: string;
    requestId?: string;
  };
}

export type IncomingWorkerMessage =
  | WorkerHydrateMessage
  | WorkerValidateMessage
  | WorkerSyncShardMessage
  | WorkerAbortSyncMessage;

export interface WorkerRuntimeDeps {
  fetchImpl?: typeof fetch;
}

const activeSyncControllers = new Map<string, AbortController>();

function getSyncTrackingKey(shardKey: string, requestId?: string): string {
  return requestId ? `${shardKey}::${requestId}` : shardKey;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return (
    name === 'AbortError' ||
    (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError')
  );
}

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

export function abortActiveShardSync(shardKey: string, requestId?: string): boolean {
  const key = getSyncTrackingKey(shardKey, requestId);
  const controller = activeSyncControllers.get(key);
  if (controller) {
    controller.abort();
    activeSyncControllers.delete(key);
    return true;
  }
  if (!requestId) {
    let abortedAny = false;
    for (const [k, ctrl] of activeSyncControllers.entries()) {
      if (k === shardKey || k.startsWith(`${shardKey}::`)) {
        ctrl.abort();
        activeSyncControllers.delete(k);
        abortedAny = true;
      }
    }
    return abortedAny;
  }
  return false;
}

const CANONICAL_SHARD_PATH_PREFIX = '/api/cadastre/shards/';

/**
 * Validates the shardKey and optional requested URL against the canonical
 * same-origin suburb shard endpoint. Rejects cross-origin hosts, protocols,
 * query strings, fragments, path traversal, and mismatched shard keys so
 * worker message payloads cannot forge arbitrary requests.
 */
export function resolveSafeShardKey(shardKey: string, requestedUrl?: string): string | null {
  if (!isValidSuburbShardKey(shardKey)) {
    return null;
  }
  if (requestedUrl !== undefined) {
    const trimmed = requestedUrl.trim();
    const canonicalEncoded = `${CANONICAL_SHARD_PATH_PREFIX}${encodeURIComponent(shardKey)}`;
    const canonicalRaw = `${CANONICAL_SHARD_PATH_PREFIX}${shardKey}`;
    if (trimmed !== canonicalEncoded && trimmed !== canonicalRaw) {
      return null;
    }
  }
  return shardKey;
}

export async function handleSyncShardMessage(
  payload: WorkerSyncShardMessage['payload'],
  post: (msg: unknown) => void,
  deps?: WorkerRuntimeDeps
): Promise<void> {
  const {
    requestId,
    shardKey,
    suburb,
    url,
    expectedVersion,
    expectedChecksum,
  } = payload;

  const safeShardKey = resolveSafeShardKey(shardKey, url);
  if (!safeShardKey) {
    post({
      type: 'ERROR',
      requestId,
      shardKey,
      suburb,
      code: 'INVALID_SHARD_URL',
      error: 'Shard sync URL must match the canonical same-origin /api/cadastre/shards/<shardKey> endpoint',
    });
    return;
  }

  const fetchImpl = deps?.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchImpl) {
    post({
      type: 'ERROR',
      requestId,
      shardKey,
      suburb,
      error: 'Fetch API unavailable in worker context',
    });
    return;
  }

  const trackingKey = getSyncTrackingKey(safeShardKey, requestId);
  const previous = activeSyncControllers.get(trackingKey);
  if (previous) {
    previous.abort();
  }

  const controller = new AbortController();
  activeSyncControllers.set(trackingKey, controller);

  try {
    post({
      type: 'HYDRATION_PROGRESS',
      requestId,
      shardKey: safeShardKey,
      suburb,
      phase: 'fetching',
      current: 0,
      total: 0,
      validCount: 0,
      rejectedCount: 0,
    });

    const safeUrl = `${CANONICAL_SHARD_PATH_PREFIX}${encodeURIComponent(safeShardKey)}`;
    const response = await fetchImpl(safeUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (controller.signal.aborted) {
      post({ type: 'SYNC_ABORTED', requestId, shardKey, suburb });
      return;
    }

    if (!response.ok) {
      let detail = `Shard sync request failed with HTTP ${response.status}`;
      try {
        const errBody = await response.json();
        if (errBody && typeof errBody.error === 'string') {
          detail = errBody.error;
        }
      } catch {
        // Ignore non-JSON error responses
      }
      post({
        type: 'ERROR',
        requestId,
        shardKey,
        suburb,
        status: response.status,
        error: detail,
      });
      return;
    }

    const rawJson: unknown = await response.json();

    if (controller.signal.aborted) {
      post({ type: 'SYNC_ABORTED', requestId, shardKey, suburb });
      return;
    }

    const parsed = parseSuburbShardPayload(rawJson);
    if (parsed.ok === false) {
      post({
        type: 'ERROR',
        requestId,
        shardKey,
        suburb,
        code: parsed.code,
        error: parsed.message,
      });
      return;
    }

    const shardPayload = parsed.value;
    if (shardPayload.shardKey !== shardKey) {
      post({
        type: 'ERROR',
        requestId,
        shardKey,
        suburb,
        code: 'SHARD_KEY_MISMATCH',
        error: `Expected shardKey "${shardKey}" but payload declared "${shardPayload.shardKey}".`,
      });
      return;
    }

    if (expectedVersion !== undefined && shardPayload.version !== expectedVersion) {
      post({
        type: 'ERROR',
        requestId,
        shardKey,
        suburb,
        code: 'VERSION_MISMATCH',
        error: `Expected shard version ${expectedVersion} but received ${shardPayload.version}.`,
      });
      return;
    }

    if (expectedChecksum !== undefined && shardPayload.checksum !== expectedChecksum) {
      post({
        type: 'ERROR',
        requestId,
        shardKey,
        suburb,
        code: 'CHECKSUM_MISMATCH',
        error: 'Suburb shard checksum mismatch against manifest.',
      });
      return;
    }

    const records = shardPayload.records as unknown as CadastreCandidate[];
    const validRecords: CadastreCandidate[] = [];
    let validCount = 0;
    let rejectedCount = 0;

    for (let i = 0; i < records.length; i++) {
      if (controller.signal.aborted) {
        post({ type: 'SYNC_ABORTED', requestId, shardKey, suburb });
        return;
      }

      const rec = records[i];
      const lng = rec.center?.lng ?? rec.lng;
      const lat = rec.center?.lat ?? rec.lat;
      const centerValid = typeof lng === 'number' && typeof lat === 'number' && isValidLngLat(lng, lat);
      const geomValid = arePolygonCoordinatesValid(rec.coordinates);

      if (centerValid && geomValid) {
        validRecords.push(rec);
        validCount++;
      } else {
        rejectedCount++;
      }

      if (i % 50 === 0 || i === records.length - 1) {
        post({
          type: 'HYDRATION_PROGRESS',
          requestId,
          shardKey,
          suburb: shardPayload.suburb,
          phase: 'validating',
          current: i + 1,
          total: records.length,
          validCount,
          rejectedCount,
        });
      }
    }

    post({
      type: 'HYDRATION_COMPLETE',
      requestId,
      shardKey: shardPayload.shardKey,
      suburb: shardPayload.suburb,
      version: shardPayload.version,
      updatedAt: shardPayload.updatedAt,
      sourceLicense: shardPayload.sourceLicense || payload.sourceLicense || COCT_CADASTRE_SOURCE_LICENSE,
      checksum: shardPayload.checksum,
      attribution: shardPayload.attribution || payload.attribution || COCT_CADASTRE_ATTRIBUTION,
      cachePolicy: shardPayload.cachePolicy || payload.cachePolicy || COCT_CADASTRE_CACHE_POLICY,
      total: records.length,
      validCount,
      rejectedCount,
      records: validRecords,
    });
  } catch (error: unknown) {
    if (controller.signal.aborted || isAbortError(error)) {
      post({ type: 'SYNC_ABORTED', requestId, shardKey, suburb });
      return;
    }
    const errorMsg = error instanceof Error ? error.message : 'Worker error occurred during shard sync';
    post({
      type: 'ERROR',
      requestId,
      shardKey,
      suburb,
      error: errorMsg,
    });
  } finally {
    if (activeSyncControllers.get(trackingKey) === controller) {
      activeSyncControllers.delete(trackingKey);
    }
  }
}

export function handleWorkerMessage(
  data: IncomingWorkerMessage,
  post: (msg: unknown) => void,
  deps?: WorkerRuntimeDeps
): Promise<void> | void {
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

      case 'SYNC_SHARD': {
        return handleSyncShardMessage(data.payload, post, deps);
      }

      case 'ABORT_SYNC': {
        const { shardKey, requestId } = data.payload;
        const aborted = abortActiveShardSync(shardKey, requestId);
        if (!aborted) {
          post({ type: 'SYNC_ABORTED', requestId, shardKey });
        }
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
    void handleWorkerMessage(event.data, (msg) => self.postMessage(msg));
  };
}
