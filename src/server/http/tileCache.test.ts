/**
 * ============================================================
 * FILE: src/server/http/tileCache.test.ts
 * PURPOSE:
 *   Unit and static contract regression tests for privilege-scoped
 *   vector tile cache key isolation (CWE-524).
 *
 * RESPONSIBILITIES:
 *   - Verify super_admin cache scopes are isolated from non-admin
 *     tenant and public scopes
 *   - Verify tenant IDs are prefixed with `tenant_` so literal IDs
 *     like `super_admin` or `public` cannot collide with reserved buckets
 *   - Verify server.ts and tile services wire privilege-scoped cache
 *     keys and layer invalidation
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildTileCacheScope,
  buildPropertiesTileCacheKey,
} from './tileCache.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const serverSource = fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8');

describe('tileCache privilege-scoped keys and collision resistance', () => {
  it('isolates super_admin from public and tenant-scoped callers', () => {
    assert.equal(buildTileCacheScope(true, null), 'super_admin');
    assert.equal(buildTileCacheScope(true, undefined), 'super_admin');
    assert.equal(buildTileCacheScope(true, 'tenant-alpha'), 'super_admin');

    assert.equal(buildTileCacheScope(false, null), 'public');
    assert.equal(buildTileCacheScope(false, ''), 'public');
    assert.equal(buildTileCacheScope(false, 'tenant-alpha'), 'tenant_tenant-alpha');
  });

  it('prevents literal tenant IDs from colliding with reserved buckets', () => {
    assert.equal(buildTileCacheScope(false, 'super_admin'), 'tenant_super_admin');
    assert.equal(buildTileCacheScope(false, 'public'), 'tenant_public');

    assert.notEqual(
      buildPropertiesTileCacheKey(true, null),
      buildPropertiesTileCacheKey(false, 'super_admin'),
    );
    assert.notEqual(
      buildPropertiesTileCacheKey(false, null),
      buildPropertiesTileCacheKey(false, 'public'),
    );
  });
});

describe('server.ts tile cache wiring contract', () => {
  it('uses privilege-scoped cache keys and consistent TTL eviction on both vector tile routes', () => {
    const propertyTileServiceSource = fs.readFileSync(
      path.join(repoRoot, 'src/server/tiles/propertyTileService.ts'),
      'utf8',
    );
    const propertiesTileFallbackSource = fs.readFileSync(
      path.join(repoRoot, 'src/server/routes/propertiesTileFallbackRoute.ts'),
      'utf8',
    );
    assert.ok(
      serverSource.includes('return propertiesTileFallbackHandler(req, res, next);'),
      'server.ts must delegate properties vector tiles to propertiesTileFallbackHandler',
    );
    assert.ok(
      propertiesTileFallbackSource.includes('const pbfBuffer = await deps.propertyTileService.getTilePbf({'),
      'propertiesTileFallbackRoute.ts must delegate to propertyTileService.getTilePbf when configured',
    );
    assert.ok(
      propertiesTileFallbackSource.includes('const cacheKey = buildPropertiesTileCacheKey(isSuper, callerTenant);'),
      'propertiesTileFallbackRoute.ts must build fallback cache keys via buildPropertiesTileCacheKey(isSuper, callerTenant)',
    );
    assert.ok(
      !propertiesTileFallbackSource.includes("`property_data_tiles_${callerTenant || 'public'}`"),
      'propertiesTileFallbackRoute.ts must not use the legacy unprivileged properties tile cache key',
    );
    assert.ok(
      propertyTileServiceSource.includes('return buildTileCacheScope(isSuper, callerTenant);'),
      'propertyTileService.ts must derive cache scopes via buildTileCacheScope(isSuper, callerTenant)',
    );
    const importedLayerTileServiceSource = fs.readFileSync(
      path.join(repoRoot, 'src/server/tiles/importedLayerTileService.ts'),
      'utf8',
    );
    assert.ok(
      serverSource.includes('const result = await importedLayerTileService.getTilePbf({'),
      'server.ts must delegate layer vector tiles to importedLayerTileService.getTilePbf',
    );
    assert.ok(
      importedLayerTileServiceSource.includes('const tenantScope = buildTileCacheScope(isSuper, callerTenant);'),
      'importedLayerTileService.ts must derive cache scopes via buildTileCacheScope(isSuper, callerTenant)',
    );
    assert.ok(
      !serverSource.includes("`property_data_tiles_${callerTenant || 'public'}`"),
      'server.ts must not use the legacy unprivileged properties tile cache key',
    );
    assert.ok(
      !serverSource.includes("`layer_${layerId}_${callerTenant || 'public'}`"),
      'server.ts must not use the legacy unprivileged layer tile cache key',
    );
    assert.ok(
      serverSource.includes('importedLayerTileService.invalidateLayers(['),
      'provincial cadastre background hydration must invalidate all scoped layer cache keys',
    );
    assert.ok(
      serverSource.includes('invalidateLayerTileCache: (layerIds) => {'),
      'createImportRouter must wire invalidateLayerTileCache into importedLayerTileService',
    );
  });
});
