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
 *   - adm-zip (archive extraction with entry-level security checks)
 *   - shapefile (pure JS .shp + .dbf reader)
 *   - fast-xml-parser (XXE-disabled KML XML parsing)
 *   - ../../shared/spatial/crsEngine.ts (unified proj4 CRS & WKT axis resolution)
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
 *   - 2026-12-28: Replaced direct proj4 WKT parsing and heuristic rawY > 0
 *     sign flipping with shared crsEngine.ts (explicit axis-order metadata,
 *     Z/M coordinate preservation, fail-closed on ambiguous/unsupported CRS).
 *   - 2026-12-26: Initial implementation of server-side multi-format GIS
 *     upload, security validation, and South African CRS reprojection.
 *
 * AI AGENT NOTES:
 *   - Always reject Null Island [0,0], out-of-range WGS84 coords, and
 *     self-intersecting geometries before persistence.
 *   - Never use coordinate-sign heuristics to infer axis orientation;
 *     delegate all WKT/CRS resolution to src/shared/spatial/crsEngine.ts.
 * ============================================================
 */

import AdmZip from 'adm-zip';
import { XMLParser } from 'fast-xml-parser';
import * as shapefile from 'shapefile';
import { SpatialComputationService } from '../../services/SpatialComputationService.ts';
import {
  CrsError,
  createWktToWgs84Transformer,
} from '../../shared/spatial/crsEngine.ts';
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

interface ExtractedZipEntry {
  entryName: string;
  lowerName: string;
  data: Buffer;
}

/**
 * Safely inspect and extract ZIP entries with strict entry count, path-traversal,
 * compression ratio, and uncompressed byte limits.
 */
function extractZipSafely(
  buffer: Buffer,
  options?: { maxUncompressedBytes?: number; maxEntries?: number },
): ExtractedZipEntry[] {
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

    let data: Buffer;
    try {
      data = entry.getData();
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : 'Decompression error';
      throw new GisUploadValidationError(
        'CORRUPT_ARCHIVE',
        `Failed to decompress archive entry "${entry.entryName}": ${detail}`,
      );
    }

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
      const pos: number[] = [parts[0], parts[1]];
      for (let i = 2; i < parts.length; i += 1) {
        if (Number.isFinite(parts[i])) {
          pos.push(parts[i]);
        }
      }
      coords.push(pos);
    }
  }
  return coords;
}

function ensureClosedRing(ring: number[][]): number[][] {
  if (ring.length < 3) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    return [...ring, [...first]];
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
  transform: (coord: number[]) => number[];
}

/**
 * Build a coordinate transformer from a Shapefile .prj WKT string to EPSG:4326
 * via the shared isomorphic proj4 engine (`src/shared/spatial/crsEngine.ts`).
 * Resolves axis orientation strictly from explicit CRS/WKT metadata (never
 * coordinate-sign heuristics), preserves Z/M dimensions, and fails closed on
 * ambiguous or unsupported projections.
 */
export function detectAndCreateCrsTransformer(prjText: string | null | undefined): CrsTransformer {
  try {
    const { crs, transform } = createWktToWgs84Transformer(prjText);
    return {
      crs: {
        name: crs.name,
        epsg: crs.epsg,
        reprojected: crs.reprojected,
        southOriented: crs.southOriented,
      },
      transform: (coord) => transform(coord),
    };
  } catch (err: unknown) {
    if (err instanceof CrsError) {
      const code = err.code === 'AMBIGUOUS_CRS' ? 'AMBIGUOUS_CRS' : 'UNSUPPORTED_CRS';
      throw new GisUploadValidationError(code, err.message, 400, {
        crsCode: err.code,
        ...(err.details ?? {}),
      });
    }
    const detail = err instanceof Error ? err.message : 'Unsupported CRS definition';
    throw new GisUploadValidationError(
      'UNSUPPORTED_CRS',
      `Unsupported coordinate system in .prj file: ${detail}. Export in WGS84 (EPSG:4326) or Hartebeesthoek94 Lo19 (EPSG:2048).`,
      400,
    );
  }
}

function transformGeometryCoords(
  geometry: GeoJSON.Geometry,
  transform: (coord: number[]) => number[],
): GeoJSON.Geometry {
  const mapCoord = (c: number[]): number[] => transform(c);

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
  const entries = extractZipSafely(buffer);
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

function parseKmzArchive(buffer: Buffer): GeoJSON.Feature[] {
  const entries = extractZipSafely(buffer);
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
    rawFeatures = parseKmzArchive(buffer);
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
