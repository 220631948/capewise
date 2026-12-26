/**
 * ============================================================
 * FILE: src/server/tiles/layerTileService.test.ts
 * PURPOSE:
 *   Unit tests for `src/server/tiles/layerTileService.ts` verifying
 *   single-flight coalescing, short-TTL negative caching, tenant
 *   isolation (`403 TENANT_MISMATCH`), asynchronous seed loading,
 *   bounded PBF LRU caching, and atomic WCG cadastre index swaps.
 *
 * RESPONSIBILITIES:
 *   - Verify 20 parallel cold misses coalesce into 1 Firestore read and 1 geojsonvt build
 *   - Verify negative caching for unpopulated 204 layers and skip on transient errors
 *   - Verify strict tenant isolation and super_admin cache separation
 *   - Verify atomic WCG hydration swaps cached cadastre indexes with zero cold misses
 *   - Verify PBF cache avoids re-invoking vtpbf.fromGeojsonVt and enforces LRU bounds
 *   - Verify async seed loading uses fs.promises.readFile with zero sync fs calls
 *
 * ARCHITECTURE ROLE:
 *   Verification suite for the extracted generic vector tile service.
 *
 * KEY ELEMENTS:
 *   - createMockLayerFirestore
 *   - Single-flight coalescing test (20 parallel requests)
 *   - Atomic cadastre swap test
 *   - PBF LRU cache test
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - geojson-vt, vt-pbf
 *   - ./layerTileService.ts
 *
 * DATA FLOW:
 *   Input: In-memory mock Firestore docs + synthetic GeoJSON FeatureCollections
 *   Output: Verified LayerTileResult statuses, PBF buffers, call counters, cache stats
 *
 * CHANGE NOTES:
 *   - Uses deterministic synthetic clock for TTL expiration assertions.
 *
 * AI AGENT NOTES:
 *   - Keep all test coordinates in EPSG:4326 [lng, lat] order (Cape Town bounds).
 * ============================================================
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import {
  createLayerTileService,
  type LayerFirestoreLike,
  type LayerGeoJsonVtIndexLike,
} from './layerTileService.ts';

function makeCapeTownFeatureCollection(label: string): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { label },
        geometry: {
          type: 'Point',
          coordinates: [18.42, -33.92],
        },
      },
      {
        type: 'Feature',
        properties: { label },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [18.41, -33.93],
              [18.43, -33.93],
              [18.43, -33.91],
              [18.41, -33.91],
              [18.41, -33.93],
            ],
          ],
        },
      },
    ],
  };
}

function createMockLayerFirestore(
  docs: Record<string, Record<string, unknown>>,
  options: { delayMs?: number; shouldThrow?: () => boolean } = {},
) {
  let readCount = 0;

  const db: LayerFirestoreLike = {
    collection(_name: string) {
      return {
        doc(id: string) {
          return {
            async get() {
              readCount += 1;
              if (options.delayMs) {
                await new Promise((resolve) => setTimeout(resolve, options.delayMs));
              }
              if (options.shouldThrow?.()) {
                throw new Error('UNAVAILABLE: transient Firestore error');
              }
              const record = docs[id];
              return {
                exists: record !== undefined,
                data: () => record,
              };
            },
          };
        },
      };
    },
  };

  return {
    db,
    getReadCount: () => readCount,
  };
}

test('single-flight coalescing: 20 parallel cold misses trigger 1 Firestore read and 1 geojsonvt build', async () => {
  const { db, getReadCount } = createMockLayerFirestore(
    {
      contours: {
        geojson: makeCapeTownFeatureCollection('CONTOUR-ALPHA'),
      },
    },
    { delayMs: 25 },
  );

  let geojsonVtBuilds = 0;
  const service = createLayerTileService({
    createTileIndex: (geojson) => {
      geojsonVtBuilds += 1;
      return new geojsonvt(geojson, { maxZoom: 20, indexMaxZoom: 7 }) as unknown as LayerGeoJsonVtIndexLike;
    },
  });

  // Fire 20 parallel tile requests (distinct z/x/y coordinates on the same cold layer)
  const requests = Array.from({ length: 20 }, (_, i) =>
    service.getTilePbf({
      db,
      layerId: 'contours',
      z: 0,
      x: i === 0 ? 0 : i,
      y: 0,
      callerTenant: 'tenant-alpha',
      isSuper: false,
    }),
  );

  const results = await Promise.all(requests);
  assert.equal(getReadCount(), 1, '20 parallel misses must coalesce into 1 Firestore read');
  assert.equal(geojsonVtBuilds, 1, '20 parallel misses must coalesce into 1 geojsonvt build');
  assert.equal(service.getStats().inFlightCount, 0, 'inFlightLayers must be cleaned up in finally');
  assert.equal(results[0].status, 'ok');
  if (results[0].status === 'ok') {
    assert.ok(results[0].pbfBuffer.toString('latin1').includes('CONTOUR-ALPHA'));
  }
});

test('negative caching: missing 204 layers do not repeat Firestore reads within TTL, but transient errors are not cached', async () => {
  let nowMs = 1_000_000;
  let throwError = false;
  const { db, getReadCount } = createMockLayerFirestore(
    {},
    { shouldThrow: () => throwError },
  );

  const service = createLayerTileService({
    negativeTtlMs: 30_000,
    now: () => nowMs,
    logger: { warn: () => {}, error: () => {} },
  });

  // 1. Confirmed missing layer -> cached as negative entry
  const r1 = await service.getTilePbf({
    db,
    layerId: 'missing-layer',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });
  assert.equal(r1.status, 'empty');
  assert.equal(getReadCount(), 1);

  // Repeated request with different tile coords hits negative cache (no Firestore read)
  const r2 = await service.getTilePbf({
    db,
    layerId: 'missing-layer',
    z: 1,
    x: 1,
    y: 1,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });
  assert.equal(r2.status, 'empty');
  assert.equal(getReadCount(), 1, 'negative cache must prevent duplicate Firestore read within TTL');

  // After negative TTL expires, Firestore is queried again
  nowMs += 31_000;
  const r3 = await service.getTilePbf({
    db,
    layerId: 'missing-layer',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });
  assert.equal(r3.status, 'empty');
  assert.equal(getReadCount(), 2, 'expired negative cache entry must re-query Firestore');

  // 2. Transient Firestore error -> returns empty (204) but MUST NOT populate negative cache
  throwError = true;
  const err1 = await service.getTilePbf({
    db,
    layerId: 'flaky-layer',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });
  assert.equal(err1.status, 'empty');
  assert.equal(getReadCount(), 3);

  const err2 = await service.getTilePbf({
    db,
    layerId: 'flaky-layer',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });
  assert.equal(err2.status, 'empty');
  assert.equal(getReadCount(), 4, 'transient Firestore errors must not be negative-cached');
});

test('tenant isolation: 403 TENANT_MISMATCH is enforced and super_admin cache never leaks to tenants', async () => {
  const { db, getReadCount } = createMockLayerFirestore({
    'tenant-beta-layer': {
      tenantId: 'tenant-beta',
      geojson: makeCapeTownFeatureCollection('BETA-PRIVATE-SECRET'),
    },
  });

  const service = createLayerTileService();

  // super_admin warms tenant-beta-layer while carrying tenant-alpha identity
  const superRes = await service.getTilePbf({
    db,
    layerId: 'tenant-beta-layer',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: 'tenant-alpha',
    isSuper: true,
  });
  assert.equal(superRes.status, 'ok');
  if (superRes.status === 'ok') {
    assert.ok(superRes.pbfBuffer.toString('latin1').includes('BETA-PRIVATE-SECRET'));
  }

  // Standard tenant-alpha caller must receive forbidden (403 TENANT_MISMATCH)
  const forbidden1 = await service.getTilePbf({
    db,
    layerId: 'tenant-beta-layer',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });
  assert.equal(forbidden1.status, 'forbidden');

  // Forbidden result must not be negative-cached as 204
  const forbidden2 = await service.getTilePbf({
    db,
    layerId: 'tenant-beta-layer',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });
  assert.equal(forbidden2.status, 'forbidden');
  assert.equal(getReadCount(), 3, 'forbidden responses must not be cached as empty/204');

  // Owning tenant-beta caller succeeds cleanly
  const ownerRes = await service.getTilePbf({
    db,
    layerId: 'tenant-beta-layer',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: 'tenant-beta',
    isSuper: false,
  });
  assert.equal(ownerRes.status, 'ok');
});

test('atomic WCG hydration swap: updates cached cadastre layers without cold miss or duplicate rebuild and evicts only cadastre PBFs', async () => {
  const { db, getReadCount } = createMockLayerFirestore({
    'unrelated-layer': {
      geojson: makeCapeTownFeatureCollection('UNRELATED-STATIC'),
    },
  });

  const seedGeoJson = makeCapeTownFeatureCollection('CADASTRE-SEED-V1');
  const liveGeoJson = makeCapeTownFeatureCollection('CADASTRE-LIVE-V2');

  let seedReads = 0;
  let geojsonVtBuilds = 0;
  let pbfEncodes = 0;

  const service = createLayerTileService({
    readSeedFile: async () => {
      seedReads += 1;
      return JSON.stringify(seedGeoJson);
    },
    createTileIndex: (geojson) => {
      geojsonVtBuilds += 1;
      return new geojsonvt(geojson, { maxZoom: 20, indexMaxZoom: 7 }) as unknown as LayerGeoJsonVtIndexLike;
    },
    encodeTilePbf: (layerId, tile) => {
      pbfEncodes += 1;
      return Buffer.from(
        vtpbf.fromGeojsonVt({
          [layerId]: tile as Parameters<typeof vtpbf.fromGeojsonVt>[0][string],
        }),
      );
    },
  });

  // Warm two scopes of provincial cadastre + one unrelated layer
  const seedSuper = await service.getTilePbf({
    db,
    layerId: 'wcg-provincial-cadastre',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: null,
    isSuper: true,
  });
  const seedTenant = await service.getTilePbf({
    db,
    layerId: 'wcg-provincial-cadastre',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });
  const unrelatedBefore = await service.getTilePbf({
    db,
    layerId: 'unrelated-layer',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });

  assert.equal(seedSuper.status, 'ok');
  assert.equal(seedTenant.status, 'ok');
  assert.equal(unrelatedBefore.status, 'ok');
  if (seedSuper.status === 'ok') {
    assert.ok(seedSuper.pbfBuffer.toString('latin1').includes('CADASTRE-SEED-V1'));
  }
  assert.equal(seedReads, 1, 'seed file should only be read once asynchronously');
  const readsBeforeSwap = getReadCount();
  const buildsBeforeSwap = geojsonVtBuilds;

  // Perform atomic swap from background WCG hydration
  const swapResult = service.refreshProvincialCadastre(liveGeoJson);
  assert.equal(swapResult.swappedKeys.length, 2, 'both active cadastre scopes should be swapped atomically');
  assert.equal(swapResult.evictedPbfEntries, 2, 'only the 2 cadastre PBF entries should be evicted');
  assert.equal(
    geojsonVtBuilds,
    buildsBeforeSwap + 1,
    'atomic swap must build the refreshed geojsonvt index once for all active cadastre scopes',
  );

  // Subsequent requests for both cadastre scopes serve LIVE-V2 with ZERO Firestore reads and ZERO extra geojsonvt builds
  const liveSuper = await service.getTilePbf({
    db,
    layerId: 'wcg-provincial-cadastre',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: null,
    isSuper: true,
  });
  const liveTenant = await service.getTilePbf({
    db,
    layerId: 'wcg-provincial-cadastre',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });

  assert.equal(liveSuper.status, 'ok');
  assert.equal(liveTenant.status, 'ok');
  if (liveSuper.status === 'ok') {
    assert.ok(liveSuper.pbfBuffer.toString('latin1').includes('CADASTRE-LIVE-V2'));
  }
  if (liveTenant.status === 'ok') {
    assert.ok(liveTenant.pbfBuffer.toString('latin1').includes('CADASTRE-LIVE-V2'));
  }
  assert.equal(getReadCount(), readsBeforeSwap, 'atomic swap must not trigger cold Firestore re-reads');
  assert.equal(geojsonVtBuilds, buildsBeforeSwap + 1, 'atomic swap must not trigger duplicate geojsonvt rebuilds');

  // Unrelated layer PBF cache entry remains warm (no re-encode)
  const encodesBeforeUnrelated = pbfEncodes;
  const unrelatedAfter = await service.getTilePbf({
    db,
    layerId: 'unrelated-layer',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });
  assert.equal(unrelatedAfter.status, 'ok');
  assert.equal(pbfEncodes, encodesBeforeUnrelated, 'unrelated layer PBF cache must remain intact after cadastre swap');
});

test('PBF cache: repeated identical z/x/y requests skip vtpbf.fromGeojsonVt and LRU bounds evict oldest entries', async () => {
  const { db } = createMockLayerFirestore({
    hazards: {
      geojson: makeCapeTownFeatureCollection('HAZARD-ZONE'),
    },
  });

  let encodeCalls = 0;
  const service = createLayerTileService({
    maxPbfEntries: 2,
    encodeTilePbf: (layerId, tile) => {
      encodeCalls += 1;
      return Buffer.from(
        vtpbf.fromGeojsonVt({
          [layerId]: tile as Parameters<typeof vtpbf.fromGeojsonVt>[0][string],
        }),
      );
    },
  });

  // First fetch of 0/0/0 encodes once
  const t1 = await service.getTilePbf({
    db,
    layerId: 'hazards',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });
  assert.equal(t1.status, 'ok');
  assert.equal(encodeCalls, 1);

  // Repeated fetch of 0/0/0 hits PBF cache without re-invoking vtpbf
  const t1Repeat = await service.getTilePbf({
    db,
    layerId: 'hazards',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });
  assert.equal(t1Repeat.status, 'ok');
  assert.equal(encodeCalls, 1, 'cached PBF tile must not re-invoke vtpbf.fromGeojsonVt');
  if (t1.status === 'ok' && t1Repeat.status === 'ok') {
    assert.deepEqual(t1Repeat.pbfBuffer, t1.pbfBuffer);
  }

  // Insert 2 more tiles into a maxPbfEntries=2 LRU cache to evict 0/0/0
  await service.getTilePbf({
    db,
    layerId: 'hazards',
    z: 1,
    x: 1,
    y: 1,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });
  await service.getTilePbf({
    db,
    layerId: 'hazards',
    z: 2,
    x: 2,
    y: 2,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });

  assert.equal(service.getStats().pbfCache.size, 2, 'PBF cache size must stay bounded at maxPbfEntries');
  assert.ok(service.getStats().pbfCache.evictions >= 1, 'LRU cache must record eviction of oldest PBF entry');

  // Re-fetching evicted 0/0/0 re-encodes
  const encodesBeforeRefetch = encodeCalls;
  await service.getTilePbf({
    db,
    layerId: 'hazards',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });
  assert.equal(encodeCalls, encodesBeforeRefetch + 1, 'evicted PBF entry must be re-encoded on miss');
});

test('async seed loading: deduplicates concurrent seed reads and has zero sync filesystem calls', async () => {
  const { db } = createMockLayerFirestore({});
  const seedGeoJson = makeCapeTownFeatureCollection('ASYNC-SEED');
  let asyncReadCalls = 0;

  const service = createLayerTileService({
    readSeedFile: async () => {
      asyncReadCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return JSON.stringify(seedGeoJson);
    },
  });

  // Two different scopes requesting cold cadastre concurrently must share 1 async seed read
  const [resA, resB] = await Promise.all([
    service.getTilePbf({
      db,
      layerId: 'wcg-provincial-cadastre',
      z: 0,
      x: 0,
      y: 0,
      callerTenant: 'tenant-alpha',
      isSuper: false,
    }),
    service.getTilePbf({
      db,
      layerId: 'provincial_cadastre',
      z: 0,
      x: 0,
      y: 0,
      callerTenant: 'tenant-beta',
      isSuper: false,
    }),
  ]);

  assert.equal(resA.status, 'ok');
  assert.equal(resB.status, 'ok');
  assert.equal(asyncReadCalls, 1, 'concurrent cold cadastre loads must deduplicate async seed file reads');

  // Static guardrail: layerTileService.ts must use fs/promises and zero sync fs calls
  const serviceSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/server/tiles/layerTileService.ts'),
    'utf8',
  );
  assert.ok(
    serviceSource.includes("import fs from 'node:fs/promises';"),
    'layerTileService.ts must import node:fs/promises',
  );
  assert.ok(
    !serviceSource.includes('fs.existsSync') && !serviceSource.includes('fs.readFileSync'),
    'layerTileService.ts must not contain synchronous fs.existsSync or fs.readFileSync calls',
  );
});

test('security hardening: rejects prototype-polluting layerIds and strips newlines from logged layerId', async () => {
  const { db, getReadCount } = createMockLayerFirestore(
    {},
    { shouldThrow: () => true },
  );
  const warnings: unknown[][] = [];
  const service = createLayerTileService({
    logger: {
      warn: (...args: unknown[]) => warnings.push(args),
      error: () => {},
    },
  });

  // Prototype-polluting layerIds must be rejected before Firestore lookup or PBF encoding
  for (const unsafeId of ['__proto__', 'constructor', 'prototype', '']) {
    const res = await service.getTilePbf({
      db,
      layerId: unsafeId,
      z: 0,
      x: 0,
      y: 0,
      callerTenant: 'tenant-alpha',
      isSuper: false,
    });
    assert.equal(res.status, 'empty', `unsafe layerId ${JSON.stringify(unsafeId)} must return empty`);
  }
  assert.equal(getReadCount(), 0, 'unsafe layerIds must never query Firestore');

  // Newlines / carriage returns in layerId must be stripped before logging
  const errRes = await service.getTilePbf({
    db,
    layerId: 'layer-a\r\n[FORGED] fake log entry',
    z: 0,
    x: 0,
    y: 0,
    callerTenant: 'tenant-alpha',
    isSuper: false,
  });
  assert.equal(errRes.status, 'empty');
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0][1], 'layer-a[FORGED] fake log entry');
});
