/**
 * ============================================================
 * FILE: src/server/openStacMosaicRegistry.ts
 * PURPOSE:
 *   In-memory TiTiler-pgSTAC mosaic search ID registry and upstream readiness
 *   probe cache for Open STAC / COG satellite tile requests (Microsoft
 *   Planetary Computer).
 *
 * RESPONSIBILITIES:
 *   - Register canonical layers and historical Landsat years via
 *     POST /mosaic/register with STAC collections and optional datetime filter
 *   - Validate returned searchid tokens via validateOpenStacSearchId before
 *     caching or URL interpolation
 *   - Cache searchid values in memory per (providerBaseUrl, mapId) with a
 *     bounded TTL, bounded entry count, and single-flight deduplication
 *   - Support targeted cache invalidation when upstream returns HTTP 404 for
 *     an expired mosaic search ID
 *   - Provide a short-TTL cached upstream readiness probe for
 *     /api/earth-engine/status with redirect blocking and timeout guards
 *
 * ARCHITECTURE ROLE:
 *   Pure server-side helper imported by src/server/routes/earthEngineRoutes.ts.
 *   No Express or environment dependencies.
 *
 * KEY ELEMENTS:
 *   - OpenStacMosaicRegistry, OpenStacMosaicRegistrationError
 *   - createOpenStacMosaicRegistry, defaultOpenStacMosaicRegistry
 *   - DEFAULT_MOSAIC_CACHE_TTL_MS, DEFAULT_STATUS_PROBE_TTL_MS,
 *     MAX_MOSAIC_CACHE_ENTRIES
 *
 * DEPENDENCIES:
 *   - ./googleApiUrl.ts (buildOpenStacMosaicRegisterUrl,
 *     resolveOpenStacTileSpec, validateOpenStacSearchId, OpenStacTileSpec)
 *
 * DATA FLOW:
 *   Input:  Validated providerBaseUrl and canonical OpenStacTileSpec
 *   Output: Validated TiTiler-pgSTAC searchId string or readiness probe result
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to register and cache Planetary Computer mosaic
 *     search IDs with single-flight deduplication, 404 invalidation, redirect
 *     blocking, and short-TTL upstream readiness probing.
 *
 * AI AGENT NOTES:
 *   - Always pass redirect: 'manual' on outbound fetch calls and reject 3xx
 *     responses so SSRF allowlists cannot be bypassed via redirects.
 *   - Never include raw environment variable values in thrown error messages.
 * ============================================================
 */

import {
  buildOpenStacMosaicRegisterUrl,
  resolveOpenStacTileSpec,
  validateOpenStacSearchId,
  type OpenStacTileSpec,
} from './googleApiUrl.ts';

export const DEFAULT_MOSAIC_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const DEFAULT_STATUS_PROBE_TTL_MS = 60 * 1000; // 60 seconds
export const MAX_MOSAIC_CACHE_ENTRIES = 128;

export interface OpenStacMosaicRegistryOptions {
  cacheTtlMs?: number;
  probeCacheTtlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

export interface OpenStacMosaicFetchOptions {
  fetchImpl?: typeof fetch;
  timeoutMs: number;
}

export interface OpenStacReadinessProbeResult {
  ok: boolean;
  message?: string;
}

export class OpenStacMosaicRegistrationError extends Error {
  readonly httpStatus: 502 | 503;
  readonly code: 'UPSTREAM_ERROR' | 'UPSTREAM_UNAVAILABLE' | 'UPSTREAM_UNREACHABLE';

  constructor(
    message: string,
    httpStatus: 502 | 503,
    code: 'UPSTREAM_ERROR' | 'UPSTREAM_UNAVAILABLE' | 'UPSTREAM_UNREACHABLE',
  ) {
    super(message);
    this.name = 'OpenStacMosaicRegistrationError';
    this.httpStatus = httpStatus;
    this.code = code;
  }
}

interface MosaicCacheEntry {
  searchId: string;
  expiresAt: number;
}

interface ProbeCacheEntry {
  result: OpenStacReadinessProbeResult;
  expiresAt: number;
}

function isRedirectResponse(res: Response): boolean {
  return res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
}

export class OpenStacMosaicRegistry {
  private readonly cache = new Map<string, MosaicCacheEntry>();
  private readonly inFlight = new Map<string, Promise<string>>();
  private readonly probeCache = new Map<string, ProbeCacheEntry>();
  private readonly probeInFlight = new Map<string, Promise<OpenStacReadinessProbeResult>>();

