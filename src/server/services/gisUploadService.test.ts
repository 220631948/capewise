/**
 * ============================================================
 * FILE: src/server/services/gisUploadService.test.ts
 * PURPOSE:
 *   Unit tests for server-side multi-format GIS upload parsing,
 *   archive security validation, South African CRS reprojection
 *   (Hartebeesthoek94 Lo19), and geometry topology checks.
 *
 * RESPONSIBILITIES:
 *   - Verify GeoJSON, KML, KMZ, and zipped Shapefile parsing.
 *   - Verify Hartebeesthoek94 Lo19 (Transverse_Mercator_South_Orientated
 *     and North-Oriented Lo19) reprojection onto Cape Town WGS84 coords.
 *   - Verify 400 security rejections: zip bomb, path traversal, XML
 *     ENTITY/DOCTYPE (XXE), incomplete Shapefile bundle, Null Island
 *     [0,0], and self-intersecting polygons.
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for src/server/services/gisUploadService.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, adm-zip
 *   - ./gisUploadService.ts
 *
 * DATA FLOW:
 *   Input: synthetic in-memory GeoJSON, KML, KMZ, and binary Shapefile ZIPs
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial test suite for server-side GIS ingestion pipeline.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import {
  GisUploadValidationError,
  parseAndNormalizeGisUpload,
  parseKmlToFeatures,
  resolveCpgEncoding,
} from './gisUploadService.ts';
import { convertGeoJsonToKml } from '../../utils/geoExport.ts';

const HARTEBEESTHOEK94_LO19_SOUTH_PRJ =
  'PROJCS["Hartebeesthoek94_Lo19",GEOGCS["GCS_Hartebeesthoek_1994",DATUM["D_Hartebeesthoek_1994",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator_South_Orientated"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",19.0],PARAMETER["Scale_Factor",1.0],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';

/**
 * Build a minimal valid binary Point Shapefile (.shp, .shx, .dbf) in memory.
 */
function buildPointShapefileBuffers(
  points: Array<{ x: number; y: number; name: string; deleted?: boolean }>,
  options?: { dbfEncoding?: 'utf8' | 'latin1' },
): { shp: Buffer; shx: Buffer; dbf: Buffer } {
  const numRecords = points.length;
  const shpRecordLen = 8 + 20; // 8-byte record header + 20-byte Point content
  const shpByteLen = 100 + numRecords * shpRecordLen;
  const shp = Buffer.alloc(shpByteLen);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  // SHP header
  shp.writeInt32BE(9994, 0);
  shp.writeInt32BE(shpByteLen / 2, 24);
  shp.writeInt32LE(1000, 28);
  shp.writeInt32LE(1, 32); // Point
  shp.writeDoubleLE(minX, 36);
  shp.writeDoubleLE(minY, 44);
  shp.writeDoubleLE(maxX, 52);
  shp.writeDoubleLE(maxY, 60);

  // SHX header + index records
  const shxByteLen = 100 + numRecords * 8;
  const shx = Buffer.alloc(shxByteLen);
  shp.copy(shx, 0, 0, 100);
  shx.writeInt32BE(shxByteLen / 2, 24);

  let offset = 100;
  points.forEach((pt, idx) => {
    shp.writeInt32BE(idx + 1, offset);
    shp.writeInt32BE(10, offset + 4); // 20 bytes = 10 16-bit words
    shp.writeInt32LE(1, offset + 8); // Point shape type
    shp.writeDoubleLE(pt.x, offset + 12);
    shp.writeDoubleLE(pt.y, offset + 20);

    shx.writeInt32BE(offset / 2, 100 + idx * 8);
    shx.writeInt32BE(10, 100 + idx * 8 + 4);
    offset += shpRecordLen;
  });

  // Minimal dBASE III (.dbf) with one 32-byte character field "NAME"
  const fieldLen = 32;
  const headerLen = 32 + 32 + 1; // 65 bytes
  const recordLen = 1 + fieldLen; // 33 bytes
  const dbf = Buffer.alloc(headerLen + numRecords * recordLen + 1);
  dbf.writeUInt8(0x03, 0); // dBASE III
  dbf.writeUInt8(26, 1); // YY
  dbf.writeUInt8(12, 2); // MM
  dbf.writeUInt8(26, 3); // DD
  dbf.writeUInt32LE(numRecords, 4);
  dbf.writeUInt16LE(headerLen, 8);
  dbf.writeUInt16LE(recordLen, 10);

  // Field descriptor at byte 32
  dbf.write('NAME', 32, 'ascii');
  dbf.writeUInt8(0x43, 32 + 11); // 'C' character
  dbf.writeUInt8(fieldLen, 32 + 16);
  dbf.writeUInt8(0x0d, 64); // header terminator

  const dbfEncoding = options?.dbfEncoding ?? 'latin1';
  points.forEach((pt, idx) => {
    const recOffset = headerLen + idx * recordLen;
    dbf.writeUInt8(pt.deleted ? 0x2a : 0x20, recOffset); // 0x2a = deleted, 0x20 = active
    const encoded = Buffer.from(pt.name, dbfEncoding).subarray(0, fieldLen);
    dbf.fill(0x20, recOffset + 1, recOffset + 1 + fieldLen);
    encoded.copy(dbf, recOffset + 1);
  });
  dbf.writeUInt8(0x1a, dbf.length - 1); // EOF

  return { shp, shx, dbf };
}

