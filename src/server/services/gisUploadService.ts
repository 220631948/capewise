/**
 * ============================================================
 * FILE: src/server/services/gisUploadService.ts
 * PURPOSE:
 *   Server-side multi-format GIS upload parser, archive security
 *   validator, South African CRS reprojector (including Hartebeesthoek94
 *   Lo19), and geometry topology normalizer. Supports GeoJSON (.geojson,
 *   .json), KML (.kml), KMZ (.kmz), and zipped Shapefile (.zip) uploads.
 *
 * RESPONSIBILITIES:
 *   - Enforce strict archive and payload security limits: compressed byte
 *     cap, uncompressed byte cap, entry count cap, path-traversal rejection,
 *     zip-bomb protection, and XXE/DTD rejection for KML/KMZ XML.
 *   - Validate Shapefile bundles require matching .shp, .dbf, and .shx
 *     companion files before parsing.
 *   - Detect .prj WKT coordinate systems and reproject non-WGS84 datasets
 *     (including South-Oriented Hartebeesthoek94 Lo19 / EPSG:2048) to
 *     EPSG:4326 [longitude, latitude].
 *   - Validate every coordinate against Null Island [0,0] and WGS84 bounds,
 *     and validate geometry topology via SpatialComputationService.
 *   - Extract attribute schemas, auto-detect CapeWise semantic columns,
 *     and build preview/validation summaries.
 *
 * ARCHITECTURE ROLE:
 *   Shared backend normalization service consumed by /api/import/gis/*
 *   endpoints for both /app/import portfolio ingestion and map overlay
 *   uploads (AddLayerDialog and LayerPanel).
 *
 * KEY ELEMENTS:
 *   - GisUploadValidationError (structured 400 error with code + remediation)
 *   - parseAndNormalizeGisUpload(buffer, fileName)
 *   - detectAndCreateCrsTransformer(prjText)
 *   - parseKmlToFeatures(kmlXml)
 *
 * DEPENDENCIES:
 *   - adm-zip (central directory parsing and header inspection)
 *   - node:zlib, node:util (async libuv inflateRaw and native CRC-32 verification)
 *   - shapefile (pure JS .shp + .dbf reader)
 *   - proj4 (WKT / PROJ CRS reprojection)
 *   - fast-xml-parser (XXE-disabled KML XML parsing)
 *   - ../../services/SpatialComputationService.ts (topology validation)
 *   - ../../utils/coordinateGuards.ts (Null Island & WGS84 bounds)
 *   - ../../utils/csvImportUtils.ts (autoDetectColumnMapping)
 *
 * DATA FLOW:
 *   Input: raw upload Buffer + original fileName
 *   Output: NormalizedGisUploadResult (valid EPSG:4326 features, CRS info,
 *     invalid feature report, attribute headers, suggested mapping, preview)
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial implementation of server-side multi-format GIS
 *     upload, security validation, and South African CRS reprojection.
 *   - 2026-12-27: Offloaded ZIP/KMZ entry inflation to async native node:zlib
 *     inflateRaw with maxOutputLength bounds and native zlib.crc32 checks to
 *     avoid blocking the Express event loop.
 *
 * AI AGENT NOTES:
 *   - Always reject Null Island [0,0], out-of-range WGS84 coords, and
 *     self-intersecting geometries before persistence.
 *   - proj4 ignores +axis=wsu on Transverse_Mercator_South_Orientated;
 *     South-Oriented Lo coordinates (positive Y in South Africa) are
 *     explicitly negated to North-Oriented tmerc before inverse projection.
 * ============================================================
 */

import { promisify } from 'node:util';
import { crc32 as zlibCrc32, inflateRaw } from 'node:zlib';
import AdmZip from 'adm-zip';
import { XMLParser } from 'fast-xml-parser';
import proj4 from 'proj4';
import * as shapefile from 'shapefile';
import { SpatialComputationService } from '../../services/SpatialComputationService.ts';
import {
  NULL_ISLAND_EPSILON_EXACT,
  isValidLngLat,
} from '../../utils/coordinateGuards.ts';
import { autoDetectColumnMapping, type ColumnMapping } from '../../utils/csvImportUtils.ts';

export type SupportedGisFormat = 'geojson' | 'kml' | 'kmz' | 'shapefile';

export const MAX_COMPRESSED_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_ARCHIVE_ENTRIES = 100;
export const MAX_GIS_FEATURES = 10_000;
export const MAX_FIELDS_PER_FEATURE = 100;
export const MAX_COMPRESSION_RATIO = 200;

export interface GisCrsInfo {
  name: string;
  epsg: string | null;
  reprojected: boolean;
  southOriented: boolean;
}

export interface GisInvalidFeature {
  index: number;
  reason: string;
}

export interface GisValidationSummary {
  total: number;
  valid: number;
  invalidCount: number;
  missingErfNumber: number;
  missingMunicipality: number;
  missingZoning: number;
  errors: string[];
}

export interface NormalizedGisFeature {
  index: number;
  id: string | null;
  geometry: GeoJSON.Geometry;
  properties: Record<string, string | number | boolean | null>;
}

export interface NormalizedGisUploadResult {
  fileName: string;
  format: SupportedGisFormat;
  crs: GisCrsInfo;
  totalFeatureCount: number;
  validFeatureCount: number;
  invalidFeatures: GisInvalidFeature[];
  features: NormalizedGisFeature[];
  headers: string[];
  suggestedMapping: ColumnMapping;
  previewRows: Array<Record<string, string | number | boolean | null>>;
  validationSummary: GisValidationSummary;
}

