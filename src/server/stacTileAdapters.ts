/**
 * ============================================================
 * FILE: src/server/stacTileAdapters.ts
 * PURPOSE:
 *   Provider-agnostic STAC item tiling adapters and failover coordinator for
 *   the /api/earth-engine/* satellite raster tile proxy. Implements both:
 *     1. StandardStacCogTileAdapter: standard STAC API /search item resolution
 *        with spatial grid cell TTL caching + TiTiler /cog/tiles/WebMercatorQuad
 *        rendering (with asset_as_band=true for multi-asset band expressions).
 *     2. PlanetaryComputerTileAdapter: Planetary Computer titiler-pgstac
 *        /mosaic/register search registration + registered mosaic tile rendering.
 *
 * RESPONSIBILITIES:
 *   - Convert WebMercatorQuad (z, x, y) tiles into EPSG:4326 bounding boxes
 *   - Cache STAC item asset lookups per spatial grid cell with bounded TTL
 *   - Cache Planetary Computer registered mosaic search IDs with bounded TTL
 *   - Enforce HTTPS-only SSRF host allowlisting on both STAC catalog and tile
 *     renderer URLs via src/server/googleApiUrl.ts
 *   - Bound STAC search / registration + tile rendering within timeoutMs
 *   - Coordinate automatic failover between primary and fallback providers
 *
 * ARCHITECTURE ROLE:
 *   Server-side adapter layer consumed by src/server/routes/earthEngineRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - StacTileProviderAdapter interface
 *   - StandardStacCogTileAdapter
 *   - PlanetaryComputerTileAdapter
 *   - StacTileFailoverCoordinator
 *   - tileToBbox4326, toSpatialGridCellKey, createStacTileAdapterChain
 *
 * DEPENDENCIES:
 *   - ./googleApiUrl.ts
 *
 * DATA FLOW:
 *   Input: Canonical mapId (or layerId), tile (z, x, y), fetchImpl, timeoutMs
 *   Output: Verified PNG tile bytes (TileFetchResult) or live probe status
 *           (LayerProbeResult)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial implementation replacing single hardcoded Planetary
 *     Computer mosaic path with provider-agnostic STAC item tiling and failover.
 *
 * AI AGENT NOTES:
 *   - Keep all outbound URLs validated via validateOpenStacTileBaseUrl and
 *     validateStacAssetUrl before calling fetchImpl.
 *   - Never exceed timeoutMs across multi-step (search/register + tile) calls.
 * ============================================================
 */

import {
  DEFAULT_OPEN_STAC_TILE_BASE_URL,
  DEFAULT_STAC_CATALOG_API_URL,
  DEFAULT_TITILER_COG_BASE_URL,
  GoogleApiValidationError,
  buildPlanetaryComputerMosaicTileUrl,
  buildStacCogTileUrl,
  resolveOpenStacHostConfig,
  resolveOpenStacTileSpec,
  validateOpenStacSearchId,
  validateOpenStacTileBaseUrl,
  validateStacAssetUrl,
  type OpenStacTileSpec,
  type StacTileAdapterKind,
} from './googleApiUrl.ts';

export const DEFAULT_STAC_ITEM_CACHE_TTL_MS = 10 * 60 * 1000;
export const DEFAULT_MOSAIC_SEARCH_CACHE_TTL_MS = 30 * 60 * 1000;
export const DEFAULT_SPATIAL_CELL_DEGREES = 0.25;
export const MAX_CACHE_ENTRIES = 500;

/** Representative Cape Town CBD tile (18.4241°E, -33.9249°S) at zoom 11. */
export const CAPE_TOWN_PROBE_TILE = { z: 11, x: 1128, y: 1230 } as const;

export interface TileFetchResult {
  ok: boolean;
  status: number;
  contentType: string;
  body?: Buffer;
  tileUrl?: string;
  error?: string;
  code?: 'UPSTREAM_ERROR' | 'UPSTREAM_UNAVAILABLE' | 'UPSTREAM_UNREACHABLE';
  adapterKind: StacTileAdapterKind;
  providerHost: string;
  failoverUsed?: boolean;
}

export interface LayerProbeResult {
  layerId: string;
  available: boolean;
  status: 'ready' | 'degraded' | 'unavailable';
  httpStatus: number | null;
  latencyMs: number;
  providerHost: string;
  adapterKind: StacTileAdapterKind;
  error?: string;
  checkedAt: string;
}

