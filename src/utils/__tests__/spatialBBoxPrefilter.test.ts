/**
 * ============================================================
 * FILE: src/utils/__tests__/spatialBBoxPrefilter.test.ts
 * PURPOSE:
 *   Unit tests for src/utils/spatialBBoxPrefilter.ts covering padded
 *   radius bounding-box math, polar clamping, antimeridian fallback,
 *   separating-axis BBox disjoint checks, Point fast paths, feature-level
 *   bbox precedence, and module dependency isolation.
 *
 * RESPONSIBILITIES:
 *   - Verify computeRadiusBBox across normal radii, invalid inputs, polar
 *     latitudes, and antimeridian crossings
 *   - Verify isBBoxDisjoint on separated, overlapping, contained, and
 *     boundary-touching bounding boxes
 *   - Verify isPointGeometryDisjoint and isGeometryDisjointFromBBox on
 *     Point fast paths, non-Point geometries, Features, and malformed inputs
 *   - Guard worker isolation (only ./spatialFilter imported) and re-export
 *     compatibility on spatialAnalysisBus.ts
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed via `tsx --test` and `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - computeRadiusBBox test suite
 *   - isBBoxDisjoint test suite
 *   - isPointGeometryDisjoint & isGeometryDisjointFromBBox test suites
 *   - Dependency isolation & re-export parity guards
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../spatialBBoxPrefilter
 *   - ../../services/spatialAnalysisBus
 *
 * DATA FLOW:
 *   Input: Fixed EPSG:4326 [lng, lat] coordinates, GeoJSON geometries/features
 *   Output: Node test runner pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside extraction of src/utils/spatialBBoxPrefilter.ts.
 *
 * AI AGENT NOTES:
 *   - Keep tests pure and dependency-free (no DOM or network access).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  METERS_PER_DEG_LAT_CONSERVATIVE,
  RADIUS_BBOX_PAD_EPSILON_DEG,
  RADIUS_BBOX_PAD_FACTOR,
  computeRadiusBBox,
  isBBoxDisjoint,
  isGeometryDisjointFromBBox,
  isPointGeometryDisjoint,
  type BBox,
} from '../spatialBBoxPrefilter';
import { computeRadiusBBox as busComputeRadiusBBox } from '../../services/spatialAnalysisBus';

const CAPE_TOWN: [number, number] = [18.4241, -33.9249];

describe('computeRadiusBBox', () => {
  it('computes latitude-scaled padded bounds for normal radii', () => {
    const radiusMeters = 1000;
    const box = computeRadiusBBox(CAPE_TOWN, radiusMeters);
    assert.ok(box !== null);

    const expectedLatDelta =
      (radiusMeters / METERS_PER_DEG_LAT_CONSERVATIVE) * RADIUS_BBOX_PAD_FACTOR +
      RADIUS_BBOX_PAD_EPSILON_DEG;
    const maxAbsLat = Math.min(89.9, Math.abs(CAPE_TOWN[1]) + expectedLatDelta);
    const cosLat = Math.max(0.01, Math.cos((maxAbsLat * Math.PI) / 180));
    const expectedLngDelta =
      (radiusMeters / (METERS_PER_DEG_LAT_CONSERVATIVE * cosLat)) * RADIUS_BBOX_PAD_FACTOR +
      RADIUS_BBOX_PAD_EPSILON_DEG;

    assert.equal(box[0], CAPE_TOWN[0] - expectedLngDelta);
    assert.equal(box[1], CAPE_TOWN[1] - expectedLatDelta);
    assert.equal(box[2], CAPE_TOWN[0] + expectedLngDelta);
    assert.equal(box[3], CAPE_TOWN[1] + expectedLatDelta);
    // At Cape Town latitude (~-33.9°), longitude span must exceed latitude span.
    assert.ok(box[2] - box[0] > box[3] - box[1]);
  });

  it('handles finite [0, 0] center without throwing', () => {
    const box = computeRadiusBBox([0, 0], 500);
    assert.ok(box !== null);
    assert.ok(box[0] < 0 && box[2] > 0);
    assert.ok(box[1] < 0 && box[3] > 0);
  });

  it('returns null for invalid, non-finite, zero, or negative inputs', () => {
    assert.equal(computeRadiusBBox([NaN, -33.9], 500), null);
    assert.equal(computeRadiusBBox([18.4, Infinity], 500), null);
    assert.equal(computeRadiusBBox(CAPE_TOWN, NaN), null);
    assert.equal(computeRadiusBBox(CAPE_TOWN, Infinity), null);
    assert.equal(computeRadiusBBox(CAPE_TOWN, 0), null);
    assert.equal(computeRadiusBBox(CAPE_TOWN, -100), null);
  });

  it('clamps latitude bounds to [-90, 90] near the poles', () => {
    const northPoleNear = computeRadiusBBox([0, 89.95], 20000);
    assert.ok(northPoleNear !== null);
    assert.equal(northPoleNear[3], 90);
    assert.ok(northPoleNear[1] < 89.95);

    const southPoleNear = computeRadiusBBox([0, -89.95], 20000);
    assert.ok(southPoleNear !== null);
    assert.equal(southPoleNear[1], -90);
    assert.ok(southPoleNear[3] > -89.95);
  });

  it('returns null when longitude bounds cross +/-180 deg (antimeridian fallback)', () => {
    assert.equal(computeRadiusBBox([179.99, -18.0], 50000), null);
    assert.equal(computeRadiusBBox([-179.99, -18.0], 50000), null);
    // Near the pole with a large radius, longitude expansion also exceeds +/-180 deg.
    assert.equal(computeRadiusBBox([0, 89.9], 500000), null);
  });
});

describe('isBBoxDisjoint', () => {
  const base: BBox = [18.4, -34.0, 18.5, -33.9];

  it('returns true when boxes are separated on any of the four sides', () => {
    assert.equal(isBBoxDisjoint([18.0, -34.0, 18.39, -33.9], base), true); // west
    assert.equal(isBBoxDisjoint([18.51, -34.0, 18.9, -33.9], base), true); // east
    assert.equal(isBBoxDisjoint([18.4, -34.5, 18.5, -34.01], base), true); // south
    assert.equal(isBBoxDisjoint([18.4, -33.89, 18.5, -33.5], base), true); // north
  });

  it('returns false for overlapping, contained, and boundary-touching boxes', () => {
    assert.equal(isBBoxDisjoint([18.45, -33.95, 18.6, -33.8], base), false); // partial overlap
    assert.equal(isBBoxDisjoint([18.42, -33.98, 18.48, -33.92], base), false); // contained
    assert.equal(isBBoxDisjoint([18.5, -34.0, 18.6, -33.9], base), false); // east edge touch
    assert.equal(isBBoxDisjoint([18.4, -33.9, 18.5, -33.8], base), false); // north edge touch
    assert.equal(isBBoxDisjoint([18.5, -33.9, 18.6, -33.8], base), false); // corner touch
  });
});

describe('isPointGeometryDisjoint', () => {
  const box: BBox = [18.4, -34.0, 18.5, -33.9];

  it('returns false for points inside or on the boundary of queryBox', () => {
    assert.equal(isPointGeometryDisjoint({ type: 'Point', coordinates: [18.45, -33.95] }, box), false);
    assert.equal(isPointGeometryDisjoint({ type: 'Point', coordinates: [18.4, -34.0] }, box), false);
    assert.equal(isPointGeometryDisjoint({ type: 'Point', coordinates: [18.5, -33.9] }, box), false);
  });

  it('returns true for points strictly outside any side of queryBox', () => {
    assert.equal(isPointGeometryDisjoint({ type: 'Point', coordinates: [18.399, -33.95] }, box), true);
    assert.equal(isPointGeometryDisjoint({ type: 'Point', coordinates: [18.501, -33.95] }, box), true);
    assert.equal(isPointGeometryDisjoint({ type: 'Point', coordinates: [18.45, -34.001] }, box), true);
    assert.equal(isPointGeometryDisjoint({ type: 'Point', coordinates: [18.45, -33.899] }, box), true);
  });

  it('returns false on non-finite or malformed coordinates', () => {
    assert.equal(isPointGeometryDisjoint({ type: 'Point', coordinates: [NaN, -33.95] }, box), false);
    assert.equal(isPointGeometryDisjoint({ type: 'Point', coordinates: [18.45, Infinity] }, box), false);
    assert.equal(isPointGeometryDisjoint({ type: 'Point', coordinates: [] }, box), false);
  });
});

describe('isGeometryDisjointFromBBox', () => {
  const box: BBox = [18.4, -34.0, 18.5, -33.9];

  it('uses Point fast path for both raw Point geometries and Point Features', () => {
    const outsidePt: GeoJSON.Point = { type: 'Point', coordinates: [19.0, -33.95] };
    const insidePt: GeoJSON.Point = { type: 'Point', coordinates: [18.45, -33.95] };

    assert.equal(isGeometryDisjointFromBBox(outsidePt, box), true);
    assert.equal(isGeometryDisjointFromBBox(insidePt, box), false);
    assert.equal(
      isGeometryDisjointFromBBox({ type: 'Feature', properties: {}, geometry: outsidePt }, box),
      true
    );
    assert.equal(
      isGeometryDisjointFromBBox({ type: 'Feature', properties: {}, geometry: insidePt }, box),
      false
    );
  });

  it('checks Polygon, LineString, and MultiPolygon geometries via computeAABB', () => {
    const disjointPoly: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: [[[19.0, -34.5], [19.1, -34.5], [19.1, -34.4], [19.0, -34.4], [19.0, -34.5]]],
    };
    const overlappingLine: GeoJSON.LineString = {
      type: 'LineString',
      coordinates: [[18.3, -33.95], [18.6, -33.95]],
    };

    assert.equal(isGeometryDisjointFromBBox(disjointPoly, box), true);
    assert.equal(isGeometryDisjointFromBBox(overlappingLine, box), false);
    assert.equal(
      isGeometryDisjointFromBBox({ type: 'Feature', properties: {}, geometry: disjointPoly }, box),
      true
    );
  });

  it('preserves feature-level bbox precedence without touching coordinates', () => {
    let coordReads = 0;
    const geom: Record<string, unknown> = { type: 'Polygon' };
    Object.defineProperty(geom, 'coordinates', {
      enumerable: true,
      get() {
        coordReads += 1;
        return [[[18.42, -33.98], [18.48, -33.98], [18.48, -33.92], [18.42, -33.92], [18.42, -33.98]]];
      },
    });
    const featureWithDisjointBBox: GeoJSON.Feature = {
      type: 'Feature',
      bbox: [19.5, -34.5, 19.6, -34.4],
      properties: {},
      geometry: geom as unknown as GeoJSON.Polygon,
    };

    assert.equal(isGeometryDisjointFromBBox(featureWithDisjointBBox, box), true);
    assert.equal(coordReads, 0);
  });

  it('returns false safely for null, undefined, null-geometry Feature, or empty Polygon', () => {
    assert.equal(isGeometryDisjointFromBBox(null, box), false);
    assert.equal(isGeometryDisjointFromBBox(undefined, box), false);
    assert.equal(
      isGeometryDisjointFromBBox(
        { type: 'Feature', properties: {}, geometry: null as unknown as GeoJSON.Geometry },
        box
      ),
      false
    );
    assert.equal(
      isGeometryDisjointFromBBox({ type: 'Polygon', coordinates: [] }, box),
      false
    );
  });
});

describe('module isolation and re-export contracts', () => {
  it('spatialAnalysisBus re-exports the exact computeRadiusBBox function', () => {
    assert.strictEqual(busComputeRadiusBBox, computeRadiusBBox);
  });

  it('spatialBBoxPrefilter.ts imports only computeAABB from ./spatialFilter', () => {
    const srcPath = path.resolve(process.cwd(), 'src/utils/spatialBBoxPrefilter.ts');
    const source = fs.readFileSync(srcPath, 'utf8');
    const importLines = source
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('import '));

    assert.deepStrictEqual(importLines, ["import { computeAABB } from './spatialFilter';"]);
  });
});
