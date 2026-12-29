/**
 * ============================================================
 * FILE: src/server/http/tileCache.ts
 * PURPOSE:
 *   Privilege- and tenant-scoped cache key construction, consistent
 *   TTL eviction, and scoped layer invalidation for the in-memory
 *   vector tile cache in server.ts.
 *
 * RESPONSIBILITIES:
 *   - Isolate super_admin vector tile cache buckets from non-admin
 *     tenant and public buckets (prevents cross-tenant cache poisoning)
 *   - Prefix non-admin tenant buckets with `tenant_` so no tenant ID
 *     literal (`super_admin`, `public`) can collide with reserved buckets
 *   - Enforce consistent TTL expiration (default 15 minutes) across
 *     both properties and imported layer vector tile routes
 *   - Invalidate all scoped cache entries for refreshed reference layers
 *     such as the Western Cape provincial cadastre
 * ============================================================
 */

export const TILE_CACHE_TTL_MS = 15 * 60 * 1000;

const cacheTimers = new WeakMap<Record<string, unknown>, Map<string, NodeJS.Timeout>>();

function getTimerMap(tileCache: Record<string, unknown>): Map<string, NodeJS.Timeout> {
  let timers = cacheTimers.get(tileCache);
  if (!timers) {
    timers = new Map<string, NodeJS.Timeout>();
    cacheTimers.set(tileCache, timers);
  }
  return timers;
}

/**
 * Compute the privilege- and tenant-isolated cache scope segment.
 *
 * - `super_admin` callers bypass tenant filters, so they share a dedicated
 *   `super_admin` bucket and never populate or read non-admin buckets.
 * - Non-admin callers with a tenant ID receive `tenant_<tenantId>` so no
 *   tenant ID string can collide with `super_admin` or `public`.
 * - Non-admin callers without a tenant ID receive `public`.
 */
export function buildTileCacheScope(
  isSuper: boolean,
  callerTenant: string | null | undefined,
): string {
  if (isSuper) return 'super_admin';
  return callerTenant ? `tenant_${callerTenant}` : 'public';
}

export function buildPropertiesTileCacheKey(
  isSuper: boolean,
  callerTenant: string | null | undefined,
): string {
  return `property_data_tiles_${buildTileCacheScope(isSuper, callerTenant)}`;
}

export function buildLayerTileCacheKey(
  layerId: string,
  isSuper: boolean,
  callerTenant: string | null | undefined,
): string {
  return `layer_${layerId}_${buildTileCacheScope(isSuper, callerTenant)}`;
}

/**
 * Store a tile index in `tileCache` with automatic TTL eviction.
 * Replaces any existing timer for `cacheKey` and unrefs the timer so
 * pending evictions do not keep the Node event loop alive.
 */
export function setTileCacheEntry<T>(
  tileCache: Record<string, T>,
  cacheKey: string,
  tileIndex: T,
  ttlMs: number = TILE_CACHE_TTL_MS,
): NodeJS.Timeout {
  const timers = getTimerMap(tileCache);
  const existing = timers.get(cacheKey);
  if (existing) {
    clearTimeout(existing);
  }

  tileCache[cacheKey] = tileIndex;

  const timer = setTimeout(() => {
    delete tileCache[cacheKey];
    if (timers.get(cacheKey) === timer) {
      timers.delete(cacheKey);
    }
  }, ttlMs);

  timer.unref?.();
  timers.set(cacheKey, timer);
  return timer;
}

function isScopedKeyForLayer(cacheKey: string, layerId: string): boolean {
  if (cacheKey === layerId) return true;
  const prefix = `layer_${layerId}_`;
  if (!cacheKey.startsWith(prefix)) return false;
  const scope = cacheKey.slice(prefix.length);
  return scope === 'super_admin' || scope === 'public' || scope.startsWith('tenant_');
}

/**
 * Invalidate all cached tile entries for the given layer IDs across every
 * privilege/tenant scope and clear their pending expiration timers.
 */
export function invalidateLayerTileCache(
  tileCache: Record<string, unknown>,
  layerIds: readonly string[],
): number {
  const timers = cacheTimers.get(tileCache);
  let removed = 0;

  for (const key of Object.keys(tileCache)) {
    if (layerIds.some((layerId) => isScopedKeyForLayer(key, layerId))) {
      delete tileCache[key];
      const timer = timers?.get(key);
      if (timer) {
        clearTimeout(timer);
        timers?.delete(key);
      }
      removed += 1;
    }
  }

  return removed;
}

/**
 * Invalidate cached properties vector tile entries and clear their pending
 * expiration timers. When `tenantId` is provided, evicts that tenant's bucket
 * plus the `super_admin` bucket (which aggregates all tenants) without
 * disturbing other tenants' cached entries. When omitted, evicts all
 * `property_data_tiles_*` entries.
 */
export function invalidatePropertiesTileCache(
  tileCache: Record<string, unknown>,
  tenantId?: string | null,
): number {
  const timers = cacheTimers.get(tileCache);
  const targetKeys =
    typeof tenantId === 'string' && tenantId.trim().length > 0
      ? new Set<string>([
          buildPropertiesTileCacheKey(false, tenantId.trim()),
          buildPropertiesTileCacheKey(true, null),
        ])
      : null;

  let removed = 0;
  for (const key of Object.keys(tileCache)) {
    const matches = targetKeys
      ? targetKeys.has(key)
      : key.startsWith('property_data_tiles_');
    if (matches) {
      delete tileCache[key];
      const timer = timers?.get(key);
      if (timer) {
        clearTimeout(timer);
        timers?.delete(key);
      }
      removed += 1;
    }
  }

  return removed;
}