export interface StacTileProviderAdapter {
  readonly kind: StacTileAdapterKind;
  readonly providerHost: string;
  readonly tileBaseUrl: string;
  readonly stacApiUrl: string;

  resolveTileUrl(params: {
    mapId: string;
    z: number;
    x: number;
    y: number;
    fetchImpl: typeof fetch;
    timeoutMs: number;
  }): Promise<string>;

  fetchTile(params: {
    mapId: string;
    z: number;
    x: number;
    y: number;
    fetchImpl: typeof fetch;
    timeoutMs: number;
  }): Promise<TileFetchResult>;

  probeLayer(params: {
    layerId: string;
    fetchImpl: typeof fetch;
    timeoutMs: number;
  }): Promise<LayerProbeResult>;

  clearCaches(): void;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class BoundedTtlCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(ttlMs: number, maxEntries = MAX_CACHE_ENTRIES) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }

  get(key: string, now = Date.now()): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= now) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, now = Date.now()): void {
    if (this.store.size >= this.maxEntries && !this.store.has(key)) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: now + this.ttlMs });
  }

  delete(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}

/**
 * Convert WebMercatorQuad tile coordinates (z, x, y) into an EPSG:4326
 * [west, south, east, north] bounding box.
 */
export function tileToBbox4326(
  z: number,
  x: number,
  y: number,
): [number, number, number, number] {
  const n = 2 ** z;
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const north = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  const south = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n))) * 180) / Math.PI;
  return [west, south, east, north];
}

/**
 * Quantize an EPSG:4326 bounding box into a spatial grid cell cache key so
 * nearby tiles reuse STAC item search results within the TTL window.
 */
export function toSpatialGridCellKey(
  collection: string,
  datetime: string | undefined,
  bbox: [number, number, number, number],
  cellSizeDegrees = DEFAULT_SPATIAL_CELL_DEGREES,
): string {
  const centerLng = (bbox[0] + bbox[2]) / 2;
  const centerLat = (bbox[1] + bbox[3]) / 2;
  const cellX = Math.floor(centerLng / cellSizeDegrees);
  const cellY = Math.floor(centerLat / cellSizeDegrees);
  return `${collection}|${datetime ?? 'latest'}|${cellX}:${cellY}`;
}

interface ResolvedStacItemAssets {
  itemId: string;
  assetUrls: string[];
  resolvedAssetKeys: string[];
  expression?: string;
}

interface StacSearchItem {
  id?: string;
  assets?: Record<string, { href?: string } | undefined>;
}

interface StacSearchResponse {
  features?: StacSearchItem[];
}

function remainingTimeoutMs(deadline: number): number {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    const err = new Error('Open STAC tile request timed out');
    err.name = 'TimeoutError';
    throw err;
  }
  return remaining;
}

function isTimeoutError(err: unknown): boolean {
  return err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
}

function rewriteExpressionForAssetAliases(
  spec: OpenStacTileSpec,
  keyMap: Record<string, string>,
): string | undefined {
  if (!spec.expression) return undefined;
  let expr = spec.expression;
  for (const [canonicalKey, resolvedKey] of Object.entries(keyMap)) {
    if (canonicalKey !== resolvedKey) {
      expr = expr.replace(new RegExp(`\\b${canonicalKey}\\b`, 'g'), resolvedKey);
    }
  }
  return expr;
}

function extractItemAssets(
  spec: OpenStacTileSpec,
  item: StacSearchItem,
): ResolvedStacItemAssets {
  const assetsObj = item.assets ?? {};
  const assetUrls: string[] = [];
  const resolvedAssetKeys: string[] = [];
  const keyMap: Record<string, string> = {};

  for (const requestedKey of spec.assets) {
    const candidates = spec.assetAliases?.[requestedKey] ?? [requestedKey];
    let matchedKey: string | undefined;
    let matchedHref: string | undefined;

    for (const candidate of candidates) {
      const href = assetsObj[candidate]?.href;
      if (typeof href === 'string' && href.length > 0) {
        matchedKey = candidate;
        matchedHref = href;
        break;
      }
    }

    if (!matchedKey || !matchedHref) {
      throw new Error(
        `STAC item "${item.id ?? 'unknown'}" is missing required asset "${requestedKey}".`,
      );
    }

    assetUrls.push(validateStacAssetUrl(matchedHref));
    resolvedAssetKeys.push(matchedKey);
    keyMap[requestedKey] = matchedKey;
  }

  return {
    itemId: item.id ?? 'unknown',
    assetUrls,
    resolvedAssetKeys,
    expression: rewriteExpressionForAssetAliases(spec, keyMap),
  };
}

