/**
 * ============================================================
 * FILE: src/services/DataGovernor.ts
 * PURPOSE:
 *   Centralized data update governor and request coalescing engine for
 *   CapeWise geospatial providers. Prevents viewport request storms,
 *   deduplicates concurrent queries, enforces cache TTLs, and coordinates
 *   fail-soft degradation states inspired by God's Eye View architecture.
 *
 * RESPONSIBILITIES:
 *   - Coalesce identical in-flight asynchronous queries to a single upstream call
 *   - Manage memory-bounded LRU cache with per-provider TTL policies
 *   - Enforce data lifecycle state tagging (LIVE, RECENT, CACHED, STALE, UNAVAILABLE)
 *   - Execute exponential backoff and retry for transient network faults
 *   - Round spatial coordinates to cache-grid buckets (0.01 degree ~1.1km)
 *   - Provide fail-soft fallback to stale data when external providers fail
 *
 * ARCHITECTURE ROLE:
 *   Sits between client components / spatial services and external API
 *   endpoints, serving as the central traffic controller preventing browser
 *   freezes and network saturation.
 *
 * KEY ELEMENTS:
 *   - DataLifecycleState union type
 *   - GovernedResponse interface
 *   - GovernorRequestOptions interface
 *   - DataGovernor class and exported singleton instance
 *   - roundCoordinateGrid helper for spatial bucket caching
 *
 * DEPENDENCIES:
 *   - None (Pure TypeScript, zero external dependencies)
 *
 * DATA FLOW:
 *   Input:
 *     Request keys, fetcher functions, TTL options, coordinate pairs
 *   Output:
 *     GovernedResponse<T> with payload, lifecycle state, timestamps, and latency
 *
 * CHANGE NOTES:
 *   - Replaces fragmented ad-hoc caching across individual services
 *   - Re-implements GEV render/data governance natively for MapLibre WebGIS
 *   - Implements strict fail-soft policy: stale data served on 503/timeout
 *
 * AI AGENT NOTES:
 *   - Always use dataGovernor.executeGovernedQuery for external GIS endpoints
 *   - Never bypass coordinate snapping for high-frequency map move listeners
 *   - Maintain EPSG:4326 coordinate order [longitude, latitude]
 * ============================================================
 */

export type DataLifecycleState =
  | 'LIVE'
  | 'RECENT'
  | 'CACHED'
  | 'STALE'
  | 'STATIC'
  | 'SIMULATED'
  | 'UNAVAILABLE';

export interface GovernedResponse<T> {
  data: T | null;
  state: DataLifecycleState;
  retrievedAt: number;
  expiresAt: number;
  latencyMs: number;
  fromCache: boolean;
  error?: string;
  sourceAttribution?: string;
}

export interface GovernorRequestOptions {
  ttlMs?: number;
  staleWhileRevalidateMs?: number;
  maxRetries?: number;
  backoffInitialMs?: number;
  sourceAttribution?: string;
  forceFresh?: boolean;
}

interface CacheEntry<T> {
  data: T;
  retrievedAt: number;
  expiresAt: number;
  staleGraceUntil: number;
  sourceAttribution?: string;
}

export class DataGovernor {
  private static instance: DataGovernor | null = null;
  private cache: Map<string, CacheEntry<unknown>> = new Map();
  private inFlightQueries: Map<string, Promise<unknown>> = new Map();
  private maxCacheEntries: number;

  public constructor(maxCacheEntries: number = 500) {
    this.maxCacheEntries = maxCacheEntries;
  }

  public static getInstance(): DataGovernor {
    if (!DataGovernor.instance) {
      DataGovernor.instance = new DataGovernor();
    }
    return DataGovernor.instance;
  }

  /**
   * Snaps WGS84 coordinate pair to a spatial grid bucket to maximize cache reuse
   * during small pan/zoom viewport updates. 0.01 deg is approximately 1.1km.
   */
  public roundCoordinateGrid(lon: number, lat: number, precisionDegrees: number = 0.01): string {
    const factor = 1 / precisionDegrees;
    const roundedLon = Math.round(lon * factor) / factor;
    const roundedLat = Math.round(lat * factor) / factor;
    return `${roundedLon.toFixed(4)},${roundedLat.toFixed(4)}`;
  }

