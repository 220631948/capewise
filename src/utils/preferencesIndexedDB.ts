/**
 * ============================================================
 * FILE: src/utils/preferencesIndexedDB.ts
 * PURPOSE:
 *   Provides IndexedDB-backed local persistence for per-user layer preferences
 *   plus an offline sync queue for user updates pending upload to Firestore.
 *
 * RESPONSIBILITIES:
 *   - Open/manage the 'capewise_offline_db' database with layer_preferences and sync_queue stores
 *   - Get and save per-uid layer preferences
 *   - Enqueue, list, and delete offline sync queue items
 *
 * ARCHITECTURE ROLE:
 *   Offline-first persistence layer for map preferences and pending writes,
 *   complementing the Firestore-backed userPreferences sync.
 *
 * KEY ELEMENTS:
 *   - SyncQueueItem interface
 *   - getLocalPreferences(), saveLocalPreferences()
 *   - addToSyncQueue(), getSyncQueue(), deleteFromSyncQueue()
 *
 * DEPENDENCIES:
 *   - Browser IndexedDB API
 *
 * DATA FLOW:
 *   Input:
 *     uid, preferences, updates
 *   Output:
 *     Stored preference records and queued SyncQueueItem entries
 *
 * CHANGE NOTES:
 *   - DB_VERSION 1; keyPath 'uid' for preferences, 'id' for the sync queue.
 *   - All operations log warnings and degrade gracefully on failure.
 *   - 2026-10-08 (OPT-034/PERF-017): openDB() is memoised in a module-level
 *     `dbPromise`; a rejected open clears the cache so the next call retries.
 *     Six former call sites each opened a fresh connection and never closed it.
 *
 * AI AGENT NOTES:
 *   - Preferences are stored as { uid, ...preferences } via a single put.
 * ============================================================
 */
export interface SyncQueueItem {
  id: string;
  uid: string;
  updates: Record<string, unknown>;
  timestamp: number;
}

const DB_NAME = 'capewise_offline_db';
const DB_VERSION = 1;
const PREFS_STORE_NAME = 'layer_preferences';
const SYNC_QUEUE_STORE_NAME = 'sync_queue';

// OPT-034 / PERF-017: one connection per page, not one per call. Every public
// function in this file awaited a fresh `indexedDB.open()`, and none of them ever
// closed the handle (`grep '\.close()'` in this file → 0 matches).
// A rejected open is deliberately NOT cached, so a transient failure can be retried.
let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(PREFS_STORE_NAME)) {
        db.createObjectStore(PREFS_STORE_NAME, { keyPath: 'uid' });
      }
      if (!db.objectStoreNames.contains(SYNC_QUEUE_STORE_NAME)) {
        db.createObjectStore(SYNC_QUEUE_STORE_NAME, { keyPath: 'id' });
      }
    };

    request.onsuccess = (event: Event) => {
      resolve((event.target as IDBOpenDBRequest).result);
    };

    request.onerror = (event: Event) => {
      reject((event.target as IDBOpenDBRequest).error || new Error('Database error'));
    };
  });

  // A rejected open must not stay cached, otherwise every later call would just
  // replay the same failure. The cached promise itself is still returned to the
  // callers that are already awaiting it, so their own try/catch still fires.
  dbPromise.catch(() => { dbPromise = null; });

  return dbPromise;
}

export async function getLocalPreferences<T = Record<string, unknown>>(uid: string): Promise<T | null> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(PREFS_STORE_NAME, 'readonly');
      const store = transaction.objectStore(PREFS_STORE_NAME);
      const request = store.get(uid);

      request.onsuccess = () => {
        resolve(request.result || null);
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  } catch (err) {
    console.warn("IndexedDB getLocalPreferences failed, falling back:", err);
    return null;
  }
}

export async function saveLocalPreferences(uid: string, preferences: object): Promise<void> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(PREFS_STORE_NAME, 'readwrite');
      const store = transaction.objectStore(PREFS_STORE_NAME);
      const request = store.put({ uid, ...preferences });

      request.onsuccess = () => {
        resolve();
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  } catch (err) {
    console.warn("IndexedDB saveLocalPreferences failed:", err);
  }
}

export async function addToSyncQueue(uid: string, updates: object): Promise<void> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(SYNC_QUEUE_STORE_NAME, 'readwrite');
      const store = transaction.objectStore(SYNC_QUEUE_STORE_NAME);
      const id = `${uid}_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
      const item: SyncQueueItem = {
        id,
        uid,
        updates: updates as Record<string, unknown>,
        timestamp: Date.now()
      };
      const request = store.put(item);

      request.onsuccess = () => {
        resolve();
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  } catch (err) {
    console.warn("IndexedDB addToSyncQueue failed:", err);
  }
}

export async function getSyncQueue(): Promise<SyncQueueItem[]> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(SYNC_QUEUE_STORE_NAME, 'readonly');
      const store = transaction.objectStore(SYNC_QUEUE_STORE_NAME);
      const request = store.getAll();

      request.onsuccess = () => {
        resolve(request.result || []);
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  } catch (err) {
    console.warn("IndexedDB getSyncQueue failed:", err);
    return [];
  }
}

export async function deleteFromSyncQueue(id: string): Promise<void> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(SYNC_QUEUE_STORE_NAME, 'readwrite');
      const store = transaction.objectStore(SYNC_QUEUE_STORE_NAME);
      const request = store.delete(id);

      request.onsuccess = () => {
        resolve();
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  } catch (err) {
    console.warn("IndexedDB deleteFromSyncQueue failed:", err);
  }
}

/**
 * Clears ALL records from both IndexedDB stores (layer_preferences + sync_queue).
 * Called on logout to prevent cross-user state bleed on shared devices.
 * Best-effort — failure is logged but never fatal.
 */
export async function clearAllLocalPreferences(): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction([PREFS_STORE_NAME, SYNC_QUEUE_STORE_NAME], 'readwrite');
      tx.objectStore(PREFS_STORE_NAME).clear();
      tx.objectStore(SYNC_QUEUE_STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        console.warn('IndexedDB clearAllLocalPreferences tx error:', tx.error);
        resolve(); // still resolve — best-effort on logout
      };
    });
  } catch (err) {
    console.warn('IndexedDB clearAllLocalPreferences failed:', err);
  }
}
