/**
 * ============================================================
 * FILE: src/server/http/tileCache.test.ts
 * PURPOSE:
 *   Unit, HTTP integration, and static contract regression tests for
 *   privilege-scoped vector tile cache isolation (CWE-524).
 *
 * RESPONSIBILITIES:
 *   - Verify super_admin cache buckets are isolated from non-admin
 *     tenant and public buckets across both tile endpoints
 *   - Verify tenant IDs are prefixed with `tenant_` so literal IDs
 *     like `super_admin` or `public` cannot collide with reserved buckets
 *   - Verify consistent TTL eviction and scoped provincial cadastre
 *     invalidation
 *   - Reproduce and verify fixes for both cross-tenant cache poisoning
 *     scenarios (properties tiles and imported layer tiles)
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import {
  TILE_CACHE_TTL_MS,
  buildTileCacheScope,
  buildPropertiesTileCacheKey,
  buildLayerTileCacheKey,
  setTileCacheEntry,
  invalidateLayerTileCache,
  invalidateTenantTileCache,
} from './tileCache.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const serverSource = fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8');

function httpGet(
  port: number,
  reqPath: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: Buffer; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path: reqPath, method: 'GET', headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks),
            headers: res.headers,
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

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
    assert.notEqual(
      buildLayerTileCacheKey('layer-1', true, null),
      buildLayerTileCacheKey('layer-1', false, 'super_admin'),
    );
    assert.notEqual(
      buildLayerTileCacheKey('layer-1', false, null),
      buildLayerTileCacheKey('layer-1', false, 'public'),
    );
  });

  it('evicts cached entries after TTL and supersedes replaced timers', async () => {
    const cache: Record<string, string> = {};
    setTileCacheEntry(cache, 'k1', 'v1', 35);
    assert.equal(cache.k1, 'v1');

    // Overwrite with a longer TTL before the first timer fires; v2 must survive past 45ms
    setTileCacheEntry(cache, 'k1', 'v2', 90);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(cache.k1, 'v2');

    await new Promise((r) => setTimeout(r, 60));
    assert.equal(cache.k1, undefined);
  });

  it('invalidates all privilege/tenant scopes for provincial cadastre layers only', () => {
    const cache: Record<string, string> = {};
    const kSuper = buildLayerTileCacheKey('wcg-provincial-cadastre', true, null);
    const kPublic = buildLayerTileCacheKey('wcg-provincial-cadastre', false, null);
    const kTenant = buildLayerTileCacheKey('provincial_cadastre', false, 'tenant-alpha');
    const kOther = buildLayerTileCacheKey('tenant-beta-private-layer', false, 'tenant-beta');
    const kProps = buildPropertiesTileCacheKey(false, 'tenant-alpha');

    setTileCacheEntry(cache, kSuper, 'idx-super', TILE_CACHE_TTL_MS);
    setTileCacheEntry(cache, kPublic, 'idx-public', TILE_CACHE_TTL_MS);
    setTileCacheEntry(cache, kTenant, 'idx-tenant', TILE_CACHE_TTL_MS);
    setTileCacheEntry(cache, kOther, 'idx-other', TILE_CACHE_TTL_MS);
    setTileCacheEntry(cache, kProps, 'idx-props', TILE_CACHE_TTL_MS);

    const removed = invalidateLayerTileCache(cache, [
      'wcg-provincial-cadastre',
      'provincial_cadastre',
      'wcg_cadastre',
    ]);

    assert.equal(removed, 3);
    assert.equal(cache[kSuper], undefined);
    assert.equal(cache[kPublic], undefined);
    assert.equal(cache[kTenant], undefined);
    assert.equal(cache[kOther], 'idx-other');
    assert.equal(cache[kProps], 'idx-props');
  });
});

describe('cross-tenant vector tile cache isolation (HTTP regression)', () => {
  let server: http.Server | null = null;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  async function startTileTestServer() {
    type AuthenticatedTileRequest = express.Request & {
      auth?: {
        identity: {
          role: string;
          tenantId: string | null;
          isSuperAdmin: boolean;
        };
      };
    };
    const app = express();
    const tileCache: Record<string, InstanceType<typeof geojsonvt>> = {};

    const propertyDocs = [
      {
        id: 'prop-beta',
        tenantId: 'tenant-beta',
        erfNumber: 'CANARY-ERF-TENANT-BETA',
        location: { lat: -33.9249, lng: 18.4241 },
      },
      {
        id: 'prop-public',
        tenantId: '',
        erfNumber: 'PUBLIC-ERF-001',
        location: { lat: -33.925, lng: 18.425 },
      },
    ];

    const importedLayers: Record<string, { tenantId: string; geojson: GeoJSON.FeatureCollection }> = {
      'tenant-beta-private-layer': {
        tenantId: 'tenant-beta',
        geojson: {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
              properties: { label: 'CANARY-LAYER-TENANT-BETA' },
            },
          ],
        },
      },
    };

    const publicFallbackGeoJson: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
          properties: { label: 'PUBLIC-CADASTRE-FALLBACK' },
        },
      ],
    };

    // Stub auth middleware mirroring verified custom claims on req.auth.identity
    app.use((req, _res, next) => {
      const role = String(req.headers['x-test-role'] || 'viewer');
      const tenantHeader = req.headers['x-test-tenant'];
      const tenantId = typeof tenantHeader === 'string' && tenantHeader.length > 0 ? tenantHeader : null;
      (req as AuthenticatedTileRequest).auth = {
        identity: {
          role,
          tenantId,
          isSuperAdmin: role === 'super_admin',
        },
      };
      next();
    });

    // Mirrors server.ts GET /api/tiles/properties/:z/:x/:y.pbf
    app.get('/api/tiles/properties/:z/:x/:y.pbf', (req, res) => {
      const { z, x, y } = req.params;
      const { identity } = (req as AuthenticatedTileRequest).auth!;
      const callerTenant = identity.tenantId || null;
      const isSuper = identity.isSuperAdmin;

      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('Content-Type', 'application/x-protobuf');

      const allowedTenant = (docTenantId: string | undefined | null): boolean => {
        if (isSuper) return true;
        if (!docTenantId) return true;
        return docTenantId === callerTenant;
      };

      const cacheKey = buildPropertiesTileCacheKey(isSuper, callerTenant);
      let tileIndex = tileCache[cacheKey];
      if (!tileIndex) {
        const features: GeoJSON.Feature[] = propertyDocs
          .filter((doc) => allowedTenant(doc.tenantId))
          .map((doc) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [doc.location.lng, doc.location.lat] },
            properties: {
              id: doc.id,
              erfNumber: doc.erfNumber,
              tenantId: doc.tenantId || '',
            },
          }));
        tileIndex = new geojsonvt({ type: 'FeatureCollection', features }, { maxZoom: 20, indexMaxZoom: 5 });
        setTileCacheEntry(tileCache, cacheKey, tileIndex);
      }

      const tile = tileIndex.getTile(Number(z), Number(x), Number(y));
      if (!tile) return res.status(204).end();
      const pbfBuffer = Buffer.from(vtpbf.fromGeojsonVt({ properties: tile }));
      return res.send(pbfBuffer);
    });

    // Mirrors server.ts GET /api/tiles/:layerId/:z/:x/:y.pbf
    app.get('/api/tiles/:layerId/:z/:x/:y.pbf', (req, res) => {
      const { layerId, z, x, y } = req.params as Record<string, string>;
      const { identity } = (req as AuthenticatedTileRequest).auth!;
      const callerTenant = identity.tenantId || null;
      const isSuper = identity.isSuperAdmin;

      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('Content-Type', 'application/x-protobuf');

      const cacheKey = buildLayerTileCacheKey(layerId, isSuper, callerTenant);
      let tileIndex = tileCache[cacheKey];
      if (!tileIndex) {
        let geojson: GeoJSON.FeatureCollection | null = null;
        const imported = importedLayers[layerId];
        if (imported) {
          if (!isSuper && imported.tenantId && imported.tenantId !== callerTenant) {
            return res.status(403).json({
              error: 'Forbidden: Tenant mismatch for imported layer',
              code: 'TENANT_MISMATCH',
            });
          }
          geojson = imported.geojson;
        }
        if (!geojson && (layerId === 'wcg-provincial-cadastre' || layerId === 'cct-udz-boundary')) {
          geojson = publicFallbackGeoJson;
        }
        if (!geojson) return res.status(204).end();
        tileIndex = new geojsonvt(geojson, { maxZoom: 20, indexMaxZoom: 7 });
        setTileCacheEntry(tileCache, cacheKey, tileIndex);
      }

      const tile = tileIndex.getTile(Number(z), Number(x), Number(y));
      if (!tile) return res.status(204).end();
      const pbfBuffer = Buffer.from(vtpbf.fromGeojsonVt({ [layerId]: tile }));
      return res.send(pbfBuffer);
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server!.address();
    assert.ok(addr && typeof addr !== 'string');
    return addr.port;
  }

  it('Scenario 1: super_admin(tenantId=null) warming properties tile does not leak tenant-beta features to viewer(tenantId=null)', async () => {
    const port = await startTileTestServer();

    const propSuper = await httpGet(port, '/api/tiles/properties/0/0/0.pbf', {
      'x-test-role': 'super_admin',
    });
    assert.equal(propSuper.status, 200);
    assert.ok(
      propSuper.body.toString('latin1').includes('CANARY-ERF-TENANT-BETA'),
      'super_admin should still see tenant-beta property features',
    );

    const propUserNull = await httpGet(port, '/api/tiles/properties/0/0/0.pbf', {
      'x-test-role': 'viewer',
    });
    assert.equal(propUserNull.status, 200);
    assert.ok(
      !propUserNull.body.toString('latin1').includes('CANARY-ERF-TENANT-BETA'),
      'viewer(tenantId=null) must not receive tenant-beta property features from super_admin cache',
    );
    assert.ok(
      propUserNull.body.toString('latin1').includes('PUBLIC-ERF-001'),
      'viewer(tenantId=null) should still receive public property features',
    );

    // Also verify super_admin with tenant-alpha does not poison viewer in tenant-alpha
    const propSuperAlpha = await httpGet(port, '/api/tiles/properties/0/0/0.pbf', {
      'x-test-role': 'super_admin',
      'x-test-tenant': 'tenant-alpha',
    });
    assert.equal(propSuperAlpha.status, 200);
    assert.ok(propSuperAlpha.body.toString('latin1').includes('CANARY-ERF-TENANT-BETA'));

    const propUserAlpha = await httpGet(port, '/api/tiles/properties/0/0/0.pbf', {
      'x-test-role': 'viewer',
      'x-test-tenant': 'tenant-alpha',
    });
    assert.equal(propUserAlpha.status, 200);
    assert.ok(!propUserAlpha.body.toString('latin1').includes('CANARY-ERF-TENANT-BETA'));
  });

  it('Scenario 2: super_admin(tenantId=tenant-alpha) warming tenant-beta layer still yields 403 TENANT_MISMATCH for viewer(tenantId=tenant-alpha)', async () => {
    const port = await startTileTestServer();

    const layerSuper = await httpGet(port, '/api/tiles/tenant-beta-private-layer/0/0/0.pbf', {
      'x-test-role': 'super_admin',
      'x-test-tenant': 'tenant-alpha',
    });
    assert.equal(layerSuper.status, 200);
    assert.ok(
      layerSuper.body.toString('latin1').includes('CANARY-LAYER-TENANT-BETA'),
      'super_admin should still see tenant-beta imported layer',
    );

    const layerUserAlpha = await httpGet(port, '/api/tiles/tenant-beta-private-layer/0/0/0.pbf', {
      'x-test-role': 'viewer',
      'x-test-tenant': 'tenant-alpha',
    });
    assert.equal(layerUserAlpha.status, 403);
    assert.equal(JSON.parse(layerUserAlpha.body.toString('utf8')).code, 'TENANT_MISMATCH');
    assert.ok(!layerUserAlpha.body.toString('latin1').includes('CANARY-LAYER-TENANT-BETA'));

    // Also verify super_admin(tenantId=null) does not poison viewer(tenantId=null)
    const layerSuperNull = await httpGet(port, '/api/tiles/tenant-beta-private-layer/0/0/0.pbf', {
      'x-test-role': 'super_admin',
    });
    assert.equal(layerSuperNull.status, 200);

    const layerUserNull = await httpGet(port, '/api/tiles/tenant-beta-private-layer/0/0/0.pbf', {
      'x-test-role': 'viewer',
    });
    assert.equal(layerUserNull.status, 403);
    assert.equal(JSON.parse(layerUserNull.body.toString('utf8')).code, 'TENANT_MISMATCH');
  });

  it('serves public fallback layers normally under isolated caller scopes', async () => {
    const port = await startTileTestServer();

    for (const layerId of ['wcg-provincial-cadastre', 'cct-udz-boundary']) {
      const superRes = await httpGet(port, `/api/tiles/${layerId}/0/0/0.pbf`, {
        'x-test-role': 'super_admin',
      });
      assert.equal(superRes.status, 200);
      assert.ok(superRes.body.toString('latin1').includes('PUBLIC-CADASTRE-FALLBACK'));

      const viewerRes = await httpGet(port, `/api/tiles/${layerId}/0/0/0.pbf`, {
        'x-test-role': 'viewer',
        'x-test-tenant': 'tenant-alpha',
      });
      assert.equal(viewerRes.status, 200);
      assert.ok(viewerRes.body.toString('latin1').includes('PUBLIC-CADASTRE-FALLBACK'));
    }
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
    assert.ok(
      serverSource.includes('const cacheKey = buildLayerTileCacheKey(layerId, isSuper, callerTenant);'),
      'server.ts must build layer tile cache keys with buildLayerTileCacheKey(layerId, isSuper, callerTenant)',
    );
    assert.ok(
      !serverSource.includes("`property_data_tiles_${callerTenant || 'public'}`"),
      'server.ts must not use the legacy unprivileged properties tile cache key',
    );
    assert.ok(
      !serverSource.includes("`layer_${layerId}_${callerTenant || 'public'}`"),
      'server.ts must not use the legacy unprivileged layer tile cache key',
    );
    assert.equal(
      serverSource.match(/setTileCacheEntry\(tileCache, cacheKey, tileIndex\);/g)?.length,
      1,
      'layer tile endpoint must store entries via setTileCacheEntry for consistent TTL eviction',
    );
    assert.ok(
      serverSource.includes('invalidateLayerTileCache(tileCache, ['),
      'provincial cadastre background hydration must invalidate all scoped layer cache keys',
    );
  });

  it('invalidateTenantTileCache clears only target tenant and super_admin entries', () => {
    const cache: Record<string, string> = {};
    const kAlphaProps = buildPropertiesTileCacheKey(false, 'tenant-alpha');
    const kAlphaLayer = buildLayerTileCacheKey('layer-1', false, 'tenant-alpha');
    const kSuperProps = buildPropertiesTileCacheKey(true, null);
    const kBetaProps = buildPropertiesTileCacheKey(false, 'tenant-beta');
    const kPublicLayer = buildLayerTileCacheKey('layer-1', false, null);

    setTileCacheEntry(cache, kAlphaProps, 'a-props', 60_000);
    setTileCacheEntry(cache, kAlphaLayer, 'a-layer', 60_000);
    setTileCacheEntry(cache, kSuperProps, 'super-props', 60_000);
    setTileCacheEntry(cache, kBetaProps, 'b-props', 60_000);
    setTileCacheEntry(cache, kPublicLayer, 'pub-layer', 60_000);

    const removed = invalidateTenantTileCache(cache, 'tenant-alpha');
    assert.equal(removed, 3);
    assert.equal(cache[kAlphaProps], undefined);
    assert.equal(cache[kAlphaLayer], undefined);
    assert.equal(cache[kSuperProps], undefined);
    assert.equal(cache[kBetaProps], 'b-props');
    assert.equal(cache[kPublicLayer], 'pub-layer');
  });
});
