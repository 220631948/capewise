/**
 * ============================================================
 * FILE: src/server/stacTileAdapter.ts
 * PURPOSE:
 *   Stateless STAC item-search and COG tile provider adapter that decouples
 *   STAC catalog spatial search from TiTiler item-tile rendering. Enables
 *   portable operation across Microsoft Planetary Computer and allowlisted
 *   standard TiTiler renderers without stateful pgSTAC mosaic registration.
 *
 * RESPONSIBILITIES:
 *   - Define the StacTileProviderAdapter interface separating item discovery,
 *     item-tile URL generation, and upstream health probing
 *   - Convert WebMercator (z, x, y) tile coordinates to EPSG:4326 bounding boxes
 *   - Query STAC API /search for the best low-cloud item covering a tile cell
 *     and cache the resolved item ID, item URL, and asset URLs per coarse cell
 *   - Enforce redirect: 'manual' and OPEN_STAC_TILE_HOST_ALLOWLIST on both
 *     STAC search and tile renderer endpoints
 *   - Provide cached end-to-end health probes verifying both STAC search
 *     reachability and tile renderer image output
 *
 * ARCHITECTURE ROLE:
 *   Server-side adapter consumed by src/server/routes/earthEngineRoutes.ts.
 *   Framework-free; delegates URL validation and construction to
 *   src/server/googleApiUrl.ts.
 *
 * KEY ELEMENTS:
 *   - StacTileProviderAdapter, ResolvedStacItem, StacHealthProbeResult
 *   - StacUpstreamError
 *   - tileCoordsToBbox, tileToCoarseCellKey
 *   - StatelessStacTileAdapter
 *
 * DEPENDENCIES:
 *   - ./googleApiUrl.ts
 *   - global fetch (or injected fetchImpl for offline unit tests)
 *
 * DATA FLOW:
 *   Input:  OpenStacTileSpec + WebMercator (z, x, y) tile coordinates
 *   Output: ResolvedStacItem (itemId, itemUrl, assetUrls), verified item-tile
 *           URLs, and cached StacHealthProbeResult
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to replace broken stateful TiTiler-pgSTAC mosaic
 *     paths with stateless STAC item resolution and portable TiTiler routing.
 *
 * AI AGENT NOTES:
 *   - Never follow 3xx redirects on outbound STAC search or health probe calls.
 *   - Always validate both STAC search and tile renderer hosts against
 *     OPEN_STAC_TILE_HOST_ALLOWLIST via googleApiUrl.ts builders.
 *   - Keep cache sizes bounded to prevent unbounded memory growth.
 * ============================================================
 */

import {
  DEFAULT_OPEN_STAC_API_BASE_URL,
  DEFAULT_OPEN_STAC_TILE_BASE_URL,
  buildOpenStacSearchUrl,
  buildOpenStacTileUrl,
  resolveOpenStacTileSpec,
  validateOpenStacItemUrl,
  validateOpenStacTileBaseUrl,
  validateStacItemId,
  type OpenStacTileSpec,
} from './googleApiUrl.ts';

export const DEFAULT_STAC_SEARCH_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_STAC_HEALTH_CACHE_TTL_MS = 60 * 1000; // 60 seconds
export const DEFAULT_STAC_SEARCH_CACHE_MAX_ENTRIES = 500;
export const DEFAULT_STAC_SEARCH_COARSE_MAX_ZOOM = 10;
export const DEFAULT_STAC_LOW_CLOUD_THRESHOLD = 20;

/** Reference Cape Town tile used for health probes (EPSG:4326 ~[18.37, -33.94, 18.46, -33.87]). */
export const HEALTH_PROBE_TILE = {
  z: 12,
  x: 2257,
  y: 2458,
  mapId: 'srtm-elevation',
} as const;

export interface ResolvedStacItem {
  itemId: string;
  collection: string;
  itemUrl: string;
  assetUrls: Record<string, string>;
  cloudCover: number | null;
}

export interface StacHealthProbeResult {
  healthy: boolean;
  stacReachable: boolean;
  tileRendererReachable: boolean;
  message: string;
  checkedAt: string;
}

export class StacUpstreamError extends Error {
  readonly statusCode: 502 | 503;
  readonly code: string;