export class GisUploadValidationError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    statusCode = 400,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'GisUploadValidationError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function detectGisFormat(fileName: string): SupportedGisFormat | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.geojson') || lower.endsWith('.json')) return 'geojson';
  if (lower.endsWith('.kml')) return 'kml';
  if (lower.endsWith('.kmz')) return 'kmz';
  if (lower.endsWith('.zip')) return 'shapefile';
  return null;
}

/**
 * Validate ZIP entry name against path traversal and unsafe characters.
 */
function assertSafeZipEntryName(entryName: string): void {
  if (!entryName || entryName.includes('\0')) {
    throw new GisUploadValidationError(
      'UNSAFE_ARCHIVE_PATH',
      'Archive contains an invalid or null-byte entry path.',
    );
  }
  const normalized = entryName.replace(/\\/g, '/');
  if (
    normalized.startsWith('/') ||
    /^[a-zA-Z]:/.test(normalized) ||
    normalized.split('/').some((seg) => seg === '..')
  ) {
    throw new GisUploadValidationError(
      'UNSAFE_ARCHIVE_PATH',
      `Archive rejected: unsafe path traversal entry "${entryName}". Remove parent directory segments (..) or absolute paths and re-zip.`,
      400,
      { entryName },
    );
  }
}

const inflateRawAsync = promisify(inflateRaw);
const ZIP_METHOD_STORED = 0;
const ZIP_METHOD_DEFLATED = 8;

interface ExtractedZipEntry {
  entryName: string;
  lowerName: string;
  data: Buffer;
}

/**
 * Decompress a single ZIP entry asynchronously via native node:zlib (libuv
 * thread pool) and validate its CRC-32 checksum with native zlib.crc32.
 */
async function decompressZipEntryAsync(
  entry: AdmZip.IZipEntry,
  maxRemainingBytes: number,
  maxUncompressed: number,
): Promise<Buffer> {
  if (entry.header?.encrypted) {
    throw new GisUploadValidationError(
      'CORRUPT_ARCHIVE',
      `Failed to decompress archive entry "${entry.entryName}": encrypted ZIP entries are not supported.`,
    );
  }

  let compressedData: Buffer;
  try {
    compressedData = entry.getCompressedData();
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : 'Invalid ZIP entry header';
    throw new GisUploadValidationError(
      'CORRUPT_ARCHIVE',
      `Failed to decompress archive entry "${entry.entryName}": ${detail}`,
    );
  }

  const localFlags = Number(entry.header?.localHeader?.flags ?? 0);
  if ((localFlags & 0x01) !== 0) {
    throw new GisUploadValidationError(
      'CORRUPT_ARCHIVE',
      `Failed to decompress archive entry "${entry.entryName}": encrypted ZIP entries are not supported.`,
    );
  }

  const method = Number(entry.header?.method ?? -1);
  if (method !== ZIP_METHOD_STORED && method !== ZIP_METHOD_DEFLATED) {
    throw new GisUploadValidationError(
      'CORRUPT_ARCHIVE',
      `Failed to decompress archive entry "${entry.entryName}": unsupported compression method (${method}).`,
    );
  }

  let data: Buffer;
  if (compressedData.length === 0) {
    data = Buffer.alloc(0);
  } else if (method === ZIP_METHOD_STORED) {
    if (compressedData.length > maxRemainingBytes) {
      throw new GisUploadValidationError(
        'ARCHIVE_SIZE_LIMIT_EXCEEDED',
        `Uncompressed archive content exceeds the ${Math.round(maxUncompressed / (1024 * 1024))} MB security limit.`,
        400,
        { maxUncompressedBytes: maxUncompressed },
      );
    }
    data = compressedData;
  } else {
    try {
      data = await inflateRawAsync(compressedData, {
        maxOutputLength: Math.max(1, maxRemainingBytes),
      });
    } catch (err: unknown) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? (err as { code?: unknown }).code
          : undefined;
      if (code === 'ERR_BUFFER_TOO_LARGE') {
        throw new GisUploadValidationError(
          'ARCHIVE_SIZE_LIMIT_EXCEEDED',
          `Uncompressed archive content exceeds the ${Math.round(maxUncompressed / (1024 * 1024))} MB security limit.`,
          400,
          { maxUncompressedBytes: maxUncompressed },
        );
      }
      const detail = err instanceof Error ? err.message : 'Decompression error';
      throw new GisUploadValidationError(
        'CORRUPT_ARCHIVE',
        `Failed to decompress archive entry "${entry.entryName}": ${detail}`,
      );
    }
  }

  const expectedCrc = (Number(entry.header?.crc ?? 0) >>> 0);
  const actualCrc = (zlibCrc32(data) >>> 0);
  if (actualCrc !== expectedCrc) {
    throw new GisUploadValidationError(
      'CORRUPT_ARCHIVE',
      `Failed to decompress archive entry "${entry.entryName}": CRC-32 checksum mismatch.`,
    );
  }

  return data;
}

/**
 * Safely inspect and extract ZIP entries with strict entry count, path-traversal,
 * compression ratio, and uncompressed byte limits.
 */
