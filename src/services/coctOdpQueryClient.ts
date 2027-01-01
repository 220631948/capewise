/**
 * ============================================================
 * FILE: src/services/coctOdpQueryClient.ts
 * PURPOSE:
 *   Zero-dependency shared City of Cape Town ODP ArcGIS REST query client with
 *   bidirectional esapqa <-> citymaps circuit-breaker failover, HTTP-200 Esri
 *   error detection, bounded `resultOffset` pagination on `exceededTransferLimit`,
 *   byte/timeout guards, and a reusable two-tier TTL cache (healthy vs degraded).
 *
 * RESPONSIBILITIES:
 *   - Order candidate municipal hosts using the shared circuit breaker in
 *     `src/registry/gisEndpoints.ts` and trip cooldowns on 5xx, network errors,
 *     timeouts, and HTTP-200 Esri `{ error }` payloads.
 *   - Paginate ArcGIS queries via `resultOffset` whenever `exceededTransferLimit`
 *     is signaled (either at the JSON root or inside GeoJSON `properties`),
 *     bounded by `maxPages`, `maxResponseBytes`, and per-request `timeoutMs`.
 *   - Provide a pure-TS two-tier TTL cache with in-flight coalescing so partial
 *     or truncated snapshots expire quickly (30s) without pinning outages.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-TS ArcGIS query and cache layer consumed by:
 *   - src/services/infrastructure/gridCapacityService.ts
 *   - src/services/planning/developmentPipelineService.ts
 *
 * KEY ELEMENTS:
 *   - DEGRADED_CACHE_TTL_MS
 *   - queryCoctOdpLayer()
 *   - createTwoTierTtlCache()
 *   - CoctOdpQueryOptions, CoctOdpQueryResult, TwoTierTtlCache
 *
 * DEPENDENCIES:
 *   - ../registry/gisEndpoints
 *
 * DATA FLOW:
 *   Input: candidate hosts, layerId, URLSearchParams, pagination & timeout config
 *   Output: { ok, features, truncated, pagesFetched, reason, errorMessage }
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created to consolidate duplicated ArcGIS failover loops,
 *     bounded pagination, and degraded TTL caching across DATA-031 and DATA-032.
 *
 * AI AGENT NOTES:
 *   - Keep strictly zero-dependency pure TypeScript (no Express, Firebase, or
 *     Node-only imports) so browser bundles, Express routes, agent-core tools,
 *     and CLI scripts can import it cleanly.
 * ============================================================
 */

import {
  orderCoctHostsByCircuit,
  tripCoctHostFailover,
} from '../registry/gisEndpoints';

export const DEGRADED_CACHE_TTL_MS = 30_000;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RESPONSE_BYTES = 2_000_000;
const DEFAULT_MAX_PAGES = 5;
const DEFAULT_CACHE_MAX_ENTRIES = 256;

export type CoctOdpFailureReason = 'timeout' | 'upstream_error' | 'invalid_response';

export interface CoctOdpQueryOptions {
  hosts: readonly string[];
  layerId: number;
  params: URLSearchParams;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxResponseBytes?: number;
  maxPages?: number;
  nowMs?: number;
  /** Optional URL wrapper (e.g., `/api/proxy?url=...` for browser clients). */
  urlTransformer?: (targetUrl: string) => string;
}

export interface CoctOdpQueryResult<TFeature = Record<string, unknown>> {
  ok: boolean;
  features: TFeature[];
  truncated: boolean;
  pagesFetched: number;
  reason?: CoctOdpFailureReason;
  errorMessage?: string;
}

interface RawArcGisPayload {
  error?: { code?: number; message?: string };
  features?: unknown;
  exceededTransferLimit?: unknown;
  properties?: { exceededTransferLimit?: unknown } | null;
}

interface SinglePageOutcome<TFeature> {
  ok: boolean;
  features: TFeature[];
  exceededTransferLimit: boolean;
  reason?: CoctOdpFailureReason;
  errorMessage?: string;
}

function hasExceededTransferLimit(payload: RawArcGisPayload): boolean {
  return (
    payload.exceededTransferLimit === true ||
    payload.properties?.exceededTransferLimit === true
  );
}

