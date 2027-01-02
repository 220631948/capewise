/**
 * ============================================================
 * FILE: src/server/tiles/tileServiceHelpers.test.ts
 * PURPOSE:
 *   Unit tests for `src/server/tiles/tileServiceHelpers.ts` covering
 *   `BoundedTtlLruCache`, Firestore index-error detection, feature
 *   deduplication, spatial bucket grouping, parameterized `createTileIndex`,
 *   single-flight bucket hydration (`finally` cleanup on rejection),
 *   multi-bucket tile-index merging, and AST dynamic property write safety.
 *
 * RESPONSIBILITIES:
 *   - Verify `BoundedTtlLruCache` LRU eviction, TTL expiry, stats, and `deleteWhere`
 *   - Verify `isIndexNotReadyError` across error codes, messages, and non-errors
 *   - Verify `deduplicateKeyedFeatures` and `appendFeatureToBuckets`
 *   - Verify `createTileIndex` honors `maxZoom`, `indexMaxZoom`, and `isValidGeometry`
 *   - Verify `loadCachedBucket` coalesces concurrent misses and cleans up
 *     `inFlightBuckets` when a loader rejects
 *   - Verify `resolveTileIndexForBuckets` fast-paths single buckets and merges
 *     + deduplicates multi-bucket features
 *   - Verify `tileServiceHelpers.ts` contains zero dynamic JS property writes
 *
 * ARCHITECTURE ROLE:
 *   Targeted unit verification suite for the shared vector tile helper module.
 *
 * KEY ELEMENTS:
 *   - Unit test cases for each exported helper in `./tileServiceHelpers.ts`
 *   - AST check mirroring `importedLayerTileService.test.ts`
 *
 * DEPENDENCIES:
 *   - node:assert/strict, node:test, node:fs, node:path
 *   - typescript (AST inspection)
 *   - ./tileServiceHelpers.ts
 *   - ./spatialBuckets.ts
 *
 * DATA FLOW:
 *   Input: Synthetic GeoJSON features, mock loaders, deterministic clock
 *   Output: Verified tile index lookups, cache stats, and AST invariants
 *
 * CHANGE NOTES:
 *   - Uses a deterministic synthetic clock for TTL expiration tests (no real sleeps).
 *
 * AI AGENT NOTES:
 *   - Keep all test coordinates in EPSG:4326 [lng, lat] order.
 * ============================================================
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import ts from 'typescript';
import { lonLatToTileXY } from './spatialBuckets.ts';
import {
  BoundedTtlLruCache,
  appendFeatureToBuckets,
  createTileIndex,
  deduplicateKeyedFeatures,
  isIndexNotReadyError,
  loadCachedBucket,
  resolveTileIndexForBuckets,
  type CachedBucket,
  type KeyedFeature,
} from './tileServiceHelpers.ts';

function makePointFeature(key: string, lng: number, lat: number, name: string): KeyedFeature {
  return {
    key,
    feature: {
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [lng, lat],
      },
      properties: { name },
    },
  };
}

describe('tileServiceHelpers', () => {
  it('BoundedTtlLruCache enforces LRU eviction, TTL expiry, deleteWhere, and stats', () => {
    let now = 1_000;
    const cache = new BoundedTtlLruCache<string, string>(2, 500, () => now);

    cache.set('layerA:1', 'v1');
    cache.set('layerA:2', 'v2');
    assert.equal(cache.get('layerA:1'), 'v1'); // refreshes layerA:1
    cache.set('layerB:3', 'v3'); // evicts layerA:2

    assert.equal(cache.has('layerA:2'), false);
    assert.equal(cache.get('layerA:1'), 'v1');
    assert.equal(cache.get('layerB:3'), 'v3');

    const removed = cache.deleteWhere((key) => key.startsWith('layerA:'));
    assert.equal(removed, 1);
    assert.equal(cache.size, 1);

    now += 600;
    assert.equal(cache.get('layerB:3'), undefined);
    assert.equal(cache.size, 0);

    const stats = cache.getStats();
    assert.equal(stats.hits, 3);
    assert.equal(stats.misses, 1);
    assert.equal(stats.evictions, 2);
    assert.equal(stats.size, 0);
  });

  it('isIndexNotReadyError matches Firestore index error codes and messages only', () => {
    assert.equal(isIndexNotReadyError({ code: 9 }), true);
    assert.equal(isIndexNotReadyError({ code: 'failed-precondition' }), true);
    assert.equal(isIndexNotReadyError({ code: 'FAILED_PRECONDITION' }), true);
    assert.equal(isIndexNotReadyError(new Error('9 FAILED_PRECONDITION: index building')), true);
    assert.equal(isIndexNotReadyError(new Error('The query requires an index')), true);
    assert.equal(isIndexNotReadyError(new Error('Missing composite index for query')), true);

    assert.equal(isIndexNotReadyError(null), false);
    assert.equal(isIndexNotReadyError('FAILED_PRECONDITION'), false);
    assert.equal(isIndexNotReadyError(new Error('Permission denied')), false);
    assert.equal(isIndexNotReadyError({ code: 7, message: 'PERMISSION_DENIED' }), false);
  });

  it('deduplicateKeyedFeatures preserves first occurrence order and removes duplicates', () => {
    const f1 = makePointFeature('k1', 18.42, -33.92, 'first');
    const f2 = makePointFeature('k2', 18.43, -33.92, 'second');
    const f1Dup = makePointFeature('k1', 18.44, -33.92, 'duplicate');

    const deduped = deduplicateKeyedFeatures([f1, f2, f1Dup]);
    assert.equal(deduped.length, 2);
    assert.equal(deduped[0].key, 'k1');
    assert.equal((deduped[0].feature.properties as { name: string }).name, 'first');
    assert.equal(deduped[1].key, 'k2');
  });

  it('appendFeatureToBuckets groups features into all intersecting bucket keys', () => {
    const map = new Map<string, KeyedFeature[]>();
    const f1 = makePointFeature('k1', 18.42, -33.92, 'one');
    const f2 = makePointFeature('k2', 18.43, -33.92, 'two');

    appendFeatureToBuckets(map, ['13/4515/4922', '13/4516/4922'], f1);
    appendFeatureToBuckets(map, ['13/4515/4922'], f2);

    assert.deepEqual(
      map.get('13/4515/4922')?.map((item) => item.key),
      ['k1', 'k2'],
    );
    assert.deepEqual(
      map.get('13/4516/4922')?.map((item) => item.key),
      ['k1'],
    );
  });

  it('createTileIndex applies optional isValidGeometry filter and respects zoom parameters', () => {
    const cbdLng = 18.4241;
    const cbdLat = -33.9249;
    const valid = makePointFeature('valid', cbdLng, cbdLat, 'Cape Town CBD').feature;
    const invalid = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: null },
      properties: { name: 'broken' },
    } as unknown as GeoJSON.Feature;

    const index = createTileIndex([valid, invalid], {
      maxZoom: 20,
      indexMaxZoom: 7,
      isValidGeometry: (geometry) =>
        Boolean(
          geometry &&
            typeof geometry === 'object' &&
            Array.isArray((geometry as { coordinates?: unknown }).coordinates),
        ),
    });

    const tileCoords = lonLatToTileXY(cbdLng, cbdLat, 13);
    const tile = index.getTile(13, tileCoords.x, tileCoords.y) as { features: unknown[] } | null;
    assert.ok(tile);
    assert.equal(tile.features.length, 1);

    const unfiltered = createTileIndex([valid], { maxZoom: 22, indexMaxZoom: 5 });
    const z22Coords = lonLatToTileXY(cbdLng, cbdLat, 22);
    const z22Tile = unfiltered.getTile(22, z22Coords.x, z22Coords.y) as {
      features: unknown[];
    } | null;
    assert.ok(z22Tile);
    assert.equal(z22Tile.features.length, 1);
  });

  it('loadCachedBucket coalesces concurrent misses and cleans up inFlightBuckets on rejection', async () => {
    const bucketCache = new BoundedTtlLruCache<string, CachedBucket>(8, 60_000);
    const inFlightBuckets = new Map<string, Promise<CachedBucket>>();
    const indexOptions = { maxZoom: 20, indexMaxZoom: 7 };

    // 1. Rejection must clean up inFlightBuckets and not populate bucketCache.
    let failCalls = 0;
    const failingLoader = async (): Promise<KeyedFeature[]> => {
      failCalls += 1;
      await Promise.resolve();
      throw new Error('simulated firestore failure');
    };

    const [r1, r2] = await Promise.allSettled([
      loadCachedBucket({
        cacheKey: 'tenant:bucket-fail',
        bucketCache,
        inFlightBuckets,
        indexOptions,
        loadFeatures: failingLoader,
      }),
      loadCachedBucket({
        cacheKey: 'tenant:bucket-fail',
        bucketCache,
        inFlightBuckets,
        indexOptions,
        loadFeatures: failingLoader,
      }),
    ]);

    assert.equal(r1.status, 'rejected');
    assert.equal(r2.status, 'rejected');
    assert.equal(failCalls, 1);
    assert.equal(inFlightBuckets.size, 0);
    assert.equal(bucketCache.size, 0);

    // 2. Subsequent call for the same key retries cleanly and coalesces concurrent callers.
    let successCalls = 0;
    const feature = makePointFeature('f1', 18.4241, -33.9249, 'ok');
    const succeedingLoader = async (): Promise<KeyedFeature[]> => {
      successCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return [feature, feature];
    };

    const [b1, b2] = await Promise.all([
      loadCachedBucket({
        cacheKey: 'tenant:bucket-fail',
        bucketCache,
        inFlightBuckets,
        indexOptions,
        loadFeatures: succeedingLoader,
      }),
      loadCachedBucket({
        cacheKey: 'tenant:bucket-fail',
        bucketCache,
        inFlightBuckets,
        indexOptions,
        loadFeatures: succeedingLoader,
      }),
    ]);

    assert.equal(successCalls, 1);
    assert.equal(b1, b2);
    assert.equal(b1.keyedFeatures.length, 1);
    assert.equal(inFlightBuckets.size, 0);
    assert.equal(bucketCache.size, 1);

    // 3. Cache hit bypasses loader completely.
    const b3 = await loadCachedBucket({
      cacheKey: 'tenant:bucket-fail',
      bucketCache,
      inFlightBuckets,
      indexOptions,
      loadFeatures: async () => {
        throw new Error('should not be called on cache hit');
      },
    });
    assert.equal(b3, b1);
  });

  it('resolveTileIndexForBuckets fast-paths single bucket and deduplicates multi-bucket merges', async () => {
    const cbdLng = 18.4241;
    const cbdLat = -33.9249;
    const shared = makePointFeature('spanning', cbdLng, cbdLat, 'shared');
    const uniqueB = makePointFeature('only-b', cbdLng + 0.001, cbdLat, 'only-b');
    const indexOptions = { maxZoom: 22, indexMaxZoom: 5 };

    const bucketA: CachedBucket = {
      keyedFeatures: [shared],
      tileIndex: createTileIndex([shared.feature], indexOptions),
    };
    const bucketB: CachedBucket = {
      keyedFeatures: [shared, uniqueB],
      tileIndex: createTileIndex([shared.feature, uniqueB.feature], indexOptions),
    };

    const loader = async (key: string): Promise<CachedBucket> =>
      key === 'a' ? bucketA : bucketB;

    const singleIndex = await resolveTileIndexForBuckets(['a'], loader, indexOptions);
    assert.equal(singleIndex, bucketA.tileIndex);

    const mergedIndex = await resolveTileIndexForBuckets(['a', 'b'], loader, indexOptions);
    assert.notEqual(mergedIndex, bucketA.tileIndex);
    assert.notEqual(mergedIndex, bucketB.tileIndex);

    const tileCoords = lonLatToTileXY(cbdLng, cbdLat, 12);
    const mergedTile = mergedIndex.getTile(12, tileCoords.x, tileCoords.y) as {
      features: unknown[];
    } | null;
    assert.ok(mergedTile);
    assert.equal(mergedTile.features.length, 2);
  });

  it('contains no dynamic JS property writes (CodeQL js/remote-property-injection)', () => {
    const helperPath = path.resolve(process.cwd(), 'src/server/tiles/tileServiceHelpers.ts');
    const sourceText = fs.readFileSync(helperPath, 'utf8');
    const sf = ts.createSourceFile(helperPath, sourceText, ts.ScriptTarget.Latest, true);
    const dynamicPropertyWrites: string[] = [];

    function visit(node: ts.Node) {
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
