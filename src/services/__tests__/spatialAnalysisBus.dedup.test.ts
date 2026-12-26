/**
 * ============================================================
 * FILE: src/services/__tests__/spatialAnalysisBus.dedup.test.ts
 * PURPOSE:
 *   Unit and performance-regression tests verifying bucketed geometry
 *   hashing deduplication in `collectAllVectorFeatures`:
 *   1. Explicit ID fast path (`feature.id`, `properties.OBJECTID`, `properties.ERF_NO`).
 *   2. Exact first-occurrence deduplication for untagged geometries across all
 *      GeoJSON geometry types (Point, MultiPoint, LineString, MultiLineString,
 *      Polygon, MultiPolygon, GeometryCollection) and multiple ingestion sources.
 *   3. Exact collision resolution for distinct polygons sharing vertex counts,
 *      start/end vertices, and even identical sampled fingerprints.
 *   4. Immutability guarantee (no mutation of frozen feature/geometry objects)
 *      with WeakMap fingerprint caching across repeated calls.
 *   5. Regression guard proving coordinate arrays are never stringified and
 *      untagged deduplication stays within its latency budget.
 *
 * RESPONSIBILITIES:
 *   - Guard against hash-collision false drops on distinct untagged geometries
 *   - Guard against regression to coordinate stringification
 *   - Guard against latency regressions on large untagged polygon layers
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite executed via `npm run test:discover` and `tsx --test`.
 *
 * KEY ELEMENTS:
 *   - Explicit ID preservation tests
 *   - All-geometry-type deduplication & first-occurrence ordering tests
 *   - Hash-collision resolution tests
 *   - Frozen-object non-mutation & WeakMap cache test
 *   - Coordinate-stringification & latency regression test
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:perf_hooks
 *   - ../spatialAnalysisBus (collectAllVectorFeatures, computeGeometryFingerprint, geometriesEqual)
 *
 * DATA FLOW:
 *   Input: Fixed Cape Town EPSG:4326 [lng, lat] GeoJSON fixtures.
 *   Output: Node test runner pass/fail assertions.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for bucketed geometry hashing deduplication work.
 *
 * AI AGENT NOTES:
 *   - Clean up any temporary `globalThis.window` mock in `finally` blocks so
 *     other test suites are not affected.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

import {
  collectAllVectorFeatures,
  computeGeometryFingerprint,
  geometriesEqual,
} from '../spatialAnalysisBus';

function makePolygon(index: number, vertices: number): GeoJSON.Polygon {
  const ring: number[][] = [];
  const baseLng = 18.4 + (index % 100) * 0.001;
  const baseLat = -33.9 - Math.floor(index / 100) * 0.001;
  for (let i = 0; i < vertices - 1; i++) {
    const angle = (2 * Math.PI * i) / (vertices - 1);
    ring.push([baseLng + Math.cos(angle) * 0.0004, baseLat + Math.sin(angle) * 0.0004]);
  }
  ring.push([ring[0][0], ring[0][1]]);
  return { type: 'Polygon', coordinates: [ring] };
}

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object') {
    Object.freeze(obj);
    for (const val of Object.values(obj as Record<string, unknown>)) {
      deepFreeze(val);
    }
  }
  return obj;
}

describe('collectAllVectorFeatures explicit-ID deduplication', () => {
  it('deduplicates by feature.id, properties.OBJECTID, and properties.ERF_NO keeping first occurrence', () => {
    const f1: GeoJSON.Feature = {
      type: 'Feature',
      id: 'parcel-1',
      geometry: { type: 'Point', coordinates: [18.42, -33.92] },
      properties: { label: 'first-id' },
    };
    const f1Dup: GeoJSON.Feature = {
      type: 'Feature',
      id: 'parcel-1',
      geometry: { type: 'Point', coordinates: [18.99, -33.99] },
      properties: { label: 'second-id' },
    };
    const f2: GeoJSON.Feature = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [18.43, -33.93] },
      properties: { OBJECTID: 42, label: 'first-objectid' },
    };
    const f2Dup: GeoJSON.Feature = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [18.44, -33.94] },
      properties: { OBJECTID: 42, label: 'second-objectid' },
    };
    const f3: GeoJSON.Feature = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [18.45, -33.95] },
      properties: { ERF_NO: 'ERF-100', label: 'first-erf' },
    };
    const f3Dup: GeoJSON.Feature = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [18.46, -33.96] },
      properties: { ERF_NO: 'ERF-100', label: 'second-erf' },
    };
    // Falsy non-nullish ID (0) must still take the explicit ID path
    const fZero: GeoJSON.Feature = {
      type: 'Feature',
      id: 0,
      geometry: { type: 'Point', coordinates: [18.47, -33.97] },
      properties: { label: 'first-zero' },
    };
    const fZeroDup: GeoJSON.Feature = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [18.48, -33.98] },
      properties: { OBJECTID: 0, label: 'second-zero' },
    };

    const result = collectAllVectorFeatures({
      importedLayers: [{ id: 'layer-a', features: [f1, f1Dup, f2, f2Dup, f3, f3Dup, fZero, fZeroDup] }],
    });

    const labels = result.map((f) => (f.properties as Record<string, unknown>)?.label);
    assert.deepEqual(labels, ['first-id', 'first-objectid', 'first-erf', 'first-zero']);
  });
});

describe('collectAllVectorFeatures untagged bucketed geometry deduplication', () => {
  it('deduplicates identical untagged Point, MultiPoint, LineString, MultiLineString, Polygon, MultiPolygon, and GeometryCollection keeping first occurrence', () => {
    const geomSpecs: Array<{ name: string; make: () => GeoJSON.Geometry }> = [
      {
        name: 'Point',
        make: () => ({ type: 'Point', coordinates: [18.4241, -33.9249] }),
      },
      {
        name: 'MultiPoint',
        make: () => ({
          type: 'MultiPoint',
          coordinates: [
            [18.41, -33.91],
            [18.42, -33.92],
            [18.43, -33.93],
          ],
        }),
      },
      {
        name: 'LineString',
        make: () => ({
          type: 'LineString',
          coordinates: [
            [18.41, -33.91],
            [18.42, -33.92],
            [18.43, -33.93],
            [18.44, -33.94],
            [18.45, -33.95],
          ],
        }),
      },
      {
        name: 'MultiLineString',
        make: () => ({
          type: 'MultiLineString',
          coordinates: [
            [
              [18.41, -33.91],
              [18.42, -33.92],
            ],
            [
              [18.43, -33.93],
              [18.44, -33.94],
            ],
          ],
        }),
      },
      {
        name: 'Polygon',
        make: () => makePolygon(7, 25),
      },
      {
        name: 'MultiPolygon',
        make: () => ({
          type: 'MultiPolygon',
          coordinates: [makePolygon(11, 12).coordinates, makePolygon(12, 12).coordinates],
        }),
      },
      {
        name: 'GeometryCollection',
        make: () => ({
          type: 'GeometryCollection',
          geometries: [
            { type: 'Point', coordinates: [18.4241, -33.9249] },
            makePolygon(19, 10),
          ],
        }),
      },
    ];

    const firstPass: GeoJSON.Feature[] = geomSpecs.map((spec) => ({
      type: 'Feature',
      geometry: spec.make(),
      properties: { tag: `${spec.name}:first` },
    }));

    const duplicatePass: GeoJSON.Feature[] = geomSpecs.map((spec) => ({
      type: 'Feature',
      geometry: spec.make(), // fresh object with identical coordinates
      properties: { tag: `${spec.name}:second` },
    }));

    const result = collectAllVectorFeatures({
      importedLayers: [
        { id: 'layer-1', features: firstPass },
        { id: 'layer-2', features: duplicatePass },
      ],
    });

    assert.equal(result.length, geomSpecs.length);
    assert.deepEqual(
      result.map((f) => (f.properties as Record<string, unknown>)?.tag),
      geomSpecs.map((spec) => `${spec.name}:first`)
    );
  });

  it('distinguishes different GeometryCollections with distinct child geometries', () => {
    const gc1: GeoJSON.Feature = {
      type: 'Feature',
      geometry: {
        type: 'GeometryCollection',
        geometries: [{ type: 'Point', coordinates: [18.41, -33.91] }],
      },
      properties: { tag: 'gc1' },
    };
    const gc2: GeoJSON.Feature = {
      type: 'Feature',
      geometry: {
        type: 'GeometryCollection',
        geometries: [{ type: 'Point', coordinates: [18.42, -33.92] }],
      },
      properties: { tag: 'gc2' },
    };

    const result = collectAllVectorFeatures({
      importedLayers: [{ id: 'gc-layer', features: [gc1, gc2] }],
    });

    assert.deepEqual(
      result.map((f) => (f.properties as Record<string, unknown>)?.tag),
      ['gc1', 'gc2']
    );
  });

  it('preserves first-occurrence ordering across window.vectorActiveLayersData, importedLayers, and drawings', () => {
    const sharedPoly = makePolygon(3, 16);
    const sharedPolyClone = makePolygon(3, 16);
    const distinctPoly = makePolygon(4, 16);

    const prevWindow = (globalThis as Record<string, unknown>).window;
    (globalThis as Record<string, unknown>).window = {
      vectorActiveLayersData: {
        liveLayer: {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: sharedPoly,
              properties: { source: 'live' },
            },
          ],
        },
      },
    };

    try {
      const result = collectAllVectorFeatures({
        importedLayers: [
          {
            id: 'imported-1',
            features: [
              {
                type: 'Feature',
                geometry: sharedPolyClone,
                properties: { source: 'imported-dup' },
              },
              {
                type: 'Feature',
                geometry: distinctPoly,
                properties: { source: 'imported-unique' },
              },
            ],
          },
        ],
        drawings: [
          {
            id: 'draw-1',
            geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
            title: 'Drawing 1',
          },
        ],
      });

      assert.equal(result.length, 3);
      assert.equal((result[0].properties as Record<string, unknown>)?.source, 'live');
      assert.equal((result[1].properties as Record<string, unknown>)?.source, 'imported-unique');
      assert.equal(result[2].id, 'draw-1');
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = prevWindow;
      }
    }
  });

  it('keeps distinct polygons with matching vertex counts, shared start/end vertices, and identical fingerprints distinct', () => {
    // 20-vertex closed polygon ring; sampled indices are 0, 5, 10, 15, 19.
    // Modifying index 2 keeps vertex count, start/end vertices, AND all sampled vertices identical!
    const polyA = makePolygon(5, 20);
    const polyB = makePolygon(5, 20);
    const polyC = makePolygon(5, 20);

    polyB.coordinates[0][2] = [
      polyB.coordinates[0][2][0] + 0.00015,
      polyB.coordinates[0][2][1] - 0.00015,
    ];
    polyC.coordinates[0][3] = [
      polyC.coordinates[0][3][0] - 0.0002,
      polyC.coordinates[0][3][1] + 0.0002,
    ];

    // Confirm all three actually collide on the numeric fingerprint bucket
    const fpA = computeGeometryFingerprint(polyA);
    const fpB = computeGeometryFingerprint(polyB);
    const fpC = computeGeometryFingerprint(polyC);
    assert.equal(fpA, fpB);
    assert.equal(fpA, fpC);
    assert.equal(geometriesEqual(polyA, polyB), false);
    assert.equal(geometriesEqual(polyA, polyC), false);
    assert.equal(geometriesEqual(polyB, polyC), false);

    // Also include an exact duplicate of polyB to verify bucket-array duplicate detection
    const polyBDup: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: [polyB.coordinates[0].map((pt) => [pt[0], pt[1]])],
    };

    const result = collectAllVectorFeatures({
      importedLayers: [
        {
          id: 'collision-layer',
          features: [
            { type: 'Feature', geometry: polyA, properties: { name: 'A' } },
            { type: 'Feature', geometry: polyB, properties: { name: 'B' } },
            { type: 'Feature', geometry: polyBDup, properties: { name: 'B-dup' } },
            { type: 'Feature', geometry: polyC, properties: { name: 'C' } },
          ],
        },
      ],
    });

    assert.deepEqual(
      result.map((f) => (f.properties as Record<string, unknown>)?.name),
      ['A', 'B', 'C']
    );
  });

  it('does not mutate frozen feature or geometry objects and caches fingerprints in WeakMap', () => {
    const frozenFeature = deepFreeze<GeoJSON.Feature>({
      type: 'Feature',
      geometry: makePolygon(1, 32),
      properties: { suburb: 'Camps Bay' },
    });

    const fp1 = computeGeometryFingerprint(frozenFeature.geometry);
    const fp2 = computeGeometryFingerprint(frozenFeature.geometry);
    assert.equal(fp1, fp2);
    assert.equal(typeof fp1, 'number');

    const res1 = collectAllVectorFeatures({
      importedLayers: [{ id: 'frozen-layer', features: [frozenFeature] }],
    });
    const res2 = collectAllVectorFeatures({
      importedLayers: [{ id: 'frozen-layer', features: [frozenFeature] }],
    });

    assert.equal(res1.length, 1);
    assert.equal(res2.length, 1);
    assert.equal(res1[0], frozenFeature);
    assert.deepEqual(Object.keys(frozenFeature.geometry), ['type', 'coordinates']);
  });
});

describe('collectAllVectorFeatures deduplication regression guard', () => {
  it('never invokes coordinate array toString() and stays within latency budget on 2,000 and 5,000 untagged 100-vertex polygons', () => {
    const features5k: GeoJSON.Feature[] = [];
    for (let i = 0; i < 5000; i++) {
      const geom = makePolygon(i, 100);
      if (i < 50) {
        // Guard: if coordinate stringification returns, template literal interpolation calls coordinates.toString()
        Object.defineProperty(geom.coordinates, 'toString', {
          value() {
            throw new Error('Regression: geometry.coordinates.toString() must not be called during deduplication');
          },
          enumerable: false,
          configurable: true,
        });
      }
      features5k.push({
        type: 'Feature',
        geometry: geom,
        properties: { suburb: 'Sea Point' },
      });
    }

    const features2k = features5k.slice(0, 2000);

    // Warmup JIT across both the hashing path and WeakMap cache path
    collectAllVectorFeatures({ importedLayers: [{ id: 'warmup', features: features5k.slice(0, 500) }] });

    const measureMinMs = (features: GeoJSON.Feature[], layerId: string): { result: GeoJSON.Feature[]; minMs: number } => {
      let minMs = Infinity;
      let result: GeoJSON.Feature[] = [];
      for (let r = 0; r < 3; r++) {
        const start = performance.now();
        result = collectAllVectorFeatures({ importedLayers: [{ id: layerId, features }] });
        const elapsed = performance.now() - start;
        if (elapsed < minMs) minMs = elapsed;
      }
      return { result, minMs };
    };

    const { result: res2k, minMs: elapsed2k } = measureMinMs(features2k, 'bench-2k');
    const { result: res5k, minMs: elapsed5k } = measureMinMs(features5k, 'bench-5k');

    assert.equal(res2k.length, 2000);
    assert.equal(res5k.length, 5000);
    // Stringification baseline was ~100ms (2k) and ~250ms (5k); bucketed hashing completes in < 5ms.
    // Budgets leave headroom for CI parallel shard contention while failing decisively if stringification returns.
    assert.ok(elapsed2k < 25, `Expected 2,000 untagged 100v polygons < 25ms, got ${elapsed2k.toFixed(2)}ms`);
    assert.ok(elapsed5k < 50, `Expected 5,000 untagged 100v polygons < 50ms, got ${elapsed5k.toFixed(2)}ms`);
  });
});
