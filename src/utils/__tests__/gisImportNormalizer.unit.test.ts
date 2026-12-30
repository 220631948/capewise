/**
 * ============================================================
 * FILE: src/utils/__tests__/gisImportNormalizer.unit.test.ts
 * PURPOSE:
 *   Unit tests for client-side GIS normalization (GeoJSON, KML, KMZ,
 *   and zipped Shapefiles) in src/utils/gisImportNormalizer.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify GeoJSON (FeatureCollection, Feature, raw Geometry) parsing
 *     and flattening into bulk import rows with representative WGS84
 *     point-on-feature coordinates.
 *   - Verify KML and DEFLATE-compressed KMZ parsing with ExtendedData
 *     and SimpleData attribute extraction.
 *   - Verify binary ESRI Shapefile (.shp + .dbf + .prj) parsing and
 *     reprojection for Hartebeesthoek94 Lo19 (South-Orientated &
 *     North-Orientated), Web Mercator (EPSG:3857), and WGS84 UTM 34S.
 *   - Verify Null Island [0,0], out-of-range, and flipped South African
 *     coordinate rejection.
 *   - Verify actionable errors for corrupted archives, empty datasets,
 *     bare .shp files, unsupported .prj projections, and >500 features.
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for browser GIS import normalization.
 *
 * KEY ELEMENTS:
 *   - Pure binary ZIP/SHP/DBF fixture builders (no external fixtures)
 *   - node:test assertions for parseGisBufferToOverlay &
 *     normalizeGisBufferForBulkImport
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:zlib (deflateRawSync for test ZIPs)
 *   - @/utils/gisImportNormalizer
 *   - @/utils/csvImportUtils
 *
 * DATA FLOW:
 *   Input: In-memory GeoJSON/KML/KMZ/Shapefile ArrayBuffers
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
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
import { deflateRawSync } from 'node:zlib';
import {
  GisImportError,
  detectPrjCrs,
  ensureClosedRing,
  extractWktParam,
  extractWktPrimaryName,
  mapGeometryCoordinates,
  normalizeGisBufferForBulkImport,
  parseGisBufferToOverlay,
  reprojectCoordinateToWgs84,
} from '@/utils/gisImportNormalizer';
import { autoDetectColumnMapping, validateColumnMapping } from '@/utils/csvImportUtils';

// ============================================================================
// Minimal binary ZIP / SHP / DBF builders for deterministic tests
// ============================================================================

function buildZipBuffer(files: Array<{ name: string; data: Uint8Array; compress?: boolean }>): ArrayBuffer {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const useDeflate = file.compress ?? false;
    const payload = useDeflate ? new Uint8Array(deflateRawSync(file.data)) : file.data;
    const method = useDeflate ? 8 : 0;

    // Local file header (30 bytes + name + payload)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, payload.byteLength, true);
    lv.setUint32(22, file.data.byteLength, true);
    lv.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);

    // Central directory header (46 bytes + name)
    const cdHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, method, true);
    cv.setUint32(20, payload.byteLength, true);
    cv.setUint32(24, file.data.byteLength, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cdHeader.set(nameBytes, 46);

    localParts.push(localHeader, payload);
    centralParts.push(cdHeader);
    offset += localHeader.byteLength + payload.byteLength;
  }

  const cdOffset = offset;
  const cdSize = centralParts.reduce((sum, p) => sum + p.byteLength, 0);

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);

  const totalLen = cdOffset + cdSize + eocd.byteLength;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  return out.buffer;
}

function buildPolygonShp(rings: Array<Array<[number, number]>>): Uint8Array {
  const records: Uint8Array[] = [];
  for (let i = 0; i < rings.length; i++) {
    const ring = rings[i];
    const numParts = 1;
    const numPoints = ring.length;
    const contentLen = 4 + 32 + 4 + 4 + numParts * 4 + numPoints * 16;
    const rec = new Uint8Array(8 + contentLen);
    const v = new DataView(rec.buffer);
    v.setInt32(0, i + 1, false); // record number BE
    v.setInt32(4, contentLen / 2, false); // content length in 16-bit words BE
    v.setInt32(8, 5, true); // Polygon shapeType LE
    v.setInt32(44, numParts, true);
    v.setInt32(48, numPoints, true);
    v.setInt32(52, 0, true); // part 0 starts at point 0
    let pOff = 56;
    for (const [x, y] of ring) {
      v.setFloat64(pOff, x, true);
      v.setFloat64(pOff + 8, y, true);
      pOff += 16;
    }
    records.push(rec);
  }

  const totalBytes = 100 + records.reduce((sum, r) => sum + r.byteLength, 0);
  const shp = new Uint8Array(totalBytes);
  const hv = new DataView(shp.buffer);
  hv.setInt32(0, 9994, false); // magic
  hv.setInt32(24, totalBytes / 2, false);
  hv.setInt32(28, 1000, true);
  hv.setInt32(32, 5, true); // Polygon

  let offset = 100;
  for (const rec of records) {
    shp.set(rec, offset);
    offset += rec.byteLength;
  }
  return shp;
}

function buildPointShp(points: Array<[number, number]>): Uint8Array {
  const records: Uint8Array[] = [];
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    const contentLen = 20; // shapeType (4) + x (8) + y (8)
    const rec = new Uint8Array(8 + contentLen);
    const v = new DataView(rec.buffer);
    v.setInt32(0, i + 1, false);
    v.setInt32(4, contentLen / 2, false);
    v.setInt32(8, 1, true); // Point
    v.setFloat64(12, x, true);
    v.setFloat64(20, y, true);
    records.push(rec);
  }
  const totalBytes = 100 + records.reduce((sum, r) => sum + r.byteLength, 0);
  const shp = new Uint8Array(totalBytes);
  const hv = new DataView(shp.buffer);
  hv.setInt32(0, 9994, false);
  hv.setInt32(24, totalBytes / 2, false);
  hv.setInt32(28, 1000, true);
  hv.setInt32(32, 1, true); // Point
  let offset = 100;
  for (const rec of records) {
    shp.set(rec, offset);
    offset += rec.byteLength;
  }
  return shp;
}

function buildDbf(
  fields: Array<{ name: string; type: 'C' | 'N'; length: number }>,
  rows: Array<Record<string, string | number>>,
  deletedIndices: Set<number> = new Set(),
): Uint8Array {
  const encoder = new TextEncoder();
  const headerLength = 32 + fields.length * 32 + 1;
  const recordLength = 1 + fields.reduce((sum, f) => sum + f.length, 0);
  const totalBytes = headerLength + rows.length * recordLength + 1;
  const dbf = new Uint8Array(totalBytes);
  const view = new DataView(dbf.buffer);

  dbf[0] = 3; // dBASE III
  view.setUint32(4, rows.length, true);
  view.setUint16(8, headerLength, true);
  view.setUint16(10, recordLength, true);

  let cursor = 32;
  for (const field of fields) {
    const nameBytes = encoder.encode(field.name.slice(0, 11));
    dbf.set(nameBytes, cursor);
    dbf[cursor + 11] = field.type.charCodeAt(0);
    dbf[cursor + 16] = field.length;
    cursor += 32;
  }
  dbf[cursor] = 0x0d;

  let recOffset = headerLength;
  rows.forEach((row, rowIdx) => {
    dbf[recOffset] = deletedIndices.has(rowIdx) ? 0x2a : 0x20; // deleted vs active record
    let fOff = recOffset + 1;
    for (const field of fields) {
      const str = String(row[field.name] ?? '').slice(0, field.length).padEnd(field.length, ' ');
      dbf.set(encoder.encode(str), fOff);
      fOff += field.length;
    }
    recOffset += recordLength;
  });
  dbf[totalBytes - 1] = 0x1a;
  return dbf;
}

function toArrayBuffer(text: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(text);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

// ============================================================================
// Tests
// ============================================================================

test('normalizes GeoJSON FeatureCollection with flattened properties and point-on-feature WGS84 coordinates', async () => {
  const geojson = JSON.stringify({
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          suburb_name: 'Green Point',
          meta: { portfolio: 'CBD-North' },
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [18.4107, -33.9078],
              [18.4113, -33.9078],
              [18.4113, -33.9082],
              [18.4107, -33.9082],
              [18.4107, -33.9078],
            ],
          ],
        },
      },
    ],
  });

  const result = await normalizeGisBufferForBulkImport(toArrayBuffer(geojson), 'portfolio.geojson');
  assert.strictEqual(result.format, 'geojson');
  assert.strictEqual(result.featureCount, 1);
  assert.strictEqual(result.rows.length, 1);
  assert.ok(result.headers.includes('latitude'));
  assert.ok(result.headers.includes('longitude'));
  assert.ok(result.headers.includes('geojson'));
  assert.ok(result.headers.includes('meta_portfolio'));
  assert.strictEqual(result.rows[0].meta_portfolio, 'CBD-North');

  const lng = Number(result.rows[0].longitude);
  const lat = Number(result.rows[0].latitude);
  assert.ok(lng >= 18.4107 && lng <= 18.4113, `expected representative lng inside polygon, got ${lng}`);
  assert.ok(lat >= -33.9082 && lat <= -33.9078, `expected representative lat inside polygon, got ${lat}`);

  const mapping = autoDetectColumnMapping(result.headers);
  assert.strictEqual(mapping.suburb, 'suburb_name');
  assert.strictEqual(mapping.geojson, 'geojson');
  assert.strictEqual(mapping.latitude, 'latitude');
  assert.strictEqual(mapping.longitude, 'longitude');
  assert.strictEqual(validateColumnMapping(mapping).valid, true);
});

test('normalizes KML and compressed KMZ archives with ExtendedData and SimpleData attributes', async () => {
  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Folder>
      <Placemark>
        <name>MyZoning Site A</name>
        <ExtendedData>
          <Data name="erf_number"><value>2045</value></Data>
          <SchemaData schemaUrl="#SiteSchema">
            <SimpleData name="suburb">Green Point</SimpleData>
          </SchemaData>
        </ExtendedData>
        <Polygon>
          <outerBoundaryIs>
            <LinearRing>
              <coordinates>
                18.4107,-33.9078,0 18.4113,-33.9078,0 18.4113,-33.9082,0 18.4107,-33.9082,0 18.4107,-33.9078,0
              </coordinates>
            </LinearRing>
          </outerBoundaryIs>
        </Polygon>
      </Placemark>
    </Folder>
  </Document>
</kml>`;

  const kmlRes = await normalizeGisBufferForBulkImport(toArrayBuffer(kml), 'sites.kml');
  assert.strictEqual(kmlRes.format, 'kml');
  assert.strictEqual(kmlRes.featureCount, 1);
  assert.strictEqual(kmlRes.rows[0].erf_number, '2045');
  assert.strictEqual(kmlRes.rows[0].suburb, 'Green Point');
  assert.strictEqual(kmlRes.rows[0].name, 'MyZoning Site A');
  assert.ok(String(kmlRes.rows[0].geojson).includes('"Polygon"'));

  // Now wrap the same KML in a DEFLATE-compressed KMZ archive
  const kmzBuf = buildZipBuffer([
    { name: 'doc.kml', data: new TextEncoder().encode(kml), compress: true },
  ]);
  const kmzRes = await normalizeGisBufferForBulkImport(kmzBuf, 'myzoning_boundary.kmz');
  assert.strictEqual(kmzRes.format, 'kmz');
  assert.strictEqual(kmzRes.featureCount, 1);
  assert.strictEqual(kmzRes.rows[0].erf_number, '2045');
  assert.strictEqual(kmzRes.rows[0].suburb, 'Green Point');
});

test('handles KML XML comments, CDATA containing comment markers, and rejects unclosed comments', async () => {
  const kmlWithComments = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Leading comment with <Placemark> fake tag -->
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <!-- Nested comment -->
    <Placemark id="site-1">
      <name><![CDATA[Site <!-- literal --> A]]></name>
      <Point>
        <coordinates>18.4241,-33.9249,0</coordinates>
      </Point>
    </Placemark>
  </Document>
</kml>`;

  const res = await normalizeGisBufferForBulkImport(toArrayBuffer(kmlWithComments), 'commented.kml');
  assert.strictEqual(res.featureCount, 1);
  assert.strictEqual(res.rows[0].name, 'Site <!-- literal --> A');

  const unclosedCommentKml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <!-- unclosed comment
  <Placemark><Point><coordinates>18.4241,-33.9249,0</coordinates></Point></Placemark>
</kml>`;
  await assert.rejects(
    () => normalizeGisBufferForBulkImport(toArrayBuffer(unclosedCommentKml), 'broken.kml'),
    (err: unknown) => err instanceof GisImportError && err.code === 'PARSE_ERROR',
  );
});

test('normalizes zipped Shapefile (.shp + .dbf + .prj) in WGS84 and reprojects Hartebeesthoek94 Lo19, Web Mercator, and UTM 34S', async () => {
  // 1. WGS84 Polygon Shapefile
  const wgsRing: Array<[number, number]> = [
    [18.4107, -33.9078],
    [18.4107, -33.9082],
    [18.4113, -33.9082],
    [18.4113, -33.9078],
    [18.4107, -33.9078],
  ];
  const dbf = buildDbf(
    [
      { name: 'ERF_NO', type: 'C', length: 10 },
      { name: 'SUBURB', type: 'C', length: 20 },
    ],
    [{ ERF_NO: '1029', SUBURB: 'Cafda Village' }],
  );
  const wgsPrj =
    'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

  const wgsZip = buildZipBuffer([
    { name: 'parcels.shp', data: buildPolygonShp([wgsRing]), compress: true },
    { name: 'parcels.dbf', data: dbf, compress: true },
    { name: 'parcels.prj', data: new TextEncoder().encode(wgsPrj), compress: true },
  ]);

  const wgsRes = await normalizeGisBufferForBulkImport(wgsZip, 'parcels_wgs84.zip');
  assert.strictEqual(wgsRes.format, 'shapefile');
  assert.strictEqual(wgsRes.reprojectedFrom, null);
  assert.strictEqual(wgsRes.featureCount, 1);
  assert.strictEqual(wgsRes.rows[0].ERF_NO, '1029');
  assert.strictEqual(wgsRes.rows[0].SUBURB, 'Cafda Village');

  // 2. Hartebeesthoek94 Lo19 South-Orientated (EPSG:2048) for Cape Town City Hall (~18.4241 E, -33.9249 S)
  // In TMSO Lo19: Westing ≈ +53255 m, Southing ≈ +3755013 m
  const lo19TmsoPrj =
    'PROJCS["Hartebeesthoek94_Lo19",GEOGCS["GCS_Hartebeesthoek_1994",DATUM["D_Hartebeesthoek_1994",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator_South_Orientated"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",19.0],PARAMETER["Scale_Factor",1.0],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';

  const lo19Zip = buildZipBuffer([
    { name: 'cape_lo19.shp', data: buildPointShp([[53255.0, 3755013.0]]), compress: true },
    { name: 'cape_lo19.dbf', data: dbf, compress: true },
    { name: 'cape_lo19.prj', data: new TextEncoder().encode(lo19TmsoPrj), compress: true },
  ]);

  const lo19Res = await parseGisBufferToOverlay(lo19Zip, 'cape_lo19.zip');
  assert.ok(lo19Res.reprojectedFrom && /Hartebeesthoek94 Lo19/i.test(lo19Res.reprojectedFrom));
  const [reprojLng, reprojLat] = (lo19Res.featureCollection.features[0].geometry as GeoJSON.Point).coordinates;
  assert.ok(Math.abs(reprojLng - 18.4241) < 0.01, `expected Cape Town lng ~18.4241, got ${reprojLng}`);
  assert.ok(Math.abs(reprojLat - -33.9249) < 0.01, `expected Cape Town lat ~-33.9249, got ${reprojLat}`);

  // 3. Web Mercator (EPSG:3857)
  const webMercPrj =
    'PROJCS["WGS_1984_Web_Mercator_Auxiliary_Sphere",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Mercator_Auxiliary_Sphere"],UNIT["Meter",1.0]]';
  const webMercCrs = detectPrjCrs(webMercPrj);
  assert.strictEqual(webMercCrs.kind, 'web-mercator');
  const [wmLng, wmLat] = reprojectCoordinateToWgs84([2050961.9, -4018753.0], webMercCrs);
  assert.ok(Math.abs(wmLng - 18.4241) < 0.01, `expected Web Mercator lng ~18.4241, got ${wmLng}`);
  assert.ok(Math.abs(wmLat - -33.9249) < 0.01, `expected Web Mercator lat ~-33.9249, got ${wmLat}`);

  // 4. WGS84 UTM Zone 34S (EPSG:32734)
  const utm34sPrj =
    'PROJCS["WGS_1984_UTM_Zone_34S",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",21.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';
  const utmCrs = detectPrjCrs(utm34sPrj);
  assert.strictEqual(utmCrs.kind, 'utm-south');
  const [utmLng, utmLat] = reprojectCoordinateToWgs84([261882.0, 6243227.0], utmCrs);
  assert.ok(Math.abs(utmLng - 18.4241) < 0.01, `expected UTM 34S lng ~18.4241, got ${utmLng}`);
  assert.ok(Math.abs(utmLat - -33.9249) < 0.01, `expected UTM 34S lat ~-33.9249, got ${utmLat}`);
});

test('rejects Null Island [0,0], out-of-range coordinates, and flipped South African coordinates', async () => {
  const nullIslandGeoJson = JSON.stringify({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } }],
  });
  await assert.rejects(
    () => normalizeGisBufferForBulkImport(toArrayBuffer(nullIslandGeoJson), 'null_island.geojson'),
    (err: unknown) => err instanceof GisImportError && err.code === 'INVALID_COORDINATES' && /Null Island/i.test(err.message),
  );

  const outOfRangeGeoJson = JSON.stringify({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [215.5, -33.9] } }],
  });
  await assert.rejects(
    () => parseGisBufferToOverlay(toArrayBuffer(outOfRangeGeoJson), 'bad_bounds.geojson'),
    (err: unknown) => err instanceof GisImportError && err.code === 'INVALID_COORDINATES' && /Out-of-range/i.test(err.message),
  );

  const flippedSaGeoJson = JSON.stringify({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [-33.9249, 18.4241] } }],
  });
  await assert.rejects(
    () => parseGisBufferToOverlay(toArrayBuffer(flippedSaGeoJson), 'flipped.geojson'),
    (err: unknown) => err instanceof GisImportError && err.code === 'INVALID_COORDINATES' && /flipped/i.test(err.message),
  );
});

test('returns actionable errors for corrupted archives, empty GIS files, bare .shp, unsupported .prj, and >500 features', async () => {
  // Corrupted ZIP
  await assert.rejects(
    () => parseGisBufferToOverlay(toArrayBuffer('not a valid zip file at all'), 'broken.zip'),
    (err: unknown) => err instanceof GisImportError && err.code === 'CORRUPTED_ARCHIVE',
  );

  // Empty GeoJSON
  await assert.rejects(
    () => parseGisBufferToOverlay(toArrayBuffer('{"type":"FeatureCollection","features":[]}'), 'empty.geojson'),
    (err: unknown) => err instanceof GisImportError && err.code === 'EMPTY_DATASET',
  );

  // Bare .shp
  await assert.rejects(
    () => parseGisBufferToOverlay(new ArrayBuffer(16), 'parcels.shp'),
    (err: unknown) => err instanceof GisImportError && err.code === 'UNSUPPORTED_FORMAT' && /\.zip/i.test(err.message),
  );

  // Unsupported .prj (British National Grid / OSGB36)
  const unsupportedPrj =
    'PROJCS["OSGB_1936_British_National_Grid",GEOGCS["GCS_OSGB_1936",DATUM["D_OSGB_1936",SPHEROID["Airy_1830",6377563.396,299.3249646]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["Central_Meridian",-2.0],UNIT["Meter",1.0]]';
  const badPrjZip = buildZipBuffer([
    { name: 'uk.shp', data: buildPointShp([[530000, 180000]]) },
    { name: 'uk.prj', data: new TextEncoder().encode(unsupportedPrj) },
  ]);
  await assert.rejects(
    () => parseGisBufferToOverlay(badPrjZip, 'uk.zip'),
    (err: unknown) =>
      err instanceof GisImportError &&
      err.code === 'UNSUPPORTED_CRS' &&
      /OSGB_1936_British_National_Grid/i.test(err.message) &&
      /EPSG:4326/i.test(err.message),
  );

  // >500 features
  const manyFeatures = {
    type: 'FeatureCollection',
    features: Array.from({ length: 501 }, (_, i) => ({
      type: 'Feature',
      properties: { idx: i },
      geometry: { type: 'Point', coordinates: [18.42 + i * 0.00001, -33.92] },
    })),
  };
  await assert.rejects(
    () => normalizeGisBufferForBulkImport(toArrayBuffer(JSON.stringify(manyFeatures)), 'oversized.geojson'),
    (err: unknown) =>
      err instanceof GisImportError &&
      err.code === 'TOO_MANY_FEATURES' &&
      /501/.test(err.message) &&
      /500/.test(err.message),
  );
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

test('preserves geometry-to-attribute alignment when Shapefile DBF contains deleted records (0x2a)', async () => {
  const shp = buildPointShp([
    [18.41, -33.91],
    [18.42, -33.92],
    [18.43, -33.93],
  ]);
  const dbf = buildDbf(
    [
      { name: 'ERF_NO', type: 'C', length: 10 },
      { name: 'SUBURB', type: 'C', length: 20 },
    ],
    [
      { ERF_NO: '1001', SUBURB: 'Green Point' },
      { ERF_NO: '9999', SUBURB: 'Deleted Row' },
      { ERF_NO: '1003', SUBURB: 'Claremont' },
    ],
    new Set([1]), // mark middle DBF record as deleted (0x2a)
  );
  const wgsPrj =
    'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

  const zipBuf = buildZipBuffer([
    { name: 'parcels.shp', data: shp },
    { name: 'parcels.dbf', data: dbf },
    { name: 'parcels.prj', data: new TextEncoder().encode(wgsPrj) },
  ]);

  const overlay = await parseGisBufferToOverlay(zipBuf, 'deleted_dbf_row.zip');
  assert.strictEqual(overlay.featureCollection.features.length, 3);

  const [f0, f1, f2] = overlay.featureCollection.features;
  assert.deepEqual((f0.geometry as GeoJSON.Point).coordinates, [18.41, -33.91]);
  assert.strictEqual(f0.properties?.ERF_NO, '1001');
  assert.strictEqual(f0.properties?.SUBURB, 'Green Point');

  // Record 1 had a deleted DBF slot: must NOT inherit Record 2's attributes
  assert.deepEqual((f1.geometry as GeoJSON.Point).coordinates, [18.42, -33.92]);
  assert.strictEqual(f1.properties?.ERF_NO, undefined);
  assert.strictEqual(f1.properties?.SUBURB, undefined);

  // Record 2 must retain its exact true attributes
  assert.deepEqual((f2.geometry as GeoJSON.Point).coordinates, [18.43, -33.93]);
  assert.strictEqual(f2.properties?.ERF_NO, '1003');
  assert.strictEqual(f2.properties?.SUBURB, 'Claremont');
});
