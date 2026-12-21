/**
 * ============================================================
 * FILE: src/utils/__tests__/memoSpatial.test.ts
 * PURPOSE:
 *   Unit tests for src/utils/memoSpatial.ts verifying bboxKey,
 *   parseGeometrySafe, getCentroidCached, and filterVisibleByBBox.
 *
 * RESPONSIBILITIES:
 *   - Validate bboxKey stable precision formatting and null handling
 *   - Validate parseGeometrySafe for string, object, and invalid inputs
 *   - Validate getCentroidCached calculation, WeakMap memoization, and Null-Island rejection
 *   - Validate filterVisibleByBBox fail-open semantics and spatial bounding filtering
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite executing via Node test runner / tsx.
 *
 * KEY ELEMENTS:
 *   - bboxKey test suite
 *   - parseGeometrySafe test suite
 *   - getCentroidCached test suite
 *   - filterVisibleByBBox test suite
 *
 * DEPENDENCIES:
 *   - node:assert/strict
 *   - ../memoSpatial
 *
 * DATA FLOW:
 *   Input: Geometric fixtures, coordinate tuples, bbox bounds
 *   Output: Assertions on strings, points, arrays, and cache identities
 *
 * CHANGE NOTES:
 *   - Null-Island [0, 0] must return null per AGENTS.md Section 3 invariants.
 *   - WeakMap memoization asserts reference identity (===) across calls.
 *
 * AI AGENT NOTES:
 *   - Run with `node --import tsx src/utils/__tests__/memoSpatial.test.ts`.
 *   - Keep this test standalone and free of browser/DOM dependencies.
 * ============================================================
 */
import assert from 'node:assert/strict';
import {
  bboxKey,
  parseGeometrySafe,
  getCentroidCached,
  filterVisibleByBBox,
  type ViewportBBox,
} from '../memoSpatial';

console.log('Running src/utils/memoSpatial tests...');

// 1. bboxKey tests
{
  assert.equal(bboxKey(null), 'null', 'null bbox should return "null"');

  const bbox1: ViewportBBox = [18.4241, -33.9249, 18.435, -33.915];
  assert.equal(
    bboxKey(bbox1),
    '18.424100,-33.924900,18.435000,-33.915000',
    'Should format bbox coordinates to 6 decimal places'
  );

  const bbox2: ViewportBBox = [18.12345678, -33.98765432, 19.0, 0];
  assert.equal(
    bboxKey(bbox2),
    '18.123457,-33.987654,19.000000,0.000000',
    'Should round to 6 decimal places'
  );
}

// 2. parseGeometrySafe tests
{
  assert.equal(parseGeometrySafe(null), null);
  assert.equal(parseGeometrySafe(undefined), null);
  assert.equal(parseGeometrySafe(''), null);
  assert.equal(parseGeometrySafe('invalid json {'), null);

  const rawPoint: GeoJSON.Point = { type: 'Point', coordinates: [18.42, -33.92] };
  assert.deepEqual(parseGeometrySafe(rawPoint), rawPoint);

  const jsonStr = JSON.stringify(rawPoint);
  assert.deepEqual(parseGeometrySafe(jsonStr), rawPoint);

  const rawFeature: GeoJSON.Feature = {
    type: 'Feature',
    geometry: rawPoint,
    properties: { name: 'Test' },
  };
  assert.deepEqual(parseGeometrySafe(rawFeature), rawFeature);
  assert.deepEqual(parseGeometrySafe(JSON.stringify(rawFeature)), rawFeature);
}

// 3. getCentroidCached tests
{
  assert.equal(getCentroidCached(null), null);

  const polygon: GeoJSON.Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [18.0, -34.0],
        [18.2, -34.0],
        [18.2, -33.8],
        [18.0, -33.8],
        [18.0, -34.0],
      ],
    ],
  };

  const c1 = getCentroidCached(polygon);
  assert.ok(c1 !== null, 'Centroid should be computed');
  assert.ok(Math.abs(c1[0] - 18.1) < 1e-4, 'Longitude centroid should be ~18.1');
  assert.ok(Math.abs(c1[1] - -33.9) < 1e-4, 'Latitude centroid should be ~-33.9');

  // Verify WeakMap cache returns identical reference
  const c2 = getCentroidCached(polygon);
  assert.equal(c1, c2, 'Repeated call on same geometry object should return cached instance');

  // Verify Null-Island rejection [0, 0] per AGENTS.md Section 3
  const nullIslandPoint: GeoJSON.Point = { type: 'Point', coordinates: [0, 0] };
  assert.equal(
    getCentroidCached(nullIslandPoint),
    null,
    'Null-Island [0, 0] centroid must return null'
  );
}

// 4. filterVisibleByBBox tests
{
  interface TestItem {
    id: string;
    geom: unknown;
  }

  const bbox: ViewportBBox = [18.0, -34.0, 19.0, -33.0];

  const itemInside: TestItem = {
    id: 'inside',
    geom: { type: 'Point', coordinates: [18.5, -33.5] },
  };

  const itemOutside: TestItem = {
    id: 'outside',
    geom: { type: 'Point', coordinates: [20.0, -33.5] },
  };

  const itemUnparseable: TestItem = {
    id: 'unparseable',
    geom: 'invalid-json',
  };

  const itemNullGeom: TestItem = {
    id: 'null-geom',
    geom: null,
  };

  const items = [itemInside, itemOutside, itemUnparseable, itemNullGeom];

  // Null bbox returns all items untouched
  assert.equal(
    filterVisibleByBBox(items, (x) => x.geom, null),
    items
  );

  const filtered = filterVisibleByBBox(items, (x) => x.geom, bbox);
  const ids = filtered.map((x) => x.id);

  assert.ok(ids.includes('inside'), 'Inside item must be included');
  assert.ok(!ids.includes('outside'), 'Outside item must be excluded');
  assert.ok(
    ids.includes('unparseable'),
    'Unparseable geometry must stay visible (fail-open semantics)'
  );
  assert.ok(ids.includes('null-geom'), 'Null geometry must stay visible (fail-open semantics)');
}

console.log('All memoSpatial tests passed successfully!');
