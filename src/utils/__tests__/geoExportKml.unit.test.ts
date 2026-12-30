/**
 * ============================================================
 * FILE: src/utils/__tests__/geoExportKml.unit.test.ts
 * PURPOSE:
 *   Unit and round-trip tests for convertGeoJsonToKml() in
 *   src/utils/geoExport.ts, verified against parseKmlToFeatures()
 *   in src/server/services/gisUploadService.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify Polygon and MultiPolygon interior rings are emitted as
 *     <innerBoundaryIs> and preserved on KML round-trip.
 *   - Verify GeometryCollection features serialize recursively as
 *     <MultiGeometry> and round-trip cleanly.
 *   - Verify XML special characters (&, <, >, ", ') in <name> are
 *     escaped and decoded cleanly on round-trip.
 *   - Verify ]]> sequences inside CDATA descriptions are safely
 *     split and preserved without breaking XML well-formedness.
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for KML export fidelity and XML safety.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/utils/geoExport (convertGeoJsonToKml)
 *   - ../../server/services/gisUploadService.ts (parseKmlToFeatures)
 *
 * DATA FLOW:
 *   Input: GeoJSON FeatureCollections with holes, GeometryCollections,
 *     and special characters in names/properties
 *   Output: KML XML strings parsed back to GeoJSON Features
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial round-trip KML export test suite.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convertGeoJsonToKml } from '@/utils/geoExport';
import { parseKmlToFeatures } from '../../server/services/gisUploadService.ts';

test('convertGeoJsonToKml preserves Polygon and MultiPolygon innerBoundaryIs holes on round-trip', () => {
  const outerRing: number[][] = [
    [18.41, -33.91],
    [18.42, -33.91],
    [18.42, -33.92],
    [18.41, -33.92],
    [18.41, -33.91],
  ];
  const holeRing: number[][] = [
    [18.413, -33.913],
    [18.417, -33.913],
    [18.417, -33.917],
    [18.413, -33.917],
    [18.413, -33.913],
  ];
  const secondOuter: number[][] = [
    [18.43, -33.93],
    [18.44, -33.93],
    [18.44, -33.94],
    [18.43, -33.94],
    [18.43, -33.93],
  ];
  const secondHole: number[][] = [
    [18.433, -33.933],
    [18.437, -33.933],
    [18.437, -33.937],
    [18.433, -33.937],
    [18.433, -33.933],
  ];

  const fc: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { title: 'Courtyard Parcel' },
        geometry: {
          type: 'Polygon',
          coordinates: [outerRing, holeRing],
        },
      },
      {
        type: 'Feature',
        properties: { title: 'Dual Courtyard Parcel' },
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            [outerRing, holeRing],
            [secondOuter, secondHole],
          ],
        },
      },
    ],
  };

  const kml = convertGeoJsonToKml(fc);
  assert.ok(kml.includes('<innerBoundaryIs>'), 'KML output must emit <innerBoundaryIs> for polygon holes');

  const roundTripped = parseKmlToFeatures(kml);
  assert.strictEqual(roundTripped.length, 2);

  const poly = roundTripped[0].geometry as GeoJSON.Polygon;
  assert.strictEqual(poly.type, 'Polygon');
  assert.strictEqual(poly.coordinates.length, 2, 'Polygon must retain exterior ring + 1 interior hole');
  assert.deepEqual(poly.coordinates[0], outerRing);
  assert.deepEqual(poly.coordinates[1], holeRing);

  const multiPoly = roundTripped[1].geometry as GeoJSON.MultiPolygon;
  assert.strictEqual(multiPoly.type, 'MultiPolygon');
  assert.strictEqual(multiPoly.coordinates.length, 2);
  assert.strictEqual(multiPoly.coordinates[0].length, 2, 'First polygon in MultiPolygon must retain hole');
  assert.strictEqual(multiPoly.coordinates[1].length, 2, 'Second polygon in MultiPolygon must retain hole');
  assert.deepEqual(multiPoly.coordinates[1][1], secondHole);
});

test('convertGeoJsonToKml serializes GeometryCollection recursively as MultiGeometry', () => {
  const fc: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { title: 'Mixed Utility Site' },
        geometry: {
          type: 'GeometryCollection',
          geometries: [
            { type: 'Point', coordinates: [18.4241, -33.9249] },
            {
              type: 'LineString',
              coordinates: [
                [18.424, -33.925],
                [18.425, -33.924],
              ],
            },
            {
              type: 'Polygon',
              coordinates: [
                [
                  [18.41, -33.91],
                  [18.42, -33.91],
                  [18.42, -33.92],
                  [18.41, -33.92],
                  [18.41, -33.91],
                ],
                [
                  [18.413, -33.913],
                  [18.417, -33.913],
                  [18.417, -33.917],
                  [18.413, -33.917],
                  [18.413, -33.913],
                ],
              ],
            },
          ],
        },
      },
    ],
  };

  const kml = convertGeoJsonToKml(fc);
  assert.ok(kml.includes('<MultiGeometry>'), 'GeometryCollection must serialize as <MultiGeometry>');

  const roundTripped = parseKmlToFeatures(kml);
  assert.strictEqual(roundTripped.length, 1);
  assert.strictEqual(roundTripped[0].geometry.type, 'GeometryCollection');
  const gc = roundTripped[0].geometry as GeoJSON.GeometryCollection;
  assert.strictEqual(gc.geometries.length, 3);
  assert.strictEqual(gc.geometries[0].type, 'Point');
  assert.strictEqual(gc.geometries[1].type, 'LineString');
  assert.strictEqual(gc.geometries[2].type, 'Polygon');
  assert.strictEqual((gc.geometries[2] as GeoJSON.Polygon).coordinates.length, 2);
});

test('convertGeoJsonToKml XML-escapes <name> and safely escapes ]]> inside CDATA descriptions', () => {
  const fc: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          title: 'Erf 12 & 13 <North> "Block A" \'Prime\'',
          notes: 'Boundary marker ]]> should not break CDATA',
        },
        geometry: {
          type: 'Point',
          coordinates: [18.4241, -33.9249],
        },
      },
    ],
  };

  const kml = convertGeoJsonToKml(fc);
  assert.ok(
    kml.includes('<name>Erf 12 &amp; 13 &lt;North&gt; &quot;Block A&quot; &apos;Prime&apos;</name>'),
    'KML <name> must XML-escape &, <, >, ", and \'',
  );
  assert.ok(
    kml.includes(']]]]><![CDATA[>'),
    'CDATA description must escape ]]> using ]]]]><![CDATA[>',
  );

  const roundTripped = parseKmlToFeatures(kml);
  assert.strictEqual(roundTripped.length, 1);
  assert.strictEqual(roundTripped[0].properties?.name, 'Erf 12 & 13 <North> "Block A" \'Prime\'');
  assert.ok(
    String(roundTripped[0].properties?.description ?? '').includes('Boundary marker ]]> should not break CDATA'),
    'Round-tripped CDATA description must preserve literal ]]>',
  );
});
