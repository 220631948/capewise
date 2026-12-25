/**
 * ============================================================
 * FILE: src/server/tiles/layerTileCache.test.ts
 * PURPOSE:
 *   Unit and HTTP regression tests for tenant- and privilege-scoped
 *   imported layer vector tile caching (`src/server/tiles/layerTileCache.ts`).
 *
 * RESPONSIBILITIES:
 *   - Verify `resolveLayerTileTenantScope` and `buildLayerTileCacheKey`
 *     isolate `super_admin`, `tenant:<id>`, and `public` scopes
 *   - Verify tenant IDs named `'super_admin'` or `'public'` cannot collide
 *     with reserved scopes
 *   - Verify `invalidateLayerTileCacheEntries` evicts all scoped entries for
 *     provincial cadastre fallback layer IDs without evicting unrelated layers
 *   - Verify `createLayerTileCache` enforces LRU bounds and TTL expiration
 *   - Verify HTTP regression scenario: after `super_admin` warms a private
 *     `tenant-beta` layer, non-admin `tenant-alpha`, `null`-tenant, and
 *     `'super_admin'`-tenant callers receive HTTP 403 `TENANT_MISMATCH`
 *     with zero canary leakage, while owning-tenant and public fallback
 *     layers continue returning HTTP 200 / 204
 *
 * ARCHITECTURE ROLE:
 *   Regression suite for CWE-524 cross-tenant vector tile cache isolation.
 *
 * KEY ELEMENTS:
 *   - Scope & cache key isolation unit tests
 *   - Prefix invalidation & TTL/LRU eviction tests
 *   - Express HTTP proof-scenario regression tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http
 *   - express, geojson-vt, vt-pbf
 *   - ./layerTileCache.ts
 *
 * DATA FLOW:
 *   Input: Synthetic caller identities, mock Firestore docs, and HTTP tile requests
 *   Output: Verified HTTP statuses, PBF payloads, and cache eviction behavior
 *
 * CHANGE NOTES:
 *   - Coordinates use EPSG:4326 [lng, lat] order around Cape Town.
 *
 * AI AGENT NOTES:
 *   - Keep the canary regression test aligned with the `GET /api/tiles/:layerId/:z/:x/:y.pbf`
 *     handler contract in `server.ts`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import express from 'express';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import {
  buildLayerTileCacheKey,
  createLayerTileCache,
  invalidateLayerTileCacheEntries,
  PROVINCIAL_CADASTRE_LAYER_IDS,
  resolveLayerTileTenantScope,
} from './layerTileCache.ts';

function makeCapeTownFeatureCollection(label: string) {
  return {
    type: 'FeatureCollection' as const,
    features: [
      {
        type: 'Feature' as const,
        geometry: {
          type: 'Point' as const,
          coordinates: [18.4241, -33.9249],
        },
        properties: {
          name: label,
        },
      },
    ],
  };
}

interface TestIdentity {
  tenantId: string | null;
  isSuperAdmin: boolean;
}

function createTestTileApp(options: {
  docs: Record<string, { tenantId?: string; geojson: ReturnType<typeof makeCapeTownFeatureCollection> }>;
  getProvincialCadastreGeoJson: () => ReturnType<typeof makeCapeTownFeatureCollection>;
  udzGeoJson: ReturnType<typeof makeCapeTownFeatureCollection>;
  now?: () => number;
}) {
  const app = express();
  const tileCache = createLayerTileCache({ now: options.now });
  const docsByLayerId = new Map(Object.entries(options.docs));
  const allowedLayerNames = new Map<string, string>([
    ...Array.from(docsByLayerId.keys(), (id) => [id, id] as const),
    ...PROVINCIAL_CADASTRE_LAYER_IDS.map((id) => [id, id] as const),
    ['cct-udz-boundary', 'cct-udz-boundary'],
    ['udz', 'udz'],
  ]);
  let firestoreReads = 0;

  app.get('/api/tiles/:layerId/:z/:x/:y.pbf', async (req, res) => {
    const { layerId, z, x, y } = req.params;
    const identityHeader = req.headers['x-test-identity'];
    const identity: TestIdentity =
      typeof identityHeader === 'string'
        ? (JSON.parse(identityHeader) as TestIdentity)
        : { tenantId: null, isSuperAdmin: false };

    const callerTenant = identity.tenantId || null;
    const isSuper = identity.isSuperAdmin;

    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Type', 'application/x-protobuf');

    const cacheKey = buildLayerTileCacheKey(layerId, callerTenant, isSuper);

    let tileIndex = tileCache.get(cacheKey);
    if (!tileIndex) {
      let geojson: ReturnType<typeof makeCapeTownFeatureCollection> | null = null;
      firestoreReads += 1;
      const doc = docsByLayerId.get(layerId);
      if (doc) {
        if (!isSuper && doc.tenantId && doc.tenantId !== callerTenant) {
          return res.status(403).json({
            error: 'Forbidden: Tenant mismatch for imported layer',
            code: 'TENANT_MISMATCH',
          });
        }
        geojson = doc.geojson;
      }

      if (
        !geojson &&
        (layerId === 'wcg-provincial-cadastre' ||
          layerId === 'provincial_cadastre' ||
          layerId === 'wcg_cadastre')
      ) {
        geojson = options.getProvincialCadastreGeoJson();
      }

      if (!geojson && (layerId === 'cct-udz-boundary' || layerId === 'udz')) {
        geojson = options.udzGeoJson;
      }

      if (!geojson) {
        return res.status(204).end();
      }

      tileIndex = new geojsonvt(geojson, { maxZoom: 20, indexMaxZoom: 7 });
      tileCache.set(cacheKey, tileIndex);
    }

    const tile = tileIndex.getTile(Number(z), Number(x), Number(y));
    if (!tile) {
      return res.status(204).end();
    }

    const resolvedLayerName = allowedLayerNames.get(layerId);
    if (!resolvedLayerName) {
      return res.status(204).end();
    }

    const tileLayers: Record<string, Parameters<typeof vtpbf.fromGeojsonVt>[0][string]> =
      Object.create(null);
    tileLayers[resolvedLayerName] = tile as Parameters<typeof vtpbf.fromGeojsonVt>[0][string];
    const pbfBuffer = Buffer.from(vtpbf.fromGeojsonVt(tileLayers));
    return res.send(pbfBuffer);
  });

  return {
    app,
    tileCache,
    getFirestoreReads: () => firestoreReads,
  };
}

async function httpGetRaw(
  port: number,
  urlPath: string,
  identity: TestIdentity,
): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method: 'GET',
        headers: {
          'x-test-identity': JSON.stringify(identity),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

test('resolveLayerTileTenantScope isolates super_admin, tenant-prefixed, and public scopes', () => {
  assert.equal(resolveLayerTileTenantScope('tenant-alpha', true), 'super_admin');
  assert.equal(resolveLayerTileTenantScope(null, true), 'super_admin');
  assert.equal(resolveLayerTileTenantScope('tenant-alpha', false), 'tenant:tenant-alpha');
  assert.equal(resolveLayerTileTenantScope(null, false), 'public');
  assert.equal(resolveLayerTileTenantScope('', false), 'public');
  // Reserved-scope collision resistance
  assert.equal(resolveLayerTileTenantScope('super_admin', false), 'tenant:super_admin');
  assert.equal(resolveLayerTileTenantScope('public', false), 'tenant:public');
});

test('buildLayerTileCacheKey produces disjoint keys across privileges and tenants', () => {
  const layerId = 'tenant-beta-private-layer';
  const keys = new Set([
    buildLayerTileCacheKey(layerId, 'tenant-alpha', true),
    buildLayerTileCacheKey(layerId, 'tenant-alpha', false),
    buildLayerTileCacheKey(layerId, null, false),
    buildLayerTileCacheKey(layerId, 'tenant-beta', false),
    buildLayerTileCacheKey(layerId, 'super_admin', false),
    buildLayerTileCacheKey(layerId, 'public', false),
  ]);
  assert.equal(keys.size, 6);
  assert.equal(
    buildLayerTileCacheKey(layerId, 'tenant-alpha', true),
    buildLayerTileCacheKey(layerId, null, true),
    'super_admin callers share only the super_admin scope',
  );
});

test('invalidateLayerTileCacheEntries evicts all scoped entries for provincial cadastre layers only', () => {
  const cache = createLayerTileCache<string>();

  for (const cadastreLayer of PROVINCIAL_CADASTRE_LAYER_IDS) {
    cache.set(buildLayerTileCacheKey(cadastreLayer, 'tenant-alpha', true), 'super');
    cache.set(buildLayerTileCacheKey(cadastreLayer, 'tenant-alpha', false), 'alpha');
    cache.set(buildLayerTileCacheKey(cadastreLayer, null, false), 'public');
  }

  const unrelatedPrefixKey = buildLayerTileCacheKey('wcg_cadastre_custom', 'tenant-alpha', false);
  const privateLayerKey = buildLayerTileCacheKey('tenant-beta-private-layer', 'tenant-beta', false);
  cache.set(unrelatedPrefixKey, 'keep-custom');
  cache.set(privateLayerKey, 'keep-private');

  const removed = invalidateLayerTileCacheEntries(cache, PROVINCIAL_CADASTRE_LAYER_IDS);
  assert.equal(removed, PROVINCIAL_CADASTRE_LAYER_IDS.length * 3);
  assert.equal(cache.size, 2);
  assert.equal(cache.get(unrelatedPrefixKey), 'keep-custom');
  assert.equal(cache.get(privateLayerKey), 'keep-private');
});

test('createLayerTileCache enforces maxEntries LRU bound and TTL expiration', () => {
  let now = 1_000;
  const cache = createLayerTileCache<string>({
    maxEntries: 2,
    ttlMs: 500,
    now: () => now,
  });

  cache.set('k1', 'v1');
  cache.set('k2', 'v2');
  assert.equal(cache.get('k1'), 'v1'); // refresh k1 as MRU
  cache.set('k3', 'v3'); // evicts k2 (LRU)

  assert.equal(cache.get('k2'), undefined);
  assert.equal(cache.get('k1'), 'v1');
  assert.equal(cache.get('k3'), 'v3');

  now += 500;
  assert.equal(cache.get('k1'), undefined, 'expired entries must be evicted after TTL');
  assert.equal(cache.get('k3'), undefined, 'expired entries must be evicted after TTL');
});

test('HTTP regression: cross-tenant tile requests return 403 TENANT_MISMATCH even after super_admin warms cache', async () => {
  let cadastreVersion = 'CADASTRE-SEED-V1';
  const { app, tileCache, getFirestoreReads } = createTestTileApp({
    docs: {
      'tenant-beta-private-layer': {
        tenantId: 'tenant-beta',
        geojson: makeCapeTownFeatureCollection('CANARY-LAYER-TENANT-BETA'),
      },
    },
    getProvincialCadastreGeoJson: () => makeCapeTownFeatureCollection(cadastreVersion),
    udzGeoJson: makeCapeTownFeatureCollection('COCT-UDZ-PUBLIC'),
  });

  const server = http.createServer(app);
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as { port: number }).port;

  try {
    // 1. super_admin with tenantId 'tenant-alpha' warms tenant-beta's private layer
    const layerSuper = await httpGetRaw(
      port,
      '/api/tiles/tenant-beta-private-layer/0/0/0.pbf',
      { tenantId: 'tenant-alpha', isSuperAdmin: true },
    );
    assert.equal(layerSuper.status, 200);
    assert.ok(
      layerSuper.body.toString('latin1').includes('CANARY-LAYER-TENANT-BETA'),
      'super_admin should receive the layer vector tile',
    );

    // 2. Non-admin viewer in tenant-alpha must NOT get a cache hit; must get 403 TENANT_MISMATCH
    const layerUserAlpha = await httpGetRaw(
      port,
      '/api/tiles/tenant-beta-private-layer/0/0/0.pbf',
      { tenantId: 'tenant-alpha', isSuperAdmin: false },
    );
    assert.equal(layerUserAlpha.status, 403);
    assert.equal(
      layerUserAlpha.body.toString('latin1').includes('CANARY-LAYER-TENANT-BETA'),
      false,
      'tenant-alpha viewer must never receive tenant-beta canary bytes',
    );
    assert.equal((JSON.parse(layerUserAlpha.body.toString('utf8')) as { code: string }).code, 'TENANT_MISMATCH');

    // 3. Non-admin viewer with null tenant must also get 403 TENANT_MISMATCH
    const layerUserNull = await httpGetRaw(
      port,
      '/api/tiles/tenant-beta-private-layer/0/0/0.pbf',
      { tenantId: null, isSuperAdmin: false },
    );
    assert.equal(layerUserNull.status, 403);
    assert.equal(
      layerUserNull.body.toString('latin1').includes('CANARY-LAYER-TENANT-BETA'),
      false,
    );
    assert.equal((JSON.parse(layerUserNull.body.toString('utf8')) as { code: string }).code, 'TENANT_MISMATCH');

    // 4. Non-admin viewer with tenantId === 'super_admin' cannot collide with super_admin cache scope
    const layerUserSpoof = await httpGetRaw(
      port,
      '/api/tiles/tenant-beta-private-layer/0/0/0.pbf',
      { tenantId: 'super_admin', isSuperAdmin: false },
    );
    assert.equal(layerUserSpoof.status, 403);
    assert.equal(
      layerUserSpoof.body.toString('latin1').includes('CANARY-LAYER-TENANT-BETA'),
      false,
    );
    assert.equal((JSON.parse(layerUserSpoof.body.toString('utf8')) as { code: string }).code, 'TENANT_MISMATCH');

    // 5. Owning tenant (tenant-beta) gets 200 and warms its own scoped cache entry
    const readsBeforeOwner = getFirestoreReads();
    const layerOwner1 = await httpGetRaw(
      port,
      '/api/tiles/tenant-beta-private-layer/0/0/0.pbf',
      { tenantId: 'tenant-beta', isSuperAdmin: false },
    );
    assert.equal(layerOwner1.status, 200);
    assert.ok(layerOwner1.body.toString('latin1').includes('CANARY-LAYER-TENANT-BETA'));
    assert.equal(getFirestoreReads(), readsBeforeOwner + 1);

    const layerOwner2 = await httpGetRaw(
      port,
      '/api/tiles/tenant-beta-private-layer/0/0/0.pbf',
      { tenantId: 'tenant-beta', isSuperAdmin: false },
    );
    assert.equal(layerOwner2.status, 200);
    assert.equal(getFirestoreReads(), readsBeforeOwner + 1, 'second owning-tenant request should hit cache');

    // 6. Public fallback layers continue working and cadastre refresh invalidates scoped entries
    const cadastreBefore = await httpGetRaw(
      port,
      '/api/tiles/wcg-provincial-cadastre/0/0/0.pbf',
      { tenantId: 'tenant-alpha', isSuperAdmin: false },
    );
    assert.equal(cadastreBefore.status, 200);
    assert.ok(cadastreBefore.body.toString('latin1').includes('CADASTRE-SEED-V1'));

    cadastreVersion = 'CADASTRE-LIVE-V2';
    invalidateLayerTileCacheEntries(tileCache, PROVINCIAL_CADASTRE_LAYER_IDS);

    const cadastreAfter = await httpGetRaw(
      port,
      '/api/tiles/wcg-provincial-cadastre/0/0/0.pbf',
      { tenantId: 'tenant-alpha', isSuperAdmin: false },
    );
    assert.equal(cadastreAfter.status, 200);
    assert.ok(
      cadastreAfter.body.toString('latin1').includes('CADASTRE-LIVE-V2'),
      'invalidated provincial cadastre cache must serve refreshed features',
    );

    const udzRes = await httpGetRaw(
      port,
      '/api/tiles/cct-udz-boundary/0/0/0.pbf',
      { tenantId: null, isSuperAdmin: false },
    );
    assert.equal(udzRes.status, 200);
    assert.ok(udzRes.body.toString('latin1').includes('COCT-UDZ-PUBLIC'));

    // 7. Unpopulated layer returns 204
    const missingRes = await httpGetRaw(
      port,
      '/api/tiles/non-existent-layer/0/0/0.pbf',
      { tenantId: 'tenant-alpha', isSuperAdmin: false },
    );
    assert.equal(missingRes.status, 204);
  } finally {
    server.close();
  }
});