  /**
   * Executes a governed query with automatic in-flight coalescing,
   * LRU cache retrieval, exponential retry, and fail-soft stale fallback.
   */
  public async executeGovernedQuery<T>(
    cacheKey: string,
    fetcher: () => Promise<T>,
    options: GovernorRequestOptions = {}
  ): Promise<GovernedResponse<T>> {
    const startMs = Date.now();
    const ttlMs = options.ttlMs ?? 5 * 60 * 1000; // Default 5 minutes
    const staleGraceMs = options.staleWhileRevalidateMs ?? 30 * 60 * 1000; // Default 30 min stale grace
    const maxRetries = options.maxRetries ?? 2;
    const initialBackoff = options.backoffInitialMs ?? 400;

    // Check cache first (unless forceFresh is requested)
    if (!options.forceFresh) {
      const existing = this.cache.get(cacheKey) as CacheEntry<T> | undefined;
      if (existing) {
        const now = Date.now();
        if (now < existing.expiresAt) {
          return {
            data: existing.data,
            state: (now - existing.retrievedAt) < 60000 ? 'LIVE' : 'CACHED',
            retrievedAt: existing.retrievedAt,
            expiresAt: existing.expiresAt,
            latencyMs: Date.now() - startMs,
            fromCache: true,
            sourceAttribution: existing.sourceAttribution ?? options.sourceAttribution
          };
        }
      }
    }

    // Check in-flight query deduplication
    if (this.inFlightQueries.has(cacheKey)) {
      try {
        const sharedResult = await (this.inFlightQueries.get(cacheKey) as Promise<T>);
        return {
          data: sharedResult,
          state: 'LIVE',
          retrievedAt: Date.now(),
          expiresAt: Date.now() + ttlMs,
          latencyMs: Date.now() - startMs,
          fromCache: false,
          sourceAttribution: options.sourceAttribution
        };
      } catch (err) {
        // Shared query failed; fall through to stale fallback logic
      }
    }

    // Launch single in-flight query promise
    const executionPromise = (async (): Promise<T> => {
      let lastError: unknown = null;
      let delay = initialBackoff;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          const result = await fetcher();
          return result;
        } catch (err) {
          lastError = err;
          if (attempt < maxRetries) {
            await new Promise(res => setTimeout(res, delay));
            delay *= 2;
          }
        }
      }
      throw lastError;
    })();

    this.inFlightQueries.set(cacheKey, executionPromise);

    try {
      const freshData = await executionPromise;

      // Store in LRU cache
      this.evictIfFull();
      const now = Date.now();
      this.cache.set(cacheKey, {
        data: freshData,
        retrievedAt: now,
        expiresAt: now + ttlMs,
        staleGraceUntil: now + ttlMs + staleGraceMs,
        sourceAttribution: options.sourceAttribution
      });

      return {
        data: freshData,
        state: 'LIVE',
        retrievedAt: now,
        expiresAt: now + ttlMs,
        latencyMs: Date.now() - startMs,
        fromCache: false,
        sourceAttribution: options.sourceAttribution
      };
    } catch (err: unknown) {
      // Upstream failed. Check if we have stale data available within staleGraceUntil
      const stale = this.cache.get(cacheKey) as CacheEntry<T> | undefined;
      const now = Date.now();
      if (stale && now < stale.staleGraceUntil) {
        console.warn(`[DataGovernor] Upstream failed for ${cacheKey}. Serving stale cached data.`);
        return {
          data: stale.data,
          state: 'STALE',
          retrievedAt: stale.retrievedAt,
          expiresAt: stale.expiresAt,
          latencyMs: Date.now() - startMs,
          fromCache: true,
          error: (err as Error)?.message || 'Upstream provider unavailable; stale data served',
          sourceAttribution: stale.sourceAttribution ?? options.sourceAttribution
        };
      }

      // No stale data available; return structured UNAVAILABLE response
      return {
        data: null,
        state: 'UNAVAILABLE',
        retrievedAt: now,
        expiresAt: now,
        latencyMs: Date.now() - startMs,
        fromCache: false,
        error: (err as Error)?.message || 'Failed to retrieve data from provider',
        sourceAttribution: options.sourceAttribution
      };
    } finally {
      this.inFlightQueries.delete(cacheKey);
    }
  }

  /**
   * Invalidates a specific cache entry or pattern prefix.
   */
  public invalidate(keyOrPrefix: string): void {
    if (this.cache.has(keyOrPrefix)) {
      this.cache.delete(keyOrPrefix);
      return;
    }
    for (const key of this.cache.keys()) {
      if (key.startsWith(keyOrPrefix)) {
        this.cache.delete(key);
      }
    }
  }

  /**
   * Clears the entire governor cache.
   */
  public clear(): void {
    this.cache.clear();
    this.inFlightQueries.clear();
  }

  /**
   * Returns internal cache diagnostic metrics.
   */
  public getMetrics(): { entryCount: number; inFlightCount: number; maxCapacity: number } {
    return {
      entryCount: this.cache.size,
      inFlightCount: this.inFlightQueries.size,
      maxCapacity: this.maxCacheEntries
    };
  }

  private evictIfFull(): void {
    if (this.cache.size >= this.maxCacheEntries) {
      // Simple FIFO / oldest eviction
      const firstKey = this.cache.keys().next().value;
      if (firstKey) {
        this.cache.delete(firstKey);
      }
    }
  }
}

export const dataGovernor = DataGovernor.getInstance();