async function extractZipSafely(
  buffer: Buffer,
  options?: { maxUncompressedBytes?: number; maxEntries?: number },
): Promise<ExtractedZipEntry[]> {
  const maxUncompressed = options?.maxUncompressedBytes ?? MAX_UNCOMPRESSED_BYTES;
  const maxEntries = options?.maxEntries ?? MAX_ARCHIVE_ENTRIES;

  let zip: AdmZip;
  try {
    zip = new AdmZip(buffer);
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : 'Invalid ZIP header';
    throw new GisUploadValidationError(
      'CORRUPT_ARCHIVE',
      `Corrupted or unreadable ZIP archive (${detail}). Re-export the archive and try again.`,
    );
  }

  const entries = zip.getEntries();
  if (entries.length === 0) {
    throw new GisUploadValidationError(
      'EMPTY_ARCHIVE',
      'Uploaded ZIP archive is empty. Include your GIS files and try again.',
    );
  }
  if (entries.length > maxEntries) {
    throw new GisUploadValidationError(
      'ARCHIVE_ENTRY_LIMIT_EXCEEDED',
      `Archive contains ${entries.length} entries, exceeding the maximum allowed limit of ${maxEntries} entries.`,
      400,
      { entryCount: entries.length, maxEntries },
    );
  }

  let declaredTotal = 0;
  let actualTotal = 0;
  const extracted: ExtractedZipEntry[] = [];

  for (const entry of entries) {
    assertSafeZipEntryName(entry.entryName);
    if (entry.isDirectory) continue;

    // Ignore macOS Finder metadata directory entries
    const normalized = entry.entryName.replace(/\\/g, '/');
    if (normalized.startsWith('__MACOSX/') || normalized.includes('/__MACOSX/')) {
      continue;
    }

    const declaredSize = Math.max(0, Number(entry.header?.size ?? 0));
    const compressedSize = Math.max(0, Number(entry.header?.compressedSize ?? 0));
    declaredTotal += declaredSize;
    if (declaredTotal > maxUncompressed) {
      throw new GisUploadValidationError(
        'ARCHIVE_SIZE_LIMIT_EXCEEDED',
        `Uncompressed archive size exceeds the ${Math.round(maxUncompressed / (1024 * 1024))} MB security limit.`,
        400,
        { maxUncompressedBytes: maxUncompressed },
      );
    }
    if (
      compressedSize > 0 &&
      declaredSize > 1024 * 1024 &&
      declaredSize / compressedSize > MAX_COMPRESSION_RATIO
    ) {
      throw new GisUploadValidationError(
        'SUSPICIOUS_ARCHIVE_RATIO',
        `Archive entry "${entry.entryName}" rejected due to suspicious compression ratio (potential zip bomb).`,
        400,
        { entryName: entry.entryName },
      );
    }

    const remainingBytes = Math.max(0, maxUncompressed - actualTotal);
    const data = await decompressZipEntryAsync(entry, remainingBytes, maxUncompressed);

    actualTotal += data.length;
    if (actualTotal > maxUncompressed) {
      throw new GisUploadValidationError(
        'ARCHIVE_SIZE_LIMIT_EXCEEDED',
        `Uncompressed archive content exceeds the ${Math.round(maxUncompressed / (1024 * 1024))} MB security limit.`,
        400,
        { maxUncompressedBytes: maxUncompressed },
      );
    }

    extracted.push({
      entryName: normalized,
      lowerName: normalized.toLowerCase(),
      data,
    });
  }

  return extracted;
}

/**
 * Reject XML DTD / ENTITY declarations before parsing to prevent XXE and Billion Laughs attacks.
 */
function assertSafeXmlPayload(xmlText: string): void {
  if (/<!\s*(DOCTYPE|ENTITY|ELEMENT|ATTLIST)\b/i.test(xmlText)) {
    throw new GisUploadValidationError(
      'UNSAFE_XML_ENTITY',
      'KML/XML file rejected: DOCTYPE and XML ENTITY declarations are not permitted for security reasons. Remove DTD/entity declarations and re-upload.',
    );
  }
}

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function parseKmlCoordinatesString(raw: unknown): number[][] {
  if (typeof raw !== 'string') return [];
  const tuples = raw
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const coords: number[][] = [];
  for (const tuple of tuples) {
    const parts = tuple.split(',').map((p) => Number(p.trim()));
    if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      coords.push([parts[0], parts[1]]);
    }
  }
  return coords;
}

function ensureClosedRing(ring: number[][]): number[][] {
  if (ring.length < 3) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    return [...ring, [first[0], first[1]]];
  }
  return ring;
}

