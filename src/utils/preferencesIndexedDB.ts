/**
 * ============================================================
 * FILE: src/utils/preferencesIndexedDB.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's utils layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *
 * AI AGENT NOTES:
 *   - Preferences are stored as { uid, ...preferences } via a single put.
 * ============================================================
 */
export interface SyncQueueItem {
  id: string;
  uid: string;
  updates: any;
  timestamp: number;
}

const DB_NAME = 'capewise_offline_db';
const DB_VERSION = 1;
const PREFS_STORE_NAME = 'layer_preferences';
const SYNC_QUEUE_STORE_NAME = 'sync_queue';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event: any) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(PREFS_STORE_NAME)) {
        db.createObjectStore(PREFS_STORE_NAME, { keyPath: 'uid' });
      }
      if (!db.objectStoreNames.contains(SYNC_QUEUE_STORE_NAME)) {
        db.createObjectStore(SYNC_QUEUE_STORE_NAME, { keyPath: 'id' });
      }
    };

    request.onsuccess = (event: any) => {
      resolve(event.target.result);
    };

    request.onerror = (event: any) => {
      reject(event.target.error || new Error('Database error'));
    };
  });
}

export async function getLocalPreferences(uid: string): Promise<any> {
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

export async function saveLocalPreferences(uid: string, preferences: any): Promise<void> {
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

export async function addToSyncQueue(uid: string, updates: any): Promise<void> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(SYNC_QUEUE_STORE_NAME, 'readwrite');
      const store = transaction.objectStore(SYNC_QUEUE_STORE_NAME);
      const id = `${uid}_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
      const item: SyncQueueItem = {
        id,
        uid,
        updates,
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
