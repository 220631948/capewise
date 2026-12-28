/**
 * ============================================================
 * FILE: src/services/appCacheService.ts
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * PURPOSE:
 *   Implements client-side caching of property details, search queries, and project assets
 *   using browser-native IndexedDB with an automatic TTL-based expiration policy.
 *
 * RESPONSIBILITIES:
 *   - Set up and manage the IndexedDB database structure with separate object stores.
 *   - Provide asynchronous get, set, delete, and clear operations for cache entries.
 *   - Automatically invalidate and purge expired entries during retrieval.
 *
 * ARCHITECTURE ROLE:
 *   Client-side utility service serving as an optimization layer to minimize network requests and Firestore read counts.
 *
 * KEY ELEMENTS:
 *   - appCacheService: Exported singleton-like object containing cache operations.
 *   - openCacheDB: Asynchronous helper initializing and establishing a connection to IndexedDB.
 *
 * DEPENDENCIES:
 *   - Browser-native IndexedDB API
 *
 * DATA FLOW:
 *   Input:
 *     - Cache keys, database payloads, and cache-store targets ('properties', 'search_queries', 'project_assets').
 *   Output:
 *     - Cached objects of generic type T (or null if missing/expired), and asynchronous operation completions.
 *
 * CHANGE NOTES:
 *   - Default TTL maxAgeMs is 24 hours.
 *   - Contains safety try-catch wrappers to fallback silently with warning logs when IndexedDB is blocked.
 *
 * AI AGENT NOTES:
 *   - Always verify that execution takes place in a client/browser environment before accessing this service.
 * ============================================================
 */
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

const CACHE_DB_NAME = 'cape-town-property-cache-db';
const CACHE_DB_VERSION = 1;
const CACHE_STORE_NAMES = ['properties', 'search_queries', 'project_assets'] as const;
type CacheStoreName = (typeof CACHE_STORE_NAMES)[number];

export interface CacheRecord<T> {
  key: string;
  data: T;
  timestamp: number;
}

const openCacheDB = (): Promise<IDBDatabase> => {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable'));
      return;
    }
    const request = indexedDB.open(CACHE_DB_NAME, CACHE_DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      
      // Store 1: Property Details
      if (!db.objectStoreNames.contains('properties')) {
        db.createObjectStore('properties', { keyPath: 'key' });
      }
      
      // Store 2: Search Queries
      if (!db.objectStoreNames.contains('search_queries')) {
        db.createObjectStore('search_queries', { keyPath: 'key' });
      }
      
      // Store 3: Project Assets
      if (!db.objectStoreNames.contains('project_assets')) {
        db.createObjectStore('project_assets', { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open error'));
    request.onblocked = () => reject(new Error('IndexedDB open blocked'));
  });
};

export const appCacheService = {
  /**
   * Retrieves a record from the specfied object store if it hasn't expired.
   */
  async get<T>(storeName: 'properties' | 'search_queries' | 'project_assets', key: string, maxAgeMs: number = 24 * 60 * 60 * 1000): Promise<T | null> {
    try {
      const db = await openCacheDB();
      return new Promise((resolve) => {
        const transaction = db.transaction(storeName, 'readonly');
        const store = transaction.objectStore(storeName);
        const request = store.get(key);

        request.onsuccess = () => {
          if (request.result) {
            const record = request.result as CacheRecord<T>;
            const age = Date.now() - record.timestamp;
            if (age < maxAgeMs) {
              resolve(record.data);
            } else {
              // Expired, delete async
              this.delete(storeName, key);
              resolve(null);
            }
          } else {
            resolve(null);
          }
        };
        request.onerror = () => resolve(null);
      });
    } catch (e) {
      console.warn(`Cache read failed for store ${storeName}, key ${key}:`, e);
      return null;
    }
  },

  /**
   * Stores data into a specific store in IndexedDB.
   */
  async set<T>(storeName: 'properties' | 'search_queries' | 'project_assets', key: string, data: T): Promise<void> {
    try {
      const db = await openCacheDB();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(storeName, 'readwrite');
        const store = transaction.objectStore(storeName);
        const record: CacheRecord<T> = {
          key,
          data,
          timestamp: Date.now()
        };
        store.put(record);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
    } catch (e) {
      console.warn(`Cache write failed for store ${storeName}, key ${key}:`, e);
    }
  },

  /**
   * Deletes a record from the cache.
   */
  async delete(storeName: 'properties' | 'search_queries' | 'project_assets', key: string): Promise<void> {
    try {
      const db = await openCacheDB();
      return new Promise((resolve) => {
        const transaction = db.transaction(storeName, 'readwrite');
        const store = transaction.objectStore(storeName);
        store.delete(key);
        transaction.oncomplete = () => resolve();
      });
    } catch (e) {
      console.warn(`Cache delete failed for store ${storeName}, key ${key}:`, e);
    }
  },

  /**
   * Clears the entire cache store.
   */
  async clearStore(storeName: CacheStoreName): Promise<void> {
    try {
      const db = await openCacheDB();
      return new Promise((resolve) => {
        const transaction = db.transaction(storeName, 'readwrite');
        const store = transaction.objectStore(storeName);
        store.clear();
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => {
          console.warn(`Cache clear transaction error for store ${storeName}:`, transaction.error);
          resolve();
        };
        transaction.onabort = () => {
          console.warn(`Cache clear transaction aborted for store ${storeName}:`, transaction.error);
          resolve();
        };
      });
    } catch (e) {
      console.warn(`Cache clear failed for store ${storeName}:`, e);
    }
  },

  /**
   * Clears all object stores in cape-town-property-cache-db (properties,
   * search_queries, project_assets). Best-effort: logs warnings and resolves
   * cleanly on transaction/open/blocked errors so sign-out never hangs.
   */
  async clearAll(): Promise<void> {
    try {
      const db = await openCacheDB();
      const storeNames = CACHE_STORE_NAMES.filter((name) =>
        db.objectStoreNames.contains(name)
      );
      if (storeNames.length === 0) {
        db.close?.();
        return;
      }
      await new Promise<void>((resolve) => {
        const transaction = db.transaction(storeNames, 'readwrite');
        for (const storeName of storeNames) {
          transaction.objectStore(storeName).clear();
        }
        transaction.oncomplete = () => {
          db.close?.();
          resolve();
        };
        transaction.onerror = () => {
          console.warn('Cache clearAll transaction error:', transaction.error);
          db.close?.();
          resolve();
        };
        transaction.onabort = () => {
          console.warn('Cache clearAll transaction aborted:', transaction.error);
          db.close?.();
          resolve();
        };
      });
    } catch (e) {
      console.warn('Cache clearAll failed:', e);
    }
  }
};
