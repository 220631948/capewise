/**
 * ============================================================
 * FILE: src/services/surveyOutboxService.ts
 * PURPOSE:
 *   IndexedDB-backed offline outbox for mobile GPS-to-Erf field captures,
 *   with seamless in-memory fallback and automatic online-event retry.
 *
 * RESPONSIBILITIES:
 *   - Persist queued MobileFieldCapturePayload records (including sanitized
 *     photo payloads) in IndexedDB store 'capewise-survey-outbox-v1'
 *   - Expose pending count and reactive subscription for UI indicators
 *   - Flush queued captures to POST /api/survey/import-package when online
 *     with an in-flight mutex to prevent duplicate submissions
 *   - Automatically trigger flush when the browser fires an 'online' event
 *
 * ARCHITECTURE ROLE:
 *   Client-side offline resilience layer for mobile field surveys on MapPage.
 *
 * KEY ELEMENTS:
 *   - enqueueFieldCapture(), listPendingCaptures(), getPendingCaptureCount()
 *   - flushSurveyOutbox(), installSurveyOutboxOnlineListener()
 *   - subscribeOutboxChanges(), clearSurveyOutbox(), forceOutboxInMemoryFallback()
 *
 * DEPENDENCIES:
 *   - @/services/surveyClient (importSurveyJsonPayload, MobileFieldCapturePayload)
 *   - Browser IndexedDB API (with automatic in-memory fallback)
 *
 * DATA FLOW:
 *   Input: MobileFieldCapturePayload saved while offline or after network failure
 *   Output: Idempotent POST /api/survey/import-package flushes on reconnect
 *
 * AI AGENT NOTES:
 *   - Uses payload.packageUuid as the IndexedDB key so retries are idempotent
 *     both locally and on the server.
 *   - In-memory fallback mirrors IndexedDB behavior for Node unit tests and
 *     private browsing sessions.
 * ============================================================
 */

import {
  importSurveyJsonPayload,
  type MobileFieldCapturePayload,
  type SurveyImportResponse,
} from '@/services/surveyClient';

export interface QueuedFieldCapture {
  id: string; // Matches payload.packageUuid
  tenantId: string;
  payload: MobileFieldCapturePayload;
  createdAt: string;
  attempts: number;
  lastError?: string | null;
  status: 'pending' | 'failed';
}

export interface OutboxFlushResult {
  synced: number;
  failed: number;
  remaining: number;
  skippedOffline: boolean;
  errors: Array<{ id: string; error: string }>;
}

const DB_NAME = 'capewise-survey-outbox-v1';
const DB_VERSION = 1;
const STORE_CAPTURES = 'pending_captures';

let inMemoryFallbackForced = false;
const inMemoryOutbox = new Map<string, QueuedFieldCapture>();
const listeners = new Set<() => void>();
let activeFlushPromise: Promise<OutboxFlushResult> | null = null;

export function forceOutboxInMemoryFallback(active: boolean): void {
  inMemoryFallbackForced = active;
}

function isOutboxIndexedDbAvailable(): boolean {
  if (inMemoryFallbackForced) return false;
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function notifyOutboxListeners(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Never let a subscriber error break outbox state transitions
    }
  }
}

export function subscribeOutboxChanges(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function openOutboxDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_CAPTURES)) {
        db.createObjectStore(STORE_CAPTURES, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open survey outbox IndexedDB'));
  });
}

async function putRecord(record: QueuedFieldCapture): Promise<void> {
  inMemoryOutbox.set(record.id, record);
  if (!isOutboxIndexedDbAvailable()) return;

  try {
    const db = await openOutboxDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CAPTURES, 'readwrite');
      tx.objectStore(STORE_CAPTURES).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Outbox write failed'));
    });
  } catch {
    // Retain in-memory record if IndexedDB write fails (e.g., quota/private mode)
  }
}

async function deleteRecord(id: string): Promise<void> {
  inMemoryOutbox.delete(id);
  if (!isOutboxIndexedDbAvailable()) return;

  try {
    const db = await openOutboxDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CAPTURES, 'readwrite');
      tx.objectStore(STORE_CAPTURES).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Outbox delete failed'));
    });
  } catch {
    // Ignore IDB failure after memory deletion
  }
}

/**
 * Lists all pending field captures, optionally filtered by tenantId.
 */
