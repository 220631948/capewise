/**
 * ============================================================
 * FILE: src/utils/__tests__/gisGeometryPrimitives.test.ts
 * PURPOSE:
 *   Unit test suite for src/utils/gisGeometryPrimitives.ts verifying GIS
 *   format detection, WKT parameter and primary CRS name extraction (with
 *   quote and trim options), polygon ring closure, recursive GeoJSON
 *   coordinate mapping across all seven geometry types, and the
 *   zero-dependency leaf contract.
 *
 * RESPONSIBILITIES:
 *   - Verify getFileExtension and detectGisFileFormat across valid and invalid names.
 *   - Verify extractWktParam regex escaping and allowSingleQuotes option.
 *   - Verify extractWktPrimaryName PROJCS/GEOGCS precedence, allowSingleQuotes, and trim.
 *   - Verify ensureClosedRing for short, already-closed, and unclosed rings.
 *   - Verify mapGeometryCoordinates for all 7 GeoJSON geometry types with
 *     preserveExtraProperties false and true.
 *   - Verify gisGeometryPrimitives.ts has zero runtime imports.
 *
 * ARCHITECTURE ROLE:
 *   Standalone node:test unit suite runnable via `npx tsx --test`.
 *
 * KEY ELEMENTS:
 *   - Named test suites for every exported function in gisGeometryPrimitives.ts
 *
 * DEPENDENCIES:
 *   - node:test (describe, it)
 *   - node:assert/strict
 *   - node:fs, node:path
 *   - ../gisGeometryPrimitives
 *
 * DATA FLOW:
 *   Input: Synthetic filenames, WKT strings, coordinate rings, and GeoJSON geometries.
 *   Output: Pass/fail test assertions.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test suite for extracted GIS geometry primitives.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic and offline (no network).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  getFileExtension,
  detectGisFileFormat,
  extractWktParam,
  extractWktPrimaryName,
  ensureClosedRing,
  mapGeometryCoordinates,
} from '../gisGeometryPrimitives';

describe('gisGeometryPrimitives', () => {
  describe('zero-dependency leaf contract', () => {
    it('contains zero runtime imports or Node-only APIs', () => {
      const src = fs.readFileSync(
        path.resolve('src/utils/gisGeometryPrimitives.ts'),
        'utf8',
      );
      assert.equal(/^\s*import\s+/m.test(src), false, 'Must not have import statements');
      assert.equal(/\brequire\s*\(/.test(src), false, 'Must not call require()');
      assert.equal(/\bprocess\./.test(src), false, 'Must not access process.*');
    });
  });

  describe('getFileExtension and detectGisFileFormat', () => {
    it('extracts lowercased extensions and handles missing extensions', () => {
      assert.equal(getFileExtension('parcels.GeoJSON'), '.geojson');
      assert.equal(getFileExtension('  boundary.KML  '), '.kml');
      assert.equal(getFileExtension('archive.v2.zip'), '.zip');
      assert.equal(getFileExtension('.geojson'), '.geojson');
      assert.equal(getFileExtension('no_extension'), '');
      assert.equal(getFileExtension('   '), '');
    });

    it('detects all four supported GIS formats and returns null for others', () => {
      assert.equal(detectGisFileFormat('parcels.geojson'), 'geojson');
      assert.equal(detectGisFileFormat('parcels.JSON'), 'geojson');
      assert.equal(detectGisFileFormat('site.kml'), 'kml');
      assert.equal(detectGisFileFormat('site.KMZ'), 'kmz');
      assert.equal(detectGisFileFormat('cape_town_lo19.zip'), 'shapefile');
      assert.equal(detectGisFileFormat('parcels.csv'), null);
      assert.equal(detectGisFileFormat('parcels.shp'), null);
      assert.equal(detectGisFileFormat('README'), null);
    });
  });

  describe('extractWktParam', () => {
    const doubleQuotedWkt =
      'PROJCS["Hartebeesthoek94_Lo19",PARAMETER["Central_Meridian",19],PARAMETER["False_Easting",-500.25],PARAMETER["Scale_Factor",+0.9996]]';
    const singleQuotedWkt =
      "PROJCS['Hartebeesthoek94_Lo19',PARAMETER['central_meridian', 19.0],PARAMETER['false_northing', 10000000]]";

    it('extracts numeric parameters case-insensitively with double quotes', () => {
      assert.equal(extractWktParam(doubleQuotedWkt, 'central_meridian'), 19);
      assert.equal(extractWktParam(doubleQuotedWkt, 'False_Easting'), -500.25);
      assert.equal(extractWktParam(doubleQuotedWkt, 'scale_factor'), 0.9996);
      assert.equal(extractWktParam(doubleQuotedWkt, 'missing_param'), null);
    });

    it('respects allowSingleQuotes and doubleQuoteOnly options', () => {
      assert.equal(extractWktParam(singleQuotedWkt, 'central_meridian'), 19);
      assert.equal(
        extractWktParam(singleQuotedWkt, 'central_meridian', { allowSingleQuotes: true }),
        19,
      );
      assert.equal(
        extractWktParam(singleQuotedWkt, 'central_meridian', { allowSingleQuotes: false }),
        null,
      );
      assert.equal(
        extractWktParam(singleQuotedWkt, 'central_meridian', { doubleQuoteOnly: true }),
        null,
      );
      assert.equal(
        extractWktParam(doubleQuotedWkt, 'Central_Meridian', { allowSingleQuotes: false }),
        19,
      );
      assert.equal(
        extractWktParam(doubleQuotedWkt, 'Central_Meridian', { doubleQuoteOnly: true }),
        19,
      );
    });

    it('escapes regex metacharacters in paramName', () => {
      const wktWithSpecial = 'PARAMETER["foo.bar+baz(1)", 42.5]';
      assert.equal(extractWktParam(wktWithSpecial, 'foo.bar+baz(1)'), 42.5);
      assert.equal(extractWktParam('PARAMETER["fooXbar+baz(1)", 42.5]', 'foo.bar+baz(1)'), null);
    });
  });

  describe('extractWktPrimaryName', () => {
    it('prefers PROJCS over nested GEOGCS and falls back to GEOGCS or Unknown CRS', () => {
      const projWkt = 'PROJCS["Hartebeesthoek94 / Lo19",GEOGCS["Hartebeesthoek94"]]';
      const geogWkt = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984"]]';
      assert.equal(extractWktPrimaryName(projWkt), 'Hartebeesthoek94 / Lo19');
      assert.equal(extractWktPrimaryName(geogWkt), 'GCS_WGS_1984');
      assert.equal(extractWktPrimaryName('NOT_A_WKT'), 'Unknown CRS');
    });

    it('respects allowSingleQuotes and doubleQuoteOnly options including apostrophes inside double quotes', () => {
      const singleQuoted = "PROJCS['Lo19_South',GEOGCS['Hartebeesthoek94']]";
      const apostropheInsideDouble = 'PROJCS["Cape\'s Lo19",GEOGCS["WGS84"]]';

      assert.equal(extractWktPrimaryName(singleQuoted), 'Lo19_South');
      assert.equal(
        extractWktPrimaryName(singleQuoted, { allowSingleQuotes: false }),
        'Unknown CRS',
      );
      assert.equal(
        extractWktPrimaryName(singleQuoted, { doubleQuoteOnly: true }),
        'Unknown CRS',
      );
      assert.equal(
        extractWktPrimaryName(apostropheInsideDouble, { allowSingleQuotes: false }),
        "Cape's Lo19",
      );
      assert.equal(
        extractWktPrimaryName(apostropheInsideDouble, { doubleQuoteOnly: true }),
        "Cape's Lo19",
      );
    });

    it('respects trim option and falls back to Unknown CRS on whitespace-only names', () => {
      const padded = 'PROJCS["  Lo19_CapeTown  ",GEOGCS["WGS84"]]';
      const whitespaceOnly = 'PROJCS["   ",GEOGCS["WGS84"]]';

      assert.equal(extractWktPrimaryName(padded), '  Lo19_CapeTown  ');
      assert.equal(extractWktPrimaryName(padded, { trim: true }), 'Lo19_CapeTown');
      assert.equal(extractWktPrimaryName(whitespaceOnly, { trim: false }), '   ');
      assert.equal(extractWktPrimaryName(whitespaceOnly, { trim: true }), 'Unknown CRS');
    });
  });

  describe('ensureClosedRing', () => {
    it('returns rings with fewer than 3 positions unchanged', () => {
      const empty: [number, number][] = [];
      const two: [number, number][] = [
        [18.4, -33.9],
        [18.5, -33.9],
      ];
      assert.equal(ensureClosedRing(empty), empty);
      assert.equal(ensureClosedRing(two), two);
    });

    it('returns already-closed rings without copying', () => {
      const closed: [number, number][] = [
        [18.4, -33.9],
        [18.5, -33.9],
        [18.5, -34.0],
        [18.4, -33.9],
      ];
      assert.equal(ensureClosedRing(closed), closed);
    });

    it('closes open rings without mutating the original array', () => {
      const open: [number, number][] = [
        [18.4, -33.9],
        [18.5, -33.9],
        [18.5, -34.0],
      ];
      const closed = ensureClosedRing(open);
      assert.notEqual(closed, open);
      assert.equal(open.length, 3);
      assert.deepEqual(closed, [
        [18.4, -33.9],
        [18.5, -33.9],
        [18.5, -34.0],
        [18.4, -33.9],
      ]);
    });
  });

  describe('mapGeometryCoordinates', () => {
    const shift = ([x, y]: [number, number]): [number, number] => [x + 1, y - 1];

    it('maps coordinates across all seven GeoJSON geometry types', () => {
      const point: GeoJSON.Point = { type: 'Point', coordinates: [18, -33] };
      assert.deepEqual(mapGeometryCoordinates(point, shift), {
        type: 'Point',
        coordinates: [19, -34],
      });

      const multiPoint: GeoJSON.MultiPoint = {
        type: 'MultiPoint',
        coordinates: [
          [18, -33],
          [19, -34],
        ],
      };
      assert.deepEqual(mapGeometryCoordinates(multiPoint, shift), {
        type: 'MultiPoint',
        coordinates: [
          [19, -34],
          [20, -35],
        ],
      });

      const line: GeoJSON.LineString = {
        type: 'LineString',
        coordinates: [
          [18, -33],
          [18.5, -33.5],
        ],
      };
      assert.deepEqual(mapGeometryCoordinates(line, shift), {
        type: 'LineString',
        coordinates: [
          [19, -34],
          [19.5, -34.5],
        ],
      });

      const multiLine: GeoJSON.MultiLineString = {
        type: 'MultiLineString',
        coordinates: [
          [
            [18, -33],
            [18.5, -33.5],
          ],
        ],
      };
      assert.deepEqual(mapGeometryCoordinates(multiLine, shift), {
        type: 'MultiLineString',
        coordinates: [
          [
            [19, -34],
            [19.5, -34.5],
          ],
        ],
      });

      const polygon: GeoJSON.Polygon = {
        type: 'Polygon',
        coordinates: [
          [
            [18, -33],
            [19, -33],
            [19, -34],
            [18, -33],
          ],
        ],
      };
      assert.deepEqual(mapGeometryCoordinates(polygon, shift), {
        type: 'Polygon',
        coordinates: [
          [
            [19, -34],
            [20, -34],
            [20, -35],
            [19, -34],
          ],
        ],
      });

      const multiPolygon: GeoJSON.MultiPolygon = {
        type: 'MultiPolygon',
        coordinates: [polygon.coordinates],
      };
      assert.deepEqual(mapGeometryCoordinates(multiPolygon, shift), {
        type: 'MultiPolygon',
        coordinates: [
          [
            [
              [19, -34],
              [20, -34],
              [20, -35],
              [19, -34],
            ],
          ],
        ],
      });

      const collection: GeoJSON.GeometryCollection = {
        type: 'GeometryCollection',
        geometries: [point, line],
      };
      assert.deepEqual(mapGeometryCoordinates(collection, shift), {
        type: 'GeometryCollection',
        geometries: [
          { type: 'Point', coordinates: [19, -34] },
          {
            type: 'LineString',
            coordinates: [
              [19, -34],
              [19.5, -34.5],
            ],
          },
        ],
      });
    });

    it('strips extra properties by default and preserves them when preserveExtraProperties is true', () => {
      const pointWithExtra = {
        type: 'Point' as const,
        coordinates: [18, -33],
        bbox: [18, -33, 18, -33] as [number, number, number, number],
        customMeta: 'keep-me',
      };
      const collectionWithExtra = {
        type: 'GeometryCollection' as const,
        geometries: [pointWithExtra],
        collectionTag: 'outer-meta',
      };

      const stripped = mapGeometryCoordinates(collectionWithExtra, shift) as unknown as Record<
        string,
        unknown
      >;
      assert.equal('collectionTag' in stripped, false);
      const strippedChild = (stripped.geometries as Record<string, unknown>[])[0];
      assert.equal('customMeta' in strippedChild, false);
      assert.equal('bbox' in strippedChild, false);

      const preserved = mapGeometryCoordinates(collectionWithExtra, shift, {
        preserveExtraProperties: true,
      }) as unknown as Record<string, unknown>;
      assert.equal(preserved.collectionTag, 'outer-meta');
      const preservedChild = (preserved.geometries as Record<string, unknown>[])[0];
      assert.equal(preservedChild.customMeta, 'keep-me');
      assert.deepEqual(preservedChild.bbox, [18, -33, 18, -33]);
      assert.deepEqual(preservedChild.coordinates, [19, -34]);
    });
  });
});