/**
 * Standard STAC API /search -> TiTiler /cog/tiles/WebMercatorQuad adapter.
 * Vendor-independent: works with any allowlisted STAC API + TiTiler COG host.
 */
export class StandardStacCogTileAdapter implements StacTileProviderAdapter {
  readonly kind: StacTileAdapterKind = 'stac-cog-titiler';
  readonly tileBaseUrl: string;
  readonly stacApiUrl: string;
  readonly providerHost: string;

  private readonly itemCache: BoundedTtlCache<ResolvedStacItemAssets>;
  private readonly cellSizeDegrees: number;

  constructor(options: {
    tileBaseUrl?: string;
    stacApiUrl?: string;
    cacheTtlMs?: number;
    cellSizeDegrees?: number;
  } = {}) {
    this.tileBaseUrl = validateOpenStacTileBaseUrl(
      options.tileBaseUrl ?? DEFAULT_TITILER_COG_BASE_URL,
    );
    this.stacApiUrl = validateOpenStacTileBaseUrl(
      options.stacApiUrl ?? DEFAULT_STAC_CATALOG_API_URL,
    );
    this.providerHost = new URL(this.tileBaseUrl).hostname;
    this.itemCache = new BoundedTtlCache<ResolvedStacItemAssets>(
      options.cacheTtlMs ?? DEFAULT_STAC_ITEM_CACHE_TTL_MS,
    );
    this.cellSizeDegrees = options.cellSizeDegrees ?? DEFAULT_SPATIAL_CELL_DEGREES;
  }

  clearCaches(): void {
    this.itemCache.clear();
  }