function extractKmlGeometry(node: Record<string, unknown>): GeoJSON.Geometry | null {
  if (node.Point && typeof node.Point === 'object') {
    const coords = parseKmlCoordinatesString((node.Point as Record<string, unknown>).coordinates);
    if (coords.length > 0) {
      return { type: 'Point', coordinates: coords[0] };
    }
  }

  if (node.LineString && typeof node.LineString === 'object') {
    const coords = parseKmlCoordinatesString((node.LineString as Record<string, unknown>).coordinates);
    if (coords.length >= 2) {
      return { type: 'LineString', coordinates: coords };
    }
  }

  if (node.Polygon && typeof node.Polygon === 'object') {
    const poly = node.Polygon as Record<string, unknown>;
    const outerObj = poly.outerBoundaryIs as Record<string, unknown> | undefined;
    const outerRingNode = outerObj?.LinearRing as Record<string, unknown> | undefined;
    const outerCoords = ensureClosedRing(parseKmlCoordinatesString(outerRingNode?.coordinates));
    if (outerCoords.length >= 4) {
      const rings: number[][][] = [outerCoords];
      for (const inner of asArray(poly.innerBoundaryIs as Record<string, unknown> | Record<string, unknown>[])) {
        const innerRingNode = inner?.LinearRing as Record<string, unknown> | undefined;
        const innerCoords = ensureClosedRing(parseKmlCoordinatesString(innerRingNode?.coordinates));
        if (innerCoords.length >= 4) {
          rings.push(innerCoords);
        }
      }
      return { type: 'Polygon', coordinates: rings };
    }
  }

  if (node.MultiGeometry && typeof node.MultiGeometry === 'object') {
    const mg = node.MultiGeometry as Record<string, unknown>;
    const geoms: GeoJSON.Geometry[] = [];
    for (const pt of asArray(mg.Point as Record<string, unknown> | Record<string, unknown>[])) {
      const g = extractKmlGeometry({ Point: pt });
      if (g) geoms.push(g);
    }
    for (const ls of asArray(mg.LineString as Record<string, unknown> | Record<string, unknown>[])) {
      const g = extractKmlGeometry({ LineString: ls });
      if (g) geoms.push(g);
    }
    for (const poly of asArray(mg.Polygon as Record<string, unknown> | Record<string, unknown>[])) {
      const g = extractKmlGeometry({ Polygon: poly });
      if (g) geoms.push(g);
    }
    for (const nested of asArray(mg.MultiGeometry as Record<string, unknown> | Record<string, unknown>[])) {
      const g = extractKmlGeometry({ MultiGeometry: nested });
      if (g) geoms.push(g);
    }
    if (geoms.length === 1) return geoms[0];
    if (geoms.length > 1) {
      if (geoms.every((g) => g.type === 'Polygon')) {
        return {
          type: 'MultiPolygon',
          coordinates: (geoms as GeoJSON.Polygon[]).map((g) => g.coordinates),
        };
      }
      if (geoms.every((g) => g.type === 'Point')) {
        return {
          type: 'MultiPoint',
          coordinates: (geoms as GeoJSON.Point[]).map((g) => g.coordinates),
        };
      }
      if (geoms.every((g) => g.type === 'LineString')) {
        return {
          type: 'MultiLineString',
          coordinates: (geoms as GeoJSON.LineString[]).map((g) => g.coordinates),
        };
      }
      return { type: 'GeometryCollection', geometries: geoms };
    }
  }

  return null;
}

function extractKmlProperties(placemark: Record<string, unknown>): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  if (typeof placemark.name === 'string' && placemark.name.trim()) {
    props.name = placemark.name.trim();
  } else if (typeof placemark.name === 'number') {
    props.name = String(placemark.name);
  }
  if (typeof placemark.description === 'string' && placemark.description.trim()) {
    props.description = placemark.description.trim();
  }

  const ext = placemark.ExtendedData as Record<string, unknown> | undefined;
  if (ext && typeof ext === 'object') {
    for (const dataItem of asArray(ext.Data as Record<string, unknown> | Record<string, unknown>[])) {
      const key = typeof dataItem?.['@_name'] === 'string' ? dataItem['@_name'].trim() : '';
      if (key) {
        props[key] = dataItem.value ?? null;
      }
    }
    for (const schemaData of asArray(ext.SchemaData as Record<string, unknown> | Record<string, unknown>[])) {
      for (const simple of asArray(schemaData?.SimpleData as Record<string, unknown> | Record<string, unknown>[])) {
        if (simple && typeof simple === 'object') {
          const key = typeof simple['@_name'] === 'string' ? simple['@_name'].trim() : '';
          if (key) {
            props[key] = simple['#text'] ?? null;
          }
        }
      }
    }
  }

  return props;
}

export function parseKmlToFeatures(kmlXml: string): GeoJSON.Feature[] {
  assertSafeXmlPayload(kmlXml);

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    textNodeName: '#text',
    processEntities: false,
    htmlEntities: false,
    parseTagValue: false,
    trimValues: true,
  });

  let parsed: Record<string, unknown>;
  try {
    parsed = parser.parse(kmlXml) as Record<string, unknown>;
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : 'Invalid XML';
    throw new GisUploadValidationError(
      'INVALID_KML',
      `Failed to parse KML XML: ${detail}`,
    );
  }

  const kmlRoot = (parsed.kml ?? parsed) as Record<string, unknown> | undefined;
  if (!kmlRoot || typeof kmlRoot !== 'object') {
    throw new GisUploadValidationError('INVALID_KML', 'KML file does not contain a valid <kml> root element.');
  }

  const features: GeoJSON.Feature[] = [];

  const walk = (node: unknown, depth = 0): void => {
    if (!node || typeof node !== 'object' || depth > 32) return;
    const rec = node as Record<string, unknown>;

    for (const pm of asArray(rec.Placemark as Record<string, unknown> | Record<string, unknown>[])) {
      if (!pm || typeof pm !== 'object') continue;
      const geometry = extractKmlGeometry(pm);
      if (!geometry) continue;
      const properties = extractKmlProperties(pm);
      const id = typeof pm['@_id'] === 'string' ? pm['@_id'] : undefined;
      features.push({
        type: 'Feature',
        ...(id ? { id } : {}),
        geometry,
        properties,
      });
    }

    for (const doc of asArray(rec.Document as Record<string, unknown> | Record<string, unknown>[])) {
      walk(doc, depth + 1);
    }
    for (const folder of asArray(rec.Folder as Record<string, unknown> | Record<string, unknown>[])) {
      walk(folder, depth + 1);
    }
  };

  walk(kmlRoot);

  if (features.length === 0) {
    throw new GisUploadValidationError(
      'EMPTY_DATASET',
      'No supported Placemark geometries (Point, LineString, Polygon, MultiGeometry) were found in the KML file.',
    );
  }

  return features;
}

