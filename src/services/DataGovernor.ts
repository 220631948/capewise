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
 *   - GovernedFetchOptions and ProviderFailureDiagnostic interfaces
 *   - NonRetryableProviderError class for fail-fast configuration faults
 *   - DataGovernor class (executeGovernedQuery, governedFetchJson, diagnostics) and singleton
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
 *   - Enforces true LRU key promotion on read and write; prevents premature eviction on key overwrite
 *   - Preserves active stale fallback entries via LRU promotion
 *   - Normalizes negative zero and rejects non-finite coordinates in roundCoordinateGrid
 *   - Added NonRetryableProviderError, governedFetchJson with AbortSignal.timeout and payload validation,
 *     and memory-bounded per-provider failure diagnostics in getMetrics() / getProviderDiagnostics()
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
  /** Optional stable provider identifier used to aggregate failure diagnostics without unbounded spatial key growth. */
  providerId?: string;
}

export interface GovernedFetchOptions<T = unknown> {
  /** Additional RequestInit options forwarded to fetch (method, headers, body, etc.). */
  init?: RequestInit;
  /** Timeout in milliseconds enforced via AbortSignal.timeout (default: 10000). */
  timeoutMs?: number;
  /** Human-readable provider label included in HTTP/validation error messages. */
  providerName?: string;
  /** Optional custom fetch implementation (defaults to globalThis.fetch). */
  fetchImpl?: typeof fetch;
  /** Optional payload validator/transformer invoked on the parsed JSON body. */
  validate?: (payload: unknown) => T;
}

export interface ProviderFailureDiagnostic {
  key: string;
  totalFailures: number;
  nonRetryableFailures: number;
  lastErrorMessage: string;
  lastFailureAt: number;
  lastFailureIso: string;
}

/**
 * Thrown by providers for non-transient faults (such as missing configuration or
 * invalid credentials) so DataGovernor skips retry backoffs and fails fast.
 */
export class NonRetryableProviderError extends Error {
  public readonly code?: string;
  public readonly retryable = false;

  public constructor(message: string, code?: string) {
    super(message);
    this.name = 'NonRetryableProviderError';
    this.code = code;
    Object.setPrototypeOf(this, NonRetryableProviderError.prototype);
  }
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
  private failureDiagnostics: Map<string, ProviderFailureDiagnostic> = new Map();
  private totalFailures = 0;
  private maxCacheEntries: number;
  private maxDiagnosticEntries: number;

