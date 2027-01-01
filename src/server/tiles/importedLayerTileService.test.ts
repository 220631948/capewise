/**
 * ============================================================
 * FILE: src/server/tiles/importedLayerTileService.test.ts
 * PURPOSE:
 *   Unit and HTTP integration tests for `ImportedLayerTileService`
 *   covering coordinate validation, spatial-bucketed Firestore querying,
 *   legacy unbackfilled fallback, missing composite-index fallback,
 *   single-flight concurrency coalescing, versioned cache invalidation,
 *   tenant isolation, bounded LRU eviction, and canonical registry encoding.
 *
 * RESPONSIBILITIES:
 *   - Assert invalid z/x/y coordinates return invalid_coords / HTTP 400
 *     with zero Firestore reads
 *   - Assert newly imported layers query only intersecting z13 spatial
 *     buckets with `featuresVersion` filtering and return HTTP 200 PBF
 *   - Assert legacy unbackfilled layers (lacking `spatialBuckets`) and
 *     missing composite index (`FAILED_PRECONDITION`) layers still return
 *     HTTP 200 PBF via safe fallback
 *   - Assert 20 concurrent misses for the same bucket coalesce into 1
 *     Firestore query and 1 geojson-vt index build
 *   - Assert overwriting `targetLayerId` increments `featuresVersion`,
 *     excludes stale v1 features, invalidates local caches immediately,
 *     and naturally misses on a second backend instance
 *   - Assert TENANT_MISMATCH returns HTTP 403 before reading `features`
 *   - Assert bounded LRU eviction and canonical `contours` / reference
 *     layer resolution
 * ============================================================
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import express from 'express';
import {
  createImportedLayerTileService,
  parseAndValidateTileCoords,
  type ImportedLayerFeatureDocLike,
  type ImportedLayerFirestoreLike,
  type ImportedLayerQueryLike,
} from './importedLayerTileService.ts';
import {
  computeDocumentSpatialBuckets,
  lonLatToTileXY,
} from './spatialBuckets.ts';

interface MockLayerState {
  parent: Record<string, unknown>;
  features: Map<string, Record<string, unknown>>;
}

interface QueryLogEntry {
  layerId: string;
  filters: Array<{ field: string; op: string; value: unknown }>;
  limitValue?: number;
  docsRead: number;
}

interface MockImportedFirestoreOptions {
  delayMs?: number;
  throwIndexError?: boolean;
}

function createMockImportedFirestore(
  initialLayers: Record<string, MockLayerState>,
  options: MockImportedFirestoreOptions = {},
) {
  const layers = new Map<string, MockLayerState>(Object.entries(initialLayers));
  const parentReads: string[] = [];
  const queryLog: QueryLogEntry[] = [];
  let totalFeatureDocsRead = 0;

  function makeFeaturesQuery(
    layerId: string,
    filters: Array<{ field: string; op: string; value: unknown }> = [],
    limitValue?: number,
  ): ImportedLayerQueryLike {
    return {
      where(fieldPath: string, opStr: string, value: unknown) {
        return makeFeaturesQuery(
          layerId,
          [...filters, { field: fieldPath, op: opStr, value }],
          limitValue,
        );
      },
      select() {
        return makeFeaturesQuery(layerId, filters, limitValue);
      },
      limit(n: number) {
        return makeFeaturesQuery(layerId, filters, n);
      },
      async get() {
        if (options.delayMs) {
          await new Promise((resolve) => setTimeout(resolve, options.delayMs));
        }

        const hasSpatialBucketFilter = filters.some(
          (f) => f.field === 'spatialBuckets' && f.op === 'array-contains',
        );
        const hasVersionFilter = filters.some(
          (f) => f.field === 'featuresVersion' && f.op === '==',
        );
        if (options.throwIndexError && hasSpatialBucketFilter && hasVersionFilter) {
          throw Object.assign(
            new Error('9 FAILED_PRECONDITION: The query requires a composite index.'),
            { code: 9 },
          );
        }

        const layer = layers.get(layerId);
        const entries = layer ? Array.from(layer.features.entries()) : [];
        let matched = entries.filter(([, data]) => {
          for (const f of filters) {
            if (f.op === '==') {
              if (data[f.field] !== f.value) return false;
            } else if (f.op === 'array-contains') {
              const arr = data[f.field];
              if (!Array.isArray(arr) || !arr.includes(f.value)) return false;
            }
          }
          return true;
        });

        if (typeof limitValue === 'number') {
          matched = matched.slice(0, limitValue);
        }

        const docs: ImportedLayerFeatureDocLike[] = matched.map(([id, data]) => ({
          id,
          data: () => data,
        }));

        totalFeatureDocsRead += docs.length;
        queryLog.push({
          layerId,
          filters,
          limitValue,
          docsRead: docs.length,
        });

        return {
          empty: docs.length === 0,
          size: docs.length,
          docs,
          forEach(cb) {
            for (const d of docs) cb(d);
          },
        };
      },
    };
  }

  const db: ImportedLayerFirestoreLike = {
    collection(name: string) {
      assert.equal(name, 'imported_geojson');
      return {
        doc(layerId: string) {
          return {
            async get() {
              if (options.delayMs) {
                await new Promise((resolve) => setTimeout(resolve, options.delayMs));
              }
              parentReads.push(layerId);
              const layer = layers.get(layerId);
              return {
                exists: Boolean(layer),
                data: () => layer?.parent,
              };
            },
            collection(subName: string) {
              assert.equal(subName, 'features');
              return makeFeaturesQuery(layerId);
            },
          };
        },
      };
    },
  };

  return {
    db,
    layers,
    parentReads,
    queryLog,
    getTotalFeatureDocsRead: () => totalFeatureDocsRead,
  };
}

function makePointFeatureDoc(
  id: string,
  lng: number,
  lat: number,
  label: string,
  options?: { version?: number; includeBuckets?: boolean },
): Record<string, unknown> {
  const feature: GeoJSON.Feature = {
    type: 'Feature',
    id,
    geometry: { type: 'Point', coordinates: [lng, lat] },
    properties: { label },
  };
  const doc: Record<string, unknown> = {
    id,
    type: 'Feature',
    geometry: feature.geometry,
    properties: feature.properties,
    feature,
  };
  if (options?.includeBuckets !== false) {
    doc.spatialBuckets = computeDocumentSpatialBuckets({
      geometry: feature.geometry,
    });
  }
  if (typeof options?.version === 'number') {
    doc.featuresVersion = options.version;
  }
  return doc;
}

describe('parseAndValidateTileCoords', () => {
  it('accepts valid z/x/y within 0 <= z <= 20 and 0 <= x,y < 2^z', () => {
    assert.deepEqual(parseAndValidateTileCoords(0, 0, 0), { valid: true, z: 0, x: 0, y: 0 });
    assert.deepEqual(parseAndValidateTileCoords('13', '4515', '4922'), {
      valid: true,
      z: 13,
      x: 4515,
      y: 4922,
    });
    assert.deepEqual(parseAndValidateTileCoords(20, Math.pow(2, 20) - 1, Math.pow(2, 20) - 1), {
      valid: true,
      z: 20,
      x: 1048575,
      y: 1048575,
    });
  });

  it('rejects NaN, floats, negative values, z > 20, and out-of-range x/y', () => {
    const invalidCases: Array<[number | string, number | string, number | string]> = [
      ['NaN', '0', '0'],
      ['13', 'abc', '0'],
      ['-1', '0', '0'],
      ['21', '0', '0'],
      ['13.5', '0', '0'],
      ['0', '1', '0'],
      ['0', '0', '1'],
      ['2', '4', '0'],
      ['2', '0', '-1'],
      ['', '0', '0'],
    ];
    for (const [z, x, y] of invalidCases) {
      const res = parseAndValidateTileCoords(z, x, y);
      assert.equal(res.valid, false, `expected (${z}/${x}/${y}) to be rejected`);
    }
  });
});

describe('ImportedLayerTileService', () => {
  it('rejects invalid coordinates with zero Firestore reads', async () => {
    const mock = createMockImportedFirestore({});
    const service = createImportedLayerTileService();

    const res = await service.getTilePbf({
      db: mock.db,
      layerId: 'import-layer-1',
      z: '25',
      x: '0',
      y: '0',
      callerTenant: 'tenant-1',
      isSuper: false,
    });

    assert.equal(res.status, 'invalid_coords');
    assert.equal(mock.parentReads.length, 0);
    assert.equal(mock.queryLog.length, 0);
  });

  it('queries only intersecting z13 spatial buckets for newly imported layers', async () => {
    // Two distant points in Cape Town (CBD vs Somerset West) in different z13 buckets
    const cbdTile = lonLatToTileXY(18.4241, -33.9249, 13);
    const mock = createMockImportedFirestore({
      'import-layer-cbd': {
        parent: { tenantId: 'tenant-1', featuresVersion: 1 },
        features: new Map([
          ['f-0', makePointFeatureDoc('f-0', 18.4241, -33.9249, 'CBD-PARCEL', { version: 1 })],
          ['f-1', makePointFeatureDoc('f-1', 18.8433, -34.0825, 'SOMERSET-PARCEL', { version: 1 })],
        ]),
      },
    });

    const service = createImportedLayerTileService();
    const res = await service.getTilePbf({
      db: mock.db,
      layerId: 'import-layer-cbd',
      z: 13,
      x: cbdTile.x,
      y: cbdTile.y,
      callerTenant: 'tenant-1',
      isSuper: false,
    });

    assert.equal(res.status, 'ok');
    assert.equal(res.sourceLayer, 'import-layer-cbd');
    assert.ok(res.pbf.toString('latin1').includes('CBD-PARCEL'));
    assert.ok(!res.pbf.toString('latin1').includes('SOMERSET-PARCEL'));
    assert.equal(mock.getTotalFeatureDocsRead(), 1, 'must only read intersecting bucket doc');
    assert.equal(mock.queryLog.length, 1);
    assert.deepEqual(mock.queryLog[0].filters, [
      { field: 'featuresVersion', op: '==', value: 1 },
      { field: 'spatialBuckets', op: 'array-contains', value: `z13/${cbdTile.x}/${cbdTile.y}` },
    ]);
  });

  it('renders legacy unbackfilled layers lacking spatialBuckets via safe fallback', async () => {
    const cbdTile = lonLatToTileXY(18.4241, -33.9249, 13);
    const mock = createMockImportedFirestore({
      'legacy-layer': {
        parent: { tenantId: 'tenant-1' },
        features: new Map([
          [
            'f-0',
            makePointFeatureDoc('f-0', 18.4241, -33.9249, 'LEGACY-UNBACKFILLED', {
              includeBuckets: false,
            }),
          ],
        ]),
      },
      'versioned-unbackfilled-layer': {
        parent: { tenantId: 'tenant-1', featuresVersion: 1 },
        features: new Map([
          [
            'f-0',
            makePointFeatureDoc('f-0', 18.4241, -33.9249, 'VERSIONED-UNBACKFILLED', {
              version: 1,
              includeBuckets: false,
            }),
          ],
        ]),
      },
    });

    const service = createImportedLayerTileService();
    const res = await service.getTilePbf({
      db: mock.db,
      layerId: 'legacy-layer',
      z: 13,
      x: cbdTile.x,
      y: cbdTile.y,
      callerTenant: 'tenant-1',
      isSuper: false,
    });

    assert.equal(res.status, 'ok');
    assert.ok(res.pbf.toString('latin1').includes('LEGACY-UNBACKFILLED'));

    const versionedRes = await service.getTilePbf({
      db: mock.db,
      layerId: 'versioned-unbackfilled-layer',
      z: 13,
      x: cbdTile.x,
      y: cbdTile.y,
      callerTenant: 'tenant-1',
      isSuper: false,
    });

    assert.equal(versionedRes.status, 'ok');
    assert.ok(versionedRes.pbf.toString('latin1').includes('VERSIONED-UNBACKFILLED'));
  });

  it('applies featuresVersion filter before limit in fallback and excludes unversioned orphans', async () => {
    const cbdTile = lonLatToTileXY(18.4241, -33.9249, 13);
    const mock = createMockImportedFirestore(
      {
        'crowded-fallback-layer': {
          parent: { tenantId: 'tenant-1', featuresVersion: 2 },
          features: new Map([
            ['f-0', makePointFeatureDoc('f-0', 18.4241, -33.9249, 'STALE-V1-A', { version: 1 })],
            ['f-1', makePointFeatureDoc('f-1', 18.4242, -33.925, 'STALE-V1-B', { version: 1 })],
            ['f-2', makePointFeatureDoc('f-2', 18.4243, -33.9251, 'UNVERSIONED-ORPHAN')],
            ['f-3', makePointFeatureDoc('f-3', 18.4244, -33.9252, 'CURRENT-V2-A', { version: 2 })],
            ['f-4', makePointFeatureDoc('f-4', 18.4245, -33.9253, 'CURRENT-V2-B', { version: 2 })],
          ]),
        },
      },
      { throwIndexError: true },
    );

    const service = createImportedLayerTileService({
      legacyFallbackLimit: 2,
      logger: { warn: () => {} },
    });
    const res = await service.getTilePbf({
      db: mock.db,
      layerId: 'crowded-fallback-layer',
      z: 13,
      x: cbdTile.x,
      y: cbdTile.y,
      callerTenant: 'tenant-1',
      isSuper: false,
    });

    assert.equal(res.status, 'ok');
    const decoded = res.pbf.toString('latin1');
    assert.ok(decoded.includes('CURRENT-V2-A'));
    assert.ok(decoded.includes('CURRENT-V2-B'));
    assert.ok(!decoded.includes('STALE-V1-A'));
    assert.ok(!decoded.includes('UNVERSIONED-ORPHAN'));

    const fallbackQuery = mock.queryLog.find((entry) => entry.limitValue === 2);
    assert.ok(fallbackQuery, 'fallback query must execute with legacyFallbackLimit');
    assert.deepEqual(fallbackQuery.filters, [{ field: 'featuresVersion', op: '==', value: 2 }]);
  });

  it('falls back gracefully on FAILED_PRECONDITION missing composite index errors', async () => {
    const cbdTile = lonLatToTileXY(18.4241, -33.9249, 13);
    const mock = createMockImportedFirestore(
      {
        'index-rollout-layer': {
          parent: { tenantId: 'tenant-1', featuresVersion: 2 },
          features: new Map([
            ['f-0', makePointFeatureDoc('f-0', 18.4241, -33.9249, 'ROLLOUT-V2', { version: 2 })],
            ['f-1', makePointFeatureDoc('f-1', 18.4242, -33.925, 'STALE-V1', { version: 1 })],
          ]),
        },
      },
      { throwIndexError: true },
    );

    const service = createImportedLayerTileService({ logger: { warn: () => {} } });
    const res = await service.getTilePbf({
      db: mock.db,
      layerId: 'index-rollout-layer',
      z: 13,
      x: cbdTile.x,
      y: cbdTile.y,
      callerTenant: 'tenant-1',
      isSuper: false,
    });

    assert.equal(res.status, 'ok');
    assert.ok(res.pbf.toString('latin1').includes('ROLLOUT-V2'));
    assert.ok(
      !res.pbf.toString('latin1').includes('STALE-V1'),
      'fallback must still exclude older featuresVersion documents',
    );
  });

  it('coalesces 20 concurrent cold-cache requests for the same bucket into ONE Firestore query', async () => {
    const cbdTile = lonLatToTileXY(18.4241, -33.9249, 13);
    const mock = createMockImportedFirestore(
      {
        'coalesce-layer': {
          parent: { tenantId: 'tenant-1', featuresVersion: 1 },
          features: new Map([
            ['f-0', makePointFeatureDoc('f-0', 18.4241, -33.9249, 'COALESCED-FEATURE', { version: 1 })],
          ]),
        },
      },
      { delayMs: 25 },
    );

    const service = createImportedLayerTileService();
    // 20 concurrent requests at z14 inside the same z13 bucket
    const requests = Array.from({ length: 20 }, (_, i) =>
      service.getTilePbf({
        db: mock.db,
        layerId: 'coalesce-layer',
        z: 14,
        x: cbdTile.x * 2 + (i % 2),
        y: cbdTile.y * 2 + Math.floor((i % 4) / 2),
        callerTenant: 'tenant-1',
        isSuper: false,
      }),
    );

    const results = await Promise.all(requests);
    assert.ok(results.some((r) => r.status === 'ok'));
    assert.equal(mock.parentReads.length, 1, 'concurrent parent metadata lookups must coalesce');
    assert.equal(mock.queryLog.length, 1, '20 concurrent bucket misses must trigger 1 Firestore query');
    assert.equal(service.getCacheStats().inFlightBuckets, 0);
  });

  it('excludes stale features after targetLayerId overwrite across single and multi-instance caches', async () => {
    const cbdTile = lonLatToTileXY(18.4241, -33.9249, 13);
    const mock = createMockImportedFirestore({
      'overlay-target': {
        parent: { tenantId: 'tenant-1', featuresVersion: 1 },
        features: new Map([
          ['f-0', makePointFeatureDoc('f-0', 18.4241, -33.9249, 'V1-PARCEL-A', { version: 1 })],
          ['f-1', makePointFeatureDoc('f-1', 18.4242, -33.925, 'V1-ORPHAN-B', { version: 1 })],
        ]),
      },
    });

    let clock = 1_000_000;
    const localInstance = createImportedLayerTileService({ now: () => clock, parentMetaTtlMs: 5_000 });
    const remoteInstance = createImportedLayerTileService({ now: () => clock, parentMetaTtlMs: 5_000 });

    // Warm both instances on v1
    const v1Local = await localInstance.getTilePbf({
      db: mock.db,
      layerId: 'overlay-target',
      z: 13,
      x: cbdTile.x,
      y: cbdTile.y,
      callerTenant: 'tenant-1',
      isSuper: false,
    });
    const v1Remote = await remoteInstance.getTilePbf({
      db: mock.db,
      layerId: 'overlay-target',
      z: 13,
      x: cbdTile.x,
      y: cbdTile.y,
      callerTenant: 'tenant-1',
      isSuper: false,
    });
    assert.equal(v1Local.status, 'ok');
    assert.equal(v1Remote.status, 'ok');
    assert.ok(v1Local.pbf.toString('latin1').includes('V1-ORPHAN-B'));

    // Simulate overwrite to v2 with only 1 feature (f-1 stays orphaned at v1 in Firestore)
    const layerState = mock.layers.get('overlay-target')!;
    layerState.features.set(
      'f-0',
      makePointFeatureDoc('f-0', 18.4241, -33.9249, 'V2-ENRICHED-A', { version: 2 }),
    );
    layerState.parent = { tenantId: 'tenant-1', featuresVersion: 2 };

    // Local instance invalidates immediately
    const removed = localInstance.invalidateLayers(['overlay-target']);
    assert.ok(removed > 0);

    const v2Local = await localInstance.getTilePbf({
      db: mock.db,
      layerId: 'overlay-target',
      z: 13,
      x: cbdTile.x,
      y: cbdTile.y,
      callerTenant: 'tenant-1',
      isSuper: false,
    });
    assert.equal(v2Local.status, 'ok');
    assert.ok(v2Local.pbf.toString('latin1').includes('V2-ENRICHED-A'));
    assert.ok(
      !v2Local.pbf.toString('latin1').includes('V1-ORPHAN-B'),
      'stale v1 feature f-1 must be excluded by featuresVersion == 2',
    );

    // Remote instance naturally detects v2 once short parentMeta TTL expires
    clock += 6_000;
    const v2Remote = await remoteInstance.getTilePbf({
      db: mock.db,
      layerId: 'overlay-target',
      z: 13,
      x: cbdTile.x,
      y: cbdTile.y,
      callerTenant: 'tenant-1',
      isSuper: false,
    });
    assert.equal(v2Remote.status, 'ok');
    assert.ok(v2Remote.pbf.toString('latin1').includes('V2-ENRICHED-A'));
    assert.ok(!v2Remote.pbf.toString('latin1').includes('V1-ORPHAN-B'));
  });

  it('enforces TENANT_MISMATCH before reading features subcollection and isolates super_admin', async () => {
    const cbdTile = lonLatToTileXY(18.4241, -33.9249, 13);
    const mock = createMockImportedFirestore({
      'private-beta-layer': {
        parent: { tenantId: 'tenant-beta', featuresVersion: 1 },
        features: new Map([
          ['f-0', makePointFeatureDoc('f-0', 18.4241, -33.9249, 'SECRET-BETA', { version: 1 })],
        ]),
      },
    });

    const service = createImportedLayerTileService();

    // Super admin warms the cache first
    const superRes = await service.getTilePbf({
      db: mock.db,
      layerId: 'private-beta-layer',
      z: 13,
      x: cbdTile.x,
      y: cbdTile.y,
      callerTenant: 'tenant-alpha',
      isSuper: true,
    });
    assert.equal(superRes.status, 'ok');
    assert.ok(superRes.pbf.toString('latin1').includes('SECRET-BETA'));
    const queriesAfterSuper = mock.queryLog.length;

    // Non-admin from tenant-alpha must be rejected with 403 TENANT_MISMATCH without reading features
    const alphaRes = await service.getTilePbf({
      db: mock.db,
      layerId: 'private-beta-layer',
      z: 13,
      x: cbdTile.x,
      y: cbdTile.y,
      callerTenant: 'tenant-alpha',
      isSuper: false,
    });
    assert.equal(alphaRes.status, 'forbidden');
    assert.equal(alphaRes.code, 'TENANT_MISMATCH');
    assert.equal(mock.queryLog.length, queriesAfterSuper, 'must not read features subcollection on TENANT_MISMATCH');
  });

  it('fails closed with TENANT_MISMATCH when imported_geojson lacks or has empty tenantId for non-super callers', async () => {
    const cbdTile = lonLatToTileXY(18.4241, -33.9249, 13);
    const mock = createMockImportedFirestore({
      'unstamped-layer': {
        parent: { featuresVersion: 1 },
        features: new Map([
          ['f-0', makePointFeatureDoc('f-0', 18.4241, -33.9249, 'UNSTAMPED-PARCEL', { version: 1 })],
        ]),
      },
      'empty-tenant-layer': {
        parent: { tenantId: '   ', featuresVersion: 1 },
        features: new Map([
          ['f-0', makePointFeatureDoc('f-0', 18.4241, -33.9249, 'EMPTY-TENANT-PARCEL', { version: 1 })],
        ]),
      },
    });

    const service = createImportedLayerTileService();

    for (const layerId of ['unstamped-layer', 'empty-tenant-layer']) {
      const nonSuperRes = await service.getTilePbf({
        db: mock.db,
        layerId,
        z: 13,
        x: cbdTile.x,
        y: cbdTile.y,
        callerTenant: 'tenant-alpha',
        isSuper: false,
      });
      assert.equal(nonSuperRes.status, 'forbidden');
      assert.equal(nonSuperRes.code, 'TENANT_MISMATCH');

      const superRes = await service.getTilePbf({
        db: mock.db,
        layerId,
        z: 13,
        x: cbdTile.x,
        y: cbdTile.y,
        callerTenant: null,
        isSuper: true,
      });
      assert.equal(superRes.status, 'ok');
    }
  });

  it('shares a single public referenceIndexCache entry per public reference layer across 20 tenants', async () => {
    const cbdTile = lonLatToTileXY(18.4241, -33.9249, 13);
    const mock = createMockImportedFirestore({});
    let cadastreCalls = 0;
    let udzCalls = 0;

    const service = createImportedLayerTileService({
      referenceProviders: {
        provincial_cadastre: () => {
          cadastreCalls += 1;
          return {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 'cad-1',
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: { ERF_NO: 'CAD-1' },
              },
            ],
          };
        },
        coct_udz: () => {
          udzCalls += 1;
          return {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 'udz-1',
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: { ZONE: 'UDZ-CBD' },
              },
            ],
          };
        },
      },
    });

    for (let i = 0; i < 20; i += 1) {
      const tenant = `tenant-${i}`;
      const cadRes = await service.getTilePbf({
        db: mock.db,
        layerId: 'wcg-provincial-cadastre',
        z: 13,
        x: cbdTile.x,
        y: cbdTile.y,
        callerTenant: tenant,
        isSuper: false,
      });
      assert.equal(cadRes.status, 'ok');
      assert.ok(cadRes.pbf.toString('latin1').includes('CAD-1'));

      const udzRes = await service.getTilePbf({
        db: mock.db,
        layerId: 'cct-udz-boundary',
        z: 13,
        x: cbdTile.x,
        y: cbdTile.y,
        callerTenant: tenant,
        isSuper: false,
      });
      assert.equal(udzRes.status, 'ok');
      assert.ok(udzRes.pbf.toString('latin1').includes('UDZ-CBD'));
    }

    assert.equal(cadastreCalls, 1, 'provincial_cadastre provider must only be invoked once across 20 tenants');
    assert.equal(udzCalls, 1, 'coct_udz provider must only be invoked once across 20 tenants');
    const stats = service.getCacheStats();
    assert.equal(stats.referenceIndexes.size, 2, '20 tenants must share at most 2 referenceIndexCache entries');
    assert.equal(stats.referenceIndexes.evictions, 0);
  });

  it('enforces bounded LRU eviction caps on bucket and PBF caches', async () => {
    const mock = createMockImportedFirestore({
      'lru-layer': {
        parent: { tenantId: 'tenant-1', featuresVersion: 1 },
        features: new Map([
          ['f-0', makePointFeatureDoc('f-0', 18.42, -33.92, 'P0', { version: 1 })],
          ['f-1', makePointFeatureDoc('f-1', 18.62, -33.92, 'P1', { version: 1 })],
          ['f-2', makePointFeatureDoc('f-2', 18.82, -33.92, 'P2', { version: 1 })],
        ]),
      },
    });

    const service = createImportedLayerTileService({
      maxBucketCacheEntries: 2,
      maxPbfCacheEntries: 2,
    });

    const coords = [
      lonLatToTileXY(18.42, -33.92, 13),
      lonLatToTileXY(18.62, -33.92, 13),
      lonLatToTileXY(18.82, -33.92, 13),
    ];

    for (const c of coords) {
      const res = await service.getTilePbf({
        db: mock.db,
        layerId: 'lru-layer',
        z: 13,
        x: c.x,
        y: c.y,
        callerTenant: 'tenant-1',
        isSuper: false,
      });
      assert.equal(res.status, 'ok');
    }

    const stats = service.getCacheStats();
    assert.equal(stats.buckets.size, 2);
    assert.ok(stats.buckets.evictions >= 1);
    assert.equal(stats.pbf.size, 2);
    assert.ok(stats.pbf.evictions >= 1);
  });

  it('resolves contours and reference layers through the canonical registry without casing drift', async () => {
    const mock = createMockImportedFirestore({});

    // Unprovisioned contours returns empty with zero Firestore reads
    const unprovisionedService = createImportedLayerTileService();
    const emptyContours = await unprovisionedService.getTilePbf({
      db: mock.db,
      layerId: 'contours',
      z: 13,
      x: 4515,
      y: 4922,
      callerTenant: 'tenant-1',
      isSuper: false,
    });
    assert.equal(emptyContours.status, 'empty');
    assert.equal(mock.parentReads.length, 0);

    // Configured contour provider encodes under canonical lowercase `contours` even if alias `Contours` is requested
    const provisionedService = createImportedLayerTileService({
      referenceProviders: {
        contours: () => ({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: {
                type: 'LineString',
                coordinates: [
                  [18.42, -33.92],
                  [18.43, -33.93],
                ],
              },
              properties: { elevation_m: 120 },
            },
          ],
        }),
      },
    });
    const tile = lonLatToTileXY(18.4241, -33.9249, 13);
    const contoursRes = await provisionedService.getTilePbf({
      db: mock.db,
      layerId: 'Contours',
      z: 13,
      x: tile.x,
      y: tile.y,
      callerTenant: 'tenant-1',
      isSuper: false,
    });
    assert.equal(contoursRes.status, 'ok');
    assert.equal(contoursRes.sourceLayer, 'contours');
    assert.ok(contoursRes.pbf.toString('latin1').includes('contours'));
  });

  it('rejects prototype-polluting layerIds with zero Firestore reads', async () => {
    const mock = createMockImportedFirestore({});
    const service = createImportedLayerTileService();

    for (const forbiddenId of ['__proto__', 'constructor', 'prototype']) {
      const res = await service.getTilePbf({
        db: mock.db,
        layerId: forbiddenId,
        z: 13,
        x: 4515,
        y: 4923,
        callerTenant: 'tenant-1',
        isSuper: false,
      });
      assert.equal(res.status, 'empty');
    }

    assert.equal(mock.parentReads.length, 0);
    assert.equal(mock.queryLog.length, 0);
  });

  it('HTTP integration: returns 400 invalid coords, 403 tenant mismatch, 200 PBF, and 204 empty', async () => {
    const cbdTile = lonLatToTileXY(18.4241, -33.9249, 13);
    const mock = createMockImportedFirestore({
      'http-layer': {
        parent: { tenantId: 'tenant-alpha', featuresVersion: 1 },
        features: new Map([
          ['f-0', makePointFeatureDoc('f-0', 18.4241, -33.9249, 'HTTP-FEATURE-ALPHA', { version: 1 })],
        ]),
      },
    });

    const service = createImportedLayerTileService();
    const app = express();
    app.get('/api/tiles/:layerId/:z/:x/:y.pbf', async (req, res) => {
      const { layerId, z, x, y } = req.params;
      const callerTenant = String(req.headers['x-test-tenant'] || '') || null;
      const isSuper = req.headers['x-test-role'] === 'super_admin';

      const result = await service.getTilePbf({
        db: mock.db,
        layerId,
        z,
        x,
        y,
        callerTenant,
        isSuper,
      });

      if (result.status === 'invalid_coords') {
        return res.status(400).json({ error: result.error, code: 'INVALID_TILE_COORDINATES' });
      }
      if (result.status === 'forbidden') {
        return res.status(403).json({ error: result.error, code: result.code });
      }
      res.setHeader('Content-Type', 'application/x-protobuf');
      if (result.status === 'empty') {
        return res.status(204).end();
      }
      return res.send(result.pbf);
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const badRes = await fetch(`${base}/api/tiles/http-layer/21/0/0.pbf`, {
        headers: { 'x-test-tenant': 'tenant-alpha' },
      });
      assert.equal(badRes.status, 400);

      const forbiddenRes = await fetch(
        `${base}/api/tiles/http-layer/13/${cbdTile.x}/${cbdTile.y}.pbf`,
        { headers: { 'x-test-tenant': 'tenant-beta' } },
      );
      assert.equal(forbiddenRes.status, 403);

      const okRes = await fetch(
        `${base}/api/tiles/http-layer/13/${cbdTile.x}/${cbdTile.y}.pbf`,
        { headers: { 'x-test-tenant': 'tenant-alpha' } },
      );
      assert.equal(okRes.status, 200);
      const buf = Buffer.from(await okRes.arrayBuffer());
      assert.ok(buf.toString('latin1').includes('HTTP-FEATURE-ALPHA'));

      const emptyRes = await fetch(`${base}/api/tiles/missing-layer/13/0/0.pbf`, {
        headers: { 'x-test-tenant': 'tenant-alpha' },
      });
      assert.equal(emptyRes.status, 204);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('encodes MVT source-layer without dynamic JS property writes (CodeQL js/remote-property-injection)', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const ts = await import('typescript');

    const servicePath = path.resolve(
      process.cwd(),
      'src/server/tiles/importedLayerTileService.ts',
    );
    const sourceText = fs.readFileSync(servicePath, 'utf8');
    const sf = ts.createSourceFile(servicePath, sourceText, ts.ScriptTarget.Latest, true);
    const dynamicPropertyWrites: string[] = [];

    function visit(node: import('typescript').Node) {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'Object' &&
        node.expression.name.text === 'defineProperty' &&
        node.arguments.length >= 2 &&
        !ts.isStringLiteralLike(node.arguments[1])
      ) {
        const pos = sf.getLineAndCharacterOfPosition(node.arguments[1].getStart(sf));
        dynamicPropertyWrites.push(
          `Object.defineProperty at ${pos.line + 1}:${pos.character + 1}`,
        );
      }
      if (ts.isComputedPropertyName(node) && !ts.isStringLiteralLike(node.expression)) {
        const pos = sf.getLineAndCharacterOfPosition(node.expression.getStart(sf));
        dynamicPropertyWrites.push(
          `ComputedPropertyName at ${pos.line + 1}:${pos.character + 1}`,
        );
      }
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isElementAccessExpression(node.left) &&
        !ts.isStringLiteralLike(node.left.argumentExpression) &&
        !ts.isNumericLiteral(node.left.argumentExpression)
      ) {
        const pos = sf.getLineAndCharacterOfPosition(
          node.left.argumentExpression.getStart(sf),
        );
        dynamicPropertyWrites.push(
          `ElementAccessWrite at ${pos.line + 1}:${pos.character + 1}`,
        );
      }
      ts.forEachChild(node, visit);
    }

    visit(sf);
    assert.deepEqual(dynamicPropertyWrites, []);
  });
});
