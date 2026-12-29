/**
 * ============================================================
 * FILE: src/server/http/tileCache.ts
 * PURPOSE:
 *   Privilege- and tenant-scoped cache key construction, consistent
 *   TTL eviction, and scoped layer invalidation for the in-memory
 *   vector tile cache in server.ts.
 *
 * RESPONSIBILITIES:
 *   - Validate single-segment layer IDs before Firestore document lookups
 *     or tile cache key construction
 *   - Enforce fail-closed tenant/owner authorization on imported_geojson layers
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

export const LAYER_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Validates that a layerId is a strict single-segment identifier suitable for
 * Firestore `imported_geojson/{layerId}` lookups and tile cache keys.
 * Rejects path separators (`/`), dots (`.`), whitespace, empty/oversized
 * strings, and non-string values.
 */
export function isValidLayerId(layerId: unknown): layerId is string {
  return typeof layerId === 'string' && LAYER_ID_PATTERN.test(layerId);
}

export interface ImportedLayerCaller {
  isSuperAdmin: boolean;
  tenantId: string | null;
  uid: string | null;
}

/**
 * Fail-closed authorization check for an `imported_geojson` layer document.
 *
 * - `super_admin` callers are always authorized.
 * - If the document carries a non-empty `tenantId`, the caller's `tenantId`
 *   must strictly match it.
 * - If the document's `tenantId` is absent, `null`, empty, or non-string,
 *   access is denied unless the document carries a non-empty `ownerId` that
 *   strictly matches the caller's `uid` (supporting legacy solo-user layers).
 */
export function isAuthorizedForImportedLayer(
  layerData: Record<string, unknown> | null | undefined,
  caller: ImportedLayerCaller,
): boolean {
  if (caller.isSuperAdmin) return true;

  const docTenantId =
    typeof layerData?.tenantId === 'string' && layerData.tenantId.trim().length > 0
      ? layerData.tenantId
      : null;

  if (docTenantId !== null) {
    return typeof caller.tenantId === 'string' && caller.tenantId.length > 0 && docTenantId === caller.tenantId;
  }

  const docOwnerId =
    typeof layerData?.ownerId === 'string' && layerData.ownerId.trim().length > 0
      ? layerData.ownerId
      : null;

  return docOwnerId !== null && typeof caller.uid === 'string' && caller.uid.length > 0 && docOwnerId === caller.uid;
}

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