  public constructor(maxCacheEntries: number = 500, maxDiagnosticEntries: number = 100) {
    this.maxCacheEntries = maxCacheEntries;
    this.maxDiagnosticEntries = Number.isFinite(maxDiagnosticEntries) && maxDiagnosticEntries > 0
      ? Math.floor(maxDiagnosticEntries)
      : 100;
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
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      throw new Error(`SpatialBoundaryFailure: Coordinates [${lon}, ${lat}] must be finite numbers.`);
    }
    const safePrecision = Number.isFinite(precisionDegrees) && precisionDegrees > 0 ? precisionDegrees : 0.01;
    const factor = 1 / safePrecision;
    let roundedLon = Math.round(lon * factor) / factor;
    let roundedLat = Math.round(lat * factor) / factor;
    // Normalize negative zero (-0.0000 -> 0.0000)
    if (Math.abs(roundedLon) < 1e-6) roundedLon = 0;
    if (Math.abs(roundedLat) < 1e-6) roundedLat = 0;
    return `${roundedLon.toFixed(4)},${roundedLat.toFixed(4)}`;
  }

  /**
   * Shared fail-loud HTTP JSON fetch helper with AbortSignal.timeout enforcement,
   * strict HTTP status verification, and optional caller-supplied payload validation.
   */
  public async governedFetchJson<T = unknown>(
    url: string,
    options: GovernedFetchOptions<T> = {}
  ): Promise<T> {
    const label = options.providerName || 'DataGovernor';
    const safeTimeoutMs =
      typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
        ? options.timeoutMs
        : 10_000;
    const timeoutSignal = AbortSignal.timeout(safeTimeoutMs);
    const callerSignal = options.init?.signal;
    const signal =
      callerSignal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([callerSignal, timeoutSignal])
        : callerSignal ?? timeoutSignal;

    const fetchFn = options.fetchImpl ?? fetch;
    const response = await fetchFn(url, {
      ...options.init,
      signal
    });

    if (!response.ok) {
      const statusSuffix = response.statusText ? ` ${response.statusText}` : '';
      throw new Error(`[${label}] Upstream request failed with HTTP ${response.status}${statusSuffix}`);
    }

    const payload: unknown = await response.json();
    if (options.validate) {
      return options.validate(payload);
    }
    return payload as T;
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
          // Promote to most recently used in LRU Map
          this.cache.delete(cacheKey);
          this.cache.set(cacheKey, existing);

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

    // Check in-flight query deduplication: coalesces both successful and failing queries
    if (this.inFlightQueries.has(cacheKey)) {
      try {
        const sharedResponse = await (this.inFlightQueries.get(cacheKey) as Promise<GovernedResponse<T>>);
        return {
          ...sharedResponse,
          latencyMs: Date.now() - startMs
        };
      } catch {
        // Handled by shared execution promise
      }
    }

    // Launch single in-flight query promise that resolves the complete GovernedResponse
    const executionPromise = (async (): Promise<GovernedResponse<T>> => {
      let lastError: unknown = null;
      let delay = initialBackoff;
      let freshData: T | null = null;
      let fetchSuccess = false;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          freshData = await fetcher();
          fetchSuccess = true;
          break;
        } catch (err) {
          lastError = err;
          if (err instanceof NonRetryableProviderError) {
            break;
          }
          if (attempt < maxRetries) {
            await new Promise(res => setTimeout(res, delay));
            delay *= 2;
          }
        }
      }

      const now = Date.now();

      if (fetchSuccess && freshData !== null) {
        // Store in LRU cache with MRU promotion (safe against premature eviction)
        this.setLru(cacheKey, {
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
      }

      const diagnosticKey = options.providerId || cacheKey;
      const errorMessage = (lastError as Error)?.message || 'Failed to retrieve data from provider';
      this.recordFailure(
        diagnosticKey,
        errorMessage,
        now,
        lastError instanceof NonRetryableProviderError
      );

      // Upstream failed. Check if we have stale data available within staleGraceUntil
      const stale = this.cache.get(cacheKey) as CacheEntry<T> | undefined;
      if (stale && now < stale.staleGraceUntil) {
        console.warn(`[DataGovernor] Upstream failed for ${cacheKey}. Serving stale cached data.`);
        // Promote stale entry to MRU so active fallback is preserved
        this.cache.delete(cacheKey);
        this.cache.set(cacheKey, stale);

        return {
          data: stale.data,
          state: 'STALE',
          retrievedAt: stale.retrievedAt,
          expiresAt: stale.expiresAt,
          latencyMs: Date.now() - startMs,
          fromCache: true,
          error: (lastError as Error)?.message || 'Upstream provider unavailable; stale data served',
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
        error: errorMessage,
        sourceAttribution: options.sourceAttribution
      };
    })();

    this.inFlightQueries.set(cacheKey, executionPromise);

    try {
      return await executionPromise;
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
   * Clears the entire governor cache and resets failure diagnostics.
   */
  public clear(): void {
    this.cache.clear();
    this.inFlightQueries.clear();
    this.failureDiagnostics.clear();
    this.totalFailures = 0;
  }

  /**
   * Returns failure diagnostics for a specific provider or cache key.
   */
  public getProviderDiagnostics(key: string): ProviderFailureDiagnostic | null {
    const entry = this.failureDiagnostics.get(key);
    return entry ? { ...entry } : null;
  }

  /**
   * Returns all tracked failure diagnostics ordered from oldest to most recent failure.
   */
  public getFailureDiagnostics(): ProviderFailureDiagnostic[] {
    return Array.from(this.failureDiagnostics.values(), (entry) => ({ ...entry }));
  }

  /**
   * Returns internal cache and provider failure diagnostic metrics.
   */
  public getMetrics(): {
    entryCount: number;
    inFlightCount: number;
    maxCapacity: number;
    totalFailures: number;
    trackedFailureKeys: number;
    maxDiagnosticEntries: number;
    failures: Record<string, ProviderFailureDiagnostic>;
  } {
    const failures: Record<string, ProviderFailureDiagnostic> = {};
    for (const [key, entry] of this.failureDiagnostics.entries()) {
      failures[key] = { ...entry };
    }
    return {
      entryCount: this.cache.size,
      inFlightCount: this.inFlightQueries.size,
      maxCapacity: this.maxCacheEntries,
      totalFailures: this.totalFailures,
      trackedFailureKeys: this.failureDiagnostics.size,
      maxDiagnosticEntries: this.maxDiagnosticEntries,
      failures
    };
  }

  /**
   * Records a provider/key failure in a memory-bounded LRU diagnostics map.
   */
  private recordFailure(
    key: string,
    errorMessage: string,
    timestampMs: number,
    isNonRetryable: boolean
  ): void {
    this.totalFailures += 1;
    const existing = this.failureDiagnostics.get(key);
    if (existing) {
      this.failureDiagnostics.delete(key);
      this.failureDiagnostics.set(key, {
        key,
        totalFailures: existing.totalFailures + 1,
        nonRetryableFailures: existing.nonRetryableFailures + (isNonRetryable ? 1 : 0),
        lastErrorMessage: errorMessage,
        lastFailureAt: timestampMs,
        lastFailureIso: new Date(timestampMs).toISOString()
      });
      return;
    }

    if (this.failureDiagnostics.size >= this.maxDiagnosticEntries) {
      const oldestKey = this.failureDiagnostics.keys().next().value;
      if (oldestKey !== undefined) {
        this.failureDiagnostics.delete(oldestKey);
      }
    }

    this.failureDiagnostics.set(key, {
      key,
      totalFailures: 1,
      nonRetryableFailures: isNonRetryable ? 1 : 0,
      lastErrorMessage: errorMessage,
      lastFailureAt: timestampMs,
      lastFailureIso: new Date(timestampMs).toISOString()
    });
  }

  /**
   * Stores entry in cache with LRU semantics:
   * - If key exists: delete and re-insert at MRU tail
   * - If key is new and cache is full: evict LRU head first
   * - Inserts new entry at MRU tail
   */
  private setLru(key: string, entry: CacheEntry<unknown>): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.maxCacheEntries) {
      const firstKey = this.cache.keys().next().value;
      if (firstKey !== undefined) {
        this.cache.delete(firstKey);
      }
    }
    this.cache.set(key, entry);
  }
}

export const dataGovernor = DataGovernor.getInstance();