interface CrsTransformer {
  crs: GisCrsInfo;
  transform: (coord: number[]) => [number, number];
}

function extractWktParam(prjText: string, paramName: string): number | null {
  const regex = new RegExp(`PARAMETER\\s*\\[\\s*"${paramName}"\\s*,\\s*([-+]?\\d+(?:\\.\\d+)?)`, 'i');
  const match = prjText.match(regex);
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) ? num : null;
}

function extractWktName(prjText: string): string {
  const match = prjText.match(/(?:PROJCS|GEOGCS)\s*\[\s*"([^"]+)"/i);
  return match?.[1]?.trim() || 'Unknown CRS';
}

function extractWktEpsg(prjText: string): string | null {
  const matches = [...prjText.matchAll(/AUTHORITY\s*\[\s*"EPSG"\s*,\s*"(\d+)"\s*\]/gi)];
  if (matches.length === 0) return null;
  // The outermost AUTHORITY (last in WKT1) identifies the overall CRS.
  const code = matches[matches.length - 1][1];
  return code ? `EPSG:${code}` : null;
}

/**
 * Build a coordinate transformer from a Shapefile .prj WKT string to EPSG:4326.
 * Explicitly handles South African Hartebeesthoek94 Lo zones (including
 * Transverse_Mercator_South_Orientated / EPSG:2046-2055) because proj4js
 * ignores +axis=wsu on south-oriented Transverse Mercator definitions.
 */
