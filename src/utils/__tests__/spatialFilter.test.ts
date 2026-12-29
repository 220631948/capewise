/**
 * ============================================================
 * FILE: src/utils/__tests__/spatialFilter.test.ts
 * PURPOSE:
 *   Direct unit tests for the consolidated bounding-box prefilter helpers
 *   in src/utils/spatialFilter.ts (computeRadiusBBox, isBBoxDisjoint,
 *   isPointGeometryDisjoint, isGeometryDisjointFromBBox) and the
 *   computeRadiusBBox re-export from src/services/spatialAnalysisBus.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify exported padding constants match expected conservative values
 *   - Verify computeRadiusBBox finite guards, latitude-scaled padding,
 *     antimeridian null fallback, and [-90, 90] latitude clamping
 *   - Verify isBBoxDisjoint separating-axis logic including edge-touching boxes
 *   - Verify isPointGeometryDisjoint fast path and malformed coordinate fallback
 *   - Verify isGeometryDisjointFromBBox Point fast path, computeAABB fallback,
 *     Feature-level bbox precedence, and null/malformed geometry handling
 *   - Verify spatialAnalysisBus re-exports the exact same computeRadiusBBox
 *
 * ARCHITECTURE ROLE:
 *   Standalone node:test unit suite runnable via `npx tsx --test` and
 *   auto-discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - computeRadiusBBox, isBBoxDisjoint, isPointGeometryDisjoint,
 *     isGeometryDisjointFromBBox
 *   - METERS_PER_DEG_LAT_CONSERVATIVE, RADIUS_BBOX_PAD_FACTOR,
 *     RADIUS_BBOX_PAD_EPSILON_DEG
 *
 * DEPENDENCIES:
 *   - node:test (describe, it)
 *   - node:assert/strict
 *   - ../spatialFilter
 *   - ../../services/spatialAnalysisBus
 *
 * DATA FLOW:
 *   Input: Synthetic and Cape Town EPSG:4326 [lng, lat] geometries and bboxes.
 *   Output: Node test runner pass/fail assertions.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside bounding-box prefilter consolidation into
 *     src/utils/spatialFilter.ts.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic and offline (no network, no filesystem).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  METERS_PER_DEG_LAT_CONSERVATIVE,
  RADIUS_BBOX_PAD_FACTOR,
  RADIUS_BBOX_PAD_EPSILON_DEG,
  computeRadiusBBox,
  isBBoxDisjoint,
  isPointGeometryDisjoint,
  isGeometryDisjointFromBBox,
  type BBox,
} from '../spatialFilter';
import { computeRadiusBBox as busComputeRadiusBBox } from '../../services/spatialAnalysisBus';

describe('spatialFilter bounding-box prefilter constants and re-exports', () => {
  it('exports the expected conservative radius padding constants', () => {
    assert.strictEqual(METERS_PER_DEG_LAT_CONSERVATIVE, 111000);
    assert.strictEqual(RADIUS_BBOX_PAD_FACTOR, 1.05);
    assert.strictEqual(RADIUS_BBOX_PAD_EPSILON_DEG, 1e-5);
  });

  it('re-exports computeRadiusBBox with identical reference from spatialAnalysisBus', () => {
    assert.strictEqual(busComputeRadiusBBox, computeRadiusBBox);
  });
});

describe('computeRadiusBBox', () => {
  it('returns null for non-finite coordinates, non-finite radius, or non-positive radius', () => {
    assert.strictEqual(computeRadiusBBox([NaN, -33.9249], 500), null);
    assert.strictEqual(computeRadiusBBox([18.4241, NaN], 500), null);
    assert.strictEqual(computeRadiusBBox([Infinity, -33.9249], 500), null);
    assert.strictEqual(computeRadiusBBox([18.4241, -Infinity], 500), null);
    assert.strictEqual(computeRadiusBBox([18.4241, -33.9249], NaN), null);
    assert.strictEqual(computeRadiusBBox([18.4241, -33.9249], Infinity), null);
    assert.strictEqual(computeRadiusBBox([18.4241, -33.9249], 0), null);
    assert.strictEqual(computeRadiusBBox([18.4241, -33.9249], -250), null);
  });

  it('computes latitude-scaled padded bounds around Cape Town', () => {
    const center: [number, number] = [18.4241, -33.9249];
    const radiusMeters = 500;
    const box = computeRadiusBBox(center, radiusMeters);
    assert.ok(box !== null);

    const expectedLatDelta =
      (radiusMeters / METERS_PER_DEG_LAT_CONSERVATIVE) * RADIUS_BBOX_PAD_FACTOR +
      RADIUS_BBOX_PAD_EPSILON_DEG;
    const maxAbsLat = Math.min(89.9, Math.abs(center[1]) + expectedLatDelta);
    const cosLat = Math.max(0.01, Math.cos((maxAbsLat * Math.PI) / 180));
    const expectedLngDelta =
      (radiusMeters / (METERS_PER_DEG_LAT_CONSERVATIVE * cosLat)) * RADIUS_BBOX_PAD_FACTOR +
      RADIUS_BBOX_PAD_EPSILON_DEG;

    assert.strictEqual(box[0], center[0] - expectedLngDelta);
    assert.strictEqual(box[1], center[1] - expectedLatDelta);
    assert.strictEqual(box[2], center[0] + expectedLngDelta);
    assert.strictEqual(box[3], center[1] + expectedLatDelta);
    // Longitude span should exceed latitude span at -33.9249° latitude
    assert.ok(box[2] - box[0] > box[3] - box[1]);
  });

  it('returns null when the padded box crosses the antimeridian (±180°)', () => {
    assert.strictEqual(computeRadiusBBox([179.99, -18.0], 50000), null);
    assert.strictEqual(computeRadiusBBox([-179.99, -18.0], 50000), null);
  });

  it('clamps latitude bounds to [-90, 90] near the poles', () => {
    const northBox = computeRadiusBBox([0, 89.95], 20000);
    assert.ok(northBox !== null);
    assert.strictEqual(northBox[3], 90);
    assert.ok(northBox[1] < 89.95);

    const southBox = computeRadiusBBox([0, -89.95], 20000);
    assert.ok(southBox !== null);
    assert.strictEqual(southBox[1], -90);
    assert.ok(southBox[3] > -89.95);
  });
});

describe('isBBoxDisjoint', () => {
  const base: BBox = [18.4, -34.0, 18.5, -33.9];

  it('returns true when boxes are separated along any axis', () => {
    assert.strictEqual(isBBoxDisjoint([18.2, -34.0, 18.39, -33.9], base), true); // west
    assert.strictEqual(isBBoxDisjoint([18.51, -34.0, 18.6, -33.9], base), true); // east
    assert.strictEqual(isBBoxDisjoint([18.4, -34.2, 18.5, -34.01], base), true); // south
    assert.strictEqual(isBBoxDisjoint([18.4, -33.89, 18.5, -33.8], base), true); // north
  });

  it('returns false when boxes overlap, nest, or touch along an edge or corner', () => {
    assert.strictEqual(isBBoxDisjoint([18.45, -33.95, 18.55, -33.85], base), false); // partial overlap
    assert.strictEqual(isBBoxDisjoint([18.42, -33.98, 18.48, -33.92], base), false); // nested
    assert.strictEqual(isBBoxDisjoint([18.5, -34.0, 18.6, -33.9], base), false); // touching east edge
    assert.strictEqual(isBBoxDisjoint([18.5, -33.9, 18.6, -33.8], base), false); // touching NE corner
  });
});

describe('isPointGeometryDisjoint', () => {
  const box: BBox = [18.4, -34.0, 18.5, -33.9];

  it('returns false for points inside or on the boundary of the bbox', () => {
    assert.strictEqual(
      isPointGeometryDisjoint({ type: 'Point', coordinates: [18.45, -33.95] }, box),
      false
    );
    assert.strictEqual(
      isPointGeometryDisjoint({ type: 'Point', coordinates: [18.4, -34.0] }, box),
      false
    );
    assert.strictEqual(
      isPointGeometryDisjoint({ type: 'Point', coordinates: [18.5, -33.9] }, box),
      false
    );
  });

  it('returns true for points strictly outside any edge of the bbox', () => {
    assert.strictEqual(
      isPointGeometryDisjoint({ type: 'Point', coordinates: [18.399, -33.95] }, box),
      true
    );
    assert.strictEqual(
      isPointGeometryDisjoint({ type: 'Point', coordinates: [18.501, -33.95] }, box),
      true
    );
    assert.strictEqual(
      isPointGeometryDisjoint({ type: 'Point', coordinates: [18.45, -34.001] }, box),
      true
    );
    assert.strictEqual(
      isPointGeometryDisjoint({ type: 'Point', coordinates: [18.45, -33.899] }, box),
      true
    );
  });

  it('returns false for non-finite or malformed point coordinates', () => {
    assert.strictEqual(
      isPointGeometryDisjoint({ type: 'Point', coordinates: [NaN, -33.95] }, box),
      false
    );
    assert.strictEqual(
      isPointGeometryDisjoint({ type: 'Point', coordinates: [18.45, Infinity] }, box),
      false
    );
    assert.strictEqual(
      isPointGeometryDisjoint({ type: 'Point', coordinates: [18.45] as unknown as GeoJSON.Position }, box),
      false
    );
  });
});

describe('isGeometryDisjointFromBBox', () => {
  const queryBox: BBox = [18.4, -34.0, 18.5, -33.9];

  it('uses the Point fast path for both Point geometries and Point Features', () => {
    const insidePt: GeoJSON.Point = { type: 'Point', coordinates: [18.45, -33.95] };
    const outsidePt: GeoJSON.Point = { type: 'Point', coordinates: [19.0, -33.95] };

    assert.strictEqual(isGeometryDisjointFromBBox(insidePt, queryBox), false);
    assert.strictEqual(isGeometryDisjointFromBBox(outsidePt, queryBox), true);

    const insideFeature: GeoJSON.Feature<GeoJSON.Point> = {
      type: 'Feature',
      properties: {},
      geometry: insidePt,
    };
    const outsideFeature: GeoJSON.Feature<GeoJSON.Point> = {
      type: 'Feature',
      properties: {},
      geometry: outsidePt,
    };
    assert.strictEqual(isGeometryDisjointFromBBox(insideFeature, queryBox), false);
    assert.strictEqual(isGeometryDisjointFromBBox(outsideFeature, queryBox), true);
  });

  it('falls back to computeAABB for non-Point geometries and Features', () => {
    const disjointPoly: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: [[[19.0, -34.5], [19.1, -34.5], [19.1, -34.4], [19.0, -34.4], [19.0, -34.5]]],
    };
    const overlappingLine: GeoJSON.LineString = {
      type: 'LineString',
      coordinates: [[18.3, -33.95], [18.6, -33.95]],
    };

    assert.strictEqual(isGeometryDisjointFromBBox(disjointPoly, queryBox), true);
    assert.strictEqual(isGeometryDisjointFromBBox(overlappingLine, queryBox), false);
    assert.strictEqual(
      isGeometryDisjointFromBBox({ type: 'Feature', properties: {}, geometry: disjointPoly }, queryBox),
      true
    );
    assert.strictEqual(
      isGeometryDisjointFromBBox({ type: 'Feature', properties: {}, geometry: overlappingLine }, queryBox),
      false
    );
  });

  it('preserves Feature-level bbox precedence without touching geometry coordinates', () => {
    let coordReads = 0;
    const trapGeom: Record<string, unknown> = { type: 'Polygon' };
    Object.defineProperty(trapGeom, 'coordinates', {
      enumerable: true,
      get() {
        coordReads += 1;
        return [[[18.42, -33.98], [18.48, -33.98], [18.48, -33.92], [18.42, -33.92], [18.42, -33.98]]];
      },
    });
    const featureWithDisjointBBox: GeoJSON.Feature = {
      type: 'Feature',
      bbox: [20.0, -35.0, 20.1, -34.9],
      properties: {},
      geometry: trapGeom as unknown as GeoJSON.Polygon,
    };

    assert.strictEqual(isGeometryDisjointFromBBox(featureWithDisjointBBox, queryBox), true);
    assert.strictEqual(coordReads, 0, 'Feature-level bbox should short-circuit before reading coordinates');
  });

  it('returns false safely for null, undefined, missing geometry, or empty coordinates', () => {
    assert.strictEqual(isGeometryDisjointFromBBox(null, queryBox), false);
    assert.strictEqual(isGeometryDisjointFromBBox(undefined, queryBox), false);
    assert.strictEqual(
      isGeometryDisjointFromBBox(
        { type: 'Feature', properties: {}, geometry: null as unknown as GeoJSON.Geometry },
        queryBox
      ),
      false
    );
    assert.strictEqual(
      isGeometryDisjointFromBBox({ type: 'Polygon', coordinates: [] }, queryBox),
      false
    );
  });
});
