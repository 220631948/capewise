/**
 * ============================================================
 * FILE: src/server/services/contextFeedService.ts
 * PURPOSE:
 *   Stale-while-revalidate (SWR) feed service with pluggable cache store,
 *   single-flight coalescing, parallel air-quality lookups, and bounded
 *   AbortSignal timeouts for the public /api/context/* feeds (weather,
 *   air-quality, fires, seismic).
 *
 * RESPONSIBILITIES:
 *   - Define the pluggable ContextCacheStore interface (sync or async) with
 *     optional cross-instance refresh lock hooks for multi-instance fleets
 *   - Provide ProxyLruCacheContextStore backed by ProxyLruCache
 *   - Serve fresh entries within each feed's primary TTL and serve stale
 *     entries within a bounded stale grace window while triggering one
 *     coalesced background refresh
 *   - Run Open-Meteo and OpenAQ lookups in parallel with Promise.all while
 *     enforcing bounded AbortSignal timeouts on all six outbound fetch calls
 *   - Never cache upstream HTTP errors, thrown/timed-out fetches, keyless
 *     FIRMS payloads, or unavailable air-quality responses
 *   - Provide explicit dispose() teardown that aborts in-flight fetches and
 *     clears unreferenced timers so tests and server shutdowns exit cleanly
 *
 * ARCHITECTURE ROLE:
 *   Server-side service under src/server/services/ injected into the four
 *   feed handler factories in src/server/routes/contextRoutes.ts and wired
 *   as a single shared instance in server.ts.
 *
 * KEY ELEMENTS:
 *   - ContextCacheRecord, ContextCacheStore, ProxyLruCacheContextStore
 *   - ContextFeedService, ContextFeedServiceOptions, FeedCachePolicy
 *   - WeatherFeedResult, AirQualityFeedPayload, FiresFeedResult, SeismicFeedResult
 *
 * DEPENDENCIES:
 *   - ../http/proxyCoordinator.ts (ProxyLruCache, SingleFlightProxyCoordinator)
 *   - global fetch (or injected fetchImpl), env OPENAQ_API_KEY, FIRMS_MAP_KEY
 *
 * DATA FLOW:
 *   Input: validated geographic coordinates (weather/air-quality) or regional
 *          feed requests (fires/seismic) from Express route handlers.
 *   Output: typed feed result payloads served from fresh cache, SWR cache,
 *           or single-flight upstream fetches.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created ContextFeedService with ProxyLruCacheContextStore,
 *     bounded stale grace windows (equal to primary TTL), parallel Open-Meteo
 *     and OpenAQ execution, bounded AbortSignal timeouts on all six outbound
 *     fetches, and explicit dispose() cleanup.
 *
 * AI AGENT NOTES:
 *   - Coordinates remain EPSG:4326 [longitude, latitude] in all payloads.
 *   - Do not cache upstream errors, keyless FIRMS payloads, or unavailable
 *     air-quality responses.
 *   - Keep fetchImpl resolved dynamically from globalThis.fetch when not
 *     explicitly injected so route characterization tests that stub
 *     globalThis.fetch after mounting Express apps continue to work.
 * ============================================================
 */

import {
  ProxyLruCache,
  SingleFlightProxyCoordinator,
  type ProxyLruCacheOptions,
} from '../http/proxyCoordinator.ts';

export type ContextFetchFn = (
  input: string,
  init?: RequestInit
) => Promise<globalThis.Response>;

export interface ContextCacheRecord<T = unknown> {
  value: T;
  storedAt: number;
  freshUntil: number;
  staleUntil: number;
}

export interface ContextCacheStore {
  get<T = unknown>(
    key: string
  ): Promise<ContextCacheRecord<T> | undefined> | ContextCacheRecord<T> | undefined;
  set<T = unknown>(
    key: string,
    record: ContextCacheRecord<T>,
    ttlMs: number
  ): Promise<void> | void;
  delete(key: string): Promise<void> | void;
  clear?(): Promise<void> | void;
  /**
   * Optional cross-instance refresh lock hook for shared external stores
   * (e.g. Redis SET NX PX). Return true when this instance acquires the lock.
   */
  acquireRefreshLock?(key: string, ttlMs: number): Promise<boolean> | boolean;
  /** Optional hook to release a previously acquired refresh lock. */
  releaseRefreshLock?(key: string): Promise<void> | void;
}

export interface ProxyLruCacheContextStoreOptions extends ProxyLruCacheOptions {
  cache?: ProxyLruCache;
}