  private async resolveItemAssets(
    spec: OpenStacTileSpec,
    z: number,
    x: number,
    y: number,
    fetchImpl: typeof fetch,
    deadline: number,
  ): Promise<ResolvedStacItemAssets> {
    const bbox = tileToBbox4326(z, x, y);
    const cacheKey = toSpatialGridCellKey(
      spec.collection,
      spec.datetime,
      bbox,
      this.cellSizeDegrees,
    );
    const cached = this.itemCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const searchUrl = `${this.stacApiUrl}/search`;
    const searchBody: Record<string, unknown> = {
      collections: [spec.collection],
      bbox,
      limit: 1,
      sortby: [{ field: 'properties.datetime', direction: 'desc' }],
    };
    if (spec.datetime) {
      searchBody.datetime = spec.datetime;
    }
    if (spec.cloudCoverMax !== undefined) {
      searchBody.query = { 'eo:cloud_cover': { lt: spec.cloudCoverMax } };
    }

    const searchRes = await fetchImpl(searchUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/geo+json, application/json',
      },
      body: JSON.stringify(searchBody),
      signal: AbortSignal.timeout(remainingTimeoutMs(deadline)),
    });

    if (!searchRes.ok) {
      throw new Error(`STAC catalog search returned HTTP ${searchRes.status}`);
    }

    const payload = (await searchRes.json()) as StacSearchResponse;
    const item = payload?.features?.[0];
    if (!item) {
      throw new Error(
        `No STAC items found for collection "${spec.collection}" covering requested tile.`,
      );
    }

    const resolved = extractItemAssets(spec, item);
    this.itemCache.set(cacheKey, resolved);
    return resolved;
  }

  async resolveTileUrl(params: {
    mapId: string;
    z: number;
    x: number;
    y: number;
    fetchImpl: typeof fetch;
    timeoutMs: number;
  }): Promise<string> {
    const spec = resolveOpenStacTileSpec(params.mapId);
    const deadline = Date.now() + params.timeoutMs;
    const resolved = await this.resolveItemAssets(
      spec,
      params.z,
      params.x,
      params.y,
      params.fetchImpl,
      deadline,
    );

    return buildStacCogTileUrl({
      mapId: spec.mapId,
      assetUrls: resolved.assetUrls,
      resolvedAssetKeys: resolved.resolvedAssetKeys,
      expression: resolved.expression,
      z: params.z,
      x: params.x,
      y: params.y,
      baseUrl: this.tileBaseUrl,
    });
  }

  async fetchTile(params: {
    mapId: string;
    z: number;
    x: number;
    y: number;
    fetchImpl: typeof fetch;
    timeoutMs: number;
  }): Promise<TileFetchResult> {
    const deadline = Date.now() + params.timeoutMs;
    try {
      const spec = resolveOpenStacTileSpec(params.mapId);
      const resolved = await this.resolveItemAssets(
        spec,
        params.z,
        params.x,
        params.y,
        params.fetchImpl,
        deadline,
      );
      const tileUrl = buildStacCogTileUrl({
        mapId: spec.mapId,
        assetUrls: resolved.assetUrls,
        resolvedAssetKeys: resolved.resolvedAssetKeys,
        expression: resolved.expression,
        z: params.z,
        x: params.x,
        y: params.y,
        baseUrl: this.tileBaseUrl,
      });

      const imgRes = await params.fetchImpl(tileUrl, {
        headers: { Accept: 'image/png' },
        signal: AbortSignal.timeout(remainingTimeoutMs(deadline)),
      });

      if (!imgRes.ok) {
        const statusCode = imgRes.status === 503 || imgRes.status === 504 ? 503 : 502;
        return {
          ok: false,
          status: statusCode,
          contentType: 'application/json',
          tileUrl,
          error: `Open STAC tile provider returned HTTP ${imgRes.status}`,
          code: statusCode === 503 ? 'UPSTREAM_UNAVAILABLE' : 'UPSTREAM_ERROR',
          adapterKind: this.kind,
          providerHost: this.providerHost,
        };
      }

      const arrayBuffer = await imgRes.arrayBuffer();
      return {
        ok: true,
        status: 200,
        contentType: 'image/png',
        body: Buffer.from(arrayBuffer),
        tileUrl,
        adapterKind: this.kind,
        providerHost: this.providerHost,
      };
    } catch (err: unknown) {
      if (err instanceof GoogleApiValidationError) {
        throw err;
      }
      const timedOut = isTimeoutError(err);
      return {
        ok: false,
        status: timedOut ? 503 : 502,
        contentType: 'application/json',
        error: timedOut
          ? 'Open STAC tile provider timed out'
          : err instanceof Error
            ? err.message
            : 'Open STAC tile provider is unreachable',
        code: timedOut ? 'UPSTREAM_UNREACHABLE' : 'UPSTREAM_ERROR',
        adapterKind: this.kind,
        providerHost: this.providerHost,
      };
    }
  }

  async probeLayer(params: {
    layerId: string;
    fetchImpl: typeof fetch;
    timeoutMs: number;
  }): Promise<LayerProbeResult> {
    const start = Date.now();
    const res = await this.fetchTile({
      mapId: params.layerId,
      z: CAPE_TOWN_PROBE_TILE.z,
      x: CAPE_TOWN_PROBE_TILE.x,
      y: CAPE_TOWN_PROBE_TILE.y,
      fetchImpl: params.fetchImpl,
      timeoutMs: params.timeoutMs,
    });
    const latencyMs = Date.now() - start;
    return {
      layerId: params.layerId,
      available: res.ok,
      status: res.ok ? 'ready' : 'unavailable',
      httpStatus: res.ok ? 200 : res.status,
      latencyMs,
      providerHost: this.providerHost,
      adapterKind: this.kind,
      error: res.ok ? undefined : res.error,
      checkedAt: new Date().toISOString(),
    };
  }
}

/**
 * Microsoft Planetary Computer titiler-pgstac adapter.
 * Registers STAC searches via POST /mosaic/register, caches the returned
 * searchId, and renders tiles at /mosaic/tiles/{searchId}/WebMercatorQuad/...
 * with `asset_as_band=true` for band expressions.
 */
export class PlanetaryComputerTileAdapter implements StacTileProviderAdapter {
  readonly kind: StacTileAdapterKind = 'planetary-computer-pgstac';
  readonly tileBaseUrl: string;
  readonly stacApiUrl: string;
  readonly providerHost: string;

  private readonly searchIdCache: BoundedTtlCache<string>;
  private readonly inFlightRegistrations = new Map<string, Promise<string>>();

