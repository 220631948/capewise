/**
 * ============================================================
 * FILE: src/utils/gisImportNormalizer.ts
 * PURPOSE:
 *   Lazy-loaded client-side GIS file normalizer supporting GeoJSON
 *   (.geojson, .json), KML (.kml), KMZ (.kmz), and zipped Shapefile
 *   (.zip containing .shp, .dbf, and optional .prj/.cpg) archives.
 *   Normalizes spatial datasets into validated EPSG:4326 WGS84
 *   GeoJSON FeatureCollections for map overlays and flattened tabular
 *   rows with representative point-on-feature coordinates for the
 *   bulk parcel enrichment pipeline.
 *
 * RESPONSIBILITIES:
 *   - Decompress ZIP-based GIS archives (.kmz, .zip) in the browser
 *     using native Web Streams DecompressionStream('deflate-raw').
 *   - Parse GeoJSON, KML, KMZ, and binary ESRI Shapefile (.shp + .dbf).
 *   - Detect Shapefile .prj coordinate reference systems and reproject
 *     common South African projections (Hartebeesthoek94 Lo17–Lo33
 *     including Lo19 / EPSG:2048, WGS84 UTM South 33S–36S, and
 *     Web Mercator EPSG:3857) to EPSG:4326, or throw an actionable
 *     error for unsupported projections.
 *   - Enforce WGS84 coordinate bounds, reject Null Island [0,0] and
 *     flipped South African [lat, lng] coordinates, and enforce the
 *     500-feature and 100-column import limits.
 *   - Compute representative WGS84 coordinates via @turf/point-on-feature
 *     when coordinate columns are absent.
 *
 * ARCHITECTURE ROLE:
 *   Dynamically imported (lazy-loaded) by src/pages/app/ImportPage.tsx
 *   and src/hooks/useTenantData.ts so GIS parsing logic never bloats
 *   the initial landing page or map bundle. Shared pure helpers
 *   (format detection, WKT extraction, ring closure, coordinate mapping)
 *   are also imported by src/server/services/gisUploadService.ts.
 *
 * KEY ELEMENTS:
 *   - GisImportError, NormalizedGisOverlayResult, NormalizedGisBulkResult
 *   - detectGisFileFormat, stripGisExtension
 *   - extractWktParam, extractWktPrimaryName, ensureClosedRing, mapGeometryCoordinates
 *   - parseGisBufferToOverlay, normalizeGisFileForBulkImport
 *   - detectPrjCrs, reprojectCoordinateToWgs84
 *
 * DEPENDENCIES:
 *   - @turf/point-on-feature, @turf/centroid, @turf/rewind
 *   - ./coordinateGuards (NULL_ISLAND_EPSILON_EXACT, isNullIsland, isWithinWgs84Bounds)
 *   - ./csvImportUtils (CsvRow, autoDetectColumnMapping)
 *
 * DATA FLOW:
 *   Input: Browser File or ArrayBuffer + filename
 *   Output: Validated WGS84 GeoJSON FeatureCollection and/or normalized CsvRow[]
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Exported extractWktParam, extractWktPrimaryName, ensureClosedRing,
 *     and mapGeometryCoordinates (with WKT matching/trimming options) for reuse by
 *     src/server/services/gisUploadService.ts.
 *   - 2026-12-26: Initial implementation for browser-side GIS normalization
 *     across /app/import and map overlay uploaders.
 *
 * AI AGENT NOTES:
 *   - Always import per-module @turf/* subpackages (never @turf/turf barrel).
 *   - Always enforce [lng, lat] order and reject Null Island [0,0].
 *   - Keep free of Node-only APIs so browser Vite bundles stay clean.
 * ============================================================
 */

import pointOnFeature from '@turf/point-on-feature';
import centroid from '@turf/centroid';
import rewind from '@turf/rewind';
import {
  NULL_ISLAND_EPSILON_EXACT,
  isNullIsland,
  isWithinWgs84Bounds,
} from './coordinateGuards';
import { autoDetectColumnMapping, type CsvRow } from './csvImportUtils';

export type GisFileFormat = 'geojson' | 'kml' | 'kmz' | 'shapefile';

export const GIS_MAX_FEATURES = 500;
export const GIS_MAX_COLUMNS = 100;
const MAX_ZIP_UNCOMPRESSED_BYTES = 25 * 1024 * 1024; // 25 MB zip-bomb guard

export class GisImportError extends Error {
  readonly code:
    | 'UNSUPPORTED_FORMAT'
    | 'CORRUPTED_ARCHIVE'
    | 'EMPTY_DATASET'
    | 'TOO_MANY_FEATURES'
    | 'UNSUPPORTED_CRS'
    | 'INVALID_COORDINATES'
    | 'PARSE_ERROR';

  constructor(
    code: GisImportError['code'],
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'GisImportError';
    this.code = code;
  }
}

export interface DetectedPrjCrs {
  kind: 'wgs84' | 'hartebeesthoek94-lo' | 'utm-south' | 'web-mercator' | 'unsupported';
  label: string;
  centralMeridian?: number;
  southOrientated?: boolean;
  scaleFactor?: number;
  falseEasting?: number;
  falseNorthing?: number;
}

export interface NormalizedGisOverlayResult {
  format: GisFileFormat;
  featureCollection: GeoJSON.FeatureCollection;
  featureCount: number;
  sourceCrs: string;
  reprojectedFrom: string | null;
}

export interface NormalizedGisBulkResult extends NormalizedGisOverlayResult {
  headers: string[];
  rows: CsvRow[];
}

export function getFileExtension(fileName: string): string {
  const clean = fileName.trim().toLowerCase();
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot) : '';
}

export function detectGisFileFormat(fileName: string): GisFileFormat | null {
  const ext = getFileExtension(fileName);
  if (ext === '.geojson' || ext === '.json') return 'geojson';
  if (ext === '.kml') return 'kml';
  if (ext === '.kmz') return 'kmz';
  if (ext === '.zip') return 'shapefile';
  return null;
}

export function stripGisExtension(fileName: string): string {
  return fileName.replace(/\.(geojson|json|kml|kmz|zip|csv)$/i, '');
}

// ============================================================================
// Pure-TS ZIP reader using Web Streams DecompressionStream('deflate-raw')
// ============================================================================

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new GisImportError(
      'CORRUPTED_ARCHIVE',
      'This browser does not support compressed ZIP/KMZ decompression. Please export as uncompressed GeoJSON or KML.',
    );
  }
  try {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(compressed);
        controller.close();
      },
    }).pipeThrough(new DecompressionStream('deflate-raw'));

    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > MAX_ZIP_UNCOMPRESSED_BYTES) {
          throw new GisImportError(
            'CORRUPTED_ARCHIVE',
            'Archive exceeds the 25 MB uncompressed safety limit. Split the dataset into smaller batches and retry.',
          );
        }
        chunks.push(value);
      }
    }

    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  } catch (err) {
    if (err instanceof GisImportError) throw err;
    throw new GisImportError(
      'CORRUPTED_ARCHIVE',
      'Corrupted or unreadable ZIP/KMZ archive. Re-create the archive and try again.',
      { cause: err },
    );
  }
}