/**
 * Default in-memory ContextCacheStore adapter backed by ProxyLruCache.
 * Entries are stored with a ProxyLruCache TTL matching their full stale window
 * so hard-expired snapshots are automatically evicted and bytes reclaimed.
 */
export class ProxyLruCacheContextStore implements ContextCacheStore {
  readonly cache: ProxyLruCache;
  private readonly now: () => number;

  constructor(options: ProxyLruCacheContextStoreOptions = {}) {
    this.now = options.now ?? Date.now;
    this.cache =
      options.cache ??
      new ProxyLruCache({
        maxEntries: options.maxEntries ?? 500,
        maxTotalBytes: options.maxTotalBytes ?? 32 * 1024 * 1024,
        maxEntryBytes: options.maxEntryBytes ?? 8 * 1024 * 1024,
        ttlMs: options.ttlMs ?? 3_600_000,
        now: this.now,
      });
  }

  get<T = unknown>(key: string): ContextCacheRecord<T> | undefined {
    const entry = this.cache.get(key);
    if (!entry) return undefined;

    try {
      const parsed = JSON.parse(entry.body.toString('utf8')) as ContextCacheRecord<T>;
      if (this.now() >= parsed.staleUntil) {
        this.cache.delete(key);
        return undefined;
      }
      return parsed;
    } catch {
      this.cache.delete(key);
      return undefined;
    }
  }

  set<T = unknown>(key: string, record: ContextCacheRecord<T>, ttlMs: number): void {
    const effectiveTtlMs = Math.max(1, ttlMs);
    this.cache.set(key, {
      contentType: 'application/json',
      body: JSON.stringify(record),
      ttlMs: effectiveTtlMs,
    });
  }

  delete(key: string): void {
    this.cache.delete(key);
  }

  clear(): void {
    this.cache.clear();
  }
}

export interface FeedCachePolicy {
  ttlMs: number;
  staleTtlMs: number;
}

export interface ContextFeedPolicies {
  weather: FeedCachePolicy;
  airQuality: FeedCachePolicy;
  fires: FeedCachePolicy;
  seismic: FeedCachePolicy;
}

export const DEFAULT_CONTEXT_FEED_POLICIES: ContextFeedPolicies = {
  weather: { ttlMs: 300_000, staleTtlMs: 300_000 }, // 5 min fresh + 5 min stale
  airQuality: { ttlMs: 300_000, staleTtlMs: 300_000 }, // 5 min fresh + 5 min stale
  fires: { ttlMs: 1_800_000, staleTtlMs: 1_800_000 }, // 30 min fresh + 30 min stale
  seismic: { ttlMs: 900_000, staleTtlMs: 900_000 }, // 15 min fresh + 15 min stale
};

export const DEFAULT_CONTEXT_FETCH_TIMEOUT_MS = 8_000;

export interface ContextFeedServiceOptions {
  store?: ContextCacheStore;
  fetchImpl?: ContextFetchFn;
  now?: () => number;
  fetchTimeoutMs?: number;
  policies?: Partial<{
    [K in keyof ContextFeedPolicies]: Partial<FeedCachePolicy>;
  }>;
  /** Poll interval when waiting on another instance's distributed lock (ms). */
  lockWaitPollMs?: number;
  /** Max time to wait on another instance's distributed lock before fallback (ms). */
  lockWaitMaxMs?: number;
  /** Optional logger for background refresh failures. */
  onBackgroundError?: (feedKey: string, error: unknown) => void;
}

export type WeatherFeedResult =
  | { ok: true; data: unknown }
  | { ok: false; status: number; error: string };

export interface AirQualityMeasuredStation {
  stationId: unknown;
  stationName: unknown;
  distanceKm: number;
  coordinates: [number, number];
  measuredAt: string;
  parameters: {
    pm25: number | undefined;
    pm10: number | undefined;
    no2: number | undefined;
    o3: number | undefined;
    so2: number | undefined;
    co: number | undefined;
    bc: number | undefined;
  };
  unit: string;
  attribution: string;
  role: 'measured';
}

export interface AirQualityFeedPayload {
  status: 'available' | 'unavailable';
  center: [number, number];
  current: {
    timestamp: string;
    usAqi: number | null;
    pm25: number | null;
    pm10: number | null;
    no2: number | null;
    o3: number | null;
    so2: number | null;
    co: number | null;
    dominantPollutant: string | null;
    role: 'current';
    attribution: string;
  } | null;
  measured: AirQualityMeasuredStation | null;
  historicalStations: unknown[];
  historicalNote: string;
  evidenceBadge: {
    tier: 1;
    label: 'measured' | 'open-data';
    source: 'open-aq-measured' | 'open-meteo-air-quality';
  };
  retrievedAt: string;
  warnings: string[];
}

