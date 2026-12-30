/**
 * ============================================================
 * FILE: src/utils/gisGeometryPrimitives.ts
 * PURPOSE:
 *   Canonical, zero-dependency pure TypeScript GIS primitives shared across
 *   client-side GIS import normalization, server-side GIS upload processing,
 *   and spatial analysis geometry transforms.
 *
 * RESPONSIBILITIES:
 *   - Detect supported GIS file formats from file extensions (.geojson, .json,
 *     .kml, .kmz, .zip).
 *   - Extract numeric parameters and primary CRS names from ESRI WKT (.prj)
 *     strings with explicit quote-matching and name-trimming options.
 *   - Ensure polygon coordinate rings are closed ([first[0], first[1]]).
 *   - Recursively map coordinates across all seven GeoJSON geometry types
 *     with optional preservation of extra geometry properties.
 *
 * ARCHITECTURE ROLE:
 *   Shared leaf utility imported by src/utils/gisImportNormalizer.ts,
 *   src/server/services/gisUploadService.ts, and
 *   src/services/spatialAnalysisBus.ts. Zero runtime dependencies and no
 *   Node-only APIs so browser, worker, and Node Express bundles stay clean.
 *
 * KEY ELEMENTS:
 *   - GisFileFormat, getFileExtension, detectGisFileFormat
 *   - ExtractWktParamOptions, extractWktParam
 *   - ExtractWktPrimaryNameOptions, extractWktPrimaryName
 *   - ensureClosedRing
 *   - MapGeometryCoordinatesOptions, mapGeometryCoordinates
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript / ES2022; GeoJSON ambient types only)
 *
 * DATA FLOW:
 *   Input:
 *     File names, ESRI WKT .prj strings, polygon coordinate rings, and
 *     GeoJSON Geometry objects with coordinate transform callbacks.
 *   Output:
 *     Normalized GIS format tags, parsed WKT numbers/names, closed polygon
 *     rings, and transformed GeoJSON Geometry objects.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Added `doubleQuoteOnly` option alias alongside `allowSingleQuotes`
 *     on WKT helpers for compatibility with callers/tests merged from master.
 *   - 2026-12-28: Extracted from src/utils/gisImportNormalizer.ts,
 *     src/server/services/gisUploadService.ts, and
 *     src/services/spatialAnalysisBus.ts to eliminate cross-pipeline duplication.
 *
 * AI AGENT NOTES:
 *   - Keep this file strictly free of Node-only APIs (process, fs, path)
 *     and external runtime imports.
 *   - Preserve explicit quote and trim options on WKT helpers so browser and
 *     server callers maintain their exact runtime contracts.
 * ============================================================
 */

export type GisFileFormat = 'geojson' | 'kml' | 'kmz' | 'shapefile';

export interface ExtractWktParamOptions {
  /**
   * When true (default), matches either double or single quotes around the
   * parameter name. When false, matches double quotes only.
   */
  allowSingleQuotes?: boolean;
  /**
   * Alias for `allowSingleQuotes: false`. When true, matches double quotes only.
   */
  doubleQuoteOnly?: boolean;
}

export interface ExtractWktPrimaryNameOptions {
  /**
   * When true (default), matches either double or single quotes around the
   * CRS name. When false, matches double quotes only.
   */
  allowSingleQuotes?: boolean;
  /**
   * Alias for `allowSingleQuotes: false`. When true, matches double quotes only.
   */
  doubleQuoteOnly?: boolean;
  /**
   * When true, trims whitespace from the extracted CRS name and falls back to
   * `'Unknown CRS'` if the trimmed result is empty. Defaults to false.
   */
  trim?: boolean;
}

export interface MapGeometryCoordinatesOptions {
  /**
   * When true, spreads extra properties from each input geometry object onto
   * the returned geometry (for example `bbox` or caller metadata). Defaults
   * to false, emitting clean `{ type, coordinates | geometries }` literals.
   */
  preserveExtraProperties?: boolean;
}

/** Returns the lowercased extension (including leading `.`) or `''` if absent. */
export function getFileExtension(fileName: string): string {
  const clean = fileName.trim().toLowerCase();
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot) : '';
}

/** Detects a supported GIS file format from its file extension, or `null`. */
export function detectGisFileFormat(fileName: string): GisFileFormat | null {
  const ext = getFileExtension(fileName);
  if (ext === '.geojson' || ext === '.json') return 'geojson';
  if (ext === '.kml') return 'kml';
  if (ext === '.kmz') return 'kmz';
  if (ext === '.zip') return 'shapefile';
  return null;
}

/**
 * Extracts a numeric `PARAMETER["name", value]` entry from an ESRI WKT string.
 * Regex metacharacters in `paramName` are always escaped.
 */