export async function extractZipEntries(buffer: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  if (bytes.byteLength < 22) {
    throw new GisImportError(
      'CORRUPTED_ARCHIVE',
      'Corrupted archive: file is too small to be a valid ZIP or KMZ archive.',
    );
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  const minEocdOffset = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minEocdOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset < 0) {
    throw new GisImportError(
      'CORRUPTED_ARCHIVE',
      'Corrupted or invalid ZIP/KMZ archive (missing central directory). Verify the archive and try again.',
    );
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (cdOffset + cdSize > bytes.byteLength) {
    throw new GisImportError(
      'CORRUPTED_ARCHIVE',
      'Corrupted ZIP/KMZ archive: directory bounds exceed file size.',
    );
  }

  const decoder = new TextDecoder('utf-8');
  const entries = new Map<string, Uint8Array>();
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > bytes.byteLength || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new GisImportError(
        'CORRUPTED_ARCHIVE',
        'Corrupted ZIP/KMZ archive: invalid central directory entry.',
      );
    }

    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const fileNameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const fileName = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + fileNameLen));
    cursor += 46 + fileNameLen + extraLen + commentLen;

    // Skip directories and macOS resource forks
    if (fileName.endsWith('/') || fileName.startsWith('__MACOSX/')) continue;

    if (localHeaderOffset + 30 > bytes.byteLength || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new GisImportError(
        'CORRUPTED_ARCHIVE',
        `Corrupted ZIP/KMZ archive: invalid local header for "${fileName}".`,
      );
    }

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > bytes.byteLength) {
      throw new GisImportError(
        'CORRUPTED_ARCHIVE',
        `Corrupted ZIP/KMZ archive: truncated data for "${fileName}".`,
      );
    }

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new GisImportError(
        'CORRUPTED_ARCHIVE',
        'Archive exceeds the 25 MB uncompressed safety limit. Split the dataset into smaller batches and retry.',
      );
    }

    const slice = bytes.subarray(dataStart, dataEnd);
    let content: Uint8Array;
    if (compressionMethod === 0) {
      content = new Uint8Array(slice);
    } else if (compressionMethod === 8) {
      content = await inflateRaw(slice);
    } else {
      throw new GisImportError(
        'CORRUPTED_ARCHIVE',
        `Unsupported ZIP compression method (${compressionMethod}) for "${fileName}". Re-zip using standard DEFLATE compression.`,
      );
    }

    entries.set(fileName, content);
  }

  return entries;
}

// ============================================================================
// Coordinate Reference System (.prj) detection & South African reprojection
// ============================================================================

const WGS84_A = 6378137.0;
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F;
const WGS84_EP2 = WGS84_E2 / (1 - WGS84_E2);

export interface ExtractWktParamOptions {
  doubleQuoteOnly?: boolean;
}

export interface ExtractWktPrimaryNameOptions {
  doubleQuoteOnly?: boolean;
  trim?: boolean;
}

export function extractWktParam(
  wkt: string,
  paramName: string,
  options?: ExtractWktParamOptions,
): number | null {
  const escaped = paramName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const quotePattern = options?.doubleQuoteOnly ? '"' : '["\']';
  const re = new RegExp(
    `PARAMETER\\s*\\[\\s*${quotePattern}${escaped}${quotePattern}\\s*,\\s*([+-]?\\d+(?:\\.\\d+)?)`,
    'i',
  );
  const match = wkt.match(re);
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) ? val : null;
}

export function extractWktPrimaryName(
  wkt: string,
  options?: ExtractWktPrimaryNameOptions,
): string {
  const projRe = options?.doubleQuoteOnly
    ? /PROJCS\s*\[\s*"([^"]+)"/i
    : /PROJCS\s*\[\s*["']([^"']+)["']/i;
  const gcsRe = options?.doubleQuoteOnly
    ? /GEOGCS\s*\[\s*"([^"]+)"/i
    : /GEOGCS\s*\[\s*["']([^"']+)["']/i;
  const rawName = wkt.match(projRe)?.[1] ?? wkt.match(gcsRe)?.[1];
  if (rawName === undefined) return 'Unknown CRS';
  if (options?.trim) {
    return rawName.trim() || 'Unknown CRS';
  }
  return rawName;
}

/**
 * Inspect an ESRI WKT `.prj` definition and classify whether it is WGS84,
 * a supported South African / Web Mercator projection that can be reprojected
 * accurately in the browser, or an unsupported CRS.
 */
