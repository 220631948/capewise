/**
 * ============================================================
 * FILE: src/utils/__tests__/spatialWorkbenchEngine.unit.test.ts
 * PURPOSE:
 *   Unit and spatial regression tests for spatialWorkbenchEngine.ts
 *   covering Turf buffer proximity, polygon area & aspect metrics,
 *   valuation filtering, coordinate validation, CSV/GeoJSON output,
 *   and synchronized offline Python/Jupyter generation.
 *
 * RESPONSIBILITIES:
 *   - Verify buffer proximity intersects only nearby Cape Town polygons
 *   - Verify polygon area and bounding-box dimensions match geometric ground truth
 *   - Verify valuation filtering respects min/max ZAR bounds
 *   - Verify [0, 0] and out-of-range coordinates are rejected
 *   - Verify CSV and GeoJSON outputs preserve computed fields and CoCT provenance
 *
 * ARCHITECTURE ROLE:
 *   Spatial regression test suite executed by test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../spatialWorkbenchEngine
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  executeSpatialWorkbenchQuery,
  formatWorkbenchCsv,
  formatWorkbenchGeoJson,
  generateOfflineJupyterNotebook,
  generateOfflinePythonScript,
  isValidCoordinatePair,
  parseGeoJsonFeatureCollection,
} from '../spatialWorkbenchEngine';

// Two deterministic Cape Town suburb-sized polygons in EPSG:4326 [lng, lat]:
// 1. CBD-adjacent polygon (~0.002 deg x 0.002 deg centered near [18.425, -33.925])
// 2. Distant Bellville polygon (~20 km east near [18.630, -33.904])
const SAMPLE_COLLECTION: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'sub-cbd',
      properties: {
        suburb: 'Gardens',
        medianValueZar: 4500000,
        zarPerSqm: 28000,
        propertyCount: 1200,
        provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.424, -33.926],
            [18.426, -33.926],
            [18.426, -33.924],
            [18.424, -33.924],
            [18.424, -33.926],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      id: 'sub-east',
      properties: {
        suburb: 'Bellville Central',
        medianValueZar: 1900000,
        zarPerSqm: 12500,
        propertyCount: 3100,
        provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.629, -33.905],
            [18.631, -33.905],
            [18.631, -33.903],
            [18.629, -33.903],
            [18.629, -33.905],
          ],
        ],
      },
    },
  ],
};

describe('spatialWorkbenchEngine', () => {
  it('validates EPSG:4326 coordinates and rejects [0, 0] and out-of-range values', () => {
    assert.equal(isValidCoordinatePair([18.4241, -33.9249]), true);
    assert.equal(isValidCoordinatePair([0, 0]), false);
    assert.equal(isValidCoordinatePair([200, -33.9]), false);
    assert.equal(isValidCoordinatePair([18.4, -95]), false);
  });

  it('buffer_proximity returns only features intersecting the real Turf buffer', () => {
    const result = executeSpatialWorkbenchQuery(SAMPLE_COLLECTION, {
      operation: 'buffer_proximity',
      anchorCoordinates: [18.4241, -33.9249],
      anchorLabel: 'Cape Town CBD Station',
      bufferRadiusMeters: 2000,
      minValuationZar: null,
      maxValuationZar: 6000000,
    });

    assert.equal(result.inputFeatureCount, 2);
    assert.equal(result.matchedFeatureCount, 1);
    assert.equal(result.rows[0].name, 'Gardens');
    assert.ok(result.rows[0].areaSqm > 35000 && result.rows[0].areaSqm < 46000);
    assert.ok(
      result.rows[0].distanceMeters !== null && result.rows[0].distanceMeters < 200,
      `Expected Gardens centroid within 200m of anchor, got ${result.rows[0].distanceMeters}`,
    );
    assert.ok(result.bufferFeature !== null, 'should include computed buffer polygon');
    // Output FeatureCollection contains buffer polygon + 1 matched feature
    assert.equal(result.resultFeatureCollection.features.length, 2);
  });

  it('rejects [0, 0] anchor coordinates in buffer_proximity mode', () => {
    assert.throws(
      () =>
        executeSpatialWorkbenchQuery(SAMPLE_COLLECTION, {
          operation: 'buffer_proximity',
          anchorCoordinates: [0, 0],
          bufferRadiusMeters: 1000,
          minValuationZar: null,
          maxValuationZar: null,
        }),
      /cannot be at \[0, 0\]/i,
    );
  });

  it('polygon_metrics computes exact area, width, height, and aspect ratio', () => {
    const result = executeSpatialWorkbenchQuery(SAMPLE_COLLECTION, {
      operation: 'polygon_metrics',
      anchorCoordinates: [18.4241, -33.9249],
      bufferRadiusMeters: 1000,
      minValuationZar: null,
      maxValuationZar: null,
    });

    assert.equal(result.matchedFeatureCount, 2);
    for (const row of result.rows) {
      assert.ok(row.areaSqm > 35000 && row.areaSqm < 46000);
      assert.ok(row.widthMeters !== null && row.widthMeters > 170 && row.widthMeters < 200);
      assert.ok(row.heightMeters !== null && row.heightMeters > 210 && row.heightMeters < 235);
      assert.ok(row.aspectRatio !== null && row.aspectRatio > 0.7 && row.aspectRatio < 1.0);
    }
  });

  it('valuation_filter filters features by min and max valuation bounds', () => {
    const result = executeSpatialWorkbenchQuery(SAMPLE_COLLECTION, {
      operation: 'valuation_filter',
      anchorCoordinates: [18.4241, -33.9249],
      bufferRadiusMeters: 1000,
      minValuationZar: 3000000,
      maxValuationZar: 5000000,
    });

    assert.equal(result.matchedFeatureCount, 1);
    assert.equal(result.rows[0].name, 'Gardens');
  });

  it('formats downloadable CSV and GeoJSON with CoCT provenance and computed metrics', () => {
    const result = executeSpatialWorkbenchQuery(SAMPLE_COLLECTION, {
      operation: 'buffer_proximity',
      anchorCoordinates: [18.4241, -33.9249],
      bufferRadiusMeters: 2000,
      minValuationZar: null,
      maxValuationZar: null,
    });

    const csv = formatWorkbenchCsv(result);
    assert.match(csv, /^"featureId","name","geometryType","areaSqm"/);
    assert.match(csv, /"Gardens"/);
    assert.match(csv, /CCT Open Data Portal/);

    const geojson = JSON.parse(formatWorkbenchGeoJson(result));
    assert.equal(geojson.type, 'FeatureCollection');
    assert.equal(geojson.metadata.matchedFeatureCount, 1);
    assert.equal(geojson.metadata.commercialClearanceApproved, false);
    assert.match(geojson.metadata.sourceAttribution, /City of Cape Town Open Data Portal/);
    assert.equal(geojson.features.length, 2);
  });

  it('parses uploaded GeoJSON FeatureCollection and rejects malformed payloads', () => {
    const parsed = parseGeoJsonFeatureCollection(JSON.stringify(SAMPLE_COLLECTION));
    assert.equal(parsed.features.length, 2);

    assert.throws(() => parseGeoJsonFeatureCollection('not json'), /not valid JSON/i);
    assert.throws(
      () => parseGeoJsonFeatureCollection(JSON.stringify({ type: 'FeatureCollection', features: [] })),
      /no valid geometries/i,
    );
  });

  it('generates synchronized offline Python and Jupyter companions with active parameters and zero synthetic ERF IDs', () => {
    const params = {
      operation: 'buffer_proximity' as const,
      anchorCoordinates: [18.4653, -33.9806] as [number, number],
      bufferRadiusMeters: 1750,
      minValuationZar: 1500000,
      maxValuationZar: 6500000,
    };

    const py = generateOfflinePythonScript(params);
    assert.match(py, /BUFFER_RADIUS_METERS = 1750/);
    assert.match(py, /ANCHOR_LNG = 18\.4653/);
    assert.match(py, /MIN_VALUATION_ZAR = 1500000/);
    assert.match(py, /MAX_VALUATION_ZAR = 6500000/);
    assert.doesNotMatch(py, /ERF-104|ERF_202|ERF-705/);

    const nb = JSON.parse(generateOfflineJupyterNotebook(params));
    assert.equal(nb.nbformat, 4);
    assert.equal(nb.cells.length, 2);
    assert.match(nb.cells[1].source.join(''), /BUFFER_RADIUS_METERS = 1750/);
  });
});
