/**
 * ============================================================
 * FILE: src/components/map/__tests__/ActiveVectorLayer.test.ts
 * PURPOSE:
 *   Unit and contract tests for ActiveVectorLayer and its tile-capable
 *   streaming registry (PERF-005, PERF-007).
 *
 * RESPONSIBILITIES:
 *   - Verify ActiveVectorLayer exports a valid React component
 *   - Verify TILE_CAPABLE_LAYERS contains all backend PBF streaming layer IDs
 *   - Verify non-tile layers default to GeoJSON fallback path
 *   - Verify tile endpoint resolution via resolveApiUrl
 *
 * ARCHITECTURE ROLE:
 *   Automated regression gate ensuring vector tile streaming contracts
 *   remain intact without breaking GeoJSON fallback behavior.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ActiveVectorLayer,
  TILE_CAPABLE_LAYERS,
  shouldFallbackToGeoJsonOnTileError,
} from '../ActiveVectorLayer';
import { resolveApiUrl } from '../../../utils/apiConfig';

test('1. ActiveVectorLayer exports a valid React component', () => {
  assert.strictEqual(
    typeof ActiveVectorLayer,
    'function',
    'ActiveVectorLayer must export a valid React component function'
  );
});

test('2. TILE_CAPABLE_LAYERS contains all authoritative PBF tile streaming layers', () => {
  assert.ok(TILE_CAPABLE_LAYERS instanceof Set, 'TILE_CAPABLE_LAYERS must be a Set');

  const requiredLayers = [
    'erf_boundaries',
    'cadastre',
    'properties',
    'wcg-provincial-cadastre',
    'provincial_cadastre',
    'wcg_cadastre',
    'cct-udz-boundary',
    'udz',
  ];

  for (const layerId of requiredLayers) {
    assert.ok(
      TILE_CAPABLE_LAYERS.has(layerId),
      `TILE_CAPABLE_LAYERS must include '${layerId}'`
    );
  }
});

test('3. Non-tile layers are excluded from TILE_CAPABLE_LAYERS to trigger GeoJSON path', () => {
  const geojsonLayers = [
    'zoning_dms',
    'land_use_overlay',
    'heritage_protection',
    'infrastructure_overlay',
    'schools_facilities',
    'healthcare_facilities',
  ];

  for (const layerId of geojsonLayers) {
    assert.strictEqual(
      TILE_CAPABLE_LAYERS.has(layerId),
      false,
      `Layer '${layerId}' should not be in TILE_CAPABLE_LAYERS`
    );
  }
});

test('4. Tile URL resolution formats correct PBF tile endpoint path', () => {
  const sourceLayer = 'properties';
  const tilePath = `/api/tiles/${sourceLayer}/{z}/{x}/{y}.pbf`;
  const resolved = resolveApiUrl(tilePath);

  assert.ok(
    resolved.endsWith('/api/tiles/properties/{z}/{x}/{y}.pbf'),
    `Resolved URL must preserve the PBF endpoint template: ${resolved}`
  );
});

test('5. MapLibre tile error handler triggers GeoJSON fallback on HTTP 401, 403, and 410 for matching sourceId', () => {
  const expectedSourceId = 'src-erf_boundaries';

  for (const status of [401, 403, 410]) {
    assert.strictEqual(
      shouldFallbackToGeoJsonOnTileError({ sourceId: expectedSourceId, error: { status } }, expectedSourceId),
      true,
      `HTTP ${status} on ${expectedSourceId} must trigger GeoJSON fallback`,
    );
  }

  for (const status of [200, 404, 500, 503]) {
    assert.strictEqual(
      shouldFallbackToGeoJsonOnTileError({ sourceId: expectedSourceId, error: { status } }, expectedSourceId),
      false,
      `HTTP ${status} must not trigger GeoJSON fallback`,
    );
  }

  assert.strictEqual(
    shouldFallbackToGeoJsonOnTileError({ sourceId: 'src-other_layer', error: { status: 410 } }, expectedSourceId),
    false,
    'HTTP 410 on a different sourceId must not trigger fallback',
  );
  assert.strictEqual(
    shouldFallbackToGeoJsonOnTileError(null, expectedSourceId),
    false,
  );
});