export interface FiresFeature {
  type: 'Feature';
  geometry: {
    type: 'Point';
    coordinates: [number, number];
  };
  properties: {
    brightness: number;
    confidence: string;
    satellite: string;
  };
}

export interface FiresFeatureCollection {
  type: 'FeatureCollection';
  features: FiresFeature[];
  provenance?: {
    source: string;
    status: string;
    note: string;
  };
}

export type FiresFeedResult =
  | { ok: true; keyless: true; payload: FiresFeatureCollection }
  | { ok: true; keyless: false; payload: FiresFeatureCollection }
  | { ok: false; payload: FiresFeatureCollection };

export interface SeismicFeatureCollection {
  type: 'FeatureCollection';
  features: unknown[];
  metadata: {
    source: string;
    region: string;
    count: number;
  };
}

export type SeismicFeedResult =
  | { ok: true; payload: SeismicFeatureCollection }
  | { ok: false; status: number; error: string };

type CoalescedOutcome<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'error'; error: unknown }
  | { kind: 'aborted' }
  | { kind: 'retry' };

const ABORTED_OUTCOME: CoalescedOutcome<never> = { kind: 'aborted' };
const RETRY_OUTCOME: CoalescedOutcome<never> = { kind: 'retry' };

function createTimeoutError(timeoutMs: number): Error {
  const err = new Error(`Upstream context feed request timed out after ${timeoutMs}ms`);
  err.name = 'TimeoutError';
  return err;
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  if (typeof timer === 'object' && timer !== null && 'unref' in timer && typeof timer.unref === 'function') {
    timer.unref();
  }
}

export class ContextFeedService {
  readonly store: ContextCacheStore;
  private readonly explicitFetchImpl?: ContextFetchFn;
  private readonly now: () => number;
  private readonly fetchTimeoutMs: number;
  private readonly policies: ContextFeedPolicies;
  private readonly lockWaitPollMs: number;
  private readonly lockWaitMaxMs: number;
  private readonly onBackgroundError: (feedKey: string, error: unknown) => void;

  private readonly coordinator = new SingleFlightProxyCoordinator<CoalescedOutcome<unknown>>(
    ABORTED_OUTCOME,
    RETRY_OUTCOME
  );
  private readonly disposeController = new AbortController();
  private readonly activeTimers = new Set<ReturnType<typeof setTimeout>>();
  private readonly backgroundTasks = new Set<Promise<void>>();
  private disposed = false;