test('parses valid GeoJSON FeatureCollection and extracts headers and validation summary', async () => {
  const geojson = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { erf_number: '1029', suburb: 'Green Point', notes: 'Corner site' },
        geometry: {
          type: 'Polygon',
          coordinates: [[[18.41, -33.91], [18.411, -33.91], [18.411, -33.909], [18.41, -33.909], [18.41, -33.91]]],
        },
      },
    ],
  };

  const result = await parseAndNormalizeGisUpload(
    Buffer.from(JSON.stringify(geojson), 'utf8'),
    'portfolio.geojson',
  );

  assert.strictEqual(result.format, 'geojson');
  assert.strictEqual(result.validFeatureCount, 1);
  assert.strictEqual(result.invalidFeatures.length, 0);
  assert.strictEqual(result.crs.reprojected, false);
  assert.strictEqual(result.suggestedMapping.erfNumber, 'erf_number');
  assert.strictEqual(result.suggestedMapping.suburb, 'suburb');
});

test('parses KML and KMZ archives with ExtendedData and nested Folders', async () => {
  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Folder>
      <name>Cape Town Sites</name>
      <Placemark id="pm-1">
        <name>City Hall</name>
        <ExtendedData>
          <Data name="suburb"><value>Cape Town CBD</value></Data>
          <SchemaData>
            <SimpleData name="parcel_ref">CT-001</SimpleData>
          </SchemaData>
        </ExtendedData>
        <Polygon>
          <outerBoundaryIs>
            <LinearRing>
              <coordinates>18.4240,-33.9250,0 18.4250,-33.9250,0 18.4250,-33.9240,0 18.4240,-33.9240,0 18.4240,-33.9250,0</coordinates>
            </LinearRing>
          </outerBoundaryIs>
        </Polygon>
      </Placemark>
    </Folder>
  </Document>
</kml>`;

  const kmlResult = await parseAndNormalizeGisUpload(Buffer.from(kml, 'utf8'), 'sites.kml');
  assert.strictEqual(kmlResult.format, 'kml');
  assert.strictEqual(kmlResult.validFeatureCount, 1);
  assert.strictEqual(kmlResult.features[0].geometry.type, 'Polygon');
  assert.strictEqual(kmlResult.features[0].properties.name, 'City Hall');
  assert.strictEqual(kmlResult.features[0].properties.suburb, 'Cape Town CBD');
  assert.strictEqual(kmlResult.features[0].properties.parcel_ref, 'CT-001');

  const kmzZip = new AdmZip();
  kmzZip.addFile('doc.kml', Buffer.from(kml, 'utf8'));
  const kmzResult = await parseAndNormalizeGisUpload(kmzZip.toBuffer(), 'myzoning_erf.kmz');
  assert.strictEqual(kmzResult.format, 'kmz');
  assert.strictEqual(kmzResult.validFeatureCount, 1);
  assert.strictEqual(kmzResult.features[0].geometry.type, 'Polygon');
});

test('reprojects Hartebeesthoek94 Lo19 South-Oriented Shapefile ZIP accurately to Cape Town WGS84', async () => {
  // Cape Town City Hall (18.4241°E, -33.9249°S) in Hartebeesthoek94 Lo19 South-Oriented (EPSG:2048):
  // Westing = +53251.515 m, Southing = +3755480.588 m
  const { shp, shx, dbf } = buildPointShapefileBuffers([
    { x: 53251.515, y: 3755480.588, name: 'City Hall Lo19' },
  ]);

  const zip = new AdmZip();
  zip.addFile('parcels.shp', shp);
  zip.addFile('parcels.shx', shx);
  zip.addFile('parcels.dbf', dbf);
  zip.addFile('parcels.prj', Buffer.from(HARTEBEESTHOEK94_LO19_SOUTH_PRJ, 'utf8'));

  const result = await parseAndNormalizeGisUpload(zip.toBuffer(), 'coct_lo19.zip');
  assert.strictEqual(result.format, 'shapefile');
  assert.strictEqual(result.crs.reprojected, true);
  assert.strictEqual(result.crs.southOriented, true);
  assert.strictEqual(result.validFeatureCount, 1);

  const geom = result.features[0].geometry as GeoJSON.Point;
  assert.strictEqual(geom.type, 'Point');
  const [lng, lat] = geom.coordinates;
  assert.ok(Math.abs(lng - 18.4241) < 0.0005, `Expected Cape Town lng ~18.4241, got ${lng}`);
  assert.ok(Math.abs(lat - -33.9249) < 0.0005, `Expected Cape Town lat ~-33.9249, got ${lat}`);
  assert.strictEqual(result.features[0].properties.NAME, 'City Hall Lo19');
});

test('rejects incomplete Shapefile bundle missing .dbf with structured 400 error', async () => {
  const { shp } = buildPointShapefileBuffers([{ x: 18.4241, y: -33.9249, name: 'OnlyShp' }]);
  const zip = new AdmZip();
  zip.addFile('only.shp', shp);

  await assert.rejects(
    () => parseAndNormalizeGisUpload(zip.toBuffer(), 'incomplete.zip'),
    (err: unknown) => {
      assert.ok(err instanceof GisUploadValidationError);
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, 'INCOMPLETE_SHAPEFILE');
      assert.match(err.message, /\.dbf/i);
      assert.deepEqual(err.details?.missingFiles, ['.dbf']);
      return true;
    },
  );
});

test('accepts .shx-free Shapefile ZIP, honours .cpg UTF-8/ISO-8859-1 encodings, and omits deleted DBF rows without attribute shift', async () => {
  assert.strictEqual(resolveCpgEncoding('UTF-8'), 'utf-8');
  assert.strictEqual(resolveCpgEncoding('65001'), 'utf-8');
  assert.strictEqual(resolveCpgEncoding('ISO-8859-1'), 'iso-8859-1');
  assert.strictEqual(resolveCpgEncoding('CP1252'), 'windows-1252');
  assert.strictEqual(resolveCpgEncoding('UNKNOWN-CODEPAGE-XYZ'), 'windows-1252');

  // 1. UTF-8 .cpg without .shx, including a deleted middle record (0x2a)
  const utf8Shp = buildPointShapefileBuffers(
    [
      { x: 18.41, y: -33.91, name: 'Kloof Café №1' },
      { x: 18.42, y: -33.92, name: 'DELETED RECORD', deleted: true },
      { x: 18.43, y: -33.93, name: 'Bö-Kaap Erf 3' },
    ],
    { dbfEncoding: 'utf8' },
  );

  const zipUtf8 = new AdmZip();
  zipUtf8.addFile('parcels.shp', utf8Shp.shp);
  zipUtf8.addFile('parcels.dbf', utf8Shp.dbf);
  zipUtf8.addFile('parcels.cpg', Buffer.from('UTF-8\n', 'utf8'));
  // Intentionally omit parcels.shx

  const resUtf8 = await parseAndNormalizeGisUpload(zipUtf8.toBuffer(), 'no_shx_utf8.zip');
  assert.strictEqual(resUtf8.format, 'shapefile');
  assert.strictEqual(resUtf8.validFeatureCount, 2, 'deleted DBF record must be excluded');
  assert.strictEqual(resUtf8.features[0].properties.NAME, 'Kloof Café №1');
  assert.deepEqual((resUtf8.features[0].geometry as GeoJSON.Point).coordinates, [18.41, -33.91]);
  assert.strictEqual(resUtf8.features[1].properties.NAME, 'Bö-Kaap Erf 3');
  assert.deepEqual(
    (resUtf8.features[1].geometry as GeoJSON.Point).coordinates,
    [18.43, -33.93],
    'geometry and attributes after deleted DBF row must remain aligned',
  );

  // 2. ISO-8859-1 .cpg without .shx
  const latin1Shp = buildPointShapefileBuffers(
    [{ x: 18.44, y: -33.94, name: 'Brûlée Estate' }],
    { dbfEncoding: 'latin1' },
  );
  const zipLatin1 = new AdmZip();
  zipLatin1.addFile('latin.shp', latin1Shp.shp);
  zipLatin1.addFile('latin.dbf', latin1Shp.dbf);
  zipLatin1.addFile('latin.cpg', Buffer.from('ISO-8859-1', 'ascii'));

  const resLatin1 = await parseAndNormalizeGisUpload(zipLatin1.toBuffer(), 'latin1.zip');
  assert.strictEqual(resLatin1.validFeatureCount, 1);
  assert.strictEqual(resLatin1.features[0].properties.NAME, 'Brûlée Estate');
});

test('parses namespaced KML tags and decodes safe XML entities while keeping XXE blocked', async () => {
  const namespacedKml = `<?xml version="1.0" encoding="UTF-8"?>
<kml:kml xmlns:kml="http://www.opengis.net/kml/2.2">
  <kml:Document>
    <kml:Folder>
      <kml:Placemark id="ns-1">
        <kml:name>Smith &amp; Sons &lt;Unit &quot;A&quot;&gt; &apos;West&apos;</kml:name>
        <kml:description>Parcel &amp; Zoning</kml:description>
        <kml:Point>
          <kml:coordinates>18.4241,-33.9249,0</kml:coordinates>
        </kml:Point>
      </kml:Placemark>
    </kml:Folder>
  </kml:Document>
</kml:kml>`;

  const res = await parseAndNormalizeGisUpload(Buffer.from(namespacedKml, 'utf8'), 'namespaced.kml');
  assert.strictEqual(res.validFeatureCount, 1);
  assert.strictEqual(res.features[0].properties.name, 'Smith & Sons <Unit "A"> \'West\'');
  assert.strictEqual(res.features[0].properties.description, 'Parcel & Zoning');
  assert.deepEqual((res.features[0].geometry as GeoJSON.Point).coordinates, [18.4241, -33.9249]);
});

test('KML export -> parse round-trip preserves polygon holes, GeometryCollection, XML-escaped names, and safe CDATA', () => {
  const outerRing = [
    [18.40, -33.90],
    [18.44, -33.90],
    [18.44, -33.94],
    [18.40, -33.94],
    [18.40, -33.90],
  ];
  const holeRing = [
    [18.41, -33.91],
    [18.43, -33.91],
    [18.43, -33.93],
    [18.41, -33.93],
    [18.41, -33.91],
  ];

  const sourceFc = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          title: 'Erf 101 & <Annex> "North"',
          note: 'Contains ]]> closing sequence & <tags>',
        },
        geometry: {
          type: 'Polygon',
          coordinates: [outerRing, holeRing],
        },
      },
      {
        type: 'Feature',
        properties: { name: 'Mixed Site' },
        geometry: {
          type: 'GeometryCollection',
          geometries: [
            { type: 'Point', coordinates: [18.4241, -33.9249] },
            {
              type: 'LineString',
              coordinates: [
                [18.42, -33.92],
                [18.43, -33.93],
              ],
            },
          ],
        },
      },
    ],
  };

  const kml = convertGeoJsonToKml(sourceFc);
  assert.ok(kml.includes('<innerBoundaryIs>'), 'KML export must emit <innerBoundaryIs> for polygon holes');
  assert.ok(kml.includes('<MultiGeometry>'), 'KML export must emit <MultiGeometry> for GeometryCollection');
  assert.ok(kml.includes('Erf 101 &amp; &lt;Annex&gt; &quot;North&quot;'), 'KML <name> must be XML-escaped');
  assert.ok(!kml.includes('Contains ]]>'), 'KML CDATA must never contain an unescaped ]]> sequence');

  const roundTripped = parseKmlToFeatures(kml);
  assert.strictEqual(roundTripped.length, 2);

  // Feature 1: Polygon with hole + unescaped name
  assert.strictEqual(roundTripped[0].properties?.name, 'Erf 101 & <Annex> "North"');
  assert.strictEqual(roundTripped[0].geometry.type, 'Polygon');
  const polyCoords = (roundTripped[0].geometry as GeoJSON.Polygon).coordinates;
  assert.strictEqual(polyCoords.length, 2, 'Polygon hole ring must survive KML round-trip');
  assert.deepEqual(polyCoords[0], outerRing);
  assert.deepEqual(polyCoords[1], holeRing);

  // Feature 2: GeometryCollection preserved via MultiGeometry
  assert.strictEqual(roundTripped[1].properties?.name, 'Mixed Site');
  assert.strictEqual(roundTripped[1].geometry.type, 'GeometryCollection');
  const gc = roundTripped[1].geometry as GeoJSON.GeometryCollection;
  assert.strictEqual(gc.geometries.length, 2);
  assert.strictEqual(gc.geometries[0].type, 'Point');
  assert.strictEqual(gc.geometries[1].type, 'LineString');
});

test('rejects path-traversal ZIP archive entries with 400 UNSAFE_ARCHIVE_PATH', async () => {
  const zip = new AdmZip();
  zip.addFile('aa/etc/passwd', Buffer.from('root:x:0:0:', 'utf8'));
  // Patch raw ZIP central directory + local header bytes to inject real "../" traversal segment
  const raw = zip.toBuffer();
  const patched = Buffer.from(raw);
  let idx = patched.indexOf(Buffer.from('aa/etc/passwd'));
  while (idx !== -1) {
    patched.write('../etc/passwd', idx, 'ascii');
    idx = patched.indexOf(Buffer.from('aa/etc/passwd'), idx + 1);
  }

  await assert.rejects(
    () => parseAndNormalizeGisUpload(patched, 'traversal.zip'),
    (err: unknown) => {
      assert.ok(err instanceof GisUploadValidationError);
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, 'UNSAFE_ARCHIVE_PATH');
      return true;
    },
  );
});

test('rejects zip bomb / high-compression-ratio archive with 400 validation error', async () => {
  const zip = new AdmZip();
  // 4 MB of zeroes compresses down to ~4 KB (~1000x ratio, well above MAX_COMPRESSION_RATIO=200)
  zip.addFile('bomb.kml', Buffer.alloc(4 * 1024 * 1024, 0x41));

  await assert.rejects(
    () => parseAndNormalizeGisUpload(zip.toBuffer(), 'bomb.kmz'),
    (err: unknown) => {
      assert.ok(err instanceof GisUploadValidationError);
      assert.strictEqual(err.statusCode, 400);
      assert.ok(
        err.code === 'SUSPICIOUS_ARCHIVE_RATIO' || err.code === 'ARCHIVE_SIZE_LIMIT_EXCEEDED',
        `Unexpected error code: ${err.code}`,
      );
      return true;
    },
  );
});

test('rejects KML and KMZ XML entity expansion (XXE) payloads with 400 UNSAFE_XML_ENTITY', async () => {
  const xxeKml = `<?xml version="1.0"?>
<!DOCTYPE foo [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document><Placemark><name>&xxe;</name><Point><coordinates>18.42,-33.92,0</coordinates></Point></Placemark></Document>
</kml>`;

  await assert.rejects(
    () => parseAndNormalizeGisUpload(Buffer.from(xxeKml, 'utf8'), 'xxe.kml'),
    (err: unknown) => {
      assert.ok(err instanceof GisUploadValidationError);
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, 'UNSAFE_XML_ENTITY');
      return true;
    },
  );

  const kmz = new AdmZip();
  kmz.addFile('doc.kml', Buffer.from(xxeKml, 'utf8'));
  await assert.rejects(
    () => parseAndNormalizeGisUpload(kmz.toBuffer(), 'xxe.kmz'),
    (err: unknown) => {
      assert.ok(err instanceof GisUploadValidationError);
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, 'UNSAFE_XML_ENTITY');
      return true;
    },
  );
});

test('rejects Null Island [0,0] and self-intersecting bowtie polygons', async () => {
  const badGeojson = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { name: 'Null Island' },
        geometry: { type: 'Point', coordinates: [0, 0] },
      },
      {
        type: 'Feature',
        properties: { name: 'Bowtie' },
        geometry: {
          type: 'Polygon',
          coordinates: [[[18.42, -33.92], [18.43, -33.93], [18.43, -33.92], [18.42, -33.93], [18.42, -33.92]]],
        },
      },
    ],
  };

  await assert.rejects(
    () => parseAndNormalizeGisUpload(Buffer.from(JSON.stringify(badGeojson), 'utf8'), 'invalid.geojson'),
    (err: unknown) => {
      assert.ok(err instanceof GisUploadValidationError);
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, 'INVALID_GEOMETRY');
      return true;
    },
  );
});