  constructor(message: string, statusCode: 502 | 503 = 502, code = 'UPSTREAM_ERROR') {
    super(message);
    this.name = 'StacUpstreamError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface StacTileProviderAdapter {
  readonly stacApiBaseUrl: string;
  readonly tileBaseUrl: string;
  searchItem(params: {
    spec: OpenStacTileSpec;
    z: number;
    x: number;
    y: number;
    signal?: AbortSignal;
  }): Promise<ResolvedStacItem | null>;
  buildTileUrl(params: {
    spec: OpenStacTileSpec;
    item: ResolvedStacItem;
    z: number;
    x: number;
    y: number;
  }): string;
  checkHealth(params?: { signal?: AbortSignal }): Promise<StacHealthProbeResult>;
  clearCaches(): void;
}

export interface StatelessStacTileAdapterOptions {
  stacApiBaseUrl?: string;
  tileBaseUrl?: string;
  fetchImpl?: typeof fetch;
  searchCacheTtlMs?: number;
  healthCacheTtlMs?: number;
  maxCacheEntries?: number;
  coarseMaxZoom?: number;
  now?: () => number;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface RawStacLink {
  rel?: unknown;
  href?: unknown;
}

interface RawStacAsset {
  href?: unknown;
}

interface RawStacFeature {
  id?: unknown;
  collection?: unknown;
  properties?: Record<string, unknown>;
  links?: RawStacLink[];
  assets?: Record<string, RawStacAsset>;
}

/**
 * Convert WebMercator (z, x, y) tile coordinates to an EPSG:4326 bounding box
 * `[west, south, east, north]`. Indices are clamped to `[0, 2^z - 1]` so
 * out-of-range test coordinates remain within valid WGS84 bounds.
 */
export function tileCoordsToBbox(
  z: number,
  x: number,
  y: number,
): [number, number, number, number] {
  const n = 2 ** z;
  const clampedX = Math.min(Math.max(x, 0), n - 1);
  const clampedY = Math.min(Math.max(y, 0), n - 1);

  const west = (clampedX / n) * 360 - 180;
  const east = ((clampedX + 1) / n) * 360 - 180;
  const northRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * clampedY) / n)));
  const southRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * (clampedY + 1)) / n)));
  const north = (northRad * 180) / Math.PI;
  const south = (southRad * 180) / Math.PI;

  return [west, south, east, north];
}

/**
 * Compute a coarse spatial cell cache key so neighbouring high-zoom tiles
 * reuse a single STAC item lookup without issuing per-tile catalog searches.
 */
export function tileToCoarseCellKey(
  mapId: string,
  z: number,
  x: number,
  y: number,
  stacApiBaseUrl: string,
  coarseMaxZoom = DEFAULT_STAC_SEARCH_COARSE_MAX_ZOOM,
): string {
  const cellZ = Math.min(z, coarseMaxZoom);
  const shift = z - cellZ;
  const cellX = shift > 0 ? Math.floor(x / 2 ** shift) : x;
  const cellY = shift > 0 ? Math.floor(y / 2 ** shift) : y;
  return `${stacApiBaseUrl}|${mapId}|${cellZ}/${cellX}/${cellY}`;
}

function extractCloudCover(feature: RawStacFeature): number | null {
  const raw = feature.properties?.['eo:cloud_cover'];
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw;
  }
  return null;
}

function extractFeatureItemUrl(
  feature: RawStacFeature,
  collection: string,
  itemId: string,
  stacApiBaseUrl: string,
): string {
  if (Array.isArray(feature.links)) {
    const selfLink = feature.links.find(
      (link) => link && link.rel === 'self' && typeof link.href === 'string',
    );
    if (selfLink && typeof selfLink.href === 'string') {
      try {
        return validateOpenStacItemUrl(selfLink.href);
      } catch {
        // Fall back to canonical item URL on the validated STAC API host
      }
    }
  }

  const basePath = stacApiBaseUrl.replace(/\/+$/, '');
  return validateOpenStacItemUrl(
    `${basePath}/collections/${encodeURIComponent(collection)}/items/${encodeURIComponent(itemId)}`,
  );
}

function extractAssetUrls(feature: RawStacFeature): Record<string, string> {
  const result: Record<string, string> = {};
  if (!feature.assets || typeof feature.assets !== 'object') {
    return result;
  }
  for (const [key, asset] of Object.entries(feature.assets)) {
    if (asset && typeof asset.href === 'string' && asset.href.startsWith('https://')) {
      result[key] = asset.href;
    }
  }
  return result;
}

export class StatelessStacTileAdapter implements StacTileProviderAdapter {
  readonly stacApiBaseUrl: string;
  readonly tileBaseUrl: string;

  private readonly fetchImpl?: typeof fetch;
  private readonly searchCacheTtlMs: number;
  private readonly healthCacheTtlMs: number;
  private readonly maxCacheEntries: number;
  private readonly coarseMaxZoom: number;
  private readonly now: () => number;

