/**
 * ============================================================
 * FILE: src/services/spatialIndexedDBCache.ts
 * PURPOSE:
 *   High-performance client-side IndexedDB spatial cache for Cadastral
 *   Parcels (Erven), Zoning boundaries, and municipal open data layers.
 *   Provides zero-latency panning and zooming across previously visited
 *   Cape Town suburbs with time-decay eviction and memory fallbacks.
 *
 * ARCHITECTURE ROLE:
 *   Sits between useVectorLayer / MapLibre layer hydration and the
 *   ArcGIS FeatureServer / Express proxy layer.
 * ============================================================
 */

export interface CachedSpatialBBox {
  id: string; // `${layerId}:${bboxKey}`
  layerId: string;
  bboxKey: string;
  features: any[];
  featureCount: number;
  timestamp: number;
  suburb?: string;
  extent?: [number, number, number, number];
  sizeBytes?: number;
}

export interface SpatialCacheStats {
  totalEntries: number;
  totalFeatures: number;
  estimatedSizeKb: number;
  cacheHits: number;
  cacheMisses: number;
}

const DB_NAME = 'capewise_spatial_cache';
const DB_VERSION = 1;
const STORE_NAME = 'cadastre_bbox_cache';
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_ENTRIES = 600; // Up to 600 cached viewport tiles (~30k parcels)

class SpatialIndexedDBCache {
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private memoryFallback = new Map<string, CachedSpatialBBox>();
  private cacheHits = 0;
  private cacheMisses = 0;

  private isSupported(): boolean {
    return typeof window !== 'undefined' && typeof indexedDB !== 'undefined';
  }

  private async getDB(): Promise<IDBDatabase | null> {
    if (!this.isSupported()) return null;
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);

