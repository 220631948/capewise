/**
 * ============================================================
 * FILE: src/services/spatial/dffeFootprintExporter.ts
 * PURPOSE:
 *   Lazy-loaded DFFE National Environmental Screening Tool footprint exporter.
 *   Validates EPSG:4326 [lng, lat] parcel geometry (blocking Null Island [0, 0]
 *   and out-of-bounds coordinates), normalizes to a single closed WGS84 Polygon
 *   feature, and exports GeoJSON, KML (reusing geoExport.ts), and a pure
 *   browser-safe zipped WGS84 ESRI Shapefile (.shp, .shx, .dbf, .prj).
 *
 * RESPONSIBILITIES:
 *   - Reject Null Island [0, 0], non-finite, out-of-bounds, or missing geometry
 *     with an actionable DffeFootprintValidationError
 *   - Normalize a Polygon, MultiPolygon, or centroid+extent into a single closed
 *     WGS84 exterior ring Polygon ready for the DFFE Screening Tool
 *   - Export GeoJSON (.geojson)
 *   - Export KML (.kml) via convertGeoJsonToKml from src/utils/geoExport.ts
 *   - Export zipped ESRI Shapefile (.zip containing .shp, .shx, .dbf, .prj) in
 *     pure browser-safe TypeScript (no Node-only APIs)
 *
 * ARCHITECTURE ROLE:
 *   Dynamically imported by src/pages/app/EnvironmentalPage.tsx on DFFE export.
 * ============================================================
 */

import destination from '@turf/destination';
import { point, polygon } from '@turf/helpers';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
  isValidLngLat,
} from '@/utils/coordinateGuards';
import { convertGeoJsonToKml } from '@/utils/geoExport';

export const WGS84_PRJ_WKT =
  'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

export class DffeFootprintValidationError extends Error {
  readonly code: 'MISSING_GEOMETRY' | 'INVALID_COORDINATES' | 'NULL_ISLAND';

  constructor(
    code: DffeFootprintValidationError['code'],
    message: string
  ) {
    super(message);
    this.name = 'DffeFootprintValidationError';
    this.code = code;
  }
}

export interface DffeFootprintExportInput {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  extentM2: number | null;
  coordinates: [number, number] | null;
  footprintGeometry: Feature<Polygon | MultiPolygon> | null;
}

function ringSignedArea(ring: [number, number][]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[i + 1];
    sum += (x2 - x1) * (y2 + y1);
  }
  return sum;
}

function ensureClosedRing(coords: number[][]): [number, number][] {
  const cleaned: [number, number][] = [];
  for (const pt of coords) {
    if (!Array.isArray(pt) || pt.length < 2) {
      throw new DffeFootprintValidationError(
        'INVALID_COORDINATES',
        'Footprint polygon contains malformed coordinates. Provide valid EPSG:4326 [lng, lat] vertices.'
      );
    }
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      throw new DffeFootprintValidationError(
        'INVALID_COORDINATES',
        'Footprint polygon contains non-finite coordinates.'
      );
    }
    if (Math.abs(lng) < NULL_ISLAND_EPSILON_1E4 && Math.abs(lat) < NULL_ISLAND_EPSILON_1E4) {
      throw new DffeFootprintValidationError(
        'NULL_ISLAND',
        'Cannot export DFFE footprint: coordinates fall on invalid origin [0, 0]. Resolve a valid Western Cape parcel or upload a WGS84 boundary first.'
      );
    }
    if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      throw new DffeFootprintValidationError(
        'INVALID_COORDINATES',
        `Coordinates [${lng}, ${lat}] are outside valid WGS84 (EPSG:4326) bounds.`
      );
    }
    cleaned.push([lng, lat]);
  }

  if (cleaned.length < 3) {
    throw new DffeFootprintValidationError(
      'MISSING_GEOMETRY',
      'Footprint polygon requires at least 3 distinct vertices.'
    );
  }

  const first = cleaned[0];
  const last = cleaned[cleaned.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    cleaned.push([first[0], first[1]]);
  }

  return cleaned;
}

/**
 * Validates input geometry and returns a single closed WGS84 Polygon Feature
 * conforming to the national DFFE Screening Tool single-polygon requirement.
 */