  constructor(options: ContextFeedServiceOptions = {}) {
    this.now = options.now ?? Date.now;
    this.store = options.store ?? new ProxyLruCacheContextStore({ now: this.now });
    this.explicitFetchImpl = options.fetchImpl;
    this.fetchTimeoutMs = options.fetchTimeoutMs ?? DEFAULT_CONTEXT_FETCH_TIMEOUT_MS;
    this.lockWaitPollMs = options.lockWaitPollMs ?? 25;
    this.lockWaitMaxMs = options.lockWaitMaxMs ?? 2_000;
    this.onBackgroundError =
      options.onBackgroundError ??
      ((feedKey, error) => {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[CONTEXT-FEED] Background refresh failed for ${feedKey}: ${message}`);
      });

    this.policies = {
      weather: {
        ttlMs: options.policies?.weather?.ttlMs ?? DEFAULT_CONTEXT_FEED_POLICIES.weather.ttlMs,
        staleTtlMs:
          options.policies?.weather?.staleTtlMs ?? DEFAULT_CONTEXT_FEED_POLICIES.weather.staleTtlMs,
      },
      airQuality: {
        ttlMs:
          options.policies?.airQuality?.ttlMs ?? DEFAULT_CONTEXT_FEED_POLICIES.airQuality.ttlMs,
        staleTtlMs:
          options.policies?.airQuality?.staleTtlMs ??
          DEFAULT_CONTEXT_FEED_POLICIES.airQuality.staleTtlMs,
      },
      fires: {
        ttlMs: options.policies?.fires?.ttlMs ?? DEFAULT_CONTEXT_FEED_POLICIES.fires.ttlMs,
        staleTtlMs:
          options.policies?.fires?.staleTtlMs ?? DEFAULT_CONTEXT_FEED_POLICIES.fires.staleTtlMs,
      },
      seismic: {
        ttlMs: options.policies?.seismic?.ttlMs ?? DEFAULT_CONTEXT_FEED_POLICIES.seismic.ttlMs,
        staleTtlMs:
          options.policies?.seismic?.staleTtlMs ?? DEFAULT_CONTEXT_FEED_POLICIES.seismic.staleTtlMs,
      },
    };
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  get inFlightCount(): number {
    return this.coordinator.inFlightCount;
  }

  get activeBackgroundRefreshCount(): number {
    return this.backgroundTasks.size;
  }

  /**
   * Explicitly abort all in-flight fetches, clear tracked timers, and prevent
   * future background refreshes from being scheduled.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.disposeController.abort(new Error('ContextFeedService disposed'));
    for (const timer of this.activeTimers) {
      clearTimeout(timer);
    }
    this.activeTimers.clear();
  }

  /** Await all currently running background refreshes (primarily for testing). */
  async waitForBackgroundRefreshes(): Promise<void> {
    if (this.backgroundTasks.size === 0) return;
    await Promise.allSettled(Array.from(this.backgroundTasks));
  }

  private getFetchImpl(): ContextFetchFn {
    return this.explicitFetchImpl ?? globalThis.fetch;
  }

  private createWaiterSignal(callerSignal?: AbortSignal): {
    signal: AbortSignal;
    cleanup: () => void;
  } {
    if (!callerSignal) {
      return { signal: this.disposeController.signal, cleanup: () => {} };
    }

    const controller = new AbortController();
    const onAbort = () => {
      controller.abort(callerSignal.aborted ? callerSignal.reason : this.disposeController.signal.reason);
    };

    if (callerSignal.aborted || this.disposeController.signal.aborted) {
      onAbort();
      return { signal: controller.signal, cleanup: () => {} };
    }

    callerSignal.addEventListener('abort', onAbort, { once: true });
    this.disposeController.signal.addEventListener('abort', onAbort, { once: true });

    return {
      signal: controller.signal,
      cleanup: () => {
        callerSignal.removeEventListener('abort', onAbort);
        this.disposeController.signal.removeEventListener('abort', onAbort);
      },
    };
  }

  private delay(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted || this.disposed) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.activeTimers.delete(timer);
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      this.activeTimers.add(timer);

      const onAbort = () => {
        clearTimeout(timer);
        this.activeTimers.delete(timer);
        resolve();
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  /**
   * Execute an outbound fetch with a bounded AbortSignal timeout and parent
   * abort propagation. Background refresh timers are unreferenced, and all
   * timers are tracked and cleared on completion or dispose().
   */
  private async fetchWithTimeout<R>(
    url: string,
    init: RequestInit | undefined,
    parentSignal: AbortSignal,
    readResponse: (response: globalThis.Response) => Promise<R>,
    unrefTimeout = false
  ): Promise<R> {
    const controller = new AbortController();
    let timedOut = false;

    const onParentAbort = () => {
      controller.abort(parentSignal.reason ?? new Error('Context feed fetch aborted'));
    };

    if (parentSignal.aborted) {
      onParentAbort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      controller.abort(createTimeoutError(this.fetchTimeoutMs));
    }, this.fetchTimeoutMs);
    if (unrefTimeout) {
      unrefTimer(timeoutTimer);
    }
    this.activeTimers.add(timeoutTimer);

    const doFetch = this.getFetchImpl();
    try {
      const response = await doFetch(url, {
        ...init,
        signal: controller.signal,
      });
      return await readResponse(response);
    } catch (err: unknown) {
      if (timedOut) {
        throw createTimeoutError(this.fetchTimeoutMs);
      }
      throw err;
    } finally {
      clearTimeout(timeoutTimer);
      this.activeTimers.delete(timeoutTimer);
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  }

  private async storeIfCacheable<T>(
    key: string,
    policy: FeedCachePolicy,
    value: T,
    shouldCache: (value: T) => boolean
  ): Promise<void> {
    if (!shouldCache(value)) return;
    const storedAt = this.now();
    const freshUntil = storedAt + policy.ttlMs;
    const staleUntil = freshUntil + policy.staleTtlMs;
    const totalTtlMs = policy.ttlMs + policy.staleTtlMs;
    await this.store.set<T>(
      key,
      { value, storedAt, freshUntil, staleUntil },
      totalTtlMs
    );
  }

  private async executeWithOptionalDistributedLock<T>(
    key: string,
    policy: FeedCachePolicy,
    fetcher: (signal: AbortSignal, isBackground: boolean) => Promise<T>,
    shouldCache: (value: T) => boolean,
    upstreamSignal: AbortSignal,
    mode: 'foreground' | 'background'
  ): Promise<CoalescedOutcome<T>> {
    if (upstreamSignal.aborted || this.disposed) {
      return ABORTED_OUTCOME;
    }

    const acquireLock = this.store.acquireRefreshLock?.bind(this.store);
    const releaseLock = this.store.releaseRefreshLock?.bind(this.store);
    let lockAcquired = false;

    if (acquireLock) {
      const lockTtlMs = Math.max(this.fetchTimeoutMs * 2, 1_000);
      try {
        lockAcquired = await acquireLock(key, lockTtlMs);
      } catch {
        // If distributed lock check fails, fall back to local fetch rather than stalling.
        lockAcquired = true;
      }

      if (!lockAcquired) {
        if (mode === 'background') {
          return ABORTED_OUTCOME;
        }
        // Foreground miss while another instance holds the lock: briefly poll shared cache.
        const maxPolls = Math.max(1, Math.ceil(this.lockWaitMaxMs / Math.max(1, this.lockWaitPollMs)));
        for (let poll = 0; poll < maxPolls && !upstreamSignal.aborted && !this.disposed; poll++) {
          await this.delay(this.lockWaitPollMs, upstreamSignal);
          if (upstreamSignal.aborted || this.disposed) {
            return ABORTED_OUTCOME;
          }
          const shared = await this.store.get<T>(key);
          if (shared && this.now() < shared.freshUntil) {
            return { kind: 'ok', value: shared.value };
          }
        }
      }
    }

    try {
      // Double-check shared cache after acquiring lock in case another instance just wrote it.
      if (acquireLock && lockAcquired) {
        const shared = await this.store.get<T>(key);
        if (shared && this.now() < shared.freshUntil) {
          return { kind: 'ok', value: shared.value };
        }
      }

      const value = await fetcher(upstreamSignal, mode === 'background');
      if (upstreamSignal.aborted || this.disposed) {
        return ABORTED_OUTCOME;
      }
      await this.storeIfCacheable(key, policy, value, shouldCache);
      return { kind: 'ok', value };
    } catch (error: unknown) {
      return { kind: 'error', error };
    } finally {
      if (lockAcquired && releaseLock) {
        try {
          await releaseLock(key);
        } catch {
          // Best-effort lock release.
        }
      }
    }
  }

  private triggerBackgroundRefresh<T>(
    key: string,
    policy: FeedCachePolicy,
    fetcher: (signal: AbortSignal, isBackground: boolean) => Promise<T>,
    shouldCache: (value: T) => boolean
  ): void {
    if (this.disposed || this.coordinator.hasInFlight(key)) {
      return;
    }

    const reservation = this.coordinator.reserveOrJoin(key, this.disposeController.signal);
    if (reservation.role !== 'leader') {
      return;
    }

    const task = reservation.ticket
      .start((upstreamSignal) =>
        this.executeWithOptionalDistributedLock(
          key,
          policy,
          fetcher,
          shouldCache,
          upstreamSignal,
          'background'
        )
      )
      .then((outcome) => {
        if (outcome.kind === 'error') {
          this.onBackgroundError(key, outcome.error);
        }
      })
      .catch((error: unknown) => {
        this.onBackgroundError(key, error);
      })
      .finally(() => {
        this.backgroundTasks.delete(task);
      });

    this.backgroundTasks.add(task);
  }

  private async getWithSwr<T>(
    key: string,
    policy: FeedCachePolicy,
    fetcher: (signal: AbortSignal, isBackground: boolean) => Promise<T>,
    shouldCache: (value: T) => boolean,
    callerSignal?: AbortSignal
  ): Promise<T> {
    const cached = await this.store.get<T>(key);
    const currentTime = this.now();

    if (cached) {
      if (currentTime < cached.freshUntil) {
        return cached.value;
      }
      if (currentTime < cached.staleUntil) {
        this.triggerBackgroundRefresh(key, policy, fetcher, shouldCache);
        return cached.value;
      }
    }

    const { signal: waiterSignal, cleanup } = this.createWaiterSignal(callerSignal);
    try {
      const reservation = this.coordinator.reserveOrJoin(key, waiterSignal);
      let outcome: CoalescedOutcome<unknown>;

      if (reservation.role === 'aborted') {
        throw waiterSignal.reason ?? new Error('Context feed request aborted');
      } else if (reservation.role === 'waiter') {
        outcome = await reservation.promise;
      } else {
        outcome = await reservation.ticket.start((upstreamSignal) =>
          this.executeWithOptionalDistributedLock(
            key,
            policy,
            fetcher,
            shouldCache,
            upstreamSignal,
            'foreground'
          )
        );
      }

      if (outcome.kind === 'ok') {
        return outcome.value as T;
      }
      if (outcome.kind === 'error') {
        throw outcome.error;
      }
      throw waiterSignal.reason ?? new Error('Context feed request aborted');
    } finally {
      cleanup();
    }
  }

  /** Fetch Open-Meteo current weather with SWR caching and bounded timeout. */
  async getWeather(
    lat: number,
    lon: number,
    callerSignal?: AbortSignal
  ): Promise<WeatherFeedResult> {
    const latKey = lat.toFixed(4);
    const lonKey = lon.toFixed(4);
    const cacheKey = `weather:${latKey},${lonKey}`;
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${latKey}&longitude=${lonKey}&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m&timezone=Africa%2FJohannesburg`;

    return this.getWithSwr<WeatherFeedResult>(
      cacheKey,
      this.policies.weather,
      (signal, isBackground) =>
        this.fetchWithTimeout(
          url,
          undefined,
          signal,
          async (response) => {
            if (!response.ok) {
              return {
                ok: false as const,
                status: response.status,
                error: `Open-Meteo returned HTTP ${response.status}`,
              };
            }
            const data = await response.json();
            return { ok: true as const, data };
          },
          isBackground
        ),
      (result) => result.ok,
      callerSignal
    );
  }

  /**
   * Fetch Open-Meteo modelled air quality and OpenAQ measured station in
   * parallel with Promise.all, bounded timeouts, and SWR caching.
   */
  async getAirQuality(
    lat: number,
    lon: number,
    callerSignal?: AbortSignal
  ): Promise<AirQualityFeedPayload> {
    const latKey = lat.toFixed(4);
    const lonKey = lon.toFixed(4);
    const openAqKey = process.env.OPENAQ_API_KEY;
    const cacheKey = `air-quality:${latKey},${lonKey}:${openAqKey ? 'openaq' : 'modelled'}`;

    const payload = await this.getWithSwr<AirQualityFeedPayload>(
      cacheKey,
      this.policies.airQuality,
      async (signal, isBackground) => {
        const fetchOpenMeteo = async (): Promise<{
          data: Record<string, any> | null;
          error: string | null;
        }> => {
          const url = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${latKey}&longitude=${lonKey}&current=us_aqi,pm2_5,pm10,nitrogen_dioxide,ozone,sulphur_dioxide,carbon_monoxide&timezone=Africa%2FJohannesburg`;
          try {
            return await this.fetchWithTimeout(
              url,
              undefined,
              signal,
              async (response) => {
                if (response.ok) {
                  const data = (await response.json()) as Record<string, any>;
                  return { data, error: null };
                }
                return {
                  data: null,
                  error: `Open-Meteo air-quality returned HTTP ${response.status}`,
                };
              },
              isBackground
            );
          } catch (e: unknown) {
            return {
              data: null,
              error: e instanceof Error ? e.message : String(e),
            };
          }
        };

        const fetchOpenAq = async (): Promise<AirQualityMeasuredStation | null> => {
          if (!openAqKey) return null;
          try {
            const aqUrl = `https://api.openaq.org/v3/locations?coordinates=${lat},${lon}&radius=10000&limit=1&sort=distance&order=asc`;
            const loc = await this.fetchWithTimeout(
              aqUrl,
              { headers: { 'X-API-Key': openAqKey } },
              signal,
              async (aqRes) => {
                if (!aqRes.ok) return null;
                const aqData = (await aqRes.json()) as Record<string, any>;
                return aqData?.results?.[0] ?? null;
              },
              isBackground
            );
            if (!loc) return null;

            const measUrl = `https://api.openaq.org/v3/locations/${loc.id}/latest?parameters=pm25,pm10,no2,o3,so2,co,bc`;
            return await this.fetchWithTimeout(
              measUrl,
              { headers: { 'X-API-Key': openAqKey } },
              signal,
              async (measRes) => {
                if (!measRes.ok) return null;
                const measData = (await measRes.json()) as Record<string, any>;
                const params: Record<string, number> = {};
                measData?.results?.[0]?.measurements?.forEach((m: any) => {
                  params[m.parameter] = m.value;
                });
                const rawTimestamp =
                  measData?.results?.[0]?.datetime?.utc ||
                  measData?.results?.[0]?.datetime ||
                  measData?.results?.[0]?.measurements?.[0]?.period?.datetimeTo?.utc ||
                  measData?.results?.[0]?.measurements?.[0]?.datetime ||
                  loc?.datetimeLast?.utc ||
                  loc?.datetimeLast;
                const measTime = rawTimestamp ? new Date(rawTimestamp).getTime() : 0;
                const isFresh =
                  Number.isFinite(measTime) &&
                  measTime > 0 &&
                  this.now() - measTime <= 24 * 60 * 60 * 1000;
                const distanceKm =
                  Math.sqrt(
                    Math.pow(loc.coordinates.latitude - lat, 2) +
                      Math.pow(loc.coordinates.longitude - lon, 2)
                  ) * 111; // rough km approximation

                if (distanceKm <= 10 && isFresh) {
                  return {
                    stationId: loc.id,
                    stationName: loc.name,
                    distanceKm: Number(distanceKm.toFixed(2)),
                    coordinates: [loc.coordinates.longitude, loc.coordinates.latitude] as [
                      number,
                      number,
                    ],
                    measuredAt: new Date(measTime).toISOString(),
                    parameters: {
                      pm25: params.pm25,
                      pm10: params.pm10,
                      no2: params.no2,
                      o3: params.o3,
                      so2: params.so2,
                      co: params.co,
                      bc: params.bc,
                    },
                    unit: 'µg/m³',
                    attribution: 'OpenAQ measured station',
                    role: 'measured' as const,
                  };
                }
                return null;
              },
              isBackground
            );
          } catch {
            // OpenAQ fetch failed silently; modelled data still available
            return null;
          }
        };

        const [openMeteoResult, measured] = await Promise.all([
          fetchOpenMeteo(),
          fetchOpenAq(),
        ]);

        const openMeteoData = openMeteoResult.data;
        const openMeteoError = openMeteoResult.error;
        const current = openMeteoData?.current ?? {};
        const dominant =
          (
            [
              'pm2_5',
              'pm10',
              'nitrogen_dioxide',
              'ozone',
              'sulphur_dioxide',
              'carbon_monoxide',
            ] as const
          )
            .map((k) => ({ k, v: Number(current[k]) }))
            .filter((e) => Number.isFinite(e.v))
            .sort((a, b) => b.v - a.v)[0]?.k ?? null;

        const hasModelled = openMeteoData !== null;
        const hasMeasured = measured !== null;

        return {
          status: hasModelled || hasMeasured ? 'available' : 'unavailable',
          center: [lon, lat],
          current: hasModelled
            ? {
                timestamp: openMeteoData?.current?.time ?? new Date(this.now()).toISOString(),
                usAqi: openMeteoData?.current?.us_aqi ?? null,
                pm25: openMeteoData?.current?.pm2_5 ?? null,
                pm10: openMeteoData?.current?.pm10 ?? null,
                no2: openMeteoData?.current?.nitrogen_dioxide ?? null,
                o3: openMeteoData?.current?.ozone ?? null,
                so2: openMeteoData?.current?.sulphur_dioxide ?? null,
                co: openMeteoData?.current?.carbon_monoxide ?? null,
                dominantPollutant: dominant,
                role: 'current',
                attribution:
                  'Open-Meteo air-quality (modelled, CAMS). Not a CoCT station reading.',
              }
            : null,
          measured,
          historicalStations: [],
          historicalNote:
            'CoCT PM10 station feed (2022-2024 monthly aggregates) is historical context only; Open-Meteo above is current modelled (CAMS). OpenAQ measured stations merged when within 10km.',
          evidenceBadge: {
            tier: 1,
            label: hasMeasured ? 'measured' : 'open-data',
            source: hasMeasured ? 'open-aq-measured' : 'open-meteo-air-quality',
          },
          retrievedAt: new Date(this.now()).toISOString(),
          warnings: openMeteoError ? [`Open-Meteo: ${openMeteoError}`] : [],
        };
      },
      (result) => result.status === 'available',
      callerSignal
    );

    if (payload.center[0] === lon && payload.center[1] === lat) {
      return payload;
    }
    return {
      ...payload,
      center: [lon, lat],
    };
  }

  /** Fetch Western Cape NASA FIRMS VIIRS hotspots with SWR caching and bounded timeout. */
  async getFires(callerSignal?: AbortSignal): Promise<FiresFeedResult> {
    const firmsKey = process.env.FIRMS_MAP_KEY;
    if (!firmsKey) {
      // Never cache keyless monitoring payloads.
      return {
        ok: true,
        keyless: true,
        payload: {
          type: 'FeatureCollection',
          features: [],
          provenance: {
            source: 'NASA EOSDIS FIRMS',
            status: 'keyless_baseline_monitoring',
            note: 'Provide FIRMS_MAP_KEY in server environment for live NRT satellite thermal stream.',
          },
        },
      };
    }

    const cacheKey = 'fires:western-cape';
    const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${firmsKey}/VIIRS_NOAA20_NRT/17.5,-35.0,24.5,-30.5/1`;

    return this.getWithSwr<FiresFeedResult>(
      cacheKey,
      this.policies.fires,
      (signal, isBackground) =>
        this.fetchWithTimeout(
          url,
          undefined,
          signal,
          async (response) => {
          if (!response.ok) {
            return {
              ok: false as const,
              payload: { type: 'FeatureCollection' as const, features: [] },
            };
          }

          const csvText = await response.text();
          const lines = csvText.trim().split(/\r?\n/);
          const features: FiresFeature[] = [];

          if (lines.length > 1) {
            const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
            const latIdx = headers.indexOf('latitude');
            const lonIdx = headers.indexOf('longitude');
            const brightIdx =
              headers.indexOf('bright_ti4') !== -1
                ? headers.indexOf('bright_ti4')
                : headers.indexOf('brightness');
            const confIdx = headers.indexOf('confidence');

            if (latIdx >= 0 && lonIdx >= 0) {
              for (let i = 1; i < lines.length; i++) {
                const cols = lines[i].split(',').map((c) => c.trim());
                if (cols.length > Math.max(latIdx, lonIdx)) {
                  const fLat = parseFloat(cols[latIdx]);
                  const fLon = parseFloat(cols[lonIdx]);
                  if (
                    !isNaN(fLat) &&
                    !isNaN(fLon) &&
                    Number.isFinite(fLat) &&
                    Number.isFinite(fLon)
                  ) {
                    features.push({
                      type: 'Feature',
                      geometry: {
                        type: 'Point',
                        coordinates: [fLon, fLat],
                      },
                      properties: {
                        brightness: brightIdx >= 0 ? parseFloat(cols[brightIdx]) : 320,
                        confidence: confIdx >= 0 ? cols[confIdx] : 'nominal',
                        satellite: 'VIIRS_NOAA20',
                      },
                    });
                  }
                }
              }
            }
          }

          return {
            ok: true as const,
            keyless: false as const,
            payload: { type: 'FeatureCollection' as const, features },
          };
        },
        isBackground),
      (result) => result.ok && !result.keyless,
      callerSignal
    );
  }

  /** Fetch USGS monthly seismic feed clipped to Southern Africa with SWR caching and bounded timeout. */
  async getSeismic(callerSignal?: AbortSignal): Promise<SeismicFeedResult> {
    const cacheKey = 'seismic:southern-africa';
    const url = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_month.geojson';

    return this.getWithSwr<SeismicFeedResult>(
      cacheKey,
      this.policies.seismic,
      (signal, isBackground) =>
        this.fetchWithTimeout(
          url,
          undefined,
          signal,
          async (response) => {
          if (!response.ok) {
            return {
              ok: false as const,
              status: response.status,
              error: 'USGS feed unreachable',
            };
          }

          const data = (await response.json()) as { features?: Array<Record<string, any>> };
          const [minLon, minLat, maxLon, maxLat] = [16.0, -35.5, 33.0, -22.0];

          const filteredFeatures = (data.features || []).filter((f: any) => {
            const coords = f.geometry?.coordinates;
            if (!coords || coords.length < 2) return false;
            return (
              coords[0] >= minLon &&
              coords[0] <= maxLon &&
              coords[1] >= minLat &&
              coords[1] <= maxLat
            );
          });

          return {
            ok: true as const,
            payload: {
              type: 'FeatureCollection' as const,
              features: filteredFeatures,
              metadata: {
                source: 'USGS Earthquake Hazards Program',
                region: 'Southern Africa & Western Cape',
                count: filteredFeatures.length,
              },
            },
          };
        },
        isBackground),
      (result) => result.ok,
      callerSignal
    );
  }
}
