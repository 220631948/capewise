/**
 * ============================================================
 * FILE: src/utils/__tests__/osintFeature.unit.test.ts
 * PURPOSE:
 *   Unit test suite for src/utils/osintFeature.ts verifying EPSG:4326
 *   anchor extraction across GeoJSON geometry types, stable feature ID
 *   resolution, safe `_osint` provenance parsing, and coordinate input
 *   validation with coordinateGuards.
 *
 * RESPONSIBILITIES:
 *   - Verify extractGeometryAnchor and extractFeatureAnchor for Point, MultiPoint,
 *     LineString, MultiLineString, Polygon, MultiPolygon, GeometryCollection, and null geometries
 *   - Verify resolveOsintFeatureId precedence (properties.OBJECTID > properties.id > feature.id)
 *   - Verify parseOsintProvenance handles JSON strings, objects, and malformed payloads safely
 *   - Verify validateOsintCoordinateInputs rejects empty, NaN, out-of-range, and [0, 0] inputs
 *
 * ARCHITECTURE ROLE:
 *   Standalone node:test unit suite discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - extractGeometryAnchor, extractFeatureAnchor, extractPointCoordinates
 *   - isPointGeometry, getFeatureGeometryType, resolveOsintFeatureId
 *   - parseOsintProvenance, validateOsintCoordinateInputs
 *
 * DEPENDENCIES:
 *   - node:test (describe, it)
 *   - node:assert/strict
 *   - ../osintFeature
 *
 * DATA FLOW:
 *   Input: Synthetic GeoJSON geometries, feature objects, `_osint` payloads, coordinate strings.
 *   Output: Pass/fail unit assertions.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for standalone OSINT drawer and verification workflow hardening.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic and offline (no network, no filesystem).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractFeatureAnchor,
  extractGeometryAnchor,
  extractPointCoordinates,
  getFeatureGeometryType,
  isPointGeometry,
  parseOsintProvenance,
  resolveOsintFeatureId,
  validateOsintCoordinateInputs,
} from '../osintFeature';

describe('osintFeature utilities', () => {
  describe('resolveOsintFeatureId', () => {
    it('prefers properties.OBJECTID, then properties.id, then feature.id', () => {
      assert.equal(
        resolveOsintFeatureId({
          id: 'top-3',
          properties: { OBJECTID: 101, id: 'prop-2' },
        }),
        '101',
      );
      assert.equal(
        resolveOsintFeatureId({
          id: 'top-3',
          properties: { id: 'prop-2' },
        }),
        'prop-2',
      );
      assert.equal(
        resolveOsintFeatureId({
          id: 'top-3',
          properties: {},
        }),
        'top-3',
      );
      assert.equal(
        resolveOsintFeatureId({
          id: 0,
          properties: {},
        }),
        '0',
      );
    });

    it('returns null for missing, empty, whitespace, or non-finite IDs', () => {
      assert.equal(resolveOsintFeatureId(null), null);
      assert.equal(resolveOsintFeatureId({}), null);
      assert.equal(resolveOsintFeatureId({ properties: { OBJECTID: '', id: '   ' }, id: null }), null);
      assert.equal(resolveOsintFeatureId({ properties: { OBJECTID: NaN } }), null);
    });
  });

  describe('geometry detection and anchor extraction', () => {
    it('extracts EPSG:4326 [lng, lat] for Point features and rejects Null Island', () => {
      const pointFeature = {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
        properties: { OBJECTID: 1 },
      };
      assert.equal(isPointGeometry(pointFeature), true);
      assert.equal(getFeatureGeometryType(pointFeature), 'Point');
      assert.deepEqual(extractPointCoordinates(pointFeature), [18.4241, -33.9249]);
      assert.deepEqual(extractFeatureAnchor(pointFeature), [18.4241, -33.9249]);

      const nullIslandPoint = {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [0, 0] },
        properties: {},
      };
      assert.equal(isPointGeometry(nullIslandPoint), true);
      assert.equal(extractPointCoordinates(nullIslandPoint), null);
      assert.equal(extractFeatureAnchor(nullIslandPoint), null);
    });

    it('extracts safe anchors for LineString, Polygon, MultiPolygon, and GeometryCollection', () => {
      const lineAnchor = extractGeometryAnchor({
        type: 'LineString',
        coordinates: [
          [18.41, -33.91],
          [18.42, -33.92],
          [18.43, -33.93],
        ],
      });
      assert.deepEqual(lineAnchor, [18.42, -33.92]);

      const polygonAnchor = extractGeometryAnchor({
        type: 'Polygon',
        coordinates: [
          [
            [18.40, -33.90],
            [18.44, -33.90],
            [18.44, -33.94],
            [18.40, -33.94],
            [18.40, -33.90],
          ],
        ],
      });
      assert.ok(polygonAnchor);
      assert.ok(Math.abs(polygonAnchor[0] - 18.42) < 1e-9);
      assert.ok(Math.abs(polygonAnchor[1] - -33.92) < 1e-9);

      const multiPolygonAnchor = extractGeometryAnchor({
        type: 'MultiPolygon',
        coordinates: [
          [
            [
              [18.40, -33.90],
              [18.42, -33.90],
              [18.42, -33.92],
              [18.40, -33.92],
              [18.40, -33.90],
            ],
          ],
          [
            [
              [18.44, -33.94],
              [18.46, -33.94],
              [18.46, -33.96],
              [18.44, -33.96],
              [18.44, -33.94],
            ],
          ],
        ],
      });
      assert.ok(multiPolygonAnchor);
      assert.ok(Math.abs(multiPolygonAnchor[0] - 18.43) < 1e-9);
      assert.ok(Math.abs(multiPolygonAnchor[1] - -33.93) < 1e-9);

      const collectionAnchor = extractGeometryAnchor({
        type: 'GeometryCollection',
        geometries: [
          { type: 'Point', coordinates: [0, 0] },
          { type: 'Point', coordinates: [18.4241, -33.9249] },
        ],
      });
      assert.deepEqual(collectionAnchor, [18.4241, -33.9249]);
    });

    it('returns null for null, missing, empty, or out-of-bounds geometries', () => {
      assert.equal(extractGeometryAnchor(null), null);
      assert.equal(extractGeometryAnchor(undefined), null);
      assert.equal(extractGeometryAnchor({ type: 'Polygon', coordinates: [] }), null);
      assert.equal(extractGeometryAnchor({ type: 'Point', coordinates: [200, -33.92] }), null);
      assert.equal(extractFeatureAnchor({ type: 'Feature', geometry: null, properties: {} }), null);
    });
  });

  describe('parseOsintProvenance', () => {
    it('parses valid `_osint` JSON string and plain object', () => {
      const json = JSON.stringify({
        sourceName: 'City of Cape Town Open Data',
        sourceType: 'authoritative public',
        fetchedAt: '2026-12-28T08:00:00.000Z',
        verifiedAt: null,
        verificationStatus: 'verified-source-record',
        verificationNotes: 'Fetched directly from CoCT.',
      });

      const parsed = parseOsintProvenance(json);
      assert.deepEqual(parsed, {
        sourceName: 'City of Cape Town Open Data',
        sourceType: 'authoritative public',
        fetchedAt: '2026-12-28T08:00:00.000Z',
        verifiedAt: null,
        verificationStatus: 'verified-source-record',
        verificationNotes: 'Fetched directly from CoCT.',
      });

      const parsedObj = parseOsintProvenance({
        sourceName: 'WCGP',
        verifiedAt: '2026-12-28T09:00:00.000Z',
      });
      assert.deepEqual(parsedObj, {
        sourceName: 'WCGP',
        verifiedAt: '2026-12-28T09:00:00.000Z',
      });
    });

    it('returns null for malformed JSON, non-objects, and empty objects', () => {
      assert.equal(parseOsintProvenance('{broken-json'), null);
      assert.equal(parseOsintProvenance(''), null);
      assert.equal(parseOsintProvenance(null), null);
      assert.equal(parseOsintProvenance(['not', 'an', 'object']), null);
      assert.equal(parseOsintProvenance({}), null);
    });
  });

  describe('validateOsintCoordinateInputs', () => {
    it('accepts valid Cape Town EPSG:4326 coordinates and returns [lng, lat]', () => {
      const result = validateOsintCoordinateInputs('-33.9249', '18.4241');
      assert.equal(result.valid, true);
      assert.deepEqual(result.coords, [18.4241, -33.9249]);
      assert.equal(result.error, null);
    });

    it('rejects empty inputs, NaN, out-of-range lat/lng, and Null Island [0, 0]', () => {
      assert.equal(validateOsintCoordinateInputs('', '18.4241').valid, false);
      assert.equal(validateOsintCoordinateInputs('-33.9249', '   ').valid, false);
      assert.equal(validateOsintCoordinateInputs('NaN', '18.4241').valid, false);
      assert.equal(validateOsintCoordinateInputs('-33.9249', 'abc').valid, false);
      assert.equal(validateOsintCoordinateInputs('Infinity', '18.4241').valid, false);
      assert.equal(validateOsintCoordinateInputs('-90.1', '18.4241').valid, false);
      assert.equal(validateOsintCoordinateInputs('90.1', '18.4241').valid, false);
      assert.equal(validateOsintCoordinateInputs('-33.9249', '-180.1').valid, false);
      assert.equal(validateOsintCoordinateInputs('-33.9249', '180.1').valid, false);
      assert.equal(validateOsintCoordinateInputs('0', '0').valid, false);
      assert.equal(validateOsintCoordinateInputs('0.00005', '-0.00005').valid, false);
    });
  });
});