  constructor(options: {
    tileBaseUrl?: string;
    stacApiUrl?: string;
    cacheTtlMs?: number;
  } = {}) {
    this.tileBaseUrl = validateOpenStacTileBaseUrl(
      options.tileBaseUrl ?? DEFAULT_OPEN_STAC_TILE_BASE_URL,
    );
    const hostConfig = resolveOpenStacHostConfig(this.tileBaseUrl);
    if (hostConfig.adapter !== 'planetary-computer-pgstac') {
      throw new GoogleApiValidationError(
        `Host "${hostConfig.host}" is not compatible with PlanetaryComputerTileAdapter.`,
      );
    }
    this.stacApiUrl = validateOpenStacTileBaseUrl(
      options.stacApiUrl ?? hostConfig.stacApiUrl,
    );
    this.providerHost = hostConfig.host;
    this.searchIdCache = new BoundedTtlCache<string>(
      options.cacheTtlMs ?? DEFAULT_MOSAIC_SEARCH_CACHE_TTL_MS,
    );
  }

  clearCaches(): void {
    this.searchIdCache.clear();
    this.inFlightRegistrations.clear();
  }

  private async registerSearch(
    spec: OpenStacTileSpec,
    fetchImpl: typeof fetch,
    deadline: number,
    forceRefresh = false,
  ): Promise<string> {
    const cacheKey = `${this.tileBaseUrl}|${spec.mapId}`;
    if (!forceRefresh) {
      const cached = this.searchIdCache.get(cacheKey);
      if (cached) return cached;
      const inFlight = this.inFlightRegistrations.get(cacheKey);
      if (inFlight) return inFlight;
    } else {
      this.searchIdCache.delete(cacheKey);
    }

    const registrationPromise = (async (): Promise<string> => {
      const registerUrl = `${this.tileBaseUrl}/mosaic/register`;
      const body: Record<string, unknown> = {
        collections: [spec.collection],
        sortby: [{ field: 'properties.datetime', direction: 'desc' }],
      };
      if (spec.datetime) {
        body.datetime = spec.datetime;
      }
      if (spec.cloudCoverMax !== undefined) {
        body.query = { 'eo:cloud_cover': { lt: spec.cloudCoverMax } };
      }

      const registerRes = await fetchImpl(registerUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(remainingTimeoutMs(deadline)),
      });

      if (!registerRes.ok) {
        throw new Error(`Planetary Computer mosaic/register returned HTTP ${registerRes.status}`);
      }

      const data = (await registerRes.json()) as { searchid?: unknown; id?: unknown };
      const rawSearchId = data?.searchid ?? data?.id;
      const searchId = validateOpenStacSearchId(rawSearchId);
      this.searchIdCache.set(cacheKey, searchId);
      return searchId;
    })();