export function detectPrjCrs(prjText: string | null | undefined): DetectedPrjCrs {
  if (!prjText || !prjText.trim()) {
    return { kind: 'wgs84', label: 'WGS84 (EPSG:4326)' };
  }

  const wkt = prjText.trim();
  const upper = wkt.toUpperCase();
  const primaryName = extractWktPrimaryName(wkt);
  const isProjected = /\bPROJCS\s*\[/i.test(wkt);

  // Geographic CRS (unprojected)
  if (!isProjected) {
    if (
      upper.includes('WGS_1984') ||
      upper.includes('WGS 84') ||
      upper.includes('WGS84') ||
      upper.includes('4326')
    ) {
      return { kind: 'wgs84', label: 'WGS84 (EPSG:4326)' };
    }
    if (upper.includes('HARTEBEESTHOEK') || upper.includes('4148')) {
      return { kind: 'wgs84', label: 'Hartebeesthoek94 Geographic (EPSG:4148 / WGS84-compatible)' };
    }
    return { kind: 'unsupported', label: primaryName };
  }

  // Web Mercator (EPSG:3857 / 900913)
  if (
    upper.includes('3857') ||
    upper.includes('900913') ||
    upper.includes('WEB_MERCATOR') ||
    upper.includes('PSEUDO_MERCATOR') ||
    upper.includes('MERCATOR_AUXILIARY_SPHERE')
  ) {
    return { kind: 'web-mercator', label: 'Web Mercator (EPSG:3857)' };
  }

  // Hartebeesthoek94 Lo17..Lo33 (EPSG:2046..2055, Cape Town = Lo19 / EPSG:2048)
  const isHartebeesthoek =
    upper.includes('HARTEBEESTHOEK') ||
    /LO\s*[_-]?\s*(15|17|19|21|23|25|27|29|31|33)\b/.test(upper) ||
    /\b204[6-9]\b|\b205[0-5]\b/.test(upper);

  if (isHartebeesthoek && upper.includes('TRANSVERSE_MERCATOR')) {
    let centralMeridian = extractWktParam(wkt, 'central_meridian');
    if (centralMeridian === null) {
      const loMatch = upper.match(/LO\s*[_-]?\s*(15|17|19|21|23|25|27|29|31|33)\b/);
      if (loMatch) centralMeridian = Number(loMatch[1]);
    }
    if (centralMeridian !== null && centralMeridian >= 15 && centralMeridian <= 33) {
      const southOrientated =
        upper.includes('SOUTH_ORIENTATED') ||
        upper.includes('SOUTH_ORIENTED') ||
        /AXIS\s*\[\s*["']WEST["']/i.test(wkt) ||
        /AXIS\s*\[\s*["']Y["']\s*,\s*WEST/i.test(wkt);
      const scaleFactor = extractWktParam(wkt, 'scale_factor') ?? 1.0;
      const falseEasting = extractWktParam(wkt, 'false_easting') ?? 0;
      const falseNorthing = extractWktParam(wkt, 'false_northing') ?? 0;

      return {
        kind: 'hartebeesthoek94-lo',
        label: `Hartebeesthoek94 Lo${centralMeridian}${southOrientated ? ' (South-Orientated)' : ''}`,
        centralMeridian,
        southOrientated,
        scaleFactor,
        falseEasting,
        falseNorthing,
      };
    }
  }

  // WGS84 UTM South zones covering South Africa (33S–36S; Cape Town = 34S / EPSG:32734)
  const utmMatch = upper.match(/UTM[\s_]*ZONE[\s_]*(3[3-6])S/);
  if (
    utmMatch &&
    (upper.includes('WGS_1984') || upper.includes('WGS 84') || upper.includes('WGS84'))
  ) {
    const zone = Number(utmMatch[1]);
    const centralMeridian = extractWktParam(wkt, 'central_meridian') ?? (zone - 1) * 6 - 180 + 3;
    return {
      kind: 'utm-south',
      label: `WGS84 UTM Zone ${zone}S (EPSG:327${zone})`,
      centralMeridian,
      southOrientated: false,
      scaleFactor: extractWktParam(wkt, 'scale_factor') ?? 0.9996,
      falseEasting: extractWktParam(wkt, 'false_easting') ?? 500000,
      falseNorthing: extractWktParam(wkt, 'false_northing') ?? 10000000,
    };
  }

  return { kind: 'unsupported', label: primaryName };
}

/**
 * Exact inverse Transverse Mercator projection on the WGS84 ellipsoid
 * (Snyder / PROJ series, sub-millimeter accuracy across South African Lo & UTM zones).
 */
function inverseTransverseMercatorWgs84(
  easting: number,
  northing: number,
  centralMeridianDeg: number,
  scaleFactor: number,
  falseEasting: number,
  falseNorthing: number,
): [number, number] {
  const x = easting - falseEasting;
  const y = northing - falseNorthing;

  const e2 = WGS84_E2;
  const e4 = e2 * e2;
  const e6 = e4 * e2;
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));

  const M = y / scaleFactor;
  const mu = M / (WGS84_A * (1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256));

  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32) * Math.sin(2 * mu) +
    ((21 * e1 * e1) / 16 - (55 * Math.pow(e1, 4)) / 32) * Math.sin(4 * mu) +
    ((151 * Math.pow(e1, 3)) / 96) * Math.sin(6 * mu) +
    ((1097 * Math.pow(e1, 4)) / 512) * Math.sin(8 * mu);

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const tanPhi1 = Math.tan(phi1);

  const N1 = WGS84_A / Math.sqrt(1 - e2 * sinPhi1 * sinPhi1);
  const T1 = tanPhi1 * tanPhi1;
  const C1 = WGS84_EP2 * cosPhi1 * cosPhi1;
  const R1 = (WGS84_A * (1 - e2)) / Math.pow(1 - e2 * sinPhi1 * sinPhi1, 1.5);
  const D = x / (N1 * scaleFactor);

  const D2 = D * D;
  const D3 = D2 * D;
  const D4 = D2 * D2;
  const D5 = D4 * D;
  const D6 = D4 * D2;

  const latRad =
    phi1 -
    ((N1 * tanPhi1) / R1) *
      (D2 / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * WGS84_EP2) * D4) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * WGS84_EP2 - 3 * C1 * C1) * D6) / 720);

  const lonRad =
    (centralMeridianDeg * Math.PI) / 180 +
    (D -
      ((1 + 2 * T1 + C1) * D3) / 6 +
      ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * WGS84_EP2 + 24 * T1 * T1) * D5) / 120) /
      cosPhi1;

  return [(lonRad * 180) / Math.PI, (latRad * 180) / Math.PI];
}

export function reprojectCoordinateToWgs84(
  coord: [number, number],
  crs: DetectedPrjCrs,
): [number, number] {
  const [x, y] = coord;
  if (crs.kind === 'wgs84') return [x, y];

  if (crs.kind === 'web-mercator') {
    const lng = (x / WGS84_A) * (180 / Math.PI);
    const lat = (2 * Math.atan(Math.exp(y / WGS84_A)) - Math.PI / 2) * (180 / Math.PI);
    return [lng, lat];
  }

  if (crs.kind === 'hartebeesthoek94-lo') {
    const cm = crs.centralMeridian ?? 19;
    const fe = crs.falseEasting ?? 0;
    const fn = crs.falseNorthing ?? 0;
    const sf = crs.scaleFactor ?? 1.0;
    // South-orientated Lo (EPSG:2048) has +X Westing and +Y Southing.
    // Negating both axes converts to standard Easting/Northing Transverse Mercator.
    const easting = crs.southOrientated ? -x : x;
    const northing = crs.southOrientated ? -y : y;
    return inverseTransverseMercatorWgs84(easting, northing, cm, sf, fe, fn);
  }

  if (crs.kind === 'utm-south') {
    return inverseTransverseMercatorWgs84(
      x,
      y,
      crs.centralMeridian ?? 21,
      crs.scaleFactor ?? 0.9996,
      crs.falseEasting ?? 500000,
      crs.falseNorthing ?? 10000000,
    );
  }

  throw new GisImportError(
    'UNSUPPORTED_CRS',
    `Unsupported projection "${crs.label}". Export the Shapefile in WGS84 (EPSG:4326) or Hartebeesthoek94 Lo19 (EPSG:2048) from QGIS or ArcGIS and retry.`,
  );
}

export function mapGeometryCoordinates(
  geom: GeoJSON.Geometry,
  fn: (coord: [number, number]) => [number, number],
): GeoJSON.Geometry {
  const transformPos = (pos: number[]): number[] => {
    const [lng, lat] = fn([pos[0], pos[1]]);
    return [lng, lat];
  };

  switch (geom.type) {
    case 'Point':
      return { type: 'Point', coordinates: transformPos(geom.coordinates) };
    case 'MultiPoint':
      return { type: 'MultiPoint', coordinates: geom.coordinates.map(transformPos) };
    case 'LineString':
      return { type: 'LineString', coordinates: geom.coordinates.map(transformPos) };
    case 'MultiLineString':
      return {
        type: 'MultiLineString',
        coordinates: geom.coordinates.map((line) => line.map(transformPos)),
      };
    case 'Polygon':
      return {
        type: 'Polygon',
        coordinates: geom.coordinates.map((ring) => ring.map(transformPos)),
      };
    case 'MultiPolygon':
      return {
        type: 'MultiPolygon',
        coordinates: geom.coordinates.map((poly) => poly.map((ring) => ring.map(transformPos))),
      };
    case 'GeometryCollection':
      return {
        type: 'GeometryCollection',
        geometries: geom.geometries.map((child) => mapGeometryCoordinates(child, fn)),
      };
    default:
      return geom;
  }
}

// ============================================================================
// Coordinate & Topology Validation
// ============================================================================

