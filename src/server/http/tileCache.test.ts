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
import { rateLimit } from 'express-rate-limit';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import {
  TILE_CACHE_TTL_MS,
  buildTileCacheScope,
  buildPropertiesTileCacheKey,
  buildLayerTileCacheKey,
  setTileCacheEntry,
  invalidateLayerTileCache,
  isValidLayerId,
  isAuthorizedForImportedLayer,
} from './tileCache.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const serverSource = fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8');

function httpRequest(
  port: number,
  method: 'GET' | 'POST',
  reqPath: string,
  headers: Record<string, string>,
  body?: string,
): Promise<{ status: number; body: Buffer; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const reqHeaders: Record<string, string> = { ...headers };
    if (body !== undefined) {
      reqHeaders['content-type'] = 'application/json';
      reqHeaders['content-length'] = String(Buffer.byteLength(body));
    }
    const req = http.request(
      { hostname: '127.0.0.1', port, path: reqPath, method, headers: reqHeaders },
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
    if (body !== undefined) {
      req.write(body);
    }
    req.end();
  });
}

function httpGet(
  port: number,
  reqPath: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: Buffer; headers: http.IncomingHttpHeaders }> {
  return httpRequest(port, 'GET', reqPath, headers);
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

describe('isValidLayerId single-segment validation', () => {
  it('accepts valid single-segment layer IDs including reference fallback layers', () => {
    const validIds = [
      'import-layer-job-123',
      'wcg-provincial-cadastre',
      'provincial_cadastre',
      'wcg_cadastre',
      'cct-udz-boundary',
      'udz',
      'A',
      'a'.repeat(128),
    ];
    for (const id of validIds) {
      assert.equal(isValidLayerId(id), true, `expected ${id} to be valid`);
    }
  });

  it('rejects multi-segment paths, dots, whitespace, oversized strings, and non-strings', () => {
    const invalidInputs: unknown[] = [
      '',
      'a'.repeat(129),
      'victim-layer/features/f-0',
      'a/b',
      '../secret',
      '.',
      '..',
      'layer.json',
      'layer with space',
      ' layer-1',
      'layer\nid',
      null,
      undefined,
      123,
      true,
      {},
      ['layer-1'],
    ];
    for (const input of invalidInputs) {
      assert.equal(isValidLayerId(input), false, `expected ${JSON.stringify(input)} to be rejected`);
    }
  });
});

describe('isAuthorizedForImportedLayer fail-closed checks', () => {
  it('always authorizes super_admin regardless of tenantId or ownerId', () => {
    const superCaller = { isSuperAdmin: true, tenantId: null, uid: 'super-1' };
    assert.equal(isAuthorizedForImportedLayer({ tenantId: 'tenant-beta' }, superCaller), true);
    assert.equal(isAuthorizedForImportedLayer({ tenantId: null }, superCaller), true);
    assert.equal(isAuthorizedForImportedLayer({ tenantId: '' }, superCaller), true);
    assert.equal(isAuthorizedForImportedLayer({}, superCaller), true);
  });

  it('enforces strict tenant match when document has a non-empty tenantId', () => {
    assert.equal(
      isAuthorizedForImportedLayer(
        { tenantId: 'tenant-alpha', ownerId: 'other-uid' },
        { isSuperAdmin: false, tenantId: 'tenant-alpha', uid: 'user-1' },
      ),
      true,
    );
    assert.equal(
      isAuthorizedForImportedLayer(
        { tenantId: 'tenant-beta', ownerId: 'user-1' },
        { isSuperAdmin: false, tenantId: 'tenant-alpha', uid: 'user-1' },
      ),
      false,
    );
    assert.equal(
      isAuthorizedForImportedLayer(
        { tenantId: 'tenant-beta' },
        { isSuperAdmin: false, tenantId: null, uid: 'user-1' },
      ),
      false,
    );
  });

  it('fails closed when tenantId is null, empty, or missing unless ownerId matches caller uid', () => {
    const tenantlessDocs: Record<string, unknown>[] = [
      { tenantId: null, ownerId: 'owner-uid' },
      { tenantId: '', ownerId: 'owner-uid' },
      { tenantId: '   ', ownerId: 'owner-uid' },
      { ownerId: 'owner-uid' },
    ];

    for (const doc of tenantlessDocs) {
      assert.equal(
        isAuthorizedForImportedLayer(doc, { isSuperAdmin: false, tenantId: 'tenant-alpha', uid: 'other-uid' }),
        false,
        'non-owner in a tenant must be denied on tenantless doc',
      );
      assert.equal(
        isAuthorizedForImportedLayer(doc, { isSuperAdmin: false, tenantId: null, uid: 'other-uid' }),
        false,
        'non-owner without tenant must be denied on tenantless doc',
      );
      assert.equal(
        isAuthorizedForImportedLayer(doc, { isSuperAdmin: false, tenantId: 'tenant-alpha', uid: 'owner-uid' }),
        true,
        'matching ownerId must be allowed on legacy tenantless doc',
      );
      assert.equal(
        isAuthorizedForImportedLayer(doc, { isSuperAdmin: false, tenantId: null, uid: 'owner-uid' }),
        true,
        'solo-user matching ownerId must be allowed on legacy tenantless doc',
      );
    }

    // Document with neither tenantId nor ownerId denies all non-super callers
    assert.equal(
      isAuthorizedForImportedLayer({}, { isSuperAdmin: false, tenantId: 'tenant-alpha', uid: 'user-1' }),
      false,
    );
    assert.equal(
      isAuthorizedForImportedLayer({ tenantId: null, ownerId: '' }, { isSuperAdmin: false, tenantId: null, uid: '' }),
      false,
    );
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
    const app = express();
    app.use(express.json());
    const tileCache: Record<string, any> = {};
    let firestoreLookups = 0;
    let firestoreUpdates = 0;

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

    const makeFeatureCollection = (label: string): GeoJSON.FeatureCollection => ({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
          properties: { label },
        },
      ],
    });

    const importedLayers: Record<string, Record<string, unknown>> = {
      'tenant-beta-private-layer': {
        tenantId: 'tenant-beta',
        ownerId: 'beta-owner',
        geojson: makeFeatureCollection('CANARY-LAYER-TENANT-BETA'),
      },
      'tenantless-null-layer': {
        tenantId: null,
        ownerId: 'solo-owner',
        geojson: makeFeatureCollection('CANARY-TENANTLESS-NULL'),
      },
      'tenantless-empty-layer': {
        tenantId: '',
        ownerId: 'solo-owner',
        geojson: makeFeatureCollection('CANARY-TENANTLESS-EMPTY'),
      },
      'tenantless-missing-layer': {
        ownerId: 'solo-owner',
        geojson: makeFeatureCollection('CANARY-TENANTLESS-MISSING'),
      },
      'tenant-beta-private-layer/features/f-0': {
        geojson: makeFeatureCollection('CANARY-FEATURE-SUBDOC'),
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
    app.use((req: any, _res, next) => {
      const role = String(req.headers['x-test-role'] || 'viewer');
      const tenantHeader = req.headers['x-test-tenant'];
      const uidHeader = req.headers['x-test-uid'];
      const tenantId = typeof tenantHeader === 'string' && tenantHeader.length > 0 ? tenantHeader : null;
      const uid = typeof uidHeader === 'string' && uidHeader.length > 0 ? uidHeader : 'default-user';
      req.auth = {
        identity: {
          role,
          tenantId,
          uid,
          isSuperAdmin: role === 'super_admin',
        },
      };
      next();
    });

    const testRateLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 1000,
      standardHeaders: true,
      legacyHeaders: false,
      validate: { trustProxy: false, forwardedHeader: false },
    });

    // Mirrors server.ts POST /api/process-geojson
    app.post('/api/process-geojson', testRateLimiter, (req: any, res) => {
      const { layerId, geojson, tenantId } = req.body ?? {};
      if (!layerId || !geojson) return res.status(400).json({ error: 'Missing required fields' });
      if (!isValidLayerId(layerId)) {
        return res.status(400).json({ error: 'Invalid layerId', code: 'INVALID_LAYER_ID' });
      }
      const { isSuperAdmin: isSuper, tenantId: callerTenantId, uid: callerUid } = req.auth.identity;
      if (!isSuper) {
        if (!tenantId) {
          return res.status(400).json({ error: 'tenantId is required for this operation', code: 'TENANT_ID_REQUIRED' });
        }
        if (callerTenantId !== tenantId) {
          return res.status(403).json({ error: 'Forbidden: Cannot process GeoJSON for a different tenant' });
        }
      }
      firestoreLookups += 1;
      const layerData = importedLayers[layerId];
      if (!layerData) {
        return res.status(404).json({ error: 'Imported layer not found', code: 'LAYER_NOT_FOUND' });
      }
      if (!isAuthorizedForImportedLayer(layerData, {
        isSuperAdmin: isSuper,
        tenantId: callerTenantId ?? null,
        uid: callerUid ?? null,
      })) {
        return res.status(403).json({ error: 'Forbidden: Cannot process GeoJSON for another tenant', code: 'TENANT_MISMATCH' });
      }
      firestoreUpdates += 1;
      const featureCount = geojson.features?.length || 0;
      return res.json({ success: true, message: `Successfully processed ${featureCount} features.` });
    });

    // Mirrors server.ts GET /api/tiles/properties/:z/:x/:y.pbf
    app.get('/api/tiles/properties/:z/:x/:y.pbf', (req: any, res) => {
      const { z, x, y } = req.params;
      const { identity } = req.auth;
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
    app.get('/api/tiles/:layerId/:z/:x/:y.pbf', testRateLimiter, (req: any, res) => {
      const { layerId, z, x, y } = req.params as Record<string, string>;
      if (!isValidLayerId(layerId)) {
        return res.status(400).json({ error: 'Invalid layerId', code: 'INVALID_LAYER_ID' });
      }
      const { identity } = req.auth;
      const callerTenant = identity.tenantId || null;
      const callerUid = identity.uid || null;
      const isSuper = identity.isSuperAdmin;

      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('Content-Type', 'application/x-protobuf');

      const cacheKey = buildLayerTileCacheKey(layerId, isSuper, callerTenant);
      let tileIndex = tileCache[cacheKey];
      if (!tileIndex) {
        let geojson: GeoJSON.FeatureCollection | null = null;
        let isOwnerOnlyLayer = false;
        firestoreLookups += 1;
        const imported = importedLayers[layerId];
        if (imported) {
          if (!isAuthorizedForImportedLayer(imported, {
            isSuperAdmin: isSuper,
            tenantId: callerTenant,
            uid: callerUid,
          })) {
            return res.status(403).json({
              error: 'Forbidden: Tenant mismatch for imported layer',
              code: 'TENANT_MISMATCH',
            });
          }
          if (!isSuper && !(typeof imported.tenantId === 'string' && imported.tenantId.trim().length > 0)) {
            isOwnerOnlyLayer = true;
          }
          geojson = imported.geojson as GeoJSON.FeatureCollection;
        }
        if (!geojson && (layerId === 'wcg-provincial-cadastre' || layerId === 'cct-udz-boundary')) {
          geojson = publicFallbackGeoJson;
        }
        if (!geojson) return res.status(204).end();
        tileIndex = new geojsonvt(geojson, { maxZoom: 20, indexMaxZoom: 7 });
        if (!isOwnerOnlyLayer) {
          setTileCacheEntry(tileCache, cacheKey, tileIndex);
        }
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
    return {
      port: addr.port,
      getStats: () => ({ firestoreLookups, firestoreUpdates }),
    };
  }

  it('Scenario 1: super_admin(tenantId=null) warming properties tile does not leak tenant-beta features to viewer(tenantId=null)', async () => {
    const { port } = await startTileTestServer();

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
    const { port } = await startTileTestServer();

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
    const { port } = await startTileTestServer();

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

  it('rejects multi-segment URL-encoded layerId on GET /api/tiles without touching Firestore', async () => {
    const { port, getStats } = await startTileTestServer();
    const res = await httpGet(
      port,
      '/api/tiles/tenant-beta-private-layer%2Ffeatures%2Ff-0/0/0/0.pbf',
      { 'x-test-role': 'viewer', 'x-test-tenant': 'tenant-alpha' },
    );
    assert.equal(res.status, 400);
    assert.equal(JSON.parse(res.body.toString('utf8')).code, 'INVALID_LAYER_ID');
    assert.equal(getStats().firestoreLookups, 0);
  });

  it('fails closed on tenantless imported layers in GET /api/tiles for non-owners while allowing owner and super_admin without cache leakage', async () => {
    const { port } = await startTileTestServer();

    for (const layerId of ['tenantless-null-layer', 'tenantless-empty-layer', 'tenantless-missing-layer']) {
      // Owner succeeds
      const ownerRes = await httpGet(port, `/api/tiles/${layerId}/0/0/0.pbf`, {
        'x-test-role': 'viewer',
        'x-test-uid': 'solo-owner',
      });
      assert.equal(ownerRes.status, 200, `owner should be allowed to render ${layerId}`);

      // Non-owner in same (null-tenant) bucket must still receive 403 and not hit owner cache
      const nonOwnerRes = await httpGet(port, `/api/tiles/${layerId}/0/0/0.pbf`, {
        'x-test-role': 'viewer',
        'x-test-uid': 'other-user',
      });
      assert.equal(nonOwnerRes.status, 403, `non-owner must be denied on ${layerId}`);
      assert.equal(JSON.parse(nonOwnerRes.body.toString('utf8')).code, 'TENANT_MISMATCH');

      // super_admin succeeds
      const superRes = await httpGet(port, `/api/tiles/${layerId}/0/0/0.pbf`, {
        'x-test-role': 'super_admin',
        'x-test-uid': 'super-1',
      });
      assert.equal(superRes.status, 200, `super_admin should be allowed to render ${layerId}`);
    }
  });

  it('validates layerId, returns 404 on missing layers, and fails closed on tenantless layers in POST /api/process-geojson', async () => {
    const { port, getStats } = await startTileTestServer();
    const sampleGeoJson = { type: 'FeatureCollection', features: [] };

    // Multi-segment layerId rejected with 400 before Firestore lookup
    const traversalRes = await httpRequest(
      port,
      'POST',
      '/api/process-geojson',
      { 'x-test-role': 'viewer', 'x-test-tenant': 'tenant-alpha', 'x-test-uid': 'user-1' },
      JSON.stringify({
        layerId: 'tenant-beta-private-layer/features/f-0',
        geojson: sampleGeoJson,
        tenantId: 'tenant-alpha',
      }),
    );
    assert.equal(traversalRes.status, 400);
    assert.equal(JSON.parse(traversalRes.body.toString('utf8')).code, 'INVALID_LAYER_ID');
    assert.equal(getStats().firestoreLookups, 0);

    // Non-string layerId payloads rejected with 400 before Firestore lookup
    for (const badLayerId of [123, { path: 'a/b' }, ['layer-1']]) {
      const nonStringRes = await httpRequest(
        port,
        'POST',
        '/api/process-geojson',
        { 'x-test-role': 'viewer', 'x-test-tenant': 'tenant-alpha', 'x-test-uid': 'user-1' },
        JSON.stringify({ layerId: badLayerId, geojson: sampleGeoJson, tenantId: 'tenant-alpha' }),
      );
      assert.equal(nonStringRes.status, 400);
      assert.equal(JSON.parse(nonStringRes.body.toString('utf8')).code, 'INVALID_LAYER_ID');
    }
    assert.equal(getStats().firestoreLookups, 0);

    // Missing document returns 404 without calling update
    const missingRes = await httpRequest(
      port,
      'POST',
      '/api/process-geojson',
      { 'x-test-role': 'viewer', 'x-test-tenant': 'tenant-alpha', 'x-test-uid': 'user-1' },
      JSON.stringify({ layerId: 'nonexistent-layer', geojson: sampleGeoJson, tenantId: 'tenant-alpha' }),
    );
    assert.equal(missingRes.status, 404);
    assert.equal(JSON.parse(missingRes.body.toString('utf8')).code, 'LAYER_NOT_FOUND');
    assert.equal(getStats().firestoreUpdates, 0);

    // Tenantless documents fail closed for non-owners, allow matching owner and super_admin
    for (const layerId of ['tenantless-null-layer', 'tenantless-empty-layer', 'tenantless-missing-layer']) {
      const deniedRes = await httpRequest(
        port,
        'POST',
        '/api/process-geojson',
        { 'x-test-role': 'viewer', 'x-test-tenant': 'tenant-alpha', 'x-test-uid': 'other-user' },
        JSON.stringify({ layerId, geojson: sampleGeoJson, tenantId: 'tenant-alpha' }),
      );
      assert.equal(deniedRes.status, 403);
      assert.equal(JSON.parse(deniedRes.body.toString('utf8')).code, 'TENANT_MISMATCH');

      const ownerRes = await httpRequest(
        port,
        'POST',
        '/api/process-geojson',
        { 'x-test-role': 'viewer', 'x-test-tenant': 'tenant-alpha', 'x-test-uid': 'solo-owner' },
        JSON.stringify({ layerId, geojson: sampleGeoJson, tenantId: 'tenant-alpha' }),
      );
      assert.equal(ownerRes.status, 200);

      const superRes = await httpRequest(
        port,
        'POST',
        '/api/process-geojson',
        { 'x-test-role': 'super_admin', 'x-test-uid': 'super-1' },
        JSON.stringify({ layerId, geojson: sampleGeoJson }),
      );
      assert.equal(superRes.status, 200);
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

  it('validates layerId and enforces fail-closed tenant checks on POST /api/process-geojson and GET /api/tiles/:layerId', () => {
    assert.equal(
      serverSource.match(/if \(!isValidLayerId\(layerId\)\)/g)?.length,
      2,
      'server.ts must validate layerId with isValidLayerId on both imported layer routes',
    );
    assert.equal(
      serverSource.match(/!isAuthorizedForImportedLayer\(/g)?.length,
      2,
      'server.ts must enforce fail-closed isAuthorizedForImportedLayer on both imported layer routes',
    );
    assert.ok(
      serverSource.includes("if (!layerSnap.exists) {\n        return res.status(404).json({ error: 'Imported layer not found', code: 'LAYER_NOT_FOUND' });"),
      'POST /api/process-geojson must return 404 when the target layer document does not exist',
    );
    assert.ok(
      !serverSource.includes('!isSuper && layerData?.tenantId && layerData.tenantId !== callerTenantId'),
      'POST /api/process-geojson must not use the legacy fail-open tenantId check',
    );
    assert.ok(
      !serverSource.includes('!isSuper && data?.tenantId && data.tenantId !== callerTenant'),
      'GET /api/tiles/:layerId must not use the legacy fail-open tenantId check',
    );
  });
});