    this.inFlightRegistrations.set(cacheKey, registrationPromise);
    try {
      return await registrationPromise;
    } finally {
      if (this.inFlightRegistrations.get(cacheKey) === registrationPromise) {
        this.inFlightRegistrations.delete(cacheKey);
      }
    }
  }

  async resolveTileUrl(params: {
    mapId: string;
    z: number;
    x: number;
    y: number;
    fetchImpl: typeof fetch;
    timeoutMs: number;
  }): Promise<string> {
    const spec = resolveOpenStacTileSpec(params.mapId);
    const deadline = Date.now() + params.timeoutMs;
    const searchId = await this.registerSearch(spec, params.fetchImpl, deadline);
    return buildPlanetaryComputerMosaicTileUrl({
      mapId: spec.mapId,
      searchId,
      z: params.z,
      x: params.x,
      y: params.y,
      baseUrl: this.tileBaseUrl,
    });
  }

  async fetchTile(params: {
    mapId: string;
    z: number;
    x: number;
    y: number;
    fetchImpl: typeof fetch;
    timeoutMs: number;
  }): Promise<TileFetchResult> {
    const deadline = Date.now() + params.timeoutMs;
    try {
      const spec = resolveOpenStacTileSpec(params.mapId);
      let searchId = await this.registerSearch(spec, params.fetchImpl, deadline, false);
      let tileUrl = buildPlanetaryComputerMosaicTileUrl({
        mapId: spec.mapId,
        searchId,
        z: params.z,
        x: params.x,
        y: params.y,
        baseUrl: this.tileBaseUrl,
      });

      let imgRes = await params.fetchImpl(tileUrl, {
        headers: { Accept: 'image/png' },
        signal: AbortSignal.timeout(remainingTimeoutMs(deadline)),
      });

      // If cached searchId expired (404), re-register once within remaining timeout budget
      if (imgRes.status === 404 && deadline - Date.now() > 500) {
        searchId = await this.registerSearch(spec, params.fetchImpl, deadline, true);
        tileUrl = buildPlanetaryComputerMosaicTileUrl({
          mapId: spec.mapId,
          searchId,
          z: params.z,
          x: params.x,
          y: params.y,
          baseUrl: this.tileBaseUrl,
        });
        imgRes = await params.fetchImpl(tileUrl, {
          headers: { Accept: 'image/png' },
          signal: AbortSignal.timeout(remainingTimeoutMs(deadline)),
        });
      }

      if (!imgRes.ok) {
        const statusCode = imgRes.status === 503 || imgRes.status === 504 ? 503 : 502;
        return {
          ok: false,
          status: statusCode,
          contentType: 'application/json',
          tileUrl,
          error: `Open STAC tile provider returned HTTP ${imgRes.status}`,
          code: statusCode === 503 ? 'UPSTREAM_UNAVAILABLE' : 'UPSTREAM_ERROR',
          adapterKind: this.kind,
          providerHost: this.providerHost,
        };
      }

      const arrayBuffer = await imgRes.arrayBuffer();
      return {
        ok: true,
        status: 200,
        contentType: 'image/png',
        body: Buffer.from(arrayBuffer),
        tileUrl,
        adapterKind: this.kind,
        providerHost: this.providerHost,
      };
    } catch (err: unknown) {
      if (err instanceof GoogleApiValidationError) {
        throw err;
      }
      const timedOut = isTimeoutError(err);
      return {
        ok: false,
        status: timedOut ? 503 : 502,
        contentType: 'application/json',
        error: timedOut
          ? 'Open STAC tile provider timed out'
          : err instanceof Error
            ? err.message
            : 'Open STAC tile provider is unreachable',
        code: timedOut ? 'UPSTREAM_UNREACHABLE' : 'UPSTREAM_ERROR',
        adapterKind: this.kind,
        providerHost: this.providerHost,
      };
    }
  }

  async probeLayer(params: {
    layerId: string;
    fetchImpl: typeof fetch;
    timeoutMs: number;
  }): Promise<LayerProbeResult> {
    const start = Date.now();
    const res = await this.fetchTile({
      mapId: params.layerId,
      z: CAPE_TOWN_PROBE_TILE.z,
      x: CAPE_TOWN_PROBE_TILE.x,
      y: CAPE_TOWN_PROBE_TILE.y,
      fetchImpl: params.fetchImpl,
      timeoutMs: params.timeoutMs,
    });
    const latencyMs = Date.now() - start;
    return {
      layerId: params.layerId,
      available: res.ok,
      status: res.ok ? 'ready' : 'unavailable',
      httpStatus: res.ok ? 200 : res.status,
      latencyMs,
      providerHost: this.providerHost,
      adapterKind: this.kind,
      error: res.ok ? undefined : res.error,
      checkedAt: new Date().toISOString(),
    };
  }
}

/**
 * Coordinates a primary STAC tile adapter with an optional fallback adapter,
 * ensuring failover completes within the bounded total timeout budget.
 */
export class StacTileFailoverCoordinator {
  readonly primary: StacTileProviderAdapter;
  readonly fallback: StacTileProviderAdapter | null;

  constructor(
    primary: StacTileProviderAdapter,
    fallback: StacTileProviderAdapter | null = null,
  ) {
    this.primary = primary;
    this.fallback = fallback;
  }

  clearCaches(): void {
    this.primary.clearCaches();
    this.fallback?.clearCaches();
  }

  async fetchTile(params: {
    mapId: string;
    z: number;
    x: number;
    y: number;
    fetchImpl: typeof fetch;
    timeoutMs: number;
  }): Promise<TileFetchResult> {
    const deadline = Date.now() + params.timeoutMs;
    const primaryTimeout = this.fallback
      ? Math.max(1, Math.floor(params.timeoutMs * 0.6))
      : params.timeoutMs;

    const primaryRes = await this.primary.fetchTile({
      ...params,
      timeoutMs: primaryTimeout,
    });
    if (primaryRes.ok || !this.fallback) {
      return { ...primaryRes, failoverUsed: false };
    }

    const remaining = deadline - Date.now();
    if (remaining <= 100) {
      return { ...primaryRes, failoverUsed: false };
    }

    const fallbackRes = await this.fallback.fetchTile({
      ...params,
      timeoutMs: remaining,
    });
    if (fallbackRes.ok) {
      return { ...fallbackRes, failoverUsed: true };
    }

    // Both failed: return primary error so callers see the primary failure mode
    return { ...primaryRes, failoverUsed: false };
  }