export async function listPendingCaptures(tenantId?: string | null): Promise<QueuedFieldCapture[]> {
  let records: QueuedFieldCapture[] = [];

  if (isOutboxIndexedDbAvailable()) {
    try {
      const db = await openOutboxDb();
      records = await new Promise<QueuedFieldCapture[]>((resolve, reject) => {
        const tx = db.transaction(STORE_CAPTURES, 'readonly');
        const req = tx.objectStore(STORE_CAPTURES).getAll();
        req.onsuccess = () => resolve((req.result as QueuedFieldCapture[]) ?? []);
        req.onerror = () => reject(req.error ?? new Error('Outbox read failed'));
      });
      // Synchronize memory view
      inMemoryOutbox.clear();
      for (const rec of records) {
        inMemoryOutbox.set(rec.id, rec);
      }
    } catch {
      records = [...inMemoryOutbox.values()];
    }
  } else {
    records = [...inMemoryOutbox.values()];
  }

  const filtered =
    tenantId && tenantId.trim()
      ? records.filter((r) => !r.tenantId || r.tenantId === tenantId.trim())
      : records;

  return filtered.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Returns the count of pending offline field captures.
 */
export async function getPendingCaptureCount(tenantId?: string | null): Promise<number> {
  const list = await listPendingCaptures(tenantId);
  return list.length;
}

/**
 * Enqueues a mobile field capture into the IndexedDB outbox for later sync.
 */
export async function enqueueFieldCapture(
  payload: MobileFieldCapturePayload,
  tenantId?: string | null
): Promise<QueuedFieldCapture> {
  const id = payload.packageUuid?.trim() || (globalThis.crypto?.randomUUID?.() ?? `cap_${Date.now()}`);
  const normalizedPayload: MobileFieldCapturePayload = {
    ...payload,
    packageUuid: id,
  };

  const record: QueuedFieldCapture = {
    id,
    tenantId: typeof tenantId === 'string' ? tenantId.trim() : '',
    payload: normalizedPayload,
    createdAt: new Date().toISOString(),
    attempts: 0,
    lastError: null,
    status: 'pending',
  };

  await putRecord(record);
  notifyOutboxListeners();
  return record;
}

/**
 * Removes a single pending capture by ID.
 */
export async function removePendingCapture(id: string): Promise<void> {
  await deleteRecord(id);
  notifyOutboxListeners();
}

/**
 * Clears all queued records (used for testing or tenant sign-out cleanup).
 */
export async function clearSurveyOutbox(): Promise<void> {
  inMemoryOutbox.clear();
  if (isOutboxIndexedDbAvailable()) {
    try {
      const db = await openOutboxDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_CAPTURES, 'readwrite');
        tx.objectStore(STORE_CAPTURES).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Outbox clear failed'));
      });
    } catch {
      // Ignore IDB errors on clear
    }
  }
  notifyOutboxListeners();
}

/**
 * Flushes all queued captures sequentially to POST /api/survey/import-package.
 * Uses an in-flight lock so overlapping online events never double-submit records.
 */
export async function flushSurveyOutbox(options?: {
  tenantId?: string | null;
  uploader?: (
    payload: MobileFieldCapturePayload,
    opts?: { tenantId?: string | null }
  ) => Promise<SurveyImportResponse>;
  isOnline?: () => boolean;
}): Promise<OutboxFlushResult> {
  if (activeFlushPromise) {
    return activeFlushPromise;
  }

  const runFlush = async (): Promise<OutboxFlushResult> => {
    const checkOnline =
      options?.isOnline ??
      (() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));

    const queue = await listPendingCaptures(options?.tenantId);
    if (!checkOnline()) {
      return {
        synced: 0,
        failed: 0,
        remaining: queue.length,
        skippedOffline: true,
        errors: [],
      };
    }

    const uploader = options?.uploader ?? importSurveyJsonPayload;
    let synced = 0;
    let failed = 0;
    const errors: Array<{ id: string; error: string }> = [];

    for (const item of queue) {
      if (!checkOnline()) {
        break;
      }
      try {
        await uploader(item.payload, { tenantId: item.tenantId || options?.tenantId });
        await deleteRecord(item.id);
        synced += 1;
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        failed += 1;
        errors.push({ id: item.id, error: message });
        await putRecord({
          ...item,
          attempts: item.attempts + 1,
          lastError: message,
          status: 'failed',
        });
      }
    }

    const remainingList = await listPendingCaptures(options?.tenantId);
    notifyOutboxListeners();
    return {
      synced,
      failed,
      remaining: remainingList.length,
      skippedOffline: false,
      errors,
    };
  };

  activeFlushPromise = runFlush().finally(() => {
    activeFlushPromise = null;
  });

  return activeFlushPromise;
}

/**
 * Installs a browser 'online' event listener that automatically flushes queued captures.
 * Returns an unsubscribe cleanup callback.
 */
export function installSurveyOutboxOnlineListener(options?: {
  tenantId?: string | null;
  onFlushed?: (result: OutboxFlushResult) => void;
}): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const handleOnline = () => {
    void flushSurveyOutbox({ tenantId: options?.tenantId }).then((result) => {
      options?.onFlushed?.(result);
    });
  };

  window.addEventListener('online', handleOnline);
  return () => {
    window.removeEventListener('online', handleOnline);
  };
}