export function buildNormalizedDffePolygon(
  input: DffeFootprintExportInput
): Feature<Polygon> {
  let exteriorRing: [number, number][] | null = null;

  if (input.footprintGeometry?.geometry) {
    const geom = input.footprintGeometry.geometry;
    if (geom.type === 'Polygon' && geom.coordinates.length > 0) {
      exteriorRing = ensureClosedRing(geom.coordinates[0]);
    } else if (
      geom.type === 'MultiPolygon' &&
      geom.coordinates.length > 0 &&
      geom.coordinates[0].length > 0
    ) {
      // Pick the largest exterior ring for the single-polygon DFFE requirement
      let bestRing = geom.coordinates[0][0];
      let bestCount = bestRing.length;
      for (const poly of geom.coordinates) {
        if (poly[0] && poly[0].length > bestCount) {
          bestRing = poly[0];
          bestCount = poly[0].length;
        }
      }
      exteriorRing = ensureClosedRing(bestRing);
    }
  }

  if (!exteriorRing) {
    if (!input.coordinates) {
      throw new DffeFootprintValidationError(
        'MISSING_GEOMETRY',
        'Cannot export DFFE footprint: no valid parcel geometry or EPSG:4326 coordinates are loaded.'
      );
    }
    const [rawLng, rawLat] = input.coordinates;
    if (
      Number.isFinite(rawLng) &&
      Number.isFinite(rawLat) &&
      Math.abs(rawLng) < NULL_ISLAND_EPSILON_1E4 &&
      Math.abs(rawLat) < NULL_ISLAND_EPSILON_1E4
    ) {
      throw new DffeFootprintValidationError(
        'NULL_ISLAND',
        'Cannot export DFFE footprint: coordinates [0, 0] are invalid origin coordinates. Resolve a valid Western Cape parcel or upload a boundary polygon.'
      );
    }
    const valid = extractValidLngLat(input.coordinates, NULL_ISLAND_EPSILON_1E4);
    if (!valid) {
      throw new DffeFootprintValidationError(
        'INVALID_COORDINATES',
        'Cannot export DFFE footprint: coordinates are outside valid WGS84 (EPSG:4326) bounds.'
      );
    }

    // Derive a square parcel footprint centered on the parcel centroid from extentM2 (default 900 m2 -> 30m x 30m)
    const extent =
      input.extentM2 !== null && Number.isFinite(input.extentM2) && input.extentM2 >= 100
        ? input.extentM2
        : 900;
    const halfSideKm = Math.sqrt(extent) / 2 / 1000;
    const centerPt = point(valid);
    const north = destination(centerPt, halfSideKm, 0, { units: 'kilometers' }).geometry.coordinates[1];
    const south = destination(centerPt, halfSideKm, 180, { units: 'kilometers' }).geometry.coordinates[1];
    const east = destination(centerPt, halfSideKm, 90, { units: 'kilometers' }).geometry.coordinates[0];
    const west = destination(centerPt, halfSideKm, -90, { units: 'kilometers' }).geometry.coordinates[0];

    exteriorRing = ensureClosedRing([
      [west, south],
      [east, south],
      [east, north],
      [west, north],
      [west, south],
    ]);
  }

  return polygon([exteriorRing], {
    ERF_NO: input.erfNumber.slice(0, 32),
    PARCEL_ID: input.parcelId.slice(0, 48),
    SUBURB: input.suburb.slice(0, 48),
    CRS: 'EPSG:4326',
    SOURCE: 'CapeWise NEMA Pre-Screener',
  });
}

export function buildDffeGeoJson(input: DffeFootprintExportInput): {
  content: string;
  featureCollection: FeatureCollection<Polygon>;
  filename: string;
} {
  const poly = buildNormalizedDffePolygon(input);
  const fc: FeatureCollection<Polygon> = {
    type: 'FeatureCollection',
    features: [poly],
  };
  const safeErf = input.erfNumber.replace(/[^a-zA-Z0-9_-]/g, '_') || 'footprint';
  return {
    content: JSON.stringify(fc, null, 2),
    featureCollection: fc,
    filename: `dffe-footprint-erf-${safeErf}.geojson`,
  };
}

export function buildDffeKml(input: DffeFootprintExportInput): {
  content: string;
  filename: string;
} {
  const { featureCollection } = buildDffeGeoJson(input);
  const kml = convertGeoJsonToKml(featureCollection);
  const safeErf = input.erfNumber.replace(/[^a-zA-Z0-9_-]/g, '_') || 'footprint';
  return {
    content: kml,
    filename: `dffe-footprint-erf-${safeErf}.kml`,
  };
}

/**
 * Encodes a single closed WGS84 Polygon into binary ESRI Shapefile (.shp + .shx) buffers.
 * Per ESRI Shapefile Technical Description, outer polygon rings are wound clockwise
 * (positive shoelace area in standard [x, y] Cartesian coordinates).
 */