  private readonly cacheTtlMs: number;
  private readonly probeCacheTtlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options: OpenStacMosaicRegistryOptions = {}) {
    this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_MOSAIC_CACHE_TTL_MS;
    this.probeCacheTtlMs = options.probeCacheTtlMs ?? DEFAULT_STATUS_PROBE_TTL_MS;
    this.maxEntries = options.maxEntries ?? MAX_MOSAIC_CACHE_ENTRIES;
    this.now = options.now ?? (() => Date.now());
  }

  private cacheKey(providerBaseUrl: string, mapId: string): string {
    return `${providerBaseUrl}::${mapId}`;
  }

  private pruneCache(currentTime: number): void {
    for (const [key, entry] of this.cache.entries()) {
      if (entry.expiresAt <= currentTime) {
        this.cache.delete(key);
      }
    }
    while (this.cache.size >= this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      this.cache.delete(oldestKey);
    }
  }

  private setCachedSearchId(providerBaseUrl: string, mapId: string, searchId: string): void {
    const currentTime = this.now();
    this.pruneCache(currentTime);
    const key = this.cacheKey(providerBaseUrl, mapId);
    // Re-insert so insertion order reflects recency for bounded eviction.
    this.cache.delete(key);
    this.cache.set(key, {
      searchId,
      expiresAt: currentTime + this.cacheTtlMs,
    });
  }

