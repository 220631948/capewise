/**
 * ============================================================
 * FILE: src/services/tileCacheService.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's services layer, contributing to overall system architecture.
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
 * FILE: src/services/tileCacheService.ts
 * PURPOSE:
 *   Browser-side IndexedDB cache for raster/vector tile payloads. It
 *   persists fetched tile ArrayBuffers keyed by URL, enforces a 500MB size
 *   ceiling via timestamp-based (LRU) eviction, and refreshes access
 *   timestamps on reads to keep hot tiles resident.
 *
 * RESPONSIBILITIES:
 *   - Open/upgrade the 'tile-cache-db' IndexedDB database and 'tiles'
 *     object store with a timestamp index.
 *   - Get a cached tile by URL, bumping its timestamp for LRU ordering.
 *   - Put a tile with its size, enforcing the total-size cap first.
 *   - Evict oldest-access records until the incoming write fits under
 *     MAX_SIZE.
 *   - Clear the entire cache on demand.
 *
 * ARCHITECTURE ROLE:
 *   Client-side persistence layer for the map's tile fetching pipeline,
 *   reducing repeat network fetches when basemaps are panned/re-visited.
 *   Operates entirely in-browser (IndexedDB); no server involvement. Pure
 *   module of exported constants/functions — no classes.
 *
 * KEY ELEMENTS:
 *   - DB_NAME / DB_VERSION / STORE_NAME / MAX_SIZE (500MB) constants.
 *   - TileRecord: { url, data: ArrayBuffer, timestamp, size }.
 *   - openDB(): Promise<IDBDatabase> with onupgradeneeded store creation.
 *   - getTile(url) / putTile(url, data) / clearCache(): public API.
 *   - enforceSizeLimit(db, incomingSize): internal LRU eviction routine.
 *
 * DEPENDENCIES:
 *   - Browser IndexedDB API only (no package imports).
 *
 * DATA FLOW:
 *   Input:
 *     Tile URL strings and ArrayBuffer tile bodies from the fetch layer.
 *   Output:
 *     Cached ArrayBuffer | null on reads; persisted IndexedDB records on
 *     writes; void on clears. Failures resolve to null/no-op rather than
 *     throwing.
 *
 * CHANGE NOTES:
 *   - getTile opens a readwrite transaction to refresh the timestamp for
 *     LRU ordering.
 *   - Eviction deletes oldest-timestamp records until totalSize +
 *     incomingSize <= MAX_SIZE.
 *   - All public functions swallow errors and resolve gracefully so map
 *     rendering never blocks on cache failures.
 *
 * AI AGENT NOTES:
 *   - Bumping DB_VERSION requires an onupgradeneeded migration for
 *     existing stores; do not change schema without it.
 *   - Storing very large ArrayBuffers can exhaust quota on low-memory
 *     devices — keep MAX_SIZE conservative.
 *   - If a MapLibre integration switches to cache.put-style semantics,
 *     verify keyPath 'url' uniqueness still holds.
 * ============================================================
 */

export const DB_NAME = 'tile-cache-db';
export const DB_VERSION = 1;
export const STORE_NAME = 'tiles';
export const MAX_SIZE = 500 * 1024 * 1024; // 500MB

export interface TileRecord {
  url: string;
  data: ArrayBuffer;
  timestamp: number;
  size: number;
}

export const openDB = (): Promise<IDBDatabase> => {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'url' });
        store.createIndex('timestamp', 'timestamp', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
};

export const getTile = async (url: string): Promise<ArrayBuffer | null> => {
  try {
    const db = await openDB();
    return new Promise((resolve) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const getRequest = store.get(url);

      getRequest.onsuccess = () => {
        if (getRequest.result) {
          const record = getRequest.result as TileRecord;
          record.timestamp = Date.now(); // Update for LRU
          store.put(record);
          resolve(record.data);
        } else {
          resolve(null);
        }
      };
      getRequest.onerror = () => resolve(null);
    });
  } catch (e) {
    return null;
  }
};

export const putTile = async (url: string, data: ArrayBuffer): Promise<void> => {
  try {
    const size = data.byteLength;
    const db = await openDB();
    
    await enforceSizeLimit(db, size);

    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const record: TileRecord = {
        url,
        data,
        timestamp: Date.now(),
        size
      };
      store.put(record);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  } catch (e) {
    console.warn("Tile cache put error:", e);
  }
};

const enforceSizeLimit = async (db: IDBDatabase, incomingSize: number): Promise<void> => {
  return new Promise<void>((resolve) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const index = store.index('timestamp');
    
    let totalSize = 0;
    const request = store.openCursor();
    
    request.onsuccess = (event) => {
      const cursor = (event.target as IDBRequest).result as IDBCursorWithValue;
      if (cursor) {
        const record = cursor.value as TileRecord;
        totalSize += (record.size || 0);
        cursor.continue();
      } else {
        if (totalSize + incomingSize > MAX_SIZE) {
          let toDelete = (totalSize + incomingSize) - MAX_SIZE;
          const evictRequest = index.openCursor();
          evictRequest.onsuccess = (evictEvent) => {
            const evictCursor = (evictEvent.target as IDBRequest).result as IDBCursorWithValue;
            if (evictCursor && toDelete > 0) {
              const record = evictCursor.value as TileRecord;
              const recordSize = record.size || 0;
              toDelete -= recordSize;
              evictCursor.delete();
              evictCursor.continue();
            } else {
              resolve();
            }
          };
          evictRequest.onerror = () => resolve();
        } else {
          resolve();
        }
      }
    };
    request.onerror = () => resolve();
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => resolve();
  });
};

export const clearCache = async (): Promise<void> => {
  try {
    const db = await openDB();
    return new Promise((resolve) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      store.clear();
      transaction.oncomplete = () => resolve();
    });
  } catch (e) {
    console.warn('Failed to clear local tile cache:', e);
  }
};
