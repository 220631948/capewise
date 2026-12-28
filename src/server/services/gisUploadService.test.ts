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
 *   - node:test, node:assert/strict, node:zlib, adm-zip
 *   - ./gisUploadService.ts
 *
 * DATA FLOW:
 *   Input: synthetic in-memory GeoJSON, KML, KMZ, and binary Shapefile ZIPs
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial test suite for server-side GIS ingestion pipeline.
 *   - 2026-12-27: Added async zlib decompression, STORED/DEFLATED, CRC-32,
 *     encrypted/unsupported method, spoofed-header zip-bomb, and event-loop
 *     lag regression tests.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32 as zlibCrc32, deflateRawSync } from 'node:zlib';
import AdmZip from 'adm-zip';
import {
  GisUploadValidationError,
  MAX_UNCOMPRESSED_BYTES,
  parseAndNormalizeGisUpload,
} from './gisUploadService.ts';

const HARTEBEESTHOEK94_LO19_SOUTH_PRJ =
  'PROJCS["Hartebeesthoek94_Lo19",GEOGCS["GCS_Hartebeesthoek_1994",DATUM["D_Hartebeesthoek_1994",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator_South_Orientated"],PARAMETER["False_Easting",0.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",19.0],PARAMETER["Scale_Factor",1.0],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';

/**
 * Build a minimal valid binary Point Shapefile (.shp, .shx, .dbf) in memory.
 */
