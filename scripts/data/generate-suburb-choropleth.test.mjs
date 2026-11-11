/**
 * ============================================================
 * FILE: scripts/data/generate-suburb-choropleth.test.mjs
 * PURPOSE:
 *   Unit tests for the Esri-ring to GeoJSON conversion used by the
 *   suburb boundary generator.
 *
 * RESPONSIBILITIES:
 *   - Assert single-ring polygons, holes and multi-part suburbs
 *   - Assert malformed rings are dropped instead of rendering garbage
 *
 * ARCHITECTURE ROLE:
 *   The generator writes a committed artifact that every map render
 *   depends on, so its geometry conversion needs a guard rail.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./generate-suburb-choropleth.mjs (ringsToGeometry)
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Initial creation.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ringsToGeometry } from './generate-suburb-choropleth.mjs';

// Clockwise square 0..10 (shoelace negative -> exterior ring).
const OUTER = [
  [0, 0],
  [0, 10],
  [10, 10],
  [10, 0],
  [0, 0],
];
// Counter-clockwise square 2..8 (shoelace positive -> hole).
const HOLE = [
  [2, 2],
  [8, 2],
  [8, 8],
  [2, 8],
  [2, 2],
];

test('a single ring becomes a Polygon with one ring', () => {
  const geometry = ringsToGeometry([OUTER]);
  assert.equal(geometry.type, 'Polygon');
  assert.deepEqual(geometry.coordinates, [OUTER]);
});

test('a counter-clockwise ring inside the outer ring becomes a hole', () => {
  const geometry = ringsToGeometry([OUTER, HOLE]);
  assert.equal(geometry.type, 'Polygon');
  assert.equal(geometry.coordinates.length, 2);
  assert.deepEqual(geometry.coordinates[1], HOLE);
});

test('two disjoint outer rings become a MultiPolygon', () => {
  const second = OUTER.map(([x, y]) => [x + 40, y + 40]);
  const geometry = ringsToGeometry([OUTER, second]);
  assert.equal(geometry.type, 'MultiPolygon');
  assert.equal(geometry.coordinates.length, 2);
});

test('rings with too few points are ignored', () => {
  assert.equal(ringsToGeometry([]), null);
  assert.equal(ringsToGeometry([[0, 0], [1, 1]]), null);
});

test('an unclosed ring is ignored instead of producing invalid geometry', () => {
  // ArcGIS sometimes omits the closing vertex; this must not reach the artifact.
  const UNCLOSED = [
    [0, 0],
    [0, 10],
    [10, 10],
    [10, 0],
  ];
  assert.equal(ringsToGeometry([UNCLOSED]), null);
  // A valid closed ring still passes alongside an unclosed sibling.
  const geometry = ringsToGeometry([UNCLOSED, OUTER]);
  assert.equal(geometry.type, 'Polygon');
  assert.deepEqual(geometry.coordinates, [OUTER]);
});

test('rings holding non-finite coordinates are ignored', () => {
  const BROKEN = [
    [Number.NaN, 0],
    [0, 10],
    [10, 10],
    [10, 0],
    [Number.NaN, 0],
  ];
  assert.equal(ringsToGeometry([BROKEN]), null);
});

test('rings lacking a consistent orientation fall back to separate parts', () => {
  const first = HOLE;
  const second = HOLE.map(([x, y]) => [x + 40, y + 40]);
  const geometry = ringsToGeometry([first, second]);
  assert.equal(geometry.type, 'MultiPolygon');
  assert.equal(geometry.coordinates.length, 2);
});