  async probeLayer(params: {
    layerId: string;
    fetchImpl: typeof fetch;
    timeoutMs: number;
  }): Promise<{ probe: LayerProbeResult; failoverUsed: boolean }> {
    const deadline = Date.now() + params.timeoutMs;
    const primaryTimeout = this.fallback
      ? Math.max(1, Math.floor(params.timeoutMs * 0.6))
      : params.timeoutMs;

    const primaryProbe = await this.primary.probeLayer({
      layerId: params.layerId,
      fetchImpl: params.fetchImpl,
      timeoutMs: primaryTimeout,
    });
    if (primaryProbe.available || !this.fallback) {
      return { probe: primaryProbe, failoverUsed: false };
    }

    const remaining = deadline - Date.now();
    if (remaining <= 100) {
      return { probe: primaryProbe, failoverUsed: false };
    }

    const fallbackProbe = await this.fallback.probeLayer({
      layerId: params.layerId,
      fetchImpl: params.fetchImpl,
      timeoutMs: remaining,
    });
    if (fallbackProbe.available) {
      return { probe: fallbackProbe, failoverUsed: true };
    }

    return { probe: primaryProbe, failoverUsed: false };
  }
}

/**
 * Instantiate the appropriate adapter for a validated allowlisted provider URL.
 */
export function createAdapterForUrl(
  rawUrl: string,
  options?: { stacApiUrl?: string },
): StacTileProviderAdapter {
  const validated = validateOpenStacTileBaseUrl(rawUrl);
  const hostConfig = resolveOpenStacHostConfig(validated);

  if (hostConfig.adapter === 'planetary-computer-pgstac') {
    return new PlanetaryComputerTileAdapter({
      tileBaseUrl: validated,
      stacApiUrl: options?.stacApiUrl ?? hostConfig.stacApiUrl,
    });
  }

  // If the caller supplied a STAC catalog URL (e.g. earth-search.aws.element84.com/v1),
  // use it as stacApiUrl and pair it with its default TiTiler renderer.
  const parsedHost = new URL(validated).hostname.toLowerCase();
  if (parsedHost === 'earth-search.aws.element84.com') {
    return new StandardStacCogTileAdapter({
      tileBaseUrl: hostConfig.tileRendererUrl,
      stacApiUrl: validated,
    });
  }

  return new StandardStacCogTileAdapter({
    tileBaseUrl: validated,
    stacApiUrl: options?.stacApiUrl ?? hostConfig.stacApiUrl,
  });
}

/**
 * Build a primary + fallback StacTileFailoverCoordinator from environment
 * configuration. Defaults to Planetary Computer primary with standard
 * TiTiler COG + Element84 Earth Search fallback, or swaps cleanly when
 * OPEN_STAC_TILE_PROVIDER_URL targets a standard TiTiler COG host.
 */
export function createStacTileAdapterChain(
  primaryUrl: string,
  env: NodeJS.ProcessEnv = process.env,
): StacTileFailoverCoordinator {
  const customStacApi = (env.OPEN_STAC_CATALOG_API_URL ?? '').trim() || undefined;
  const primary = createAdapterForUrl(primaryUrl, { stacApiUrl: customStacApi });

  const rawFallback = (env.OPEN_STAC_TILE_FALLBACK_URL ?? '').trim();
  if (
    rawFallback.toLowerCase() === 'disabled' ||
    rawFallback.toLowerCase() === 'none' ||
    rawFallback.toLowerCase() === 'false'
  ) {
    return new StacTileFailoverCoordinator(primary, null);
  }

  let fallback: StacTileProviderAdapter | null = null;
  if (rawFallback.length > 0) {
    fallback = createAdapterForUrl(rawFallback, { stacApiUrl: customStacApi });
  } else if (primary.kind === 'planetary-computer-pgstac') {
    fallback = new StandardStacCogTileAdapter({
      tileBaseUrl: DEFAULT_TITILER_COG_BASE_URL,
      stacApiUrl: customStacApi ?? DEFAULT_STAC_CATALOG_API_URL,
    });
  } else {
    fallback = new PlanetaryComputerTileAdapter({
      tileBaseUrl: DEFAULT_OPEN_STAC_TILE_BASE_URL,
    });
  }

  return new StacTileFailoverCoordinator(primary, fallback);
}