export function detectAndCreateCrsTransformer(prjText: string | null | undefined): CrsTransformer {
  if (!prjText || !prjText.trim()) {
    return {
      crs: { name: 'WGS 84 (assumed EPSG:4326)', epsg: 'EPSG:4326', reprojected: false, southOriented: false },
      transform: (coord) => [coord[0], coord[1]],
    };
  }

  const trimmed = prjText.trim();
  const crsName = extractWktName(trimmed);
  const epsg = extractWktEpsg(trimmed);

  // Already geographic WGS84 / Hartebeesthoek94 geographic degrees (EPSG:4326 / EPSG:4148)
  const isProjected = /PROJCS\s*\[/i.test(trimmed);
  if (
    !isProjected &&
    (/WGS[_\s-]?84|WGS[_\s-]?1984|4326|Hartebeesthoek/i.test(trimmed) || epsg === 'EPSG:4326' || epsg === 'EPSG:4148')
  ) {
    return {
      crs: {
        name: crsName || 'WGS 84',
        epsg: epsg ?? 'EPSG:4326',
        reprojected: false,
        southOriented: false,
      },
      transform: (coord) => [coord[0], coord[1]],
    };
  }

  // Detect South African Transverse Mercator South-Oriented (Hartebeesthoek94 Lo15-Lo33 / EPSG:2046-2055)
  const isSouthOriented =
    /Transverse_Mercator_South_Orientated/i.test(trimmed) ||
    /AXIS\s*\[\s*"Westing"\s*,\s*WEST\s*\]/i.test(trimmed) ||
    /AXIS\s*\[\s*"Southing"\s*,\s*SOUTH\s*\]/i.test(trimmed) ||
    (epsg !== null && /^EPSG:20(4[6-9]|5[0-5])$/.test(epsg));

  if (isSouthOriented) {
    const lon0 = extractWktParam(trimmed, 'Central_Meridian') ??
      extractWktParam(trimmed, 'central_meridian') ??
      inferLoCentralMeridian(crsName, epsg);
    const lat0 = extractWktParam(trimmed, 'Latitude_Of_Origin') ??
      extractWktParam(trimmed, 'latitude_of_origin') ?? 0;
    const k0 = extractWktParam(trimmed, 'Scale_Factor') ??
      extractWktParam(trimmed, 'scale_factor') ?? 1;
    const x0 = extractWktParam(trimmed, 'False_Easting') ??
      extractWktParam(trimmed, 'false_easting') ?? 0;
    const y0 = extractWktParam(trimmed, 'False_Northing') ??
      extractWktParam(trimmed, 'false_northing') ?? 0;

    if (lon0 !== null) {
      const tmercDef = `+proj=tmerc +lat_0=${lat0} +lon_0=${lon0} +k=${k0} +x_0=${x0} +y_0=${y0} +ellps=WGS84 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs`;
      const converter = proj4(tmercDef, 'EPSG:4326');
      return {
        crs: {
          name: crsName,
          epsg: epsg ?? (lon0 === 19 ? 'EPSG:2048' : null),
          reprojected: true,
          southOriented: true,
        },
        transform: (coord) => {
          const rawX = coord[0];
          const rawY = coord[1];
          // South-Oriented Lo coordinates in South Africa have positive Y (~2.4M..3.9M m South).
          // Negate into North-Oriented tmerc before inverse projection; if already negative Y
          // (North-Oriented export tagged with South_Orientated WKT), pass through directly.
          const enuX = rawY > 0 ? 2 * x0 - rawX : rawX;
          const enuY = rawY > 0 ? 2 * y0 - rawY : rawY;
          const [lng, lat] = converter.forward([enuX, enuY]);
          return [lng, lat];
        },
      };
    }
  }

  // Generic WKT reprojection via proj4
  try {
    const converter = proj4(trimmed, 'EPSG:4326');
    return {
      crs: {
        name: crsName,
        epsg,
        reprojected: true,
        southOriented: false,
      },
      transform: (coord) => {
        const [lng, lat] = converter.forward([coord[0], coord[1]]);
        return [lng, lat];
      },
    };
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : 'Unsupported CRS definition';
    throw new GisUploadValidationError(
      'UNSUPPORTED_CRS',
      `Unsupported coordinate system in .prj file ("${crsName}"): ${detail}. Export in WGS84 (EPSG:4326) or Hartebeesthoek94 Lo19 (EPSG:2048).`,
      400,
      { crsName, epsg },
    );
  }
}

function inferLoCentralMeridian(crsName: string, epsg: string | null): number | null {
  const nameMatch = crsName.match(/Lo\s*(\d{2})/i);
  if (nameMatch) {
    const num = Number(nameMatch[1]);
    if (Number.isFinite(num) && num >= 15 && num <= 33) return num;
  }
  if (epsg) {
    const epsgMap: Record<string, number> = {
      'EPSG:2046': 15,
      'EPSG:2047': 17,
      'EPSG:2048': 19,
      'EPSG:2049': 21,
      'EPSG:2050': 23,
      'EPSG:2051': 25,
      'EPSG:2052': 27,
      'EPSG:2053': 29,
      'EPSG:2054': 31,
      'EPSG:2055': 33,
    };
    if (epsgMap[epsg] !== undefined) return epsgMap[epsg];
  }
  return null;
}

function transformGeometryCoords(
  geometry: GeoJSON.Geometry,
  transform: (coord: number[]) => [number, number],
): GeoJSON.Geometry {
  const mapCoord = (c: number[]): [number, number] => transform(c);

  switch (geometry.type) {
    case 'Point':
      return { type: 'Point', coordinates: mapCoord(geometry.coordinates) };
    case 'MultiPoint':
      return { type: 'MultiPoint', coordinates: geometry.coordinates.map(mapCoord) };
    case 'LineString':
      return { type: 'LineString', coordinates: geometry.coordinates.map(mapCoord) };
    case 'MultiLineString':
      return {
        type: 'MultiLineString',
        coordinates: geometry.coordinates.map((line) => line.map(mapCoord)),
      };
    case 'Polygon':
      return {
        type: 'Polygon',
        coordinates: geometry.coordinates.map((ring) => ring.map(mapCoord)),
      };
    case 'MultiPolygon':
      return {
        type: 'MultiPolygon',
        coordinates: geometry.coordinates.map((poly) =>
          poly.map((ring) => ring.map(mapCoord)),
        ),
      };
    case 'GeometryCollection':
      return {
        type: 'GeometryCollection',
        geometries: geometry.geometries.map((g) => transformGeometryCoords(g, transform)),
      };
    default:
      return geometry;
  }
}

function hasAllValidWgs84Coords(geometry: GeoJSON.Geometry): boolean {
  const checkCoord = (c: number[]): boolean =>
    Array.isArray(c) && c.length >= 2 && isValidLngLat(c[0], c[1], NULL_ISLAND_EPSILON_EXACT);

  switch (geometry.type) {
    case 'Point':
      return checkCoord(geometry.coordinates);
    case 'MultiPoint':
    case 'LineString':
      return geometry.coordinates.length > 0 && geometry.coordinates.every(checkCoord);
    case 'MultiLineString':
    case 'Polygon':
      return (
        geometry.coordinates.length > 0 &&
        geometry.coordinates.every((ring) => ring.length > 0 && ring.every(checkCoord))
      );
    case 'MultiPolygon':
      return (
        geometry.coordinates.length > 0 &&
        geometry.coordinates.every(
          (poly) =>
            poly.length > 0 &&
            poly.every((ring) => ring.length > 0 && ring.every(checkCoord)),
        )
      );
    case 'GeometryCollection':
      return (
        geometry.geometries.length > 0 &&
        geometry.geometries.every((g) => hasAllValidWgs84Coords(g))
      );
    default:
      return false;
  }
}

function sanitizeProperties(
  rawProps: Record<string, unknown> | null | undefined,
): Record<string, string | number | boolean | null> {
  const cleaned: Record<string, string | number | boolean | null> = {};
  if (!rawProps || typeof rawProps !== 'object') return cleaned;
  const entries = Object.entries(rawProps).slice(0, MAX_FIELDS_PER_FEATURE);
  for (const [key, val] of entries) {
    const cleanKey = key.trim();
    if (!cleanKey) continue;
    if (val === null || val === undefined) {
      cleaned[cleanKey] = null;
    } else if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      cleaned[cleanKey] = typeof val === 'string' ? val.trim() : val;
    } else {
      cleaned[cleanKey] = JSON.stringify(val);
    }
  }
  return cleaned;
}