function validateGeometryWgs84(geom: GeoJSON.Geometry, featureLabel: string, hasPrj: boolean): void {
  const visit = (coord: number[]) => {
    if (!Array.isArray(coord) || coord.length < 2) {
      throw new GisImportError(
        'INVALID_COORDINATES',
        `Malformed coordinate tuple in ${featureLabel}. Expected [longitude, latitude] in WGS84.`,
      );
    }
    const [lng, lat] = coord;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      throw new GisImportError(
        'INVALID_COORDINATES',
        `Non-finite coordinates in ${featureLabel}. Check the source file for empty or corrupted vertices.`,
      );
    }
    if (isNullIsland(lng, lat, NULL_ISLAND_EPSILON_EXACT)) {
      throw new GisImportError(
        'INVALID_COORDINATES',
        `Null Island [0, 0] coordinate rejected in ${featureLabel}. Remove placeholder [0, 0] geometries before importing.`,
      );
    }
    if (!isWithinWgs84Bounds(lng, lat)) {
      const prjHint = hasPrj
        ? 'Ensure coordinates are valid WGS84 [longitude, latitude] degrees.'
        : 'Coordinates exceed WGS84 degree bounds and no .prj projection file was found. Re-export the dataset in WGS84 (EPSG:4326) and retry.';
      throw new GisImportError(
        'INVALID_COORDINATES',
        `Out-of-range coordinates [${lng}, ${lat}] in ${featureLabel}. ${prjHint}`,
      );
    }
    if (lat > 16 && lat < 33 && lng > -35 && lng < -22) {
      throw new GisImportError(
        'INVALID_COORDINATES',
        `Coordinates [${lng}, ${lat}] in ${featureLabel} appear to be flipped [latitude, longitude] for South Africa. Expected WGS84 [longitude, latitude] order.`,
      );
    }
  };

  const walk = (g: GeoJSON.Geometry): void => {
    if (g.type === 'GeometryCollection') {
      g.geometries.forEach(walk);
      return;
    }
    const walkArr = (c: unknown): void => {
      if (Array.isArray(c) && typeof c[0] === 'number') {
        visit(c as number[]);
      } else if (Array.isArray(c)) {
        c.forEach(walkArr);
      }
    };
    walkArr((g as { coordinates?: unknown }).coordinates);
  };

  walk(geom);
}

// ============================================================================
// GeoJSON Parser
// ============================================================================

function parseGeoJsonText(text: string): GeoJSON.FeatureCollection {
  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) {
    throw new GisImportError('EMPTY_DATASET', 'The GeoJSON file is empty.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(clean);
  } catch (err) {
    throw new GisImportError(
      'PARSE_ERROR',
      'Invalid JSON syntax in GeoJSON file. Verify the file is valid RFC 7946 GeoJSON.',
      { cause: err },
    );
  }

  if (!parsed || typeof parsed !== 'object' || !('type' in parsed)) {
    throw new GisImportError(
      'PARSE_ERROR',
      'Invalid GeoJSON: missing top-level "type" property (expected FeatureCollection, Feature, or Geometry).',
    );
  }

  const typed = parsed as { type: string; features?: unknown[]; geometry?: GeoJSON.Geometry; properties?: Record<string, unknown>; id?: string | number };

  if (typed.type === 'FeatureCollection') {
    if (!Array.isArray(typed.features) || typed.features.length === 0) {
      throw new GisImportError('EMPTY_DATASET', 'GeoJSON FeatureCollection contains no features.');
    }
    const features: GeoJSON.Feature[] = typed.features
      .filter((f): f is GeoJSON.Feature => Boolean(f && typeof f === 'object' && (f as { type?: string }).type === 'Feature' && (f as { geometry?: unknown }).geometry))
      .map((f) => ({
        type: 'Feature',
        ...(f.id !== undefined ? { id: f.id } : {}),
        properties: f.properties && typeof f.properties === 'object' ? { ...f.properties } : {},
        geometry: f.geometry,
      }));
    if (features.length === 0) {
      throw new GisImportError('EMPTY_DATASET', 'GeoJSON FeatureCollection has no features with valid geometry.');
    }
    return { type: 'FeatureCollection', features };
  }

  if (typed.type === 'Feature' && typed.geometry) {
    return {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          ...(typed.id !== undefined ? { id: typed.id } : {}),
          properties: typed.properties && typeof typed.properties === 'object' ? { ...typed.properties } : {},
          geometry: typed.geometry,
        },
      ],
    };
  }

  const geomTypes = new Set([
    'Point',
    'MultiPoint',
    'LineString',
    'MultiLineString',
    'Polygon',
    'MultiPolygon',
    'GeometryCollection',
  ]);
  if (geomTypes.has(typed.type)) {
    return {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: parsed as GeoJSON.Geometry,
        },
      ],
    };
  }

  throw new GisImportError(
    'PARSE_ERROR',
    `Unsupported GeoJSON type "${typed.type}". Expected FeatureCollection, Feature, or Geometry.`,
  );
}

// ============================================================================
// KML Parser (DOMParser in browser + lightweight pure-TS XML fallback in Node)
// ============================================================================

interface SimpleXmlNode {
  tag: string;
  attrs: Record<string, string>;
  text: string;
  children: SimpleXmlNode[];
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function stripNamespace(tagName: string): string {
  const idx = tagName.indexOf(':');
  return idx >= 0 ? tagName.slice(idx + 1) : tagName;
}

function domElementToSimpleNode(el: Element): SimpleXmlNode {
  const attrs: Record<string, string> = {};
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i];
    attrs[attr.name] = attr.value;
  }
  const children: SimpleXmlNode[] = [];
  let text = '';
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i];
    if (child.nodeType === 1) {
      children.push(domElementToSimpleNode(child as Element));
    } else if (child.nodeType === 3 || child.nodeType === 4) {
      text += child.nodeValue ?? '';
    }
  }
  return {
    tag: stripNamespace(el.tagName),
    attrs,
    text: text.trim(),
    children,
  };
}