export function extractWktParam(
  wkt: string,
  paramName: string,
  options?: ExtractWktParamOptions,
): number | null {
  const doubleQuoteOnly = options?.doubleQuoteOnly ?? options?.allowSingleQuotes === false;
  const escaped = paramName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const quotePattern = doubleQuoteOnly ? `"` : `["']`;
  const re = new RegExp(
    `PARAMETER\\s*\\[\\s*${quotePattern}${escaped}${quotePattern}\\s*,\\s*([+-]?\\d+(?:\\.\\d+)?)`,
    'i',
  );
  const match = wkt.match(re);
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) ? val : null;
}

/**
 * Extracts the primary CRS name from a `PROJCS[...]` or `GEOGCS[...]` WKT
 * declaration, returning `'Unknown CRS'` when absent (or empty after trimming
 * when `options.trim` is true).
 */
export function extractWktPrimaryName(
  wkt: string,
  options?: ExtractWktPrimaryNameOptions,
): string {
  const doubleQuoteOnly = options?.doubleQuoteOnly ?? options?.allowSingleQuotes === false;
  const trim = options?.trim ?? false;

  const projMatch = doubleQuoteOnly
    ? wkt.match(/PROJCS\s*\[\s*"([^"]+)"/i)
    : wkt.match(/PROJCS\s*\[\s*["']([^"']+)["']/i);
  if (projMatch) {
    return trim ? projMatch[1].trim() || 'Unknown CRS' : projMatch[1];
  }

  const gcsMatch = doubleQuoteOnly
    ? wkt.match(/GEOGCS\s*\[\s*"([^"]+)"/i)
    : wkt.match(/GEOGCS\s*\[\s*["']([^"']+)["']/i);
  if (gcsMatch) {
    return trim ? gcsMatch[1].trim() || 'Unknown CRS' : gcsMatch[1];
  }

  return 'Unknown CRS';
}

/**
 * Ensures a polygon coordinate ring of 3+ vertices is closed by appending
 * `[first[0], first[1]]` when the first and last positions differ.
 * Rings with fewer than 3 positions or already-closed rings are returned as-is.
 */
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

/**
 * Recursively maps every `[x, y]` coordinate position across all seven
 * GeoJSON geometry types (`Point`, `MultiPoint`, `LineString`,
 * `MultiLineString`, `Polygon`, `MultiPolygon`, and `GeometryCollection`).
 */
export function mapGeometryCoordinates(
  geometry: GeoJSON.Geometry,
  transform: (coord: [number, number]) => [number, number],
  options?: MapGeometryCoordinatesOptions,
): GeoJSON.Geometry {
  const preserveExtra = options?.preserveExtraProperties === true;
  const mapPos = (pos: number[]): [number, number] => {
    const [lng, lat] = transform([pos[0], pos[1]]);
    return [lng, lat];
  };

  switch (geometry.type) {
    case 'Point':
      return preserveExtra
        ? { ...geometry, coordinates: mapPos(geometry.coordinates) }
        : { type: 'Point', coordinates: mapPos(geometry.coordinates) };
    case 'MultiPoint':
      return preserveExtra
        ? { ...geometry, coordinates: geometry.coordinates.map(mapPos) }
        : { type: 'MultiPoint', coordinates: geometry.coordinates.map(mapPos) };
    case 'LineString':
      return preserveExtra
        ? { ...geometry, coordinates: geometry.coordinates.map(mapPos) }
        : { type: 'LineString', coordinates: geometry.coordinates.map(mapPos) };
    case 'MultiLineString':
      return preserveExtra
        ? {
            ...geometry,
            coordinates: geometry.coordinates.map((line) => line.map(mapPos)),
          }
        : {
            type: 'MultiLineString',
            coordinates: geometry.coordinates.map((line) => line.map(mapPos)),
          };
    case 'Polygon':
      return preserveExtra
        ? {
            ...geometry,
            coordinates: geometry.coordinates.map((ring) => ring.map(mapPos)),
          }
        : {
            type: 'Polygon',
            coordinates: geometry.coordinates.map((ring) => ring.map(mapPos)),
          };
    case 'MultiPolygon':
      return preserveExtra
        ? {
            ...geometry,
            coordinates: geometry.coordinates.map((poly) =>
              poly.map((ring) => ring.map(mapPos)),
            ),
          }
        : {
            type: 'MultiPolygon',
            coordinates: geometry.coordinates.map((poly) =>
              poly.map((ring) => ring.map(mapPos)),
            ),
          };
    case 'GeometryCollection':
      return preserveExtra
        ? {
            ...geometry,
            geometries: geometry.geometries.map((child) =>
              mapGeometryCoordinates(child, transform, options),
            ),
          }
        : {
            type: 'GeometryCollection',
            geometries: geometry.geometries.map((child) =>
              mapGeometryCoordinates(child, transform, options),
            ),
          };
    default:
      return geometry;
  }
}