function encodeEsriPolygonShapefile(ringInput: [number, number][]): {
  shp: Uint8Array;
  shx: Uint8Array;
} {
  const ring =
    ringSignedArea(ringInput) < 0 ? [...ringInput].reverse() : [...ringInput];

  let xMin = Infinity;
  let yMin = Infinity;
  let xMax = -Infinity;
  let yMax = -Infinity;
  for (const [x, y] of ring) {
    if (x < xMin) xMin = x;
    if (y < yMin) yMin = y;
    if (x > xMax) xMax = x;
    if (y > yMax) yMax = y;
  }

  const numParts = 1;
  const numPoints = ring.length;
  // Polygon record content: shapeType(4) + box(32) + numParts(4) + numPoints(4) + parts(4*1) + points(16*N)
  const recordContentBytes = 4 + 32 + 4 + 4 + numParts * 4 + numPoints * 16;
  const shpTotalBytes = 100 + 8 + recordContentBytes;
  const shp = new Uint8Array(shpTotalBytes);
  const shpView = new DataView(shp.buffer);

  // Main file header (100 bytes)
  shpView.setInt32(0, 9994, false); // File code (big-endian)
  shpView.setInt32(24, shpTotalBytes / 2, false); // File length in 16-bit words (big-endian)
  shpView.setInt32(28, 1000, true); // Version (little-endian)
  shpView.setInt32(32, 5, true); // Shape Type 5 = Polygon
  shpView.setFloat64(36, xMin, true);
  shpView.setFloat64(44, yMin, true);
  shpView.setFloat64(52, xMax, true);
  shpView.setFloat64(60, yMax, true);

  // Record 1 header (8 bytes, big-endian)
  shpView.setInt32(100, 1, false); // Record number (1-based)
  shpView.setInt32(104, recordContentBytes / 2, false); // Content length in 16-bit words

  // Record 1 content (little-endian)
  let offset = 108;
  shpView.setInt32(offset, 5, true); // Shape Type 5 = Polygon
  offset += 4;
  shpView.setFloat64(offset, xMin, true);
  shpView.setFloat64(offset + 8, yMin, true);
  shpView.setFloat64(offset + 16, xMax, true);
  shpView.setFloat64(offset + 24, yMax, true);
  offset += 32;
  shpView.setInt32(offset, numParts, true);
  offset += 4;
  shpView.setInt32(offset, numPoints, true);
  offset += 4;
  shpView.setInt32(offset, 0, true); // Part 0 starts at vertex index 0
  offset += 4;

  for (const [x, y] of ring) {
    shpView.setFloat64(offset, x, true);
    shpView.setFloat64(offset + 8, y, true);
    offset += 16;
  }

  // .shx index file (100-byte header + 8-byte single record)
  const shxTotalBytes = 108;
  const shx = new Uint8Array(shxTotalBytes);
  shx.set(shp.subarray(0, 100), 0);
  const shxView = new DataView(shx.buffer);
  shxView.setInt32(24, shxTotalBytes / 2, false);
  shxView.setInt32(100, 50, false); // Offset of record 1 in .shp (100 bytes = 50 words)
  shxView.setInt32(104, recordContentBytes / 2, false);

  return { shp, shx };
}

/**
 * Encodes a minimal dBASE III (.dbf) attribute table with 1 record for the footprint polygon.
 */