function parseXmlFallback(xml: string): SimpleXmlNode {
  const cleaned = xml.replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    throw new GisImportError('PARSE_ERROR', 'Malformed KML XML: unclosed tags or empty document.');
  }

  const root: SimpleXmlNode = { tag: '__root__', attrs: {}, text: '', children: [] };
  const stack: SimpleXmlNode[] = [root];

  let pos = 0;
  const len = cleaned.length;

  while (pos < len) {
    if (cleaned.charCodeAt(pos) === 60 /* '<' */) {
      if (cleaned.startsWith('<![CDATA[', pos)) {
        const end = cleaned.indexOf(']]>', pos + 9);
        if (end < 0) {
          throw new GisImportError('PARSE_ERROR', 'Malformed KML XML: unclosed CDATA section.');
        }
        stack[stack.length - 1].text += cleaned.slice(pos + 9, end);
        pos = end + 3;
        continue;
      }
      if (cleaned.startsWith('<!--', pos)) {
        const end = cleaned.indexOf('-->', pos + 4);
        if (end < 0) {
          throw new GisImportError('PARSE_ERROR', 'Malformed KML XML: unclosed XML comment.');
        }
        pos = end + 3;
        continue;
      }
      if (cleaned.startsWith('<?', pos)) {
        const end = cleaned.indexOf('?>', pos + 2);
        if (end < 0) {
          throw new GisImportError('PARSE_ERROR', 'Malformed KML XML: unclosed processing instruction.');
        }
        pos = end + 2;
        continue;
      }

      // Find closing '>' while respecting quoted attribute values
      let end = pos + 1;
      let quote: number | null = null;
      while (end < len) {
        const ch = cleaned.charCodeAt(end);
        if (quote !== null) {
          if (ch === quote) quote = null;
        } else if (ch === 34 /* '"' */ || ch === 39 /* "'" */) {
          quote = ch;
        } else if (ch === 62 /* '>' */) {
          break;
        }
        end++;
      }
      if (end >= len) {
        throw new GisImportError('PARSE_ERROR', 'Malformed KML XML: unclosed tag.');
      }

      const token = cleaned.slice(pos, end + 1);
      pos = end + 1;

      if (token.startsWith('</')) {
        const closeTag = stripNamespace(token.slice(2, -1).trim());
        if (stack.length <= 1 || stack[stack.length - 1].tag !== closeTag) {
          throw new GisImportError('PARSE_ERROR', `Malformed KML XML: unexpected closing tag </${closeTag}>.`);
        }
        const finished = stack.pop()!;
        finished.text = finished.text.trim();
        continue;
      }

      const selfClosing = token.endsWith('/>');
      const inner = token.slice(1, selfClosing ? -2 : -1).trim();
      const spaceIdx = inner.search(/\s/);
      const rawTag = spaceIdx >= 0 ? inner.slice(0, spaceIdx) : inner;
      const attrPart = spaceIdx >= 0 ? inner.slice(spaceIdx + 1) : '';
      const attrs: Record<string, string> = {};
      const attrRe = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let am: RegExpExecArray | null;
      while ((am = attrRe.exec(attrPart)) !== null) {
        attrs[am[1]] = decodeXmlEntities(am[2] ?? am[3] ?? '');
      }
      const node: SimpleXmlNode = {
        tag: stripNamespace(rawTag),
        attrs,
        text: '',
        children: [],
      };
      stack[stack.length - 1].children.push(node);
      if (!selfClosing) {
        stack.push(node);
      }
      continue;
    }

    const nextLt = cleaned.indexOf('<', pos);
    const end = nextLt >= 0 ? nextLt : len;
    stack[stack.length - 1].text += decodeXmlEntities(cleaned.slice(pos, end));
    pos = end;
  }

  if (stack.length !== 1 || root.children.length === 0) {
    throw new GisImportError('PARSE_ERROR', 'Malformed KML XML: unclosed tags or empty document.');
  }
  return root.children[0];
}

function parseXmlToTree(xmlText: string): SimpleXmlNode {
  const trimmed = xmlText.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    throw new GisImportError('EMPTY_DATASET', 'The KML file is empty.');
  }

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(trimmed, 'application/xml');
    const parserErr = doc.getElementsByTagName('parsererror')[0];
    if (parserErr || !doc.documentElement) {
      throw new GisImportError(
        'PARSE_ERROR',
        'Invalid KML XML syntax. Verify the file was exported cleanly from Google Earth or QGIS.',
      );
    }
    return domElementToSimpleNode(doc.documentElement);
  }

  return parseXmlFallback(trimmed);
}

function findDirectChild(node: SimpleXmlNode, tag: string): SimpleXmlNode | undefined {
  return node.children.find((c) => c.tag === tag);
}

function collectDescendants(node: SimpleXmlNode, tag: string, out: SimpleXmlNode[] = []): SimpleXmlNode[] {
  if (node.tag === tag) out.push(node);
  for (const child of node.children) {
    collectDescendants(child, tag, out);
  }
  return out;
}

function parseKmlCoordinates(coordText: string): [number, number][] {
  const tokens = coordText.trim().split(/\s+/).filter(Boolean);
  const coords: [number, number][] = [];
  for (const token of tokens) {
    const parts = token.split(',');
    if (parts.length < 2) continue;
    const lng = Number(parts[0]);
    const lat = Number(parts[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      throw new GisImportError(
        'INVALID_COORDINATES',
        `Invalid KML coordinate tuple "${token}". Expected "longitude,latitude".`,
      );
    }
    coords.push([lng, lat]);
  }
  return coords;
}

export function ensureClosedRing(ring: [number, number][]): [number, number][];
export function ensureClosedRing(ring: number[][]): number[][];
export function ensureClosedRing(ring: number[][]): number[][] {
  if (ring.length < 3) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    return [...ring, [first[0], first[1]]];
  }
  return ring;
}

function parseKmlGeometry(node: SimpleXmlNode): GeoJSON.Geometry | null {
  if (node.tag === 'Point') {
    const coordsNode = findDirectChild(node, 'coordinates');
    const pts = coordsNode ? parseKmlCoordinates(coordsNode.text) : [];
    return pts.length > 0 ? { type: 'Point', coordinates: pts[0] } : null;
  }

  if (node.tag === 'LineString') {
    const coordsNode = findDirectChild(node, 'coordinates');
    const pts = coordsNode ? parseKmlCoordinates(coordsNode.text) : [];
    return pts.length >= 2 ? { type: 'LineString', coordinates: pts } : null;
  }

  if (node.tag === 'Polygon') {
    const rings: [number, number][][] = [];
    const outer = findDirectChild(node, 'outerBoundaryIs');
    const outerRing = outer ? collectDescendants(outer, 'coordinates')[0] : undefined;
    if (outerRing) {
      const closed = ensureClosedRing(parseKmlCoordinates(outerRing.text));
      if (closed.length >= 4) rings.push(closed);
    }
    for (const child of node.children) {
      if (child.tag === 'innerBoundaryIs') {
        const innerCoords = collectDescendants(child, 'coordinates')[0];
        if (innerCoords) {
          const closed = ensureClosedRing(parseKmlCoordinates(innerCoords.text));
          if (closed.length >= 4) rings.push(closed);
        }
      }
    }
    if (rings.length === 0) return null;
    const poly: GeoJSON.Polygon = { type: 'Polygon', coordinates: rings };
    return rewind(poly, { reverse: false }) as GeoJSON.Polygon;
  }

  if (node.tag === 'MultiGeometry') {
    const subGeoms: GeoJSON.Geometry[] = [];
    for (const child of node.children) {
      const g = parseKmlGeometry(child);
      if (g) subGeoms.push(g);
    }
    if (subGeoms.length === 0) return null;
    if (subGeoms.length === 1) return subGeoms[0];

    if (subGeoms.every((g) => g.type === 'Point')) {
      return {
        type: 'MultiPoint',
        coordinates: (subGeoms as GeoJSON.Point[]).map((g) => g.coordinates),
      };
    }
    if (subGeoms.every((g) => g.type === 'LineString')) {
      return {
        type: 'MultiLineString',
        coordinates: (subGeoms as GeoJSON.LineString[]).map((g) => g.coordinates),
      };
    }
    if (subGeoms.every((g) => g.type === 'Polygon')) {
      return {
        type: 'MultiPolygon',
        coordinates: (subGeoms as GeoJSON.Polygon[]).map((g) => g.coordinates),
      };
    }
    return { type: 'GeometryCollection', geometries: subGeoms };
  }

  return null;
}