function buildPointShapefileBuffers(
  points: Array<{ x: number; y: number; name: string }>,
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

  // Minimal dBASE III (.dbf) with one 20-byte character field "NAME"
  const fieldLen = 20;
  const headerLen = 32 + 32 + 1; // 65 bytes
  const recordLen = 1 + fieldLen; // 21 bytes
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

  points.forEach((pt, idx) => {
    const recOffset = headerLen + idx * recordLen;
    dbf.writeUInt8(0x20, recOffset); // not deleted
    const padded = pt.name.slice(0, fieldLen).padEnd(fieldLen, ' ');
    dbf.write(padded, recOffset + 1, 'ascii');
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

test('rejects incomplete Shapefile bundle missing .dbf and .shx with structured 400 error', async () => {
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
      assert.match(err.message, /\.shx/i);
      return true;
    },
  );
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

const SAMPLE_POINT_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Placemark id="pm-ct">
      <name>Cape Town Point</name>
      <Point><coordinates>18.4241,-33.9249,0</coordinates></Point>
    </Placemark>
  </Document>
</kml>`;

/**
 * Build a minimal single-entry ZIP buffer with full control over local and
 * central directory header fields (method, flags, CRC-32, declared sizes).
 */
function buildRawSingleEntryZip(opts: {
  fileName: string;
  compressedData: Buffer;
  uncompressedSize: number;
  crc32: number;
  method: number;
  flags?: number;
  localFlags?: number;
  localCrc32?: number;
  localCompressedSize?: number;
  localUncompressedSize?: number;
}): Buffer {
  const nameBuf = Buffer.from(opts.fileName, 'utf8');
  const flags = opts.flags ?? 0;
  const localFlags = opts.localFlags ?? flags;
  const localCrc = (opts.localCrc32 ?? opts.crc32) >>> 0;
  const localCompSize = (opts.localCompressedSize ?? opts.compressedData.length) >>> 0;
  const localUncompSize = (opts.localUncompressedSize ?? opts.uncompressedSize) >>> 0;

  // Local file header (30 bytes + filename)
  const localHeader = Buffer.alloc(30 + nameBuf.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4); // version needed
  localHeader.writeUInt16LE(localFlags, 6);
  localHeader.writeUInt16LE(opts.method, 8);
  localHeader.writeUInt16LE(0, 10); // mod time
  localHeader.writeUInt16LE(0, 12); // mod date
  localHeader.writeUInt32LE(localCrc, 14);
  localHeader.writeUInt32LE(localCompSize, 18);
  localHeader.writeUInt32LE(localUncompSize, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28); // extra len
  nameBuf.copy(localHeader, 30);

  const cdOffset = localHeader.length + opts.compressedData.length;

  // Central directory header (46 bytes + filename)
  const cdHeader = Buffer.alloc(46 + nameBuf.length);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(20, 4); // version made by
  cdHeader.writeUInt16LE(20, 6); // version needed
  cdHeader.writeUInt16LE(flags, 8);
  cdHeader.writeUInt16LE(opts.method, 10);
  cdHeader.writeUInt16LE(0, 12); // mod time
  cdHeader.writeUInt16LE(0, 14); // mod date
  cdHeader.writeUInt32LE(opts.crc32 >>> 0, 16);
  cdHeader.writeUInt32LE(opts.compressedData.length >>> 0, 20);
  cdHeader.writeUInt32LE(opts.uncompressedSize >>> 0, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt16LE(0, 30); // extra len
  cdHeader.writeUInt16LE(0, 32); // comment len
  cdHeader.writeUInt16LE(0, 34); // disk start
  cdHeader.writeUInt16LE(0, 36); // internal attrs
  cdHeader.writeUInt32LE(0, 38); // external attrs
  cdHeader.writeUInt32LE(0, 42); // local header offset
  nameBuf.copy(cdHeader, 46);

  // End of central directory (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // cd disk
  eocd.writeUInt16LE(1, 8); // entries on disk
  eocd.writeUInt16LE(1, 10); // total entries
  eocd.writeUInt32LE(cdHeader.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  return Buffer.concat([localHeader, opts.compressedData, cdHeader, eocd]);
}

test('extracts STORED, DEFLATED, 0-byte empty, and data-descriptor (flag bit 3) KMZ archives', async () => {
  const kmlBuf = Buffer.from(SAMPLE_POINT_KML, 'utf8');
  const kmlCrc = zlibCrc32(kmlBuf) >>> 0;

  // 1. STORED (method 0) archive
  const storedZip = buildRawSingleEntryZip({
    fileName: 'doc.kml',
    compressedData: kmlBuf,
    uncompressedSize: kmlBuf.length,
    crc32: kmlCrc,
    method: 0,
  });
  const storedRes = await parseAndNormalizeGisUpload(storedZip, 'stored.kmz');
  assert.strictEqual(storedRes.format, 'kmz');
  assert.strictEqual(storedRes.validFeatureCount, 1);

  // 2. DEFLATED (method 8) archive with data-descriptor bit 3 (0x08) and zeroed local CRC/sizes
  const deflatedKml = deflateRawSync(kmlBuf);
  const dataDescZip = buildRawSingleEntryZip({
    fileName: 'doc.kml',
    compressedData: deflatedKml,
    uncompressedSize: kmlBuf.length,
    crc32: kmlCrc,
    method: 8,
    flags: 0x08,
    localFlags: 0x08,
    localCrc32: 0,
    localCompressedSize: 0,
    localUncompressedSize: 0,
  });
  const dataDescRes = await parseAndNormalizeGisUpload(dataDescZip, 'datadesc.kmz');
  assert.strictEqual(dataDescRes.format, 'kmz');
  assert.strictEqual(dataDescRes.validFeatureCount, 1);

  // 3. Archive containing a 0-byte empty companion entry alongside doc.kml
  const withEmptyZip = new AdmZip();
  withEmptyZip.addFile('empty.txt', Buffer.alloc(0));
  withEmptyZip.addFile('doc.kml', kmlBuf);
  const withEmptyRes = await parseAndNormalizeGisUpload(withEmptyZip.toBuffer(), 'with_empty.kmz');
  assert.strictEqual(withEmptyRes.format, 'kmz');
  assert.strictEqual(withEmptyRes.validFeatureCount, 1);
});

test('rejects ZIP archive with CRC-32 checksum mismatch with 400 CORRUPT_ARCHIVE', async () => {
  const kmlBuf = Buffer.from(SAMPLE_POINT_KML, 'utf8');
  const badCrc = ((zlibCrc32(kmlBuf) ^ 0xdeadbeef) >>> 0);
  const badCrcZip = buildRawSingleEntryZip({
    fileName: 'doc.kml',
    compressedData: deflateRawSync(kmlBuf),
    uncompressedSize: kmlBuf.length,
    crc32: badCrc,
    method: 8,
  });

  await assert.rejects(
    () => parseAndNormalizeGisUpload(badCrcZip, 'bad_crc.kmz'),
    (err: unknown) => {
      assert.ok(err instanceof GisUploadValidationError);
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, 'CORRUPT_ARCHIVE');
      assert.match(err.message, /CRC-32/i);
      return true;
    },
  );
});

test('rejects encrypted and unsupported compression method ZIP entries with 400 CORRUPT_ARCHIVE', async () => {
  const kmlBuf = Buffer.from(SAMPLE_POINT_KML, 'utf8');
  const kmlCrc = zlibCrc32(kmlBuf) >>> 0;
  const deflatedKml = deflateRawSync(kmlBuf);

  const encryptedZip = buildRawSingleEntryZip({
    fileName: 'doc.kml',
    compressedData: deflatedKml,
    uncompressedSize: kmlBuf.length,
    crc32: kmlCrc,
    method: 8,
    flags: 0x01,
  });

  await assert.rejects(
    () => parseAndNormalizeGisUpload(encryptedZip, 'encrypted.kmz'),
    (err: unknown) => {
      assert.ok(err instanceof GisUploadValidationError);
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, 'CORRUPT_ARCHIVE');
      assert.match(err.message, /encrypted/i);
      return true;
    },
  );

  const bzip2Zip = buildRawSingleEntryZip({
    fileName: 'doc.kml',
    compressedData: deflatedKml,
    uncompressedSize: kmlBuf.length,
    crc32: kmlCrc,
    method: 12, // BZIP2 (unsupported)
  });

  await assert.rejects(
    () => parseAndNormalizeGisUpload(bzip2Zip, 'unsupported_method.kmz'),
    (err: unknown) => {
      assert.ok(err instanceof GisUploadValidationError);
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, 'CORRUPT_ARCHIVE');
      assert.match(err.message, /unsupported compression method/i);
      return true;
    },
  );
});

test('enforces MAX_UNCOMPRESSED_BYTES via zlib maxOutputLength on spoofed-header zip bomb', async () => {
  // Real inflated payload is 101 MB (> MAX_UNCOMPRESSED_BYTES = 100 MB),
  // compressed to ~103 KB, while header spoofs uncompressedSize = 2048 bytes
  // to bypass declared-size and compression-ratio header checks.
  const oversizePayload = Buffer.alloc(MAX_UNCOMPRESSED_BYTES + 1024 * 1024, 0x41);
  const compressedBomb = deflateRawSync(oversizePayload);
  const spoofedBombZip = buildRawSingleEntryZip({
    fileName: 'doc.kml',
    compressedData: compressedBomb,
    uncompressedSize: 2048,
    crc32: zlibCrc32(oversizePayload) >>> 0,
    method: 8,
  });

  await assert.rejects(
    () => parseAndNormalizeGisUpload(spoofedBombZip, 'spoofed_bomb.kmz'),
    (err: unknown) => {
      assert.ok(err instanceof GisUploadValidationError);
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, 'ARCHIVE_SIZE_LIMIT_EXCEEDED');
      return true;
    },
  );
});

test('extracts multi-megabyte compressed KMZ without blocking the event loop', async () => {
  // Build a 24 MB semi-compressible companion payload (16 KB pseudo-random block
  // repeated with per-chunk salt so deflate compresses cleanly under
  // MAX_COMPRESSION_RATIO=200) alongside a valid doc.kml so extraction exercises
  // multi-megabyte native zlib.inflateRaw + zlib.crc32 on the libuv thread pool.
  const blockSize = 16 * 1024;
  const block = Buffer.allocUnsafe(blockSize);
  let state = 0x12345678;
  for (let i = 0; i < blockSize; i += 4) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    block.writeUInt32LE(state >>> 0, i);
  }

  const payloadSize = 24 * 1024 * 1024;
  const companion = Buffer.allocUnsafe(payloadSize);
  for (let offset = 0; offset < payloadSize; offset += blockSize) {
    block.copy(companion, offset);
    companion.writeUInt32LE(offset, offset);
  }

  const kmzZip = new AdmZip();
  kmzZip.addFile('doc.kml', Buffer.from(SAMPLE_POINT_KML, 'utf8'));
  kmzZip.addFile('assets/layer_cache.bin', companion);
  const kmzBuffer = kmzZip.toBuffer();

  let maxLagMs = 0;
  let ticks = 0;
  let stopped = false;
  let expectedTick = performance.now() + 5;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const scheduleProbe = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      const now = performance.now();
      const lag = Math.max(0, now - expectedTick);
      if (lag > maxLagMs) maxLagMs = lag;
      ticks += 1;
      expectedTick = now + 5;
      scheduleProbe();
    }, 5);
  };

  scheduleProbe();
  try {
    const result = await parseAndNormalizeGisUpload(kmzBuffer, 'large_async.kmz');
    assert.strictEqual(result.format, 'kmz');
    assert.strictEqual(result.validFeatureCount, 1);
  } finally {
    stopped = true;
    if (timer) clearTimeout(timer);
  }

  assert.ok(
    ticks >= 2,
    `Expected multiple event-loop timer probes to fire during 24 MB KMZ extraction, got ${ticks} ticks`,
  );
  assert.ok(
    maxLagMs < 250,
    `Expected non-blocking async extraction with max setTimeout(5ms) lag < 250ms, got ${maxLagMs.toFixed(1)}ms`,
  );
});
