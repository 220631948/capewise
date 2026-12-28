/**
 * ============================================================
 * FILE: src/server/rateLimit/distributedRateLimitStore.ts
 * PURPOSE:
 *   Implements an express-rate-limit Store adapter backed by a shared external
 *   Redis client pool with automatic in-memory fallback for local dev/CI and
 *   explicit degraded-mode circuit breaking when Redis is unreachable.
 *
 * RESPONSIBILITIES:
 *   - Provide per-limiter Store instances sharing one underlying Redis pool
 *   - Fall back cleanly to MemoryStore when RATE_LIMIT_REDIS_URL is unset
 *   - Enforce bounded per-request timeouts and circuit-breaker cooldowns when
 *     the external store fails, executing either 'local-fallback' or 'fail-open'
 *     while emitting throttled structured alert logs
 *   - Track and cleanly shut down all stores and pool connections on teardown
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts and route modules (e.g. importRoutes.ts) to back
 *   every express-rate-limit middleware with consistent multi-replica state.
 *
 * KEY ELEMENTS:
 *   - RateLimitDegradedMode ('local-fallback' | 'fail-open')
 *   - DistributedRateLimitStore
 *   - RateLimitStoreFactory, createRateLimitStoreFactory
 *   - createRateLimitStore, shutdownRateLimitStores
 *
 * DEPENDENCIES:
 *   - express-rate-limit (MemoryStore, Store, IncrementResponse, Options)
 *   - ./redisRateLimitClient.ts (RateLimitBackend, RedisRateLimitClient)
 *   - Env vars: RATE_LIMIT_REDIS_URL, REDIS_URL, RATE_LIMIT_REDIS_TIMEOUT_MS,
 *     RATE_LIMIT_REDIS_POOL_SIZE, RATE_LIMIT_DEGRADED_MODE,
 *     RATE_LIMIT_DEGRADED_COOLDOWN_MS
 *
 * DATA FLOW:
 *   Input: Rate-limit key operations from express-rate-limit middleware
 *   Output: IncrementResponse ({ totalHits, resetTime }) from Redis or fallback
 *
 * CHANGE NOTES:
 *   - Each express-rate-limit instance receives its own Store instance with a
 *     distinct prefix to satisfy express-rate-limit v8's ERR_ERL_STORE_REUSE
 *     validation while sharing a single Redis connection pool underneath.
 *   - Circuit breaker avoids paying the timeout penalty on every request during
 *     a Redis outage, probing recovery after cooldownMs.
 *
 * AI AGENT NOTES:
 *   - Always pass a unique limiter name to createRateLimitStore(name) so keys
 *     from different tiers never collide in Redis.
 * ============================================================
 */

import {
  MemoryStore,
  type IncrementResponse,
  type Options,
  type Store,
} from 'express-rate-limit';
import {
  RedisRateLimitClient,
  type RateLimitBackend,
} from './redisRateLimitClient.ts';

export type RateLimitDegradedMode = 'local-fallback' | 'fail-open';

export interface RateLimitDegradedEvent {
  limiterName: string;
  mode: RateLimitDegradedMode;
  reason: string;
  cooldownMs: number;
}