export function parseKmlText(kmlText: string): GeoJSON.FeatureCollection {
  const root = parseXmlToTree(kmlText);
  const placemarks = collectDescendants(root, 'Placemark');
  if (placemarks.length === 0) {
    throw new GisImportError(
      'EMPTY_DATASET',
      'No Placemark features found in the KML file.',
    );
  }

  const features: GeoJSON.Feature[] = [];
  for (const pm of placemarks) {
    const props: Record<string, string | number | boolean | null> = {};

    const nameNode = findDirectChild(pm, 'name');
    if (nameNode && nameNode.text) props.name = nameNode.text;

    const descNode = findDirectChild(pm, 'description');
    if (descNode && descNode.text) props.description = descNode.text;

    const extData = findDirectChild(pm, 'ExtendedData');
    if (extData) {
      for (const dataNode of collectDescendants(extData, 'Data')) {
        const key = dataNode.attrs.name?.trim();
        const valNode = findDirectChild(dataNode, 'value');
        if (key && valNode) props[key] = valNode.text;
      }
      for (const simpleNode of collectDescendants(extData, 'SimpleData')) {
        const key = simpleNode.attrs.name?.trim();
        if (key) props[key] = simpleNode.text;
      }
    }

    let geometry: GeoJSON.Geometry | null = null;
    for (const child of pm.children) {
      if (
        child.tag === 'Point' ||
        child.tag === 'LineString' ||
        child.tag === 'Polygon' ||
        child.tag === 'MultiGeometry'
      ) {
        geometry = parseKmlGeometry(child);
        if (geometry) break;
      }
    }

    if (geometry) {
      features.push({
        type: 'Feature',
        properties: props,
        geometry,
      });
    }
  }

  if (features.length === 0) {
    throw new GisImportError(
      'EMPTY_DATASET',
      'KML file contains Placemarks but none have supported Point, LineString, or Polygon geometries.',
    );
  }

  return { type: 'FeatureCollection', features };
}

// ============================================================================
// Binary ESRI Shapefile (.shp + .dbf) Parser
// ============================================================================

function signedRingArea(ring: [number, number][]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += (ring[i + 1][0] - ring[i][0]) * (ring[i + 1][1] + ring[i][1]);
  }
  return sum; // > 0 => clockwise (outer ring in Shapefile spec); < 0 => counter-clockwise (hole)
}

function parseShpBuffer(shpBytes: Uint8Array): Array<GeoJSON.Geometry | null> {
  if (shpBytes.byteLength < 100) {
    throw new GisImportError('PARSE_ERROR', 'Corrupted Shapefile: .shp header is shorter than 100 bytes.');
  }
  const view = new DataView(shpBytes.buffer, shpBytes.byteOffset, shpBytes.byteLength);
  const fileCode = view.getInt32(0, false);
  if (fileCode !== 9994) {
    throw new GisImportError('PARSE_ERROR', 'Invalid Shapefile: .shp header magic number does not match ESRI specification.');
  }

  const geometries: Array<GeoJSON.Geometry | null> = [];
  let offset = 100;

  while (offset + 8 <= shpBytes.byteLength) {
    // Record header: 4-byte record number (BE), 4-byte content length in 16-bit words (BE)
    const contentLengthWords = view.getInt32(offset + 4, false);
    const contentByteLength = contentLengthWords * 2;
    offset += 8;

    if (contentByteLength <= 0 || offset + contentByteLength > shpBytes.byteLength) {
      break;
    }

    const shapeType = view.getInt32(offset, true);
    const recordEnd = offset + contentByteLength;

    if (shapeType === 0) {
      geometries.push(null);
    } else if (shapeType === 1 || shapeType === 11 || shapeType === 21) {
      // Point / PointZ / PointM
      const x = view.getFloat64(offset + 4, true);
      const y = view.getFloat64(offset + 12, true);
      geometries.push({ type: 'Point', coordinates: [x, y] });
    } else if (shapeType === 8 || shapeType === 18 || shapeType === 28) {
      // MultiPoint / MultiPointZ / MultiPointM
      const numPoints = view.getInt32(offset + 36, true);
      const coords: [number, number][] = [];
      let ptOffset = offset + 40;
      for (let i = 0; i < numPoints && ptOffset + 16 <= recordEnd; i++) {
        coords.push([view.getFloat64(ptOffset, true), view.getFloat64(ptOffset + 8, true)]);
        ptOffset += 16;
      }
      geometries.push(coords.length > 0 ? { type: 'MultiPoint', coordinates: coords } : null);
    } else if (shapeType === 3 || shapeType === 13 || shapeType === 23) {
      // PolyLine / PolyLineZ / PolyLineM
      const numParts = view.getInt32(offset + 36, true);
      const numPoints = view.getInt32(offset + 40, true);
      const parts: number[] = [];
      for (let p = 0; p < numParts; p++) {
        parts.push(view.getInt32(offset + 44 + p * 4, true));
      }
      const pointsStart = offset + 44 + numParts * 4;
      const lines: [number, number][][] = [];
      for (let p = 0; p < numParts; p++) {
        const startIdx = parts[p];
        const endIdx = p + 1 < numParts ? parts[p + 1] : numPoints;
        const line: [number, number][] = [];
        for (let idx = startIdx; idx < endIdx; idx++) {
          const ptOff = pointsStart + idx * 16;
          if (ptOff + 16 > recordEnd) break;
          line.push([view.getFloat64(ptOff, true), view.getFloat64(ptOff + 8, true)]);
        }
        if (line.length >= 2) lines.push(line);
      }
      if (lines.length === 1) {
        geometries.push({ type: 'LineString', coordinates: lines[0] });
      } else if (lines.length > 1) {
        geometries.push({ type: 'MultiLineString', coordinates: lines });
      } else {
        geometries.push(null);
      }
    } else if (shapeType === 5 || shapeType === 15 || shapeType === 25) {
      // Polygon / PolygonZ / PolygonM
      const numParts = view.getInt32(offset + 36, true);
      const numPoints = view.getInt32(offset + 40, true);
      const parts: number[] = [];
      for (let p = 0; p < numParts; p++) {
        parts.push(view.getInt32(offset + 44 + p * 4, true));
      }
      const pointsStart = offset + 44 + numParts * 4;
      const rings: [number, number][][] = [];
      for (let p = 0; p < numParts; p++) {
        const startIdx = parts[p];
        const endIdx = p + 1 < numParts ? parts[p + 1] : numPoints;
        const ring: [number, number][] = [];
        for (let idx = startIdx; idx < endIdx; idx++) {
          const ptOff = pointsStart + idx * 16;
          if (ptOff + 16 > recordEnd) break;
          ring.push([view.getFloat64(ptOff, true), view.getFloat64(ptOff + 8, true)]);
        }
        const closed = ensureClosedRing(ring);
        if (closed.length >= 4) rings.push(closed);
      }

      if (rings.length === 0) {
        geometries.push(null);
      } else {
        const polygons: [number, number][][][] = [];
        for (const ring of rings) {
          const isOuter = signedRingArea(ring) >= 0 || polygons.length === 0;
          if (isOuter) {
            polygons.push([ring]);
          } else {
            polygons[polygons.length - 1].push(ring);
          }
        }
        const rawGeom: GeoJSON.Polygon | GeoJSON.MultiPolygon =
          polygons.length === 1
            ? { type: 'Polygon', coordinates: polygons[0] }
            : { type: 'MultiPolygon', coordinates: polygons };
        geometries.push(rawGeom);
      }
    } else {
      throw new GisImportError(
        'PARSE_ERROR',
        `Unsupported Shapefile geometry type (${shapeType}). Supported types: Point, MultiPoint, PolyLine, and Polygon.`,
      );
    }

    offset = recordEnd;
  }

  return geometries;
}

