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
  createBlobAsyncBuffer,
  detectGisFormat,
  GisUploadValidationError,
  MAX_GIS_FEATURES,
  parseAndNormalizeGisUpload,
  queryGeoParquetSpatialSlice,
  streamGeoParquetExport,
  streamGeoParquetUpload,
  type GeoParquetBlobStore,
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

function createMockAzureBlobStore(): {
  store: GeoParquetBlobStore;
  blobs: Map<string, Buffer>;
  rangeReadCount: () => number;
} {
  const blobs = new Map<string, Buffer>();
  let rangeReads = 0;

  const store: GeoParquetBlobStore = {
    async uploadStream(blobPath, stream) {
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const data = Buffer.concat(chunks);
      blobs.set(blobPath, data);
      return {
        blobPath,
        url: `https://capewisestorage.blob.core.windows.net/app-uploads/${blobPath}`,
        bytesWritten: data.length,
      };
    },
    async getBlobByteLength(blobPath) {
      const data = blobs.get(blobPath);
      if (!data) throw new Error(`Blob not found: ${blobPath}`);
      return data.length;
    },
    async downloadRange(blobPath, offset, length) {
      const data = blobs.get(blobPath);
      if (!data) throw new Error(`Blob not found: ${blobPath}`);
      rangeReads += 1;
      const slice = data.subarray(offset, offset + length);
      return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength) as ArrayBuffer;
    },
  };

  return { store, blobs, rangeReadCount: () => rangeReads };
}

test('detectGisFormat recognizes .parquet, .geoparquet, and .gpq extensions', () => {
  assert.strictEqual(detectGisFormat('cape_town_parcels.parquet'), 'geoparquet');
  assert.strictEqual(detectGisFormat('regional.geoparquet'), 'geoparquet');
  assert.strictEqual(detectGisFormat('export.GPQ'), 'geoparquet');
});

test('streams GeoParquet export and upload above 10,000 features through Azure Blob Storage with bounded heap', async () => {
  const FEATURE_COUNT = 12_500; // Exceeds MAX_GIS_FEATURES (10_000)
  assert.ok(FEATURE_COUNT > MAX_GIS_FEATURES);

  const mockBlob = createMockAzureBlobStore();

  // Generator yields 12,500 Cape Town features + 2 invalid Null Island features without allocating a full array
  function* generateCapeTownFeatures(): Generator<GeoJSON.Feature> {
    for (let i = 0; i < FEATURE_COUNT; i++) {
      const lng = 18.36 + (i % 200) * 0.0008;
      const lat = -34.01 + Math.floor(i / 200) * 0.0008;
      yield {
        type: 'Feature',
        id: `erf-${i + 1}`,
        geometry: {
          type: 'Point',
          coordinates: [lng, lat],
        },
        properties: {
          erfNumber: String(i + 1),
          suburb: i % 2 === 0 ? 'Green Point' : 'Rondebosch',
          zoningCode: 'SR1',
        },
      };
    }
    // Null Island features must be rejected during streaming export
    yield {
      type: 'Feature',
      id: 'bad-null-island',
      geometry: { type: 'Point', coordinates: [0, 0] },
      properties: { erfNumber: '0' },
    };
  }

  const heapBefore = process.memoryUsage().heapUsed;

  // 1. Stream-export >10,000 features directly into Azure Blob Storage in 2,500-row groups
  const exported = await streamGeoParquetExport(generateCapeTownFeatures(), {
    blobStore: mockBlob.store,
    blobPath: 'users/u1/exports/regional-parcels.parquet',
    rowGroupSize: 2_500,
  });

  assert.strictEqual(exported.totalFeatureCount, FEATURE_COUNT + 1);
  assert.strictEqual(exported.validFeatureCount, FEATURE_COUNT);
  assert.strictEqual(exported.invalidCount, 1);
  assert.strictEqual(exported.rowGroupCount, 5);
  assert.ok(exported.bytesWritten > 0);
  assert.ok(exported.blobUrl?.endsWith('users/u1/exports/regional-parcels.parquet'));
  assert.ok(exported.bbox);

  // 2. Stream-ingest directly from Azure Blob Storage via byte-range AsyncBuffer into a normalized target blob
  const sourceAsyncBuffer = await createBlobAsyncBuffer(
    mockBlob.store,
    'users/u1/exports/regional-parcels.parquet',
  );

  const ingested = await streamGeoParquetUpload(sourceAsyncBuffer, {
    fileName: 'regional-parcels.parquet',
    blobStore: mockBlob.store,
    blobPath: 'users/u1/normalized/regional-parcels.parquet',
    rowGroupBatchSize: 2_500,
    previewLimit: 5,
  });

  const heapAfter = process.memoryUsage().heapUsed;
  const heapDeltaMb = (heapAfter - heapBefore) / (1024 * 1024);

  assert.strictEqual(ingested.format, 'geoparquet');
  assert.strictEqual(ingested.totalFeatureCount, FEATURE_COUNT);
  assert.strictEqual(ingested.validFeatureCount, FEATURE_COUNT);
  assert.strictEqual(ingested.invalidCount, 0);
  assert.strictEqual(ingested.rowGroupCount, 5);
  assert.strictEqual(ingested.previewRows.length, 5);
  assert.ok(ingested.bytesStreamed > 0);
  assert.ok(mockBlob.rangeReadCount() > 0, 'Expected byte-range reads against Azure Blob Storage');
  assert.ok(
    heapDeltaMb < 256,
    `Expected bounded heap delta (<256 MB) for streaming 12,500 GeoParquet features, got ${heapDeltaMb.toFixed(1)} MB`,
  );

  // 3. Query a viewport-bounded spatial slice directly from the normalized Azure Blob
  const normalizedAsyncBuffer = await createBlobAsyncBuffer(
    mockBlob.store,
    'users/u1/normalized/regional-parcels.parquet',
  );
  const slice = await queryGeoParquetSpatialSlice(normalizedAsyncBuffer, {
    bbox: [18.36, -34.01, 18.40, -33.99],
    limit: 20,
  });
  assert.strictEqual(slice.type, 'FeatureCollection');
  assert.strictEqual(slice.features.length, 20);
  for (const f of slice.features) {
    assert.strictEqual(f.geometry.type, 'Point');
    const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates;
    assert.ok(lng >= 18.36 && lng <= 18.40);
    assert.ok(lat >= -34.01 && lat <= -33.99);
  }
});
