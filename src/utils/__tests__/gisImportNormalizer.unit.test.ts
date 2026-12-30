/**
 * ============================================================
 * FILE: src/utils/__tests__/gisImportNormalizer.unit.test.ts
 * PURPOSE:
 *   Unit tests for the unified client GIS upload helper in
 *   `src/utils/gisImportNormalizer.ts`, verifying that client-side
 *   format detection and server endpoint delegation (`/api/import/gis/preview`
 *   and `/api/import/gis/normalize`) work cleanly with the duplicated
 *   client binary Shapefile/DBF parser removed.
 *
 * RESPONSIBILITIES:
 *   - Verify supported format detection and extension stripping.
 *   - Verify bare `.shp` and unsupported extensions throw `GisImportError`.
 *   - Verify `previewGisFileOnServer` and `normalizeGisFileOnServer` post
 *     FormData to `/api/import/gis/preview` and `/api/import/gis/normalize`
 *     and map structured server error codes into `GisImportError`.
 *   - Verify the duplicated client `parseDbfBuffer` / `parseShpBuffer`
 *     binary parsers are no longer present in `gisImportNormalizer.ts`.
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for client GIS upload delegation.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/utils/gisImportNormalizer
 *
 * DATA FLOW:
 *   Input: In-memory Blobs and stubbed fetch implementations
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Updated to verify server-endpoint delegation after
 *     removing duplicated client binary Shapefile/DBF/KML parsers while
 *     retaining unit coverage for shared pure GIS helpers.
 *   - 2026-12-28: Added unit tests for exported shared helpers (extractWktParam,
 *     extractWktPrimaryName, ensureClosedRing, mapGeometryCoordinates).
 *   - 2026-12-26: Initial unit test suite for browser GIS normalizer.
 *
 * AI AGENT NOTES:
 *   - Keep network-free and DOM-free so this runs cleanly under `tsx --test`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  GisImportError,
  detectGisFileFormat,
  ensureClosedRing,
  extractWktParam,
  extractWktPrimaryName,
  getFileExtension,
  mapGeometryCoordinates,
  normalizeGisFileOnServer,
  previewGisFileOnServer,
  stripGisExtension,
} from '@/utils/gisImportNormalizer';

test('detectGisFileFormat and stripGisExtension handle all supported GIS extensions', () => {
  assert.strictEqual(getFileExtension('parcels.GEOJSON'), '.geojson');
  assert.strictEqual(detectGisFileFormat('parcels.geojson'), 'geojson');
  assert.strictEqual(detectGisFileFormat('parcels.json'), 'geojson');
  assert.strictEqual(detectGisFileFormat('boundaries.kml'), 'kml');
  assert.strictEqual(detectGisFileFormat('archive.kmz'), 'kmz');
  assert.strictEqual(detectGisFileFormat('cadastre.zip'), 'shapefile');
  assert.strictEqual(detectGisFileFormat('cadastre.shp'), null);
  assert.strictEqual(stripGisExtension('my_parcels.geojson'), 'my_parcels');
  assert.strictEqual(stripGisExtension('my_parcels.zip'), 'my_parcels');
});

test('previewGisFileOnServer delegates to POST /api/import/gis/preview and rejects bare .shp', async () => {
  await assert.rejects(
    () =>
      previewGisFileOnServer(new Blob(['shp']), {
        fileName: 'parcels.shp',
        fetchImpl: async () => {
          throw new Error('should not call server for bare .shp');
        },
      }),
    (err: unknown) => err instanceof GisImportError && err.code === 'UNSUPPORTED_FORMAT' && /\.zip/i.test(err.message),
  );

  let calledUrl = '';
  let calledMethod = '';
  let uploadedName = '';

  const preview = await previewGisFileOnServer(new Blob(['{"type":"FeatureCollection","features":[]}']), {
    fileName: 'portfolio.zip',
    fetchImpl: async (url, init) => {
      calledUrl = url;
      calledMethod = init?.method ?? '';
      const fd = init?.body as FormData;
      const fileEntry = fd.get('file') as File;
      uploadedName = fileEntry.name;
      return new Response(
        JSON.stringify({
          uploadId: 'gis-upload-123',
          fileName: 'portfolio.zip',
          format: 'shapefile',
          crs: { name: 'Hartebeesthoek94_Lo19', epsg: 'EPSG:2048', reprojected: true, southOriented: true },
          totalFeatureCount: 12,
          validFeatureCount: 12,
          invalidFeatures: [],
          headers: ['ERF_NO', 'SUBURB'],
          suggestedMapping: { erfNumber: 'ERF_NO', suburb: 'SUBURB' },
          previewRows: [{ ERF_NO: '1029', SUBURB: 'Green Point' }],
          validationSummary: {
            total: 12,
            valid: 12,
            invalidCount: 0,
            missingErfNumber: 0,
            missingMunicipality: 0,
            missingZoning: 12,
            errors: [],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });

  assert.strictEqual(calledUrl, '/api/import/gis/preview');
  assert.strictEqual(calledMethod, 'POST');
  assert.strictEqual(uploadedName, 'portfolio.zip');
  assert.strictEqual(preview.uploadId, 'gis-upload-123');
  assert.strictEqual(preview.format, 'shapefile');
  assert.strictEqual(preview.crs.reprojected, true);
});

test('normalizeGisFileOnServer delegates to POST /api/import/gis/normalize and maps structured server errors', async () => {
  let receivedLayerName: FormDataEntryValue | null = null;
  let receivedEnrich: FormDataEntryValue | null = null;

  const result = await normalizeGisFileOnServer(new Blob(['<kml/>']), {
    fileName: 'sites.kml',
    layerName: 'My Sites',
    enrichWithCoct: true,
    fetchImpl: async (url, init) => {
      assert.strictEqual(url, '/api/import/gis/normalize');
      const fd = init?.body as FormData;
      receivedLayerName = fd.get('layerName');
      receivedEnrich = fd.get('enrichWithCoct');
      return new Response(
        JSON.stringify({
          layerId: 'overlay-1',
          jobId: 'import-1',
          layerName: 'My Sites',
          fileName: 'sites.kml',
          format: 'kml',
          crs: { name: 'WGS 84', epsg: 'EPSG:4326', reprojected: false, southOriented: false },
          totalFeatureCount: 1,
          validFeatureCount: 1,
          invalidCount: 0,
          validationSummary: {
            total: 1,
            valid: 1,
            invalidCount: 0,
            missingErfNumber: 0,
            missingMunicipality: 0,
            missingZoning: 0,
            errors: [],
          },
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    },
  });

  assert.strictEqual(receivedLayerName, 'My Sites');
  assert.strictEqual(receivedEnrich, 'true');
  assert.strictEqual(result.layerId, 'overlay-1');
  assert.strictEqual(result.jobId, 'import-1');

  await assert.rejects(
    () =>
      normalizeGisFileOnServer(new Blob(['bad']), {
        fileName: 'bad.zip',
        fetchImpl: async () =>
          new Response(
            JSON.stringify({ error: { code: 'UNSUPPORTED_CRS', message: 'Unsupported projection' } }),
            { status: 400, headers: { 'content-type': 'application/json' } },
          ),
      }),
    (err: unknown) =>
      err instanceof GisImportError &&
      err.code === 'UNSUPPORTED_CRS' &&
      err.serverCode === 'UNSUPPORTED_CRS' &&
      err.statusCode === 400,
  );
});

test('duplicated client binary Shapefile/DBF parser has been removed from gisImportNormalizer.ts', () => {
  const src = fs.readFileSync(path.resolve('src/utils/gisImportNormalizer.ts'), 'utf8');
  assert.ok(!src.includes('function parseDbfBuffer'), 'parseDbfBuffer must be removed');
  assert.ok(!src.includes('function parseShpBuffer'), 'parseShpBuffer must be removed');
  assert.ok(!src.includes('function parseZippedShapefile'), 'parseZippedShapefile must be removed');
  assert.match(src, /\/api\/import\/gis\/preview/);
  assert.match(src, /\/api\/import\/gis\/normalize/);
});

test('exported shared GIS helpers support WKT options, ring closure, and recursive coordinate mapping', () => {
  const singleQuotedWkt = `PROJCS['  Hartebeesthoek94_Lo19  ',PARAMETER['central_meridian',19.0]]`;
  const doubleQuotedWkt = `PROJCS["  Hartebeesthoek94_Lo19  ",PARAMETER["central_meridian",19.0]]`;
  const blankNameWkt = `PROJCS["   ",GEOGCS["GCS_WGS_1984"]]`;

  // extractWktParam default vs doubleQuoteOnly
  assert.strictEqual(extractWktParam(singleQuotedWkt, 'central_meridian'), 19);
  assert.strictEqual(extractWktParam(singleQuotedWkt, 'central_meridian', { doubleQuoteOnly: true }), null);
  assert.strictEqual(extractWktParam(doubleQuotedWkt, 'central_meridian', { doubleQuoteOnly: true }), 19);

  // extractWktPrimaryName default vs doubleQuoteOnly + trim
  assert.strictEqual(extractWktPrimaryName(singleQuotedWkt), '  Hartebeesthoek94_Lo19  ');
  assert.strictEqual(
    extractWktPrimaryName(singleQuotedWkt, { doubleQuoteOnly: true, trim: true }),
    'Unknown CRS',
  );
  assert.strictEqual(
    extractWktPrimaryName(doubleQuotedWkt, { doubleQuoteOnly: true, trim: true }),
    'Hartebeesthoek94_Lo19',
  );
  assert.strictEqual(
    extractWktPrimaryName(blankNameWkt, { doubleQuoteOnly: true, trim: true }),
    'Unknown CRS',
  );

  // ensureClosedRing
  assert.deepEqual(
    ensureClosedRing([
      [18.4, -33.9],
      [18.5, -33.9],
      [18.5, -33.8],
    ]),
    [
      [18.4, -33.9],
      [18.5, -33.9],
      [18.5, -33.8],
      [18.4, -33.9],
    ],
  );
  const alreadyClosed: [number, number][] = [
    [18.4, -33.9],
    [18.5, -33.9],
    [18.5, -33.8],
    [18.4, -33.9],
  ];
  assert.strictEqual(ensureClosedRing(alreadyClosed), alreadyClosed);
  assert.deepEqual(ensureClosedRing([[18.4, -33.9], [18.5, -33.9]]), [
    [18.4, -33.9],
    [18.5, -33.9],
  ]);

  // mapGeometryCoordinates across nested GeometryCollection
  const mapped = mapGeometryCoordinates(
    {
      type: 'GeometryCollection',
      geometries: [
        { type: 'Point', coordinates: [1, 2] },
        {
          type: 'Polygon',
          coordinates: [
            [
              [1, 2],
              [3, 4],
              [5, 6],
              [1, 2],
            ],
          ],
        },
      ],
    },
    ([x, y]) => [x + 10, y - 10],
  );
  assert.deepEqual(mapped, {
    type: 'GeometryCollection',
    geometries: [
      { type: 'Point', coordinates: [11, -8] },
      {
        type: 'Polygon',
        coordinates: [
          [
            [11, -8],
            [13, -6],
            [15, -4],
            [11, -8],
          ],
        ],
      },
    ],
  });
});