function encodeDbfSingleRecord(fields: Array<{ name: string; value: string; length: number }>): Uint8Array {
  const numFields = fields.length;
  const headerLength = 32 + numFields * 32 + 1;
  const recordLength = 1 + fields.reduce((acc, f) => acc + f.length, 0);
  const totalBytes = headerLength + recordLength + 1;
  const dbf = new Uint8Array(totalBytes);
  const view = new DataView(dbf.buffer);

  const now = new Date();
  dbf[0] = 0x03; // dBASE III
  dbf[1] = Math.max(0, now.getUTCFullYear() - 1900) & 0xff;
  dbf[2] = now.getUTCMonth() + 1;
  dbf[3] = now.getUTCDate();
  view.setUint32(4, 1, true); // 1 record
  view.setUint16(8, headerLength, true);
  view.setUint16(10, recordLength, true);

  let offset = 32;
  for (const f of fields) {
    const cleanName = f.name.slice(0, 10).toUpperCase();
    for (let i = 0; i < cleanName.length; i += 1) {
      dbf[offset + i] = cleanName.charCodeAt(i) & 0x7f;
    }
    dbf[offset + 11] = 0x43; // 'C' character field
    dbf[offset + 16] = f.length;
    offset += 32;
  }
  dbf[offset] = 0x0d; // Header terminator
  offset += 1;

  // Record 1 (0x20 = active / not deleted)
  dbf[offset] = 0x20;
  offset += 1;
  for (const f of fields) {
    const padded = f.value.slice(0, f.length).padEnd(f.length, ' ');
    for (let i = 0; i < f.length; i += 1) {
      dbf[offset + i] = padded.charCodeAt(i) & 0x7f;
    }
    offset += f.length;
  }
  dbf[offset] = 0x1a; // EOF marker

  return dbf;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Builds a standards-compliant uncompressed (STORE method 0) ZIP archive in pure browser-safe JS.
 */
function buildZipArchive(entries: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const crc = computeCrc32(entry.data);
    const size = entry.data.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lhView = new DataView(localHeader.buffer);
    lhView.setUint32(0, 0x04034b50, true); // Local file header signature
    lhView.setUint16(4, 20, true); // Version needed
    lhView.setUint16(6, 0, true); // Flags
    lhView.setUint16(8, 0, true); // Compression method: 0 (STORE)
    lhView.setUint16(10, 0, true); // Mod time
    lhView.setUint16(12, 0x5421, true); // Mod date
    lhView.setUint32(14, crc, true);
    lhView.setUint32(18, size, true);
    lhView.setUint32(22, size, true);
    lhView.setUint16(26, nameBytes.length, true);
    lhView.setUint16(28, 0, true); // Extra length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, entry.data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const chView = new DataView(centralHeader.buffer);
    chView.setUint32(0, 0x02014b50, true); // Central directory signature
    chView.setUint16(4, 20, true); // Version made by
    chView.setUint16(6, 20, true); // Version needed
    chView.setUint16(8, 0, true); // Flags
    chView.setUint16(10, 0, true); // Compression method: 0 (STORE)
    chView.setUint16(12, 0, true); // Mod time
    chView.setUint16(14, 0x5421, true); // Mod date
    chView.setUint32(16, crc, true);
    chView.setUint32(20, size, true);
    chView.setUint32(24, size, true);
    chView.setUint16(28, nameBytes.length, true);
    chView.setUint16(30, 0, true); // Extra length
    chView.setUint16(32, 0, true); // Comment length
    chView.setUint16(34, 0, true); // Disk number
    chView.setUint16(36, 0, true); // Internal attrs
    chView.setUint32(38, 0, true); // External attrs
    chView.setUint32(42, localOffset, true); // Local header offset
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    localOffset += localHeader.length + entry.data.length;
  }

  const centralDirSize = centralParts.reduce((acc, p) => acc + p.length, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true); // EOCD signature
  eocdView.setUint16(4, 0, true); // Disk number
  eocdView.setUint16(6, 0, true); // Start disk
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, centralDirSize, true);
  eocdView.setUint32(16, localOffset, true);
  eocdView.setUint16(20, 0, true); // Comment length

  const totalSize = localOffset + centralDirSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of localParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  out.set(eocd, cursor);
  return out;
}

/**
 * Exports a zipped WGS84 ESRI Shapefile (.shp, .shx, .dbf, .prj) ready for
 * upload to the national DFFE Screening Tool.
 */
export function buildDffeShapefileZip(input: DffeFootprintExportInput): {
  bytes: Uint8Array;
  filename: string;
  entries: string[];
} {
  const poly = buildNormalizedDffePolygon(input);
  const ring = poly.geometry.coordinates[0] as [number, number][];
  const safeErf = input.erfNumber.replace(/[^a-zA-Z0-9_-]/g, '_') || 'footprint';
  const baseName = `dffe_erf_${safeErf}`.slice(0, 40);

  const { shp, shx } = encodeEsriPolygonShapefile(ring);
  const dbf = encodeDbfSingleRecord([
    { name: 'ERF_NO', value: input.erfNumber, length: 24 },
    { name: 'PARCEL_ID', value: input.parcelId, length: 32 },
    { name: 'SUBURB', value: input.suburb, length: 32 },
    { name: 'CRS', value: 'EPSG:4326', length: 12 },
  ]);
  const prj = new TextEncoder().encode(WGS84_PRJ_WKT);

  const files = [
    { name: `${baseName}.shp`, data: shp },
    { name: `${baseName}.shx`, data: shx },
    { name: `${baseName}.dbf`, data: dbf },
    { name: `${baseName}.prj`, data: prj },
  ];

  return {
    bytes: buildZipArchive(files),
    filename: `dffe-footprint-erf-${safeErf}-wgs84-shp.zip`,
    entries: files.map((f) => f.name),
  };
}