async function parseShapefileZip(buffer: Buffer): Promise<{
  features: GeoJSON.Feature[];
  prjText: string | null;
}> {
  const entries = await extractZipSafely(buffer);
  const shpEntry = entries.find((e) => e.lowerName.endsWith('.shp'));
  if (!shpEntry) {
    throw new GisUploadValidationError(
      'INCOMPLETE_SHAPEFILE',
      'Shapefile ZIP archive is missing a .shp geometry file. Include matching .shp, .dbf, and .shx files in the ZIP archive.',
      400,
      { missingFiles: ['.shp', '.dbf', '.shx'] },
    );
  }

  const baseLower = shpEntry.lowerName.slice(0, -4);
  const dbfEntry = entries.find((e) => e.lowerName === `${baseLower}.dbf`) ??
    entries.find((e) => e.lowerName.endsWith('.dbf'));
  const shxEntry = entries.find((e) => e.lowerName === `${baseLower}.shx`) ??
    entries.find((e) => e.lowerName.endsWith('.shx'));
  const prjEntry = entries.find((e) => e.lowerName === `${baseLower}.prj`) ??
    entries.find((e) => e.lowerName.endsWith('.prj'));

  const missingFiles: string[] = [];
  if (!dbfEntry) missingFiles.push('.dbf');
  if (!shxEntry) missingFiles.push('.shx');

  if (missingFiles.length > 0) {
    throw new GisUploadValidationError(
      'INCOMPLETE_SHAPEFILE',
      `Incomplete Shapefile bundle: missing required companion file(s): ${missingFiles.join(', ')}. Re-export the Shapefile with .shp, .dbf, .shx (and optional .prj) files in a single ZIP archive.`,
      400,
      { missingFiles, foundShp: shpEntry.entryName },
    );
  }

  const prjText = prjEntry ? prjEntry.data.toString('utf8') : null;
  const features: GeoJSON.Feature[] = [];

  try {
    const source = await shapefile.open(shpEntry.data, dbfEntry!.data);
    while (true) {
      const next = await source.read();
      if (next.done) break;
      if (features.length >= MAX_GIS_FEATURES) {
        throw new GisUploadValidationError(
          'FEATURE_LIMIT_EXCEEDED',
          `Dataset exceeds the maximum limit of ${MAX_GIS_FEATURES.toLocaleString()} features per upload. Split the portfolio into smaller batches.`,
          400,
          { maxFeatures: MAX_GIS_FEATURES },
        );
      }
      if (next.value) {
        features.push(next.value as GeoJSON.Feature);
      }
    }
  } catch (err: unknown) {
    if (err instanceof GisUploadValidationError) throw err;
    const detail = err instanceof Error ? err.message : 'Shapefile parse error';
    throw new GisUploadValidationError(
      'INVALID_SHAPEFILE',
      `Failed to parse Shapefile binary records: ${detail}`,
    );
  }

  if (features.length === 0) {
    throw new GisUploadValidationError(
      'EMPTY_DATASET',
      'Shapefile archive contains 0 features.',
    );
  }

  return { features, prjText };
}

async function parseKmzArchive(buffer: Buffer): Promise<GeoJSON.Feature[]> {
  const entries = await extractZipSafely(buffer);
  const kmlEntry =
    entries.find((e) => e.lowerName === 'doc.kml') ??
    entries.find((e) => e.lowerName.endsWith('/doc.kml')) ??
    entries.find((e) => e.lowerName.endsWith('.kml'));

  if (!kmlEntry) {
    throw new GisUploadValidationError(
      'INVALID_KMZ',
      'KMZ archive does not contain a .kml document (expected doc.kml).',
    );
  }

  const kmlXml = kmlEntry.data.toString('utf8');
  return parseKmlToFeatures(kmlXml);
}

function parseGeoJsonBuffer(buffer: Buffer): GeoJSON.Feature[] {
  let raw: unknown;
  try {
    raw = JSON.parse(buffer.toString('utf8').replace(/^\uFEFF/, ''));
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : 'Malformed JSON';
    throw new GisUploadValidationError('INVALID_GEOJSON', `Invalid GeoJSON file: ${detail}`);
  }

  if (!raw || typeof raw !== 'object') {
    throw new GisUploadValidationError('INVALID_GEOJSON', 'GeoJSON root must be a JSON object.');
  }

  const obj = raw as Record<string, unknown>;
  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    if (obj.features.length === 0) {
      throw new GisUploadValidationError('EMPTY_DATASET', 'GeoJSON FeatureCollection is empty.');
    }
    if (obj.features.length > MAX_GIS_FEATURES) {
      throw new GisUploadValidationError(
        'FEATURE_LIMIT_EXCEEDED',
        `GeoJSON contains ${obj.features.length.toLocaleString()} features, exceeding the maximum limit of ${MAX_GIS_FEATURES.toLocaleString()} features per upload.`,
        400,
        { featureCount: obj.features.length, maxFeatures: MAX_GIS_FEATURES },
      );
    }
    return obj.features as GeoJSON.Feature[];
  }

  if (obj.type === 'Feature' && obj.geometry) {
    return [obj as unknown as GeoJSON.Feature];
  }

  const validGeomTypes = new Set([
    'Point',
    'MultiPoint',
    'LineString',
    'MultiLineString',
    'Polygon',
    'MultiPolygon',
    'GeometryCollection',
  ]);
  if (typeof obj.type === 'string' && validGeomTypes.has(obj.type)) {
    return [{ type: 'Feature', geometry: obj as unknown as GeoJSON.Geometry, properties: {} }];
  }

  throw new GisUploadValidationError(
    'INVALID_GEOJSON',
    'Invalid GeoJSON: root must be a FeatureCollection, Feature, or Geometry object.',
  );
}

/**
 * Parse, security-validate, reproject (when needed), and topology-check an uploaded GIS file.
 */
