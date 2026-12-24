/**
 * ============================================================
 * FILE: src/server/tiles/layerTileCache.ts
 * PURPOSE:
 *   Tenant- and privilege-scoped cache keying, bounded LRU + TTL cache
 *   construction, and prefix-based layer invalidation for imported layer
 *   vector tiles (`GET /api/tiles/:layerId/:z/:x/:y.pbf`).
 *
 * RESPONSIBILITIES:
 *   - Isolate `super_admin`, tenant-scoped, and unauthenticated/null-tenant
 *     cache scopes so privileged requests never warm shared tenant keys
 *   - Prefix tenant scopes (`tenant:<id>`) so tenant IDs cannot collide with
 *     reserved scopes (`super_admin`, `public`)
 *   - Construct a bounded LRU + timestamped TTL cache reusing
 *     `BoundedTtlLruCache` from `./propertyTileService.ts`
 *   - Evict all scoped cache entries for refreshed fallback layer IDs
 *
 * ARCHITECTURE ROLE:
 *   Imported by `server.ts` to back the `GET /api/tiles/:layerId/:z/:x/:y.pbf`
 *   vector tile cache and provincial cadastre refresh invalidation.
 *
 * KEY ELEMENTS:
 *   - resolveLayerTileTenantScope
 *   - buildLayerTileCacheKey
 *   - createLayerTileCache
 *   - invalidateLayerTileCacheEntries
 *   - PROVINCIAL_CADASTRE_LAYER_IDS
 *
 * DEPENDENCIES:
 *   - ./propertyTileService.ts (BoundedTtlLruCache, DEFAULT_TILE_TTL_MS)
 *
 * DATA FLOW:
 *   Input: layerId, callerTenant, isSuper, cache instance
 *   Output: scoped cache key string, bounded cache instance, or evicted count
 *
 * CHANGE NOTES:
 *   - Uses `:` delimiters (`layer:${layerId}:${tenantScope}`) so prefix
 *     invalidation for cadastre fallback IDs cannot accidentally evict
 *     unrelated layers sharing a substring prefix.
 *
 * AI AGENT NOTES:
 *   - Never remove the `isSuper` branch or `tenant:` prefix; doing so
 *     reintroduces cross-tenant vector tile cache leakage (CWE-524).
 * ============================================================
 */

import type vtpbf from 'vt-pbf';
import { BoundedTtlLruCache, DEFAULT_TILE_TTL_MS } from './propertyTileService.ts';

export const DEFAULT_LAYER_TILE_CACHE_MAX_ENTRIES = 128;
export const DEFAULT_LAYER_TILE_CACHE_TTL_MS = DEFAULT_TILE_TTL_MS;

export const PROVINCIAL_CADASTRE_LAYER_IDS = [
  'wcg-provincial-cadastre',
  'provincial_cadastre',
  'wcg_cadastre',
] as const;

export interface LayerTileIndexLike {
  getTile(
    z: number,
    x: number,
    y: number,
  ): Parameters<typeof vtpbf.fromGeojsonVt>[0][string] | null | undefined;
}

export interface LayerTileCacheOptions {
  maxEntries?: number;
  ttlMs?: number;
  now?: () => number;
}

/**
 * Resolves the caller's cache isolation scope.
 * `super_admin` is isolated from all tenant/public scopes, and tenant IDs are
 * prefixed with `tenant:` so no tenant ID can collide with reserved scopes.
 */
export function resolveLayerTileTenantScope(
  callerTenant: string | null | undefined,
  isSuper: boolean,
): string {
  if (isSuper) return 'super_admin';
  if (callerTenant) return `tenant:${callerTenant}`;
  return 'public';
}

/**
 * Builds a tenant- and privilege-scoped cache key for an imported layer tile index.
 */
export function buildLayerTileCacheKey(
  layerId: string,
  callerTenant: string | null | undefined,
  isSuper: boolean,
): string {
  const tenantScope = resolveLayerTileTenantScope(callerTenant, isSuper);
  return `layer:${layerId}:${tenantScope}`;
}

/**
 * Creates a bounded LRU + timestamped TTL cache for imported layer tile indexes.
 */
export function createLayerTileCache<T = LayerTileIndexLike>(
  options: LayerTileCacheOptions = {},
): BoundedTtlLruCache<string, T> {
  return new BoundedTtlLruCache<string, T>(
    options.maxEntries ?? DEFAULT_LAYER_TILE_CACHE_MAX_ENTRIES,
    options.ttlMs ?? DEFAULT_LAYER_TILE_CACHE_TTL_MS,
    options.now,
  );
}

/**
 * Evicts all scoped cache entries belonging to any of the provided layer IDs.
 */
export function invalidateLayerTileCacheEntries<T>(
  cache: BoundedTtlLruCache<string, T>,
  layerIds: readonly string[],
): number {
  const prefixes = layerIds.map((layerId) => `layer:${layerId}:`);
  return cache.deleteWhere((key) => prefixes.some((prefix) => key.startsWith(prefix)));
}