  private async registerMosaic(
    providerBaseUrl: string,
    spec: OpenStacTileSpec,
    options: OpenStacMosaicFetchOptions,
  ): Promise<string> {
    const registerUrl = buildOpenStacMosaicRegisterUrl(providerBaseUrl);
    const payload: { collections: string[]; datetime?: string } = {
      collections: [spec.collection],
    };
    if (spec.datetime) {
      payload.datetime = spec.datetime;
    }

    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    let registerRes: Response;
    try {
      registerRes = await fetchImpl(registerUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
        redirect: 'manual',
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch (err: unknown) {
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new OpenStacMosaicRegistrationError(
        isTimeout
          ? 'Open STAC mosaic registration timed out'
          : 'Open STAC mosaic registration endpoint is unreachable',
        503,
        'UPSTREAM_UNREACHABLE',
      );
    }

    if (isRedirectResponse(registerRes)) {
      registerRes.body?.cancel?.().catch(() => {});
      throw new OpenStacMosaicRegistrationError(
        `Open STAC mosaic registration returned disallowed redirect HTTP ${registerRes.status}`,
        502,
        'UPSTREAM_ERROR',
      );
    }

    if (!registerRes.ok) {
      registerRes.body?.cancel?.().catch(() => {});
      const isUnavailable = registerRes.status === 503 || registerRes.status === 504;
      throw new OpenStacMosaicRegistrationError(
        `Open STAC mosaic registration returned HTTP ${registerRes.status}`,
        isUnavailable ? 503 : 502,
        isUnavailable ? 'UPSTREAM_UNAVAILABLE' : 'UPSTREAM_ERROR',
      );
    }

    let body: unknown;
    try {
      body = await registerRes.json();
    } catch {
      throw new OpenStacMosaicRegistrationError(
        'Open STAC mosaic registration returned invalid JSON',
        502,
        'UPSTREAM_ERROR',
      );
    }

    const rawSearchId =
      body && typeof body === 'object' ? (body as { searchid?: unknown }).searchid : undefined;

    try {
      const validatedSearchId = validateOpenStacSearchId(rawSearchId);
      this.setCachedSearchId(providerBaseUrl, spec.mapId, validatedSearchId);
      return validatedSearchId;
    } catch {
      throw new OpenStacMosaicRegistrationError(
        'Open STAC mosaic registration returned an invalid search ID',
        502,
        'UPSTREAM_ERROR',
      );
    }
  }

  /**
   * Return a cached TiTiler-pgSTAC mosaic search ID for `(providerBaseUrl, spec.mapId)`,
   * or register one via `POST /mosaic/register` with in-flight single-flight
   * deduplication across concurrent requests.
   */
  async getOrRegister(
    providerBaseUrl: string,
    spec: OpenStacTileSpec,
    options: OpenStacMosaicFetchOptions,
  ): Promise<string> {
    const key = this.cacheKey(providerBaseUrl, spec.mapId);
    const currentTime = this.now();
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > currentTime) {
      return cached.searchId;
    }
    if (cached) {
      this.cache.delete(key);
    }

    const existingFlight = this.inFlight.get(key);
    if (existingFlight) {
      return existingFlight;
    }

    const flight = this.registerMosaic(providerBaseUrl, spec, options).finally(() => {
      if (this.inFlight.get(key) === flight) {
        this.inFlight.delete(key);
      }
    });
    this.inFlight.set(key, flight);
    return flight;
  }

  /**
   * Invalidate a cached search ID (for example after upstream returns HTTP 404).
   * When `expectedSearchId` is provided, only deletes the entry if it still
   * matches, preventing a stale request from evicting a concurrently refreshed ID.
   */
  invalidate(providerBaseUrl: string, mapId: string, expectedSearchId?: string): void {
    const key = this.cacheKey(providerBaseUrl, mapId);
    const existing = this.cache.get(key);
    if (!existing) return;
    if (expectedSearchId !== undefined && existing.searchId !== expectedSearchId) {
      return;
    }
    this.cache.delete(key);
  }

  /**
   * Short-TTL cached upstream readiness probe validating live mosaic
   * registration reachability for `/api/earth-engine/status`.
   */
  async probeReadiness(
    providerBaseUrl: string,
    options: OpenStacMosaicFetchOptions & { probeCacheTtlMs?: number },
  ): Promise<OpenStacReadinessProbeResult> {
    const currentTime = this.now();
    const cached = this.probeCache.get(providerBaseUrl);
    if (cached && cached.expiresAt > currentTime) {
      return cached.result;
    }
    if (cached) {
      this.probeCache.delete(providerBaseUrl);
    }

    const existingFlight = this.probeInFlight.get(providerBaseUrl);
    if (existingFlight) {
      return existingFlight;
    }

    const ttlMs = options.probeCacheTtlMs ?? this.probeCacheTtlMs;
    const probeSpec = resolveOpenStacTileSpec('sentinel2-ndvi');

    const flight = (async (): Promise<OpenStacReadinessProbeResult> => {
      try {
        await this.registerMosaic(providerBaseUrl, probeSpec, options);
        const result: OpenStacReadinessProbeResult = { ok: true };
        this.probeCache.set(providerBaseUrl, {
          result,
          expiresAt: this.now() + ttlMs,
        });
        return result;
      } catch (err: unknown) {
        const message =
          err instanceof OpenStacMosaicRegistrationError
            ? err.message
            : 'Open STAC mosaic registration probe failed';
        const result: OpenStacReadinessProbeResult = { ok: false, message };
        this.probeCache.set(providerBaseUrl, {
          result,
          expiresAt: this.now() + ttlMs,
        });
        return result;
      }
    })().finally(() => {
      if (this.probeInFlight.get(providerBaseUrl) === flight) {
        this.probeInFlight.delete(providerBaseUrl);
      }
    });

    this.probeInFlight.set(providerBaseUrl, flight);
    return flight;
  }

  clear(): void {
    this.cache.clear();
    this.inFlight.clear();
    this.probeCache.clear();
    this.probeInFlight.clear();
  }
}

export function createOpenStacMosaicRegistry(
  options?: OpenStacMosaicRegistryOptions,
): OpenStacMosaicRegistry {
  return new OpenStacMosaicRegistry(options);
}

export const defaultOpenStacMosaicRegistry = createOpenStacMosaicRegistry();
