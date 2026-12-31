/**
 * ============================================================
 * FILE: src/server/routes/layerTileRoute.test.ts
 * PURPOSE:
 *   Unit, HTTP integration, and static contract tests for the modular
 *   `/api/tiles/:layerId/:z/:x/:y.pbf` vector tile loader.
 *
 * RESPONSIBILITIES:
 *   - Verify strict Web Mercator `z/x/y` coordinate validation (HTTP 400
 *     JSON before any Firestore read or geojson-vt index build)
 *   - Verify subcollection feature reconstruction (`doc.feature` and
 *     direct `{ type, geometry, properties }`) and legacy parent fallbacks
 *   - Verify tenant ownership enforcement (`403 TENANT_MISMATCH`) and
 *     privilege/tenant cache isolation
 *   - Verify single-flight coalescing across 10 concurrent cold-cache
 *     requests (exact 1 Firestore read and 1 index build) and `finally`
 *     cleanup on errors
 *   - Verify immediate cache invalidation via `invalidateLayerTileCache`
 *   - Verify `contours` fallback dataset rendering and `MapPage.tsx`
 *     lowercase `source-layer="contours"` alignment
 *
 * ARCHITECTURE ROLE:
 *   Regression suite for `src/server/routes/layerTileRoute.ts` and
 *   `src/data/coctContoursSeed.ts`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, node:fs, node:path
 *   - express, geojson-vt
 *   - ./layerTileRoute.ts, ../http/tileCache.ts, ../../data/coctContoursSeed.ts
 *
 * DATA FLOW:
 *   Input:  HTTP requests against an Express app mounting createLayerTileHandler
 *   Output: HTTP status codes, headers, PBF payloads, and call counts
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial test suite for modular imported layer tile loader.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained with in-memory Firestore doubles (no network).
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
import {
  validateLayerId,
  validateTileCoords,
  reconstructImportedTileFeature,
  createLayerTileHandler,
  type LayerTileFirestoreLike,
  type TileIndexLike,
} from './layerTileRoute.ts';
import { invalidateLayerTileCache } from '../http/tileCache.ts';
import { COCT_CONTOURS_SEED_GEOJSON } from '../../data/coctContoursSeed.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function httpGet(
  port: number,
  reqPath: string,
  headers: Record<string, string> = {},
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

describe('validateLayerId', () => {
  it('accepts valid layer identifiers', () => {
    assert.equal(validateLayerId('contours'), 'contours');
    assert.equal(validateLayerId('wcg-provincial-cadastre'), 'wcg-provincial-cadastre');
    assert.equal(validateLayerId('imported_layer_01.v2'), 'imported_layer_01.v2');
  });

  it('rejects prototype-pollution keys, empty strings, invalid characters, and overly long IDs', () => {
    assert.equal(validateLayerId('__proto__'), null);
    assert.equal(validateLayerId('constructor'), null);
    assert.equal(validateLayerId('prototype'), null);
    assert.equal(validateLayerId(''), null);
    assert.equal(validateLayerId('.hidden'), null);
    assert.equal(validateLayerId('layer/sub'), null);
    assert.equal(validateLayerId('a'.repeat(129)), null);
    assert.equal(validateLayerId(undefined), null);
  });
});

describe('validateTileCoords', () => {
  it('accepts valid Web Mercator coordinates within zoom 0..20', () => {
    assert.deepEqual(validateTileCoords('0', '0', '0'), { z: 0, x: 0, y: 0 });
    assert.deepEqual(validateTileCoords('1', '1', '1'), { z: 1, x: 1, y: 1 });
    assert.deepEqual(validateTileCoords('12', '2257', '2462'), { z: 12, x: 2257, y: 2462 });
    assert.deepEqual(validateTileCoords('20', '1048575', '1048575'), {
      z: 20,
      x: 1048575,
      y: 1048575,
    });
  });

  it('rejects negative, non-integer, out-of-range, and malformed coordinates', () => {
    assert.equal(validateTileCoords('-1', '0', '0'), null);
    assert.equal(validateTileCoords('0', '-1', '0'), null);
    assert.equal(validateTileCoords('0', '0', '-1'), null);
    assert.equal(validateTileCoords('21', '0', '0'), null);
    assert.equal(validateTileCoords('0', '1', '0'), null);
    assert.equal(validateTileCoords('0', '0', '1'), null);
    assert.equal(validateTileCoords('2', '4', '0'), null);
    assert.equal(validateTileCoords('2', '0', '4'), null);
    assert.equal(validateTileCoords('1.5', '0', '0'), null);
    assert.equal(validateTileCoords('abc', '0', '0'), null);
    assert.equal(validateTileCoords('1', '1e1', '0'), null);
    assert.equal(validateTileCoords('', '0', '0'), null);
  });
});

describe('reconstructImportedTileFeature', () => {
  it('reconstructs wrapped { feature } documents (CSV/GIS server imports)', () => {
    const reconstructed = reconstructImportedTileFeature('f-0', {
      id: 'f-0',
      feature: {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
        properties: { erfNumber: 'ERF-1001' },
      },
    });
    assert.ok(reconstructed);
    assert.equal(reconstructed.type, 'Feature');
    assert.equal(reconstructed.id, 'f-0');
    assert.equal(reconstructed.geometry.type, 'Point');
    assert.equal((reconstructed.properties as Record<string, unknown>).erfNumber, 'ERF-1001');
  });

  it('reconstructs direct { type, geometry, properties } documents', () => {
    const reconstructed = reconstructImportedTileFeature('doc-direct', {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [18.42, -33.92] },
      properties: { name: 'Direct Parcel' },
    });
    assert.ok(reconstructed);
    assert.equal(reconstructed.id, 'doc-direct');
    assert.equal((reconstructed.properties as Record<string, unknown>).name, 'Direct Parcel');
  });

  it('returns null when geometry is missing or invalid', () => {
    assert.equal(reconstructImportedTileFeature('f-bad', { properties: {} }), null);
    assert.equal(reconstructImportedTileFeature('f-empty', undefined), null);
  });
});

describe('createLayerTileHandler HTTP route behavior', () => {
  let server: http.Server | null = null;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  async function startServer(options: {
    db: LayerTileFirestoreLike | null;
    tileCache?: Record<string, TileIndexLike>;
    createTileIndex?: (geojson: GeoJSON.FeatureCollection) => TileIndexLike;
    getContoursGeoJson?: () => unknown;
    getProvincialCadastreGeoJson?: () => unknown;
    getUdzGeoJson?: () => unknown;
  }) {
    const app = express();
    const tileCache = options.tileCache ?? {};

    app.use((req, _res, next) => {
      const role = String(req.headers['x-test-role'] || 'standard_user');
      const tenantHeader = req.headers['x-test-tenant'];
      const tenantId = typeof tenantHeader === 'string' && tenantHeader.length > 0 ? tenantHeader : null;
      (req as unknown as { auth: { identity: { role: string; tenantId: string | null; isSuperAdmin: boolean } } }).auth = {
        identity: {
          role,
          tenantId,
          isSuperAdmin: role === 'super_admin',
        },
      };
      next();
    });

    app.get(
      '/api/tiles/:layerId/:z/:x/:y.pbf',
      createLayerTileHandler({
        getDb: () => options.db,
        tileCache,
        createTileIndex: options.createTileIndex,
        getContoursGeoJson: options.getContoursGeoJson,
        getProvincialCadastreGeoJson: options.getProvincialCadastreGeoJson,
        getUdzGeoJson: options.getUdzGeoJson,
      }),
    );

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server!.address();
    assert.ok(addr && typeof addr !== 'string');
    return { port: addr.port, tileCache };
  }

  it('returns HTTP 400 JSON for invalid coordinates without touching Firestore', async () => {
    let dbReads = 0;
    const db: LayerTileFirestoreLike = {
      collection: () => ({
        doc: () => ({
          get: async () => {
            dbReads += 1;
            return { exists: false, data: () => undefined };
          },
          collection: () => ({
            get: async () => {
              dbReads += 1;
              return { docs: [] };
            },
          }),
        }),
      }),
    };

    const { port } = await startServer({ db });

    for (const badPath of [
      '/api/tiles/layer-a/-1/0/0.pbf',
      '/api/tiles/layer-a/21/0/0.pbf',
      '/api/tiles/layer-a/0/1/0.pbf',
      '/api/tiles/layer-a/0/0/1.pbf',
      '/api/tiles/layer-a/NaN/0/0.pbf',
      '/api/tiles/layer-a/1.5/0/0.pbf',
    ]) {
      const res = await httpGet(port, badPath, { 'x-test-tenant': 'tenant-a' });
      assert.equal(res.status, 400, `Expected 400 for ${badPath}`);
      const payload = JSON.parse(res.body.toString('utf8')) as { code: string; error: string };
      assert.equal(payload.code, 'INVALID_TILE_COORDINATES');
    }

    assert.equal(dbReads, 0, 'Invalid tile coordinates must fail before any Firestore lookup');
  });

  it('loads features from imported_geojson/{layerId}/features subcollection and returns HTTP 200 PBF', async () => {
    const db: LayerTileFirestoreLike = {
      collection: () => ({
        doc: (layerId) => ({
          get: async () => {
            if (layerId === 'import-layer-csv-1') {
              return {
                exists: true,
                data: () => ({
                  id: layerId,
                  tenantId: 'tenant-alpha',
                  featureCount: 2,
                  featuresReady: true,
                  featuresVersion: 1,
                }),
              };
            }
            return { exists: false, data: () => undefined };
          },
          collection: (sub) => ({
            get: async () => {
              if (layerId === 'import-layer-csv-1' && sub === 'features') {
                return {
                  docs: [
                    {
                      id: 'f-0',
                      data: () => ({
                        id: 'f-0',
                        feature: {
                          type: 'Feature',
                          geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                          properties: { label: 'SUBCOLLECTION-CSV-PARCEL-0' },
                        },
                      }),
                    },
                    {
                      id: 'f-1',
                      data: () => ({
                        type: 'Feature',
                        geometry: { type: 'Point', coordinates: [18.4255, -33.9255] },
                        properties: { label: 'SUBCOLLECTION-DIRECT-PARCEL-1' },
                      }),
                    },
                  ],
                };
              }
              return { docs: [] };
            },
          }),
        }),
      }),
    };

    const { port } = await startServer({ db });

    const res = await httpGet(port, '/api/tiles/import-layer-csv-1/0/0/0.pbf', {
      'x-test-tenant': 'tenant-alpha',
    });
    assert.equal(res.status, 200);
    assert.ok(String(res.headers['content-type']).includes('application/x-protobuf'));
    const raw = res.body.toString('latin1');
    assert.ok(raw.includes('import-layer-csv-1'), 'MVT must encode layer under layerId');
    assert.ok(raw.includes('SUBCOLLECTION-CSV-PARCEL-0'));
    assert.ok(raw.includes('SUBCOLLECTION-DIRECT-PARCEL-1'));
  });

  it('preserves legacy parent data.geojson and data.features fallbacks when subcollection is empty', async () => {
    const db: LayerTileFirestoreLike = {
      collection: () => ({
        doc: (layerId) => ({
          get: async () => {
            if (layerId === 'legacy-geojson-layer') {
              return {
                exists: true,
                data: () => ({
                  tenantId: 'tenant-alpha',
                  geojson: {
                    type: 'FeatureCollection',
                    features: [
                      {
                        type: 'Feature',
                        geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                        properties: { label: 'LEGACY-PARENT-GEOJSON' },
                      },
                    ],
                  },
                }),
              };
            }
            if (layerId === 'legacy-features-layer') {
              return {
                exists: true,
                data: () => ({
                  tenantId: 'tenant-alpha',
                  features: [
                    {
                      type: 'Feature',
                      geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                      properties: { label: 'LEGACY-PARENT-FEATURES' },
                    },
                  ],
                }),
              };
            }
            return { exists: false, data: () => undefined };
          },
          collection: () => ({
            get: async () => ({ docs: [] }),
          }),
        }),
      }),
    };

    const { port } = await startServer({ db });

    const resGeo = await httpGet(port, '/api/tiles/legacy-geojson-layer/0/0/0.pbf', {
      'x-test-tenant': 'tenant-alpha',
    });
    assert.equal(resGeo.status, 200);
    assert.ok(resGeo.body.toString('latin1').includes('LEGACY-PARENT-GEOJSON'));

    const resFeat = await httpGet(port, '/api/tiles/legacy-features-layer/0/0/0.pbf', {
      'x-test-tenant': 'tenant-alpha',
    });
    assert.equal(resFeat.status, 200);
    assert.ok(resFeat.body.toString('latin1').includes('LEGACY-PARENT-FEATURES'));
  });

  it('enforces 403 TENANT_MISMATCH before reading subcollection and isolates super_admin cache', async () => {
    let subcollectionReads = 0;
    const db: LayerTileFirestoreLike = {
      collection: () => ({
        doc: () => ({
          get: async () => ({
            exists: true,
            data: () => ({ tenantId: 'tenant-beta' }),
          }),
          collection: () => ({
            get: async () => {
              subcollectionReads += 1;
              return {
                docs: [
                  {
                    id: 'f-0',
                    data: () => ({
                      feature: {
                        type: 'Feature',
                        geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                        properties: { label: 'SECRET-BETA-FEATURE' },
                      },
                    }),
                  },
                ],
              };
            },
          }),
        }),
      }),
    };

    const { port } = await startServer({ db });

    // Super admin warms its own bucket first
    const superRes = await httpGet(port, '/api/tiles/beta-private/0/0/0.pbf', {
      'x-test-role': 'super_admin',
      'x-test-tenant': 'tenant-alpha',
    });
    assert.equal(superRes.status, 200);
    assert.ok(superRes.body.toString('latin1').includes('SECRET-BETA-FEATURE'));
    assert.equal(subcollectionReads, 1);

    // Tenant alpha caller must still receive 403 without reading subcollection
    const alphaRes = await httpGet(port, '/api/tiles/beta-private/0/0/0.pbf', {
      'x-test-role': 'standard_user',
      'x-test-tenant': 'tenant-alpha',
    });
    assert.equal(alphaRes.status, 403);
    assert.equal(JSON.parse(alphaRes.body.toString('utf8')).code, 'TENANT_MISMATCH');
    assert.equal(subcollectionReads, 1, 'Forbidden caller must not trigger subcollection read');
  });

  it('coalesces 10 concurrent cold-cache requests into 1 Firestore read and 1 geojson-vt build', async () => {
    let parentReads = 0;
    let subcollectionReads = 0;
    let indexBuilds = 0;

    const db: LayerTileFirestoreLike = {
      collection: () => ({
        doc: () => ({
          get: async () => {
            parentReads += 1;
            await new Promise((r) => setTimeout(r, 20));
            return {
              exists: true,
              data: () => ({ tenantId: 'tenant-burst', featureCount: 1 }),
            };
          },
          collection: () => ({
            get: async () => {
              subcollectionReads += 1;
              await new Promise((r) => setTimeout(r, 20));
              return {
                docs: [
                  {
                    id: 'f-0',
                    data: () => ({
                      feature: {
                        type: 'Feature',
                        geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                        properties: { label: 'BURST-PARCEL' },
                      },
                    }),
                  },
                ],
              };
            },
          }),
        }),
      }),
    };

    const { port } = await startServer({
      db,
      createTileIndex: (geojson) => {
        indexBuilds += 1;
        return new geojsonvt(geojson, { maxZoom: 20, indexMaxZoom: 7 }) as unknown as TileIndexLike;
      },
    });

    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        httpGet(port, '/api/tiles/burst-layer/0/0/0.pbf', {
          'x-test-tenant': 'tenant-burst',
        }),
      ),
    );

    for (const res of responses) {
      assert.equal(res.status, 200);
      assert.ok(res.body.toString('latin1').includes('BURST-PARCEL'));
    }

    assert.equal(parentReads, 1, '10 concurrent cold requests must trigger exactly 1 parent read');
    assert.equal(subcollectionReads, 1, '10 concurrent cold requests must trigger exactly 1 subcollection read');
    assert.equal(indexBuilds, 1, '10 concurrent cold requests must trigger exactly 1 geojson-vt index build');
  });

  it('serves fresh features immediately after invalidateLayerTileCache evicts the layer', async () => {
    let version = 1;
    const db: LayerTileFirestoreLike = {
      collection: () => ({
        doc: () => ({
          get: async () => ({
            exists: true,
            data: () => ({ tenantId: 'tenant-inv', featuresVersion: version }),
          }),
          collection: () => ({
            get: async () => ({
              docs: [
                {
                  id: 'f-0',
                  data: () => ({
                    feature: {
                      type: 'Feature',
                      geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                      properties: { label: `LAYER-VERSION-${version}` },
                    },
                  }),
                },
              ],
            }),
          }),
        }),
      }),
    };

    const { port, tileCache } = await startServer({ db });

    const first = await httpGet(port, '/api/tiles/overlay-live/0/0/0.pbf', {
      'x-test-tenant': 'tenant-inv',
    });
    assert.equal(first.status, 200);
    assert.ok(first.body.toString('latin1').includes('LAYER-VERSION-1'));

    // Mutate backing features and invalidate cache
    version = 2;
    const removed = invalidateLayerTileCache(tileCache, ['overlay-live']);
    assert.equal(removed, 1);

    const second = await httpGet(port, '/api/tiles/overlay-live/0/0/0.pbf', {
      'x-test-tenant': 'tenant-inv',
    });
    assert.equal(second.status, 200);
    assert.ok(second.body.toString('latin1').includes('LAYER-VERSION-2'));
    assert.ok(!second.body.toString('latin1').includes('LAYER-VERSION-1'));
  });

  it('serves contours fallback PBF tiles under lowercase contours and returns 204 outside extent', async () => {
    const { port } = await startServer({
      db: null,
      getContoursGeoJson: () => COCT_CONTOURS_SEED_GEOJSON,
    });

    // Tile covering Cape Town Table Mountain at z=0
    const populated = await httpGet(port, '/api/tiles/contours/0/0/0.pbf', {
      'x-test-tenant': 'tenant-alpha',
    });
    assert.equal(populated.status, 200);
    assert.ok(String(populated.headers['content-type']).includes('application/x-protobuf'));
    const raw = populated.body.toString('latin1');
    assert.ok(raw.includes('contours'), 'MVT layer name must be lowercase contours');

    // Valid tile in the far northwest Pacific (z=10, x=0, y=0) has no Cape Town contours -> 204
    const emptyExtent = await httpGet(port, '/api/tiles/contours/10/0/0.pbf', {
      'x-test-tenant': 'tenant-alpha',
    });
    assert.equal(emptyExtent.status, 204);
  });

  it('aligns MapPage.tsx contours source-layer to lowercase contours', () => {
    const mapPageSource = fs.readFileSync(
      path.join(repoRoot, 'src/pages/app/MapPage.tsx'),
      'utf8',
    );
    assert.ok(
      mapPageSource.includes('tiles={[resolveApiUrl("/api/tiles/contours/{z}/{x}/{y}.pbf")]}'),
      'MapPage.tsx must request /api/tiles/contours/{z}/{x}/{y}.pbf',
    );
    assert.ok(
      mapPageSource.includes('source-layer="contours"'),
      'MapPage.tsx must use lowercase source-layer="contours" matching the MVT layer name',
    );
    assert.ok(
      !mapPageSource.includes('source-layer="Contours"'),
      'MapPage.tsx must not use mismatched capitalized source-layer="Contours"',
    );
  });
});
