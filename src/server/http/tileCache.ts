/**
 * ============================================================
 * FILE: src/server/http/tileCache.ts
 * PURPOSE:
 *   Privilege- and tenant-scoped cache key construction for
 *   vector tile caches used by tile services and fallback routes.
 *
 * RESPONSIBILITIES:
 *   - Isolate super_admin vector tile cache buckets from non-admin
 *     tenant and public buckets (prevents cross-tenant cache poisoning)
 *   - Prefix non-admin tenant buckets with `tenant_` so no tenant ID
 *     literal (`super_admin`, `public`) can collide with reserved buckets
 * ============================================================
 */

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