function parseDbfBuffer(
  dbfBytes: Uint8Array,
  encoding = 'utf-8',
): Array<Record<string, string | number | boolean | null> | null> {
  if (dbfBytes.byteLength < 32) return [];
  const view = new DataView(dbfBytes.buffer, dbfBytes.byteOffset, dbfBytes.byteLength);
  const numRecords = view.getUint32(4, true);
  const headerLength = view.getUint16(8, true);
  const recordLength = view.getUint16(10, true);

  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(encoding);
  } catch {
    decoder = new TextDecoder('utf-8');
  }

  const fields: Array<{ name: string; type: string; length: number }> = [];
  let cursor = 32;
  while (cursor + 32 <= headerLength && dbfBytes[cursor] !== 0x0d) {
    const rawName = decoder.decode(dbfBytes.subarray(cursor, cursor + 11)).replace(/\0.*$/, '').trim();
    const fieldType = String.fromCharCode(dbfBytes[cursor + 11]);
    const fieldLength = dbfBytes[cursor + 16];
    if (rawName && fieldLength > 0) {
      fields.push({ name: rawName, type: fieldType, length: fieldLength });
    }
    cursor += 32;
  }

  const records: Array<Record<string, string | number | boolean | null> | null> = [];
  let recOffset = headerLength;

  for (let i = 0; i < numRecords && recOffset + recordLength <= dbfBytes.byteLength; i++) {
    const deletedFlag = dbfBytes[recOffset];
    if (deletedFlag === 0x1a) {
      break;
    }
    if (deletedFlag === 0x2a) {
      // Preserve positional slot so subsequent DBF records stay aligned with .shp geometries.
      records.push(null);
      recOffset += recordLength;
      continue;
    }

    let fieldCursor = recOffset + 1;
    const row: Record<string, string | number | boolean | null> = {};

    for (const field of fields) {
      const rawVal = decoder
        .decode(dbfBytes.subarray(fieldCursor, fieldCursor + field.length))
        .replace(/\0/g, '')
        .trim();
      fieldCursor += field.length;

      if (!rawVal) {
        row[field.name] = null;
      } else if (field.type === 'N' || field.type === 'F') {
        const num = Number(rawVal);
        row[field.name] = Number.isFinite(num) ? num : rawVal;
      } else if (field.type === 'L') {
        const ch = rawVal.toUpperCase();
        row[field.name] = ch === 'T' || ch === 'Y' ? true : ch === 'F' || ch === 'N' ? false : null;
      } else {
        row[field.name] = rawVal;
      }
    }

    records.push(row);
    recOffset += recordLength;
  }

  return records;
}

async function parseZippedShapefile(buffer: ArrayBuffer): Promise<{
  featureCollection: GeoJSON.FeatureCollection;
  sourceCrs: string;
  reprojectedFrom: string | null;
  hasPrj: boolean;
}> {
  const entries = await extractZipEntries(buffer);

  // Find primary .shp entry
  let shpKey: string | null = null;
  for (const key of entries.keys()) {
    if (key.toLowerCase().endsWith('.shp')) {
      shpKey = key;
      break;
    }
  }

  if (!shpKey) {
    throw new GisImportError(
      'PARSE_ERROR',
      'No .shp file found inside the ZIP archive. Ensure the archive contains .shp, .dbf, and .prj files.',
    );
  }

  const basePath = shpKey.slice(0, -4).toLowerCase();
  let dbfBytes: Uint8Array | null = null;
  let prjText: string | null = null;
  let cpgText: string | null = null;

  const utf8Decoder = new TextDecoder('utf-8');
  for (const [key, bytes] of entries.entries()) {
    const lower = key.toLowerCase();
    if (lower === `${basePath}.dbf`) dbfBytes = bytes;
    else if (lower === `${basePath}.prj`) prjText = utf8Decoder.decode(bytes);
    else if (lower === `${basePath}.cpg`) cpgText = utf8Decoder.decode(bytes).trim();
  }

  const detectedCrs = detectPrjCrs(prjText);
  if (detectedCrs.kind === 'unsupported') {
    throw new GisImportError(
      'UNSUPPORTED_CRS',
      `Unsupported Shapefile projection "${detectedCrs.label}". Re-export the Shapefile in WGS84 (EPSG:4326) or Hartebeesthoek94 Lo19 (EPSG:2048) from QGIS or ArcGIS and try again.`,
    );
  }

  const geometries = parseShpBuffer(entries.get(shpKey)!);
  const attributes = dbfBytes ? parseDbfBuffer(dbfBytes, cpgText || 'utf-8') : [];

  const needsReprojection = detectedCrs.kind !== 'wgs84';
  const features: GeoJSON.Feature[] = [];

  for (let i = 0; i < geometries.length; i++) {
    const rawGeom = geometries[i];
    if (!rawGeom) continue;

    const projectedGeom = needsReprojection
      ? mapGeometryCoordinates(rawGeom, (c) => reprojectCoordinateToWgs84(c, detectedCrs))
      : rawGeom;

    const normalizedGeom =
      projectedGeom.type === 'Polygon' || projectedGeom.type === 'MultiPolygon'
        ? (rewind(projectedGeom, { reverse: false }) as GeoJSON.Polygon | GeoJSON.MultiPolygon)
        : projectedGeom;

    features.push({
      type: 'Feature',
      properties: attributes[i] ?? {},
      geometry: normalizedGeom,
    });
  }

  if (features.length === 0) {
    throw new GisImportError('EMPTY_DATASET', 'The Shapefile archive contains no valid geometries.');
  }

  return {
    featureCollection: { type: 'FeatureCollection', features },
    sourceCrs: detectedCrs.label,
    reprojectedFrom: needsReprojection ? detectedCrs.label : null,
    hasPrj: Boolean(prjText && prjText.trim()),
  };
}

// ============================================================================
// Public Normalization Entry Points
// ============================================================================

function computeRepresentativePoint(geom: GeoJSON.Geometry): [number, number] | null {
  if (geom.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
    const [lng, lat] = geom.coordinates;
    if (isWithinWgs84Bounds(lng, lat) && !isNullIsland(lng, lat, NULL_ISLAND_EPSILON_EXACT)) {
      return [lng, lat];
    }
    return null;
  }

  try {
    const pt = pointOnFeature({ type: 'Feature', geometry: geom, properties: {} });
    const [lng, lat] = pt.geometry.coordinates;
    if (isWithinWgs84Bounds(lng, lat) && !isNullIsland(lng, lat, NULL_ISLAND_EPSILON_EXACT)) {
      return [lng, lat];
    }
  } catch {
    // Fallback to centroid
  }

  try {
    const c = centroid({ type: 'Feature', geometry: geom, properties: {} });
    const [lng, lat] = c.geometry.coordinates;
    if (isWithinWgs84Bounds(lng, lat) && !isNullIsland(lng, lat, NULL_ISLAND_EPSILON_EXACT)) {
      return [lng, lat];
    }
  } catch {
    // Unable to compute center
  }
  return null;
}

function flattenFeatureProperties(
  props: Record<string, unknown> | null | undefined,
): Record<string, string | number | boolean | null> {
  const flat: Record<string, string | number | boolean | null> = {};
  if (!props || typeof props !== 'object') return flat;

  const visit = (obj: Record<string, unknown>, prefix: string) => {
    for (const [key, val] of Object.entries(obj)) {
      const colName = prefix ? `${prefix}_${key}` : key;
      if (val === null || val === undefined) {
        flat[colName] = null;
      } else if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
        flat[colName] = val;
      } else if (Array.isArray(val)) {
        flat[colName] = val.map((v) => (v == null ? '' : String(v))).join('; ');
      } else if (typeof val === 'object') {
        visit(val as Record<string, unknown>, colName);
      }
    }
  };

  visit(props, '');
  return flat;
}