  private readonly searchCache = new Map<string, CacheEntry<ResolvedStacItem>>();
  private healthCache: CacheEntry<StacHealthProbeResult> | null = null;

  constructor(options: StatelessStacTileAdapterOptions = {}) {
    this.stacApiBaseUrl = validateOpenStacTileBaseUrl(
      options.stacApiBaseUrl ?? DEFAULT_OPEN_STAC_API_BASE_URL,
    );
    this.tileBaseUrl = validateOpenStacTileBaseUrl(
      options.tileBaseUrl ?? DEFAULT_OPEN_STAC_TILE_BASE_URL,
    );
    this.fetchImpl = options.fetchImpl;
    this.searchCacheTtlMs = options.searchCacheTtlMs ?? DEFAULT_STAC_SEARCH_CACHE_TTL_MS;
    this.healthCacheTtlMs = options.healthCacheTtlMs ?? DEFAULT_STAC_HEALTH_CACHE_TTL_MS;
    this.maxCacheEntries = options.maxCacheEntries ?? DEFAULT_STAC_SEARCH_CACHE_MAX_ENTRIES;
    this.coarseMaxZoom = options.coarseMaxZoom ?? DEFAULT_STAC_SEARCH_COARSE_MAX_ZOOM;
    this.now = options.now ?? (() => Date.now());
  }

  private getFetch(): typeof fetch {
    return this.fetchImpl ?? globalThis.fetch;
  }

  clearCaches(): void {
    this.searchCache.clear();
    this.healthCache = null;
  }