export async function parseAndNormalizeGisUpload(
  buffer: Buffer,
  fileName: string,
): Promise<NormalizedGisUploadResult> {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new GisUploadValidationError('EMPTY_FILE', 'Uploaded file is empty.');
  }
  if (buffer.length > MAX_COMPRESSED_UPLOAD_BYTES) {
    throw new GisUploadValidationError(
      'UPLOAD_TOO_LARGE',
      `File exceeds the maximum upload size of ${Math.round(MAX_COMPRESSED_UPLOAD_BYTES / (1024 * 1024))} MB.`,
      400,
      { maxBytes: MAX_COMPRESSED_UPLOAD_BYTES, actualBytes: buffer.length },
    );
  }

  const format = detectGisFormat(fileName);
  if (!format) {
    throw new GisUploadValidationError(
      'UNSUPPORTED_FORMAT',
      `Unsupported file format "${fileName}". Upload a .geojson, .json, .kml, .kmz, or zipped Shapefile (.zip).`,
    );
  }

  let rawFeatures: GeoJSON.Feature[] = [];
  let prjText: string | null = null;

  if (format === 'geojson') {
    rawFeatures = parseGeoJsonBuffer(buffer);
  } else if (format === 'kml') {
    rawFeatures = parseKmlToFeatures(buffer.toString('utf8'));
  } else if (format === 'kmz') {
    rawFeatures = await parseKmzArchive(buffer);
  } else {
    const parsedShp = await parseShapefileZip(buffer);
    rawFeatures = parsedShp.features;
    prjText = parsedShp.prjText;
  }

  if (rawFeatures.length > MAX_GIS_FEATURES) {
    throw new GisUploadValidationError(
      'FEATURE_LIMIT_EXCEEDED',
      `Dataset contains ${rawFeatures.length.toLocaleString()} features, exceeding the maximum limit of ${MAX_GIS_FEATURES.toLocaleString()} features per upload.`,
      400,
      { featureCount: rawFeatures.length, maxFeatures: MAX_GIS_FEATURES },
    );
  }

  const { crs, transform } = detectAndCreateCrsTransformer(prjText);
  const validFeatures: NormalizedGisFeature[] = [];
  const invalidFeatures: GisInvalidFeature[] = [];
  const headerSet = new Set<string>();

  let missingErfNumber = 0;
  let missingMunicipality = 0;
  let missingZoning = 0;
  let schemaValid = 0;

  for (let i = 0; i < rawFeatures.length; i++) {
    const rawFeature = rawFeatures[i];
    const featureIndex = i + 1;

    if (!rawFeature || !rawFeature.geometry) {
      invalidFeatures.push({ index: featureIndex, reason: 'Missing feature geometry.' });
      continue;
    }

    let normalizedGeom: GeoJSON.Geometry;
    try {
      normalizedGeom = transformGeometryCoords(rawFeature.geometry, transform);
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : 'Projection error';
      invalidFeatures.push({ index: featureIndex, reason: `CRS reprojection failed: ${detail}` });
      continue;
    }

    if (!hasAllValidWgs84Coords(normalizedGeom)) {
      invalidFeatures.push({
        index: featureIndex,
        reason: 'Coordinate out of WGS84 range or Null Island [0,0] rejected.',
      });
      continue;
    }

    const topo = SpatialComputationService.validateGeometry(normalizedGeom);
    if (!topo.isValid) {
      invalidFeatures.push({
        index: featureIndex,
        reason: topo.errorReason || 'Invalid geometry topology (self-intersecting or malformed).',
      });
      continue;
    }

    const properties = sanitizeProperties(rawFeature.properties as Record<string, unknown> | null);
    for (const k of Object.keys(properties)) {
      headerSet.add(k);
    }

    let hasAllSchemaFields = true;
    if (!properties.erfNumber && !properties.ERF_NMBR && !properties.PRTY_NMBR && !properties.erf_number) {
      missingErfNumber += 1;
      hasAllSchemaFields = false;
    }
    if (!properties.municipality && !properties.MUNICIPALITY && !properties.suburb && !properties.OFC_SBRB_NAME) {
      missingMunicipality += 1;
      hasAllSchemaFields = false;
    }
    if (!properties.zoning && !properties.ZONING && !properties.zoningCode) {
      missingZoning += 1;
      hasAllSchemaFields = false;
    }
    if (hasAllSchemaFields) {
      schemaValid += 1;
    }

    validFeatures.push({
      index: featureIndex,
      id: rawFeature.id != null ? String(rawFeature.id) : null,
      geometry: normalizedGeom,
      properties,
    });
  }

  if (validFeatures.length === 0) {
    const sampleReason = invalidFeatures[0]?.reason ?? 'No valid EPSG:4326 geometries found.';
    throw new GisUploadValidationError(
      'INVALID_GEOMETRY',
      `All ${rawFeatures.length} feature(s) failed geometry validation. First error: ${sampleReason}`,
      400,
      { invalidCount: invalidFeatures.length, sampleErrors: invalidFeatures.slice(0, 5) },
    );
  }

  const headers = Array.from(headerSet).slice(0, MAX_FIELDS_PER_FEATURE);
  const suggestedMapping = autoDetectColumnMapping(headers);
  const previewRows = validFeatures.slice(0, 10).map((f) => ({
    ...f.properties,
    __geometryType: f.geometry.type,
  }));

  return {
    fileName,
    format,
    crs,
    totalFeatureCount: rawFeatures.length,
    validFeatureCount: validFeatures.length,
    invalidFeatures,
    features: validFeatures,
    headers,
    suggestedMapping,
    previewRows,
    validationSummary: {
      total: rawFeatures.length,
      valid: schemaValid,
      invalidCount: invalidFeatures.length,
      missingErfNumber,
      missingMunicipality,
      missingZoning,
      errors: invalidFeatures.slice(0, 20).map((e) => `Feature #${e.index}: ${e.reason}`),
    },
  };
}