/**
 * Parse a raw ArrayBuffer + filename into a validated WGS84 GeoJSON FeatureCollection.
 */
export async function parseGisBufferToOverlay(
  buffer: ArrayBuffer,
  fileName: string,
  options?: { maxFeatures?: number },
): Promise<NormalizedGisOverlayResult> {
  const ext = getFileExtension(fileName);
  if (ext === '.shp') {
    throw new GisImportError(
      'UNSUPPORTED_FORMAT',
      'Shapefiles must be uploaded as a .zip archive containing the .shp, .dbf, and .prj files.',
    );
  }

  const format = detectGisFileFormat(fileName);
  if (!format) {
    throw new GisImportError(
      'UNSUPPORTED_FORMAT',
      `Unsupported file format "${ext || fileName}". Supported GIS formats: .geojson, .json, .kml, .kmz, and zipped Shapefile (.zip).`,
    );
  }

  const maxFeatures = options?.maxFeatures ?? GIS_MAX_FEATURES;
  const utf8Decoder = new TextDecoder('utf-8');

  let fc: GeoJSON.FeatureCollection;
  let sourceCrs = 'WGS84 (EPSG:4326)';
  let reprojectedFrom: string | null = null;
  let hasPrj = true;

  if (format === 'geojson') {
    fc = parseGeoJsonText(utf8Decoder.decode(buffer));
  } else if (format === 'kml') {
    fc = parseKmlText(utf8Decoder.decode(buffer));
  } else if (format === 'kmz') {
    const entries = await extractZipEntries(buffer);
    let kmlBytes: Uint8Array | null = null;
    for (const [key, bytes] of entries.entries()) {
      if (key.toLowerCase() === 'doc.kml') {
        kmlBytes = bytes;
        break;
      }
      if (!kmlBytes && key.toLowerCase().endsWith('.kml')) {
        kmlBytes = bytes;
      }
    }
    if (!kmlBytes) {
      throw new GisImportError(
        'PARSE_ERROR',
        'No .kml file found inside the KMZ archive. Verify the KMZ export and retry.',
      );
    }
    fc = parseKmlText(utf8Decoder.decode(kmlBytes));
  } else {
    const shpResult = await parseZippedShapefile(buffer);
    fc = shpResult.featureCollection;
    sourceCrs = shpResult.sourceCrs;
    reprojectedFrom = shpResult.reprojectedFrom;
    hasPrj = shpResult.hasPrj;
  }

  if (fc.features.length === 0) {
    throw new GisImportError('EMPTY_DATASET', 'No valid features found in the uploaded GIS file.');
  }

  if (fc.features.length > maxFeatures) {
    throw new GisImportError(
      'TOO_MANY_FEATURES',
      `Too many features (${fc.features.length}). Maximum ${maxFeatures} features per upload — split the dataset into smaller batches and retry.`,
    );
  }

  for (let i = 0; i < fc.features.length; i++) {
    const feat = fc.features[i];
    if (!feat.geometry) continue;
    validateGeometryWgs84(feat.geometry, `feature #${i + 1}`, hasPrj);
  }

  return {
    format,
    featureCollection: fc,
    featureCount: fc.features.length,
    sourceCrs,
    reprojectedFrom,
  };
}

/**
 * Normalize an ArrayBuffer + filename into flattened CsvRow[] rows with
 * representative WGS84 coordinates (point-on-feature) and serialized GeoJSON
 * geometry for the /app/import column mapper and POST /api/import/csv contract.
 */
export async function normalizeGisBufferForBulkImport(
  buffer: ArrayBuffer,
  fileName: string,
  options?: { maxFeatures?: number; maxColumns?: number },
): Promise<NormalizedGisBulkResult> {
  const maxFeatures = options?.maxFeatures ?? GIS_MAX_FEATURES;
  const maxColumns = options?.maxColumns ?? GIS_MAX_COLUMNS;
  const overlay = await parseGisBufferToOverlay(buffer, fileName, { maxFeatures });

  const flattenedList = overlay.featureCollection.features.map((feat) =>
    flattenFeatureProperties(feat.properties as Record<string, unknown> | null),
  );

  // Collect all unique property keys
  const rawPropertyKeys: string[] = [];
  const keySet = new Set<string>();
  for (const props of flattenedList) {
    for (const key of Object.keys(props)) {
      if (!keySet.has(key)) {
        keySet.add(key);
        rawPropertyKeys.push(key);
      }
    }
  }

  // Detect whether coordinate or geometry columns already exist
  const initialMapping = autoDetectColumnMapping(rawPropertyKeys);
  const latCol = initialMapping.latitude ?? 'latitude';
  const lngCol = initialMapping.longitude ?? 'longitude';
  const geojsonCol = initialMapping.geojson ?? 'geojson';

  // Prioritize detected semantic columns + geometry/coordinate columns within the 100-column cap
  const priorityCols: string[] = [];
  const pushUnique = (col: string | undefined) => {
    if (col && !priorityCols.includes(col)) priorityCols.push(col);
  };
  pushUnique(initialMapping.erfNumber);
  pushUnique(initialMapping.suburb);
  pushUnique(initialMapping.streetAddress);
  pushUnique(latCol);
  pushUnique(lngCol);
  pushUnique(geojsonCol);

  const remainingSlots = Math.max(0, maxColumns - priorityCols.length);
  const extraCols = rawPropertyKeys
    .filter((k) => !priorityCols.includes(k))
    .slice(0, remainingSlots);
  const headers = [...priorityCols, ...extraCols];

  const rows: CsvRow[] = overlay.featureCollection.features.map((feat, idx) => {
    const props = flattenedList[idx];
    const repPoint = feat.geometry ? computeRepresentativePoint(feat.geometry) : null;
    const row: CsvRow = {};

    for (const col of headers) {
      if (col === geojsonCol) {
        row[col] = feat.geometry ? JSON.stringify(feat.geometry) : null;
      } else if (col === latCol) {
        const existing = props[col];
        if (existing != null && String(existing).trim() !== '' && Number.isFinite(Number(existing))) {
          row[col] = Number(existing);
        } else {
          row[col] = repPoint ? Number(repPoint[1].toFixed(6)) : null;
        }
      } else if (col === lngCol) {
        const existing = props[col];
        if (existing != null && String(existing).trim() !== '' && Number.isFinite(Number(existing))) {
          row[col] = Number(existing);
        } else {
          row[col] = repPoint ? Number(repPoint[0].toFixed(6)) : null;
        }
      } else {
        row[col] = props[col] !== undefined ? props[col] : null;
      }
    }

    return row;
  });

  return {
    ...overlay,
    headers,
    rows,
  };
}

/**
 * Normalize a browser File (.geojson, .json, .kml, .kmz, .zip) into bulk-import rows.
 */
export async function normalizeGisFileForBulkImport(
  file: File,
  options?: { maxFeatures?: number; maxColumns?: number },
): Promise<NormalizedGisBulkResult> {
  const buffer = await file.arrayBuffer();
  return normalizeGisBufferForBulkImport(buffer, file.name, options);
}