  private async executeStacSearch(
    body: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<RawStacFeature[]> {
    const searchUrl = buildOpenStacSearchUrl(this.stacApiBaseUrl);
    const res = await this.getFetch()(searchUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/geo+json, application/json',
      },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal,
    });

    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel?.().catch(() => {});
      throw new StacUpstreamError(
        'Open STAC catalog search attempted a redirect, which is not permitted',
        502,
        'UPSTREAM_REDIRECT_BLOCKED',
      );
    }

    if (!res.ok) {
      await res.body?.cancel?.().catch(() => {});
      const statusCode: 502 | 503 = res.status === 503 || res.status === 504 ? 503 : 502;
      throw new StacUpstreamError(
        `Open STAC catalog search returned HTTP ${res.status}`,
        statusCode,
        statusCode === 503 ? 'UPSTREAM_UNAVAILABLE' : 'UPSTREAM_ERROR',
      );
    }

    const data = (await res.json()) as { features?: unknown };
    return Array.isArray(data?.features) ? (data.features as RawStacFeature[]) : [];
  }

  async searchItem(params: {
    spec: OpenStacTileSpec;
    z: number;
    x: number;
    y: number;
    signal?: AbortSignal;
  }): Promise<ResolvedStacItem | null> {
    const { spec, z, x, y, signal } = params;
    const cacheKey = tileToCoarseCellKey(
      spec.mapId,
      z,
      x,
      y,
      this.stacApiBaseUrl,
      this.coarseMaxZoom,
    );
    const nowMs = this.now();
    const cached = this.searchCache.get(cacheKey);
    if (cached && cached.expiresAt > nowMs) {
      return cached.value;
    }

    const bbox = tileCoordsToBbox(z, x, y);
    const baseBody: Record<string, unknown> = {
      collections: [spec.collection],
      bbox,
      limit: 10,
    };
    if (spec.datetime) {
      baseBody.datetime = spec.datetime;
    }

    let features: RawStacFeature[];
    if (spec.sortByCloudCover) {
      features = await this.executeStacSearch(
        {
          ...baseBody,
          query: {
            'eo:cloud_cover': { lt: DEFAULT_STAC_LOW_CLOUD_THRESHOLD },
          },
        },
        signal,
      );
      if (features.length === 0) {
        features = await this.executeStacSearch(baseBody, signal);
      }
    } else {
      features = await this.executeStacSearch(baseBody, signal);
    }

    if (features.length === 0) {
      return null;
    }

    const candidates = [...features];
    if (spec.sortByCloudCover) {
      candidates.sort((a, b) => {
        const cloudA = extractCloudCover(a) ?? Number.POSITIVE_INFINITY;
        const cloudB = extractCloudCover(b) ?? Number.POSITIVE_INFINITY;
        return cloudA - cloudB;
      });
    }

    for (const feature of candidates) {
      try {
        const itemId = validateStacItemId(feature.id);
        const collection =
          typeof feature.collection === 'string' && feature.collection.length > 0
            ? feature.collection
            : spec.collection;
        const itemUrl = extractFeatureItemUrl(
          feature,
          collection,
          itemId,
          this.stacApiBaseUrl,
        );
        const resolved: ResolvedStacItem = {
          itemId,
          collection,
          itemUrl,
          assetUrls: extractAssetUrls(feature),
          cloudCover: extractCloudCover(feature),
        };

        if (this.searchCache.size >= this.maxCacheEntries) {
          const oldestKey = this.searchCache.keys().next().value;
          if (oldestKey !== undefined) {
            this.searchCache.delete(oldestKey);
          }
        }
        this.searchCache.set(cacheKey, {
          value: resolved,
          expiresAt: nowMs + this.searchCacheTtlMs,
        });
        return resolved;
      } catch {
        // Skip malformed feature and inspect next candidate
      }
    }

    return null;
  }

  buildTileUrl(params: {
    spec: OpenStacTileSpec;
    item: ResolvedStacItem;
    z: number;
    x: number;
    y: number;
  }): string {
    return buildOpenStacTileUrl({
      mapId: params.spec.mapId,
      z: params.z,
      x: params.x,
      y: params.y,
      baseUrl: this.tileBaseUrl,
      itemId: params.item.itemId,
      itemUrl: params.item.itemUrl,
    });
  }

  async checkHealth(params?: { signal?: AbortSignal }): Promise<StacHealthProbeResult> {
    const nowMs = this.now();
    if (this.healthCache && this.healthCache.expiresAt > nowMs) {
      return this.healthCache.value;
    }

    const checkedAt = new Date(nowMs).toISOString();
    const spec = resolveOpenStacTileSpec(HEALTH_PROBE_TILE.mapId);
    let stacReachable = false;
    let tileRendererReachable = false;
    let message = '';

    try {
      const features = await this.executeStacSearch(
        {
          collections: [spec.collection],
          bbox: tileCoordsToBbox(
            HEALTH_PROBE_TILE.z,
            HEALTH_PROBE_TILE.x,
            HEALTH_PROBE_TILE.y,
          ),
          limit: 1,
        },
        params?.signal,
      );

      let probeItem: ResolvedStacItem | null = null;
      for (const feature of features) {
        try {
          const itemId = validateStacItemId(feature.id);
          const itemUrl = extractFeatureItemUrl(
            feature,
            spec.collection,
            itemId,
            this.stacApiBaseUrl,
          );
          probeItem = {
            itemId,
            collection: spec.collection,
            itemUrl,
            assetUrls: extractAssetUrls(feature),
            cloudCover: extractCloudCover(feature),
          };
          break;
        } catch {
          // Try next feature
        }
      }

      if (!probeItem) {
        message = 'Open STAC catalog search returned no valid items during health probe.';
      } else {
        stacReachable = true;
        const tileUrl = this.buildTileUrl({
          spec,
          item: probeItem,
          z: HEALTH_PROBE_TILE.z,
          x: HEALTH_PROBE_TILE.x,
          y: HEALTH_PROBE_TILE.y,
        });

        const tileRes = await this.getFetch()(tileUrl, {
          headers: { Accept: 'image/png' },
          redirect: 'manual',
          signal: params?.signal,
        });

        const contentType = (tileRes.headers?.get?.('content-type') ?? '').trim().toLowerCase();
        await tileRes.body?.cancel?.().catch(() => {});

        if (tileRes.status >= 300 && tileRes.status < 400) {
          message = 'Open STAC tile renderer attempted an unexpected redirect during health probe.';
        } else if (!tileRes.ok) {
          message = `Open STAC tile renderer returned HTTP ${tileRes.status} during health probe.`;
        } else if (!contentType.startsWith('image/')) {
          message = 'Open STAC tile renderer returned a non-image content type during health probe.';
        } else {
          tileRendererReachable = true;
          message = 'Open STAC catalog search and tile renderer health checks passed.';
        }
      }
    } catch (err: unknown) {
      if (!stacReachable) {
        message =
          err instanceof StacUpstreamError
            ? err.message
            : 'Open STAC catalog search is unreachable during health probe.';
      } else {
        message = 'Open STAC tile renderer is unreachable during health probe.';
      }
    }

    const result: StacHealthProbeResult = {
      healthy: stacReachable && tileRendererReachable,
      stacReachable,
      tileRendererReachable,
      message,
      checkedAt,
    };

    this.healthCache = {
      value: result,
      expiresAt: nowMs + this.healthCacheTtlMs,
    };

    return result;
  }
}
