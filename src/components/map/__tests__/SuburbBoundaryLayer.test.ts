/**
 * ============================================================
 * FILE: src/components/map/__tests__/SuburbBoundaryLayer.test.ts
 * PURPOSE:
 *   Pins the geometry-admission contract for the suburb boundary layer.
 *   A polygon that fails isRenderableSuburbGeometry must never reach the
 *   MapLibre source, and MapPage must list the layer as default-on.
 *
 * RESPONSIBILITIES:
 *   - Reject Null-Island ([0,0]) coordinates inside Polygon/MultiPolygon rings
 *   - Reject non-finite, out-of-extent, and non-polygon geometry
 *   - Accept a plausible Cape Town suburb ring
 *   - Assert MapPage ships 'suburb_boundaries' in its cold-start defaults
 *
 * ARCHITECTURE ROLE:
 *   Automated regression gate for the suburb layer fix. Guards the invariant
 *   that a bad municipal response degrades to an empty map rather than a
 *   synthetic polygon.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isRenderableSuburbGeometry } from '../SuburbBoundaryLayer';

test('1. rejects Null-Island [0,0] inside a Polygon ring', () => {
  const geometry = {
    type: 'Polygon',
    coordinates: [
      [
        [0, 0],
        [0.001, 0],
        [0.001, 0.001],
        [0, 0.001],
        [0, 0],
      ],
    ],
  };
  assert.strictEqual(isRenderableSuburbGeometry(geometry), false);
});

test('2. rejects a Point geometry', () => {
  assert.strictEqual(
    isRenderableSuburbGeometry({ type: 'Point', coordinates: [18.4, -33.9] }),
    false
  );
});

test('3. rejects non-finite coordinates', () => {
  const geometry = {
    type: 'Polygon',
    coordinates: [
      [
        [18.4, Number.NaN],
        [18.5, -33.9],
        [18.5, -34.0],
        [18.4, -34.0],
        [18.4, Number.NaN],
      ],
    ],
  };
  assert.strictEqual(isRenderableSuburbGeometry(geometry), false);
});

test('4. rejects coordinates far outside the Western Cape envelope', () => {
  const geometry = {
    type: 'Polygon',
    coordinates: [
      [
        [139.7, 35.6],
        [139.8, 35.6],
        [139.8, 35.7],
        [139.7, 35.7],
        [139.7, 35.6],
      ],
    ],
  };
  assert.strictEqual(isRenderableSuburbGeometry(geometry), false);
});

test('5. accepts a plausible Cape Town suburb ring', () => {
  const geometry = {
    type: 'Polygon',
    coordinates: [
      [
        [18.4, -33.95],
        [18.55, -33.95],
        [18.55, -33.85],
        [18.4, -33.85],
        [18.4, -33.95],
      ],
    ],
  };
  assert.strictEqual(isRenderableSuburbGeometry(geometry), true);
});

test('6. accepts a MultiPolygon with one valid and one invalid ring only if all rings are valid', () => {
  const validRing = [
    [18.4, -33.95],
    [18.45, -33.95],
    [18.45, -33.9],
    [18.4, -33.9],
    [18.4, -33.95],
  ];
  assert.strictEqual(
    isRenderableSuburbGeometry({ type: 'MultiPolygon', coordinates: [[validRing], [validRing]] }),
    true
  );
  const nullIslandRing = [
    [0, 0],
    [0.01, 0],
    [0.01, 0.01],
    [0, 0.01],
    [0, 0],
  ];
  assert.strictEqual(
    isRenderableSuburbGeometry({ type: 'MultiPolygon', coordinates: [[validRing], [nullIslandRing]] }),
    false
  );
});

test('7. rejects malformed / null geometry', () => {
  assert.strictEqual(isRenderableSuburbGeometry(null), false);
  assert.strictEqual(isRenderableSuburbGeometry(undefined), false);
  assert.strictEqual(isRenderableSuburbGeometry('Polygon'), false);
  assert.strictEqual(isRenderableSuburbGeometry({ type: 'Polygon' }), false);
  assert.strictEqual(isRenderableSuburbGeometry({ type: 'MultiLineString', coordinates: [] }), false);
});

test('8. MapPage cold-start defaults include suburb_boundaries', () => {
  const source = readFileSync(
    new URL('../../../pages/app/MapPage.tsx', import.meta.url),
    'utf8'
  );
  assert.match(
    source,
    /\['erf_boundaries',\s*'zoning_dms',\s*'suburb_boundaries'\]/,
    "MapPage must default activeLayers to include 'suburb_boundaries'"
  );
});