async function fetchSinglePageWithFailover<TFeature>(
  hosts: readonly string[],
  layerId: number,
  params: URLSearchParams,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  maxResponseBytes: number,
  nowMs: number,
  urlTransformer?: (targetUrl: string) => string,
): Promise<SinglePageOutcome<TFeature>> {
  let lastReason: CoctOdpFailureReason = 'upstream_error';
  let lastMessage = 'All City of Cape Town hosts failed.';

  const orderedHosts = orderCoctHostsByCircuit(hosts, nowMs);

  for (const host of orderedHosts) {
    const normalizedHost = host.replace(/\/+$/, '');
    const targetUrl = `${normalizedHost}/${layerId}/query?${params.toString()}`;
    const requestUrl = urlTransformer ? urlTransformer(targetUrl) : targetUrl;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetchImpl(requestUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      if (!res.ok) {
        if (res.status >= 500 && res.status <= 599) {
          tripCoctHostFailover(normalizedHost, nowMs);
        }
        lastReason = 'upstream_error';
        lastMessage = `HTTP ${res.status} from ${new URL(normalizedHost).hostname}`;
        continue;
      }

      const text = await res.text();
      if (text.length > maxResponseBytes) {
        lastReason = 'invalid_response';
        lastMessage = 'Response exceeded maximum byte limit.';
        continue;
      }

      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        lastReason = 'invalid_response';
        lastMessage = 'Malformed JSON response from upstream register.';
        continue;
      }

      if (!json || typeof json !== 'object') {
        lastReason = 'invalid_response';
        lastMessage = 'Unexpected response shape from upstream register.';
        continue;
      }

      const payload = json as RawArcGisPayload;
      // Esri ArcGIS frequently signals errors inside HTTP 200 JSON bodies.
      if (payload.error) {
        const esriCode = typeof payload.error.code === 'number' ? payload.error.code : null;
        const isClientParamError = esriCode !== null && esriCode >= 400 && esriCode < 500;
        if (!isClientParamError) {
          tripCoctHostFailover(normalizedHost, nowMs);
        }
        lastReason = 'upstream_error';
        lastMessage = payload.error.message ?? `Esri error ${payload.error.code ?? 'unknown'}`;
        if (isClientParamError) {
          return {
            ok: false,
            features: [],
            exceededTransferLimit: false,
            reason: lastReason,
            errorMessage: lastMessage,
          };
        }
        continue;
      }

      if (!Array.isArray(payload.features)) {
        lastReason = 'invalid_response';
        lastMessage = 'Missing features array in upstream response.';
        continue;
      }

      return {
        ok: true,
        features: payload.features as TFeature[],
        exceededTransferLimit: hasExceededTransferLimit(payload),
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      tripCoctHostFailover(normalizedHost, nowMs);
      lastReason = isAbort ? 'timeout' : 'upstream_error';
      lastMessage = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    features: [],
    exceededTransferLimit: false,
    reason: lastReason,
    errorMessage: lastMessage,
  };
}

/**
 * Executes a bounded, paginated ArcGIS REST layer query with circuit-breaker
 * host failover, HTTP-200 Esri error detection, byte cap, and per-request timeout.
 */
export async function queryCoctOdpLayer<TFeature = Record<string, unknown>>(
  options: CoctOdpQueryOptions,
): Promise<CoctOdpQueryResult<TFeature>> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const maxPages = Math.max(1, Math.floor(options.maxPages ?? DEFAULT_MAX_PAGES));
  const nowMs = options.nowMs ?? Date.now();

  const allFeatures: TFeature[] = [];
  let pagesFetched = 0;

  for (let page = 0; page < maxPages; page += 1) {
    const pageParams = new URLSearchParams(options.params);
    if (page > 0) {
      pageParams.set('resultOffset', String(allFeatures.length));
    }

    const pageOutcome = await fetchSinglePageWithFailover<TFeature>(
      options.hosts,
      options.layerId,
      pageParams,
      fetchImpl,
      timeoutMs,
      maxResponseBytes,
      nowMs,
      options.urlTransformer,
    );

    if (!pageOutcome.ok) {
      if (pagesFetched === 0) {
        return {
          ok: false,
          features: [],
          truncated: false,
          pagesFetched: 0,
          reason: pageOutcome.reason,
          errorMessage: pageOutcome.errorMessage,
        };
      }
      // Preserve earlier pages already retrieved while flagging truncation.
      return {
        ok: true,
        features: allFeatures,
        truncated: true,
        pagesFetched,
        reason: pageOutcome.reason,
        errorMessage: pageOutcome.errorMessage,
      };
    }

    pagesFetched += 1;
    allFeatures.push(...pageOutcome.features);

    if (!pageOutcome.exceededTransferLimit || pageOutcome.features.length === 0) {
      return {
        ok: true,
        features: allFeatures,
        truncated: false,
        pagesFetched,
      };
    }

    if (page + 1 >= maxPages) {
      return {
        ok: true,
        features: allFeatures,
        truncated: true,
        pagesFetched,
      };
    }
  }

  return {
    ok: true,
    features: allFeatures,
    truncated: true,
    pagesFetched,
  };
}

export interface TwoTierTtlCacheOptions {
  healthyTtlMs: number;
  degradedTtlMs?: number;
  maxEntries?: number;
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

export interface TwoTierTtlCache<T> {
  get(key: string, nowMs: number): T | undefined;
  set(key: string, value: T, nowMs: number, opts: { degraded: boolean }): void;
  getInFlight(key: string): Promise<T> | undefined;
  setInFlight(key: string, promise: Promise<T>): void;
  deleteInFlight(key: string): void;
  clear(): void;
}

/**
 * Pure-TS bounded TTL cache with separate healthy vs degraded TTLs and in-flight
 * request coalescing.
 */
export function createTwoTierTtlCache<T>(
  options: TwoTierTtlCacheOptions,
): TwoTierTtlCache<T> {
  const healthyTtlMs = options.healthyTtlMs;
  const degradedTtlMs = options.degradedTtlMs ?? DEGRADED_CACHE_TTL_MS;
  const maxEntries = options.maxEntries ?? DEFAULT_CACHE_MAX_ENTRIES;

  const store = new Map<string, CacheEntry<T>>();
  const inFlight = new Map<string, Promise<T>>();

  return {
    get(key: string, nowMs: number): T | undefined {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt <= nowMs) {
        store.delete(key);
        return undefined;
      }
      return entry.value;
    },
    set(key: string, value: T, nowMs: number, opts: { degraded: boolean }): void {
      if (store.size >= maxEntries && !store.has(key)) {
        const oldestKey = store.keys().next().value;
        if (oldestKey !== undefined) {
          store.delete(oldestKey);
        }
      }
      const ttl = opts.degraded ? degradedTtlMs : healthyTtlMs;
      store.set(key, { expiresAt: nowMs + ttl, value });
    },
    getInFlight(key: string): Promise<T> | undefined {
      return inFlight.get(key);
    },
    setInFlight(key: string, promise: Promise<T>): void {
      inFlight.set(key, promise);
    },
    deleteInFlight(key: string): void {
      inFlight.delete(key);
    },
    clear(): void {
      store.clear();
      inFlight.clear();
    },
  };
}