export interface DistributedStoreOptions {
  limiterName: string;
  prefix?: string;
  backend: RateLimitBackend | null;
  timeoutMs?: number;
  degradedMode?: RateLimitDegradedMode;
  cooldownMs?: number;
  onDegraded?: (event: RateLimitDegradedEvent) => void;
  onRecovered?: (limiterName: string) => void;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref();

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export class DistributedRateLimitStore implements Store {
  readonly prefix: string;
  readonly localKeys: boolean;

  private readonly limiterName: string;
  private readonly backend: RateLimitBackend | null;
  private readonly timeoutMs: number;
  private readonly degradedMode: RateLimitDegradedMode;
  private readonly cooldownMs: number;
  private readonly fallbackStore: MemoryStore;
  private readonly onDegraded: (event: RateLimitDegradedEvent) => void;
  private readonly onRecovered: (limiterName: string) => void;

  private windowMs = 60_000;
  private degradedUntil = 0;
  private wasDegraded = false;

  constructor(options: DistributedStoreOptions) {
    this.limiterName = options.limiterName;
    this.prefix = options.prefix ?? `capewise:rl:${options.limiterName}:`;
    this.backend = options.backend;
    this.localKeys = options.backend === null;
    this.timeoutMs = Math.max(20, options.timeoutMs ?? 150);
    this.degradedMode = options.degradedMode ?? 'local-fallback';
    this.cooldownMs = Math.max(100, options.cooldownMs ?? 30_000);
    this.fallbackStore = new MemoryStore();
    this.onDegraded =
      options.onDegraded ??
      ((event) => {
        console.error(
          `[RATE_LIMIT_DEGRADED] limiter=${event.limiterName} mode=${event.mode} cooldownMs=${event.cooldownMs} reason=${event.reason}`,
        );
      });
    this.onRecovered =
      options.onRecovered ??
      ((name) => {
        console.info(`[RATE_LIMIT_RECOVERED] limiter=${name} distributed store healthy`);
      });
  }

  get isDegraded(): boolean {
    return this.backend !== null && Date.now() < this.degradedUntil;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
    this.fallbackStore.init(options);
  }

  private toBackendKey(key: string): string {
    return `${this.prefix}${key}`;
  }

  private handleBackendFailure(err: unknown, key: string): Promise<IncrementResponse> | IncrementResponse {
    const now = Date.now();
    const shouldAlert = !this.wasDegraded || now >= this.degradedUntil;
    this.degradedUntil = now + this.cooldownMs;
    this.wasDegraded = true;

    if (shouldAlert) {
      const reason = err instanceof Error ? err.message : String(err);
      this.onDegraded({
        limiterName: this.limiterName,
        mode: this.degradedMode,
        reason,
        cooldownMs: this.cooldownMs,
      });
    }

    if (this.degradedMode === 'fail-open') {
      return {
        totalHits: 1,
        resetTime: new Date(now + this.windowMs),
      };
    }

    return this.fallbackStore.increment(key);
  }

  async increment(key: string): Promise<IncrementResponse> {
    if (!this.backend) {
      return this.fallbackStore.increment(key);
    }

    const now = Date.now();
    if (now < this.degradedUntil) {
      if (this.degradedMode === 'fail-open') {
        return {
          totalHits: 1,
          resetTime: new Date(now + this.windowMs),
        };
      }
      return this.fallbackStore.increment(key);
    }

    try {
      const result = await withTimeout(
        this.backend.increment(this.toBackendKey(key), this.windowMs),
        this.timeoutMs,
        `rate-limit store increment (${this.limiterName})`,
      );
      if (this.wasDegraded) {
        this.wasDegraded = false;
        this.degradedUntil = 0;
        this.onRecovered(this.limiterName);
      }
      return {
        totalHits: result.totalHits,
        resetTime: new Date(Date.now() + result.ttlMs),
      };
    } catch (err) {
      return this.handleBackendFailure(err, key);
    }
  }

  async decrement(key: string): Promise<void> {
    if (!this.backend || Date.now() < this.degradedUntil) {
      if (this.degradedMode !== 'fail-open' || !this.backend) {
        await this.fallbackStore.decrement(key);
      }
      return;
    }

    try {
      await withTimeout(
        this.backend.decrement(this.toBackendKey(key)),
        this.timeoutMs,
        `rate-limit store decrement (${this.limiterName})`,
      );
    } catch {
      // Best-effort decrement; never fail request flow on store errors.
    }
  }

  async resetKey(key: string): Promise<void> {
    await this.fallbackStore.resetKey(key);
    if (!this.backend || Date.now() < this.degradedUntil) {
      return;
    }

    try {
      await withTimeout(
        this.backend.resetKey(this.toBackendKey(key)),
        this.timeoutMs,
        `rate-limit store resetKey (${this.limiterName})`,
      );
    } catch {
      // Best-effort reset.
    }
  }

  async shutdown(): Promise<void> {
    this.fallbackStore.shutdown();
  }
}

export interface RateLimitStoreFactory {
  readonly mode: 'redis' | 'memory';
  readonly degradedMode: RateLimitDegradedMode;
  createStore(
    limiterName: string,
    overrides?: Partial<Pick<DistributedStoreOptions, 'timeoutMs' | 'degradedMode' | 'cooldownMs' | 'onDegraded' | 'onRecovered'>>,
  ): DistributedRateLimitStore;
  shutdown(): Promise<void>;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseDegradedMode(raw: string | undefined): RateLimitDegradedMode {
  return raw?.trim().toLowerCase() === 'fail-open' ? 'fail-open' : 'local-fallback';
}

export function createRateLimitStoreFactory(
  env: NodeJS.ProcessEnv = process.env,
  injectedBackend?: RateLimitBackend | null,
): RateLimitStoreFactory {
  const timeoutMs = parsePositiveInt(env.RATE_LIMIT_REDIS_TIMEOUT_MS, 150);
  const poolSize = parsePositiveInt(env.RATE_LIMIT_REDIS_POOL_SIZE, 2);
  const cooldownMs = parsePositiveInt(env.RATE_LIMIT_DEGRADED_COOLDOWN_MS, 30_000);
  const degradedMode = parseDegradedMode(env.RATE_LIMIT_DEGRADED_MODE);

  let backend: RateLimitBackend | null = null;
  let ownsBackend = false;

  if (injectedBackend !== undefined) {
    backend = injectedBackend;
  } else {
    const redisUrl = (env.RATE_LIMIT_REDIS_URL || env.REDIS_URL || '').trim();
    if (redisUrl) {
      try {
        const client = new RedisRateLimitClient({
          url: redisUrl,
          poolSize,
          timeoutMs,
        });
        backend = client;
        ownsBackend = true;
        console.info(
          `[RATE_LIMIT] Distributed Redis store enabled (${client.sanitizedTarget}, poolSize=${poolSize}, timeoutMs=${timeoutMs}, degradedMode=${degradedMode})`,
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(
          `[RATE_LIMIT] Failed to initialize Redis store (${message}); falling back to in-memory store.`,
        );
      }
    } else if (env.NODE_ENV === 'production') {
      console.warn(
        '[RATE_LIMIT] RATE_LIMIT_REDIS_URL is not configured in production; using process-local in-memory store. Set RATE_LIMIT_REDIS_URL for multi-replica consistency.',
      );
    }
  }

  const stores: DistributedRateLimitStore[] = [];

  return {
    mode: backend ? 'redis' : 'memory',
    degradedMode,
    createStore(limiterName, overrides = {}) {
      const store = new DistributedRateLimitStore({
        limiterName,
        backend,
        timeoutMs: overrides.timeoutMs ?? timeoutMs,
        degradedMode: overrides.degradedMode ?? degradedMode,
        cooldownMs: overrides.cooldownMs ?? cooldownMs,
        onDegraded: overrides.onDegraded,
        onRecovered: overrides.onRecovered,
      });
      stores.push(store);
      return store;
    },
    async shutdown() {
      await Promise.all(stores.map((s) => s.shutdown()));
      stores.length = 0;
      if (ownsBackend && backend) {
        await backend.close();
      }
    },
  };
}

let defaultFactory: RateLimitStoreFactory | null = null;

export function getDefaultRateLimitStoreFactory(): RateLimitStoreFactory {
  if (!defaultFactory) {
    defaultFactory = createRateLimitStoreFactory(process.env);
  }
  return defaultFactory;
}

export function createRateLimitStore(
  limiterName: string,
  overrides?: Partial<Pick<DistributedStoreOptions, 'timeoutMs' | 'degradedMode' | 'cooldownMs' | 'onDegraded' | 'onRecovered'>>,
): DistributedRateLimitStore {
  return getDefaultRateLimitStoreFactory().createStore(limiterName, overrides);
}

export async function shutdownRateLimitStores(): Promise<void> {
  if (defaultFactory) {
    const factory = defaultFactory;
    defaultFactory = null;
    await factory.shutdown();
  }
}