        req.onupgradeneeded = (e: any) => {
          const db = e.target.result as IDBDatabase;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            store.createIndex('timestamp', 'timestamp', { unique: false });
            store.createIndex('layerId', 'layerId', { unique: false });
            store.createIndex('suburb', 'suburb', { unique: false });
          }
        };

        req.onsuccess = (e: any) => {
          resolve(e.target.result);
        };

        req.onerror = (e) => {
          console.warn('[SpatialCache] IndexedDB open error, falling back to memory:', e);
          resolve(null);
        };

        req.onblocked = () => {
          console.warn('[SpatialCache] IndexedDB open blocked');
          resolve(null);
        };
      } catch (err) {
        console.warn('[SpatialCache] Failed to initialize IndexedDB:', err);
        resolve(null);
      }
    });

    return this.dbPromise;
  }

  /**
   * Retrieve cached GeoJSON features for a specific layer and bounding box key.
   * Returns null if missing or expired.
   */
  public async getCachedBBox(layerId: string, bboxKey: string, maxAgeMs = DEFAULT_TTL_MS): Promise<any[] | null> {
    const id = `${layerId}:${bboxKey}`;

    // Check memory fallback first
    const mem = this.memoryFallback.get(id);
    if (mem) {
      if (Date.now() - mem.timestamp < maxAgeMs) {
        this.cacheHits++;
        return mem.features;
      }
      this.memoryFallback.delete(id);
    }

    const db = await this.getDB();
    if (!db) {
      this.cacheMisses++;
      return null;
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(id);

        req.onsuccess = () => {
          const result = req.result as CachedSpatialBBox | undefined;
          if (!result) {
            this.cacheMisses++;
            resolve(null);
            return;
          }

          if (Date.now() - result.timestamp > maxAgeMs) {
            this.cacheMisses++;
            // Delete expired in background
            this.deleteEntry(id);
            resolve(null);
            return;
          }

          this.cacheHits++;
          // Populate memory cache for instant hot-path lookups
          this.memoryFallback.set(id, result);
          resolve(result.features);
        };

        req.onerror = () => {
          this.cacheMisses++;
          resolve(null);
        };
      } catch (_e) {
        this.cacheMisses++;
        resolve(null);
      }
    });
  }

  /**
   * Cache GeoJSON features for a bounding box tile.
   */
  public async setCachedBBox(
    layerId: string,
    bboxKey: string,
    features: any[],
    suburb?: string,
    extent?: [number, number, number, number]
  ): Promise<void> {
    if (!features || !features.length) return;

    const id = `${layerId}:${bboxKey}`;
    const roughSize = JSON.stringify(features).length;
    const entry: CachedSpatialBBox = {
      id,
      layerId,
      bboxKey,
      features,
      featureCount: features.length,
      timestamp: Date.now(),
      suburb,
      extent,
      sizeBytes: roughSize,
    };

    // Store in memory cache
    this.memoryFallback.set(id, entry);
    if (this.memoryFallback.size > 100) {
      const oldestKey = this.memoryFallback.keys().next().value;
      if (oldestKey) this.memoryFallback.delete(oldestKey);
    }

    const db = await this.getDB();
    if (!db) return;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(entry);

        tx.oncomplete = () => {
          // Schedule background eviction check
          this.scheduleEviction(db);
          resolve();
        };

        tx.onerror = () => {
          resolve();
        };
      } catch (_e) {
        resolve();
      }
    });
  }

  private async deleteEntry(id: string): Promise<void> {
    this.memoryFallback.delete(id);
    const db = await this.getDB();
    if (!db) return;

    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
    } catch (_e) {
      // Ignored
    }
  }

  private scheduleEviction(db: IDBDatabase): void {
    if (Math.random() > 0.05) return; // Run on ~5% of writes to minimize IO overhead

    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('timestamp');
      const countReq = store.count();

      countReq.onsuccess = () => {
        const total = countReq.result;
        if (total > MAX_ENTRIES) {
          const excess = total - MAX_ENTRIES;
          let deleted = 0;
          const cursorReq = index.openCursor(); // Oldest first
          cursorReq.onsuccess = (e: any) => {
            const cursor = e.target.result;
            if (cursor && deleted < excess) {
              cursor.delete();
              deleted++;
              cursor.continue();
            }
          };
        }
      };
    } catch (_e) {
      // Ignored
    }
  }

  /**
   * Retrieve current performance and cache capacity metrics.
   */
  public async getStats(): Promise<SpatialCacheStats> {
    const db = await this.getDB();
    if (!db) {
      let totalFeatures = 0;
      let sizeBytes = 0;
      this.memoryFallback.forEach((v) => {
        totalFeatures += v.featureCount;
        sizeBytes += v.sizeBytes || 0;
      });
      return {
        totalEntries: this.memoryFallback.size,
        totalFeatures,
        estimatedSizeKb: Math.round(sizeBytes / 1024),
        cacheHits: this.cacheHits,
        cacheMisses: this.cacheMisses,
      };
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();

        req.onsuccess = () => {
          const entries = (req.result || []) as CachedSpatialBBox[];
          let totalFeatures = 0;
          let totalBytes = 0;
          for (const entry of entries) {
            totalFeatures += entry.featureCount || 0;
            totalBytes += entry.sizeBytes || 0;
          }
          resolve({
            totalEntries: entries.length,
            totalFeatures,
            estimatedSizeKb: Math.round(totalBytes / 1024),
            cacheHits: this.cacheHits,
            cacheMisses: this.cacheMisses,
          });
        };

        req.onerror = () => {
          resolve({
            totalEntries: 0,
            totalFeatures: 0,
            estimatedSizeKb: 0,
            cacheHits: this.cacheHits,
            cacheMisses: this.cacheMisses,
          });
        };
      } catch (_e) {
        resolve({
          totalEntries: 0,
          totalFeatures: 0,
          estimatedSizeKb: 0,
          cacheHits: this.cacheHits,
          cacheMisses: this.cacheMisses,
        });
      }
    });
  }

  /**
   * Completely clear spatial parcel cache.
   */
  public async clear(): Promise<void> {
    this.memoryFallback.clear();
    this.cacheHits = 0;
    this.cacheMisses = 0;
    const db = await this.getDB();
    if (!db) return;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (_e) {
        resolve();
      }
    });
  }
}

export const spatialIndexedDBCache = new SpatialIndexedDBCache();
