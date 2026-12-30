/**
 * ============================================================
 * FILE: src/utils/gisImportNormalizer.ts
 * PURPOSE:
 *   Thin, lazy-loaded client GIS upload helper that delegates all
 *   GeoJSON (.geojson, .json), KML (.kml), KMZ (.kmz), and zipped
 *   Shapefile (.zip) parsing, CRS reprojection, and geometry validation
 *   to the canonical server GIS endpoints (`/api/import/gis/preview`
 *   and `/api/import/gis/normalize`), plus shared pure GIS helpers
 *   reused by `src/server/services/gisUploadService.ts`.
 *
 * RESPONSIBILITIES:
 *   - Detect supported GIS file extensions and strip extensions cleanly.
 *   - Provide shared pure WKT parameter/name extraction, polygon ring
 *     closure, and GeoJSON coordinate mapping helpers for server GIS parsing.
 *   - Reject bare `.shp` uploads early with actionable `.zip` guidance.
 *   - Delegate GIS preview staging to `POST /api/import/gis/preview` and
 *     map overlay normalization to `POST /api/import/gis/normalize` via
 *     `fetchWithAuthRetry`, so a single hardened server codec governs
 *     all formats with zero client-server parser drift.
 *   - Map structured server validation error codes into `GisImportError`.
 *
 * ARCHITECTURE ROLE:
 *   Dynamically imported (lazy-loaded) by `src/pages/app/ImportPage.tsx`
 *   and `src/hooks/useTenantData.ts`. Shared pure helpers (format detection,
 *   WKT extraction, ring closure, coordinate mapping) are also imported by
 *   `src/server/services/gisUploadService.ts`.
 *
 * KEY ELEMENTS:
 *   - GisImportError, GisFileFormat
 *   - getFileExtension, detectGisFileFormat, stripGisExtension
 *   - extractWktParam, extractWktPrimaryName, ensureClosedRing, mapGeometryCoordinates
 *   - previewGisFileOnServer, normalizeGisFileOnServer
 *
 * DEPENDENCIES:
 *   - ./apiConfig (fetchWithAuthRetry)
 *   - ./csvImportUtils (ColumnMapping)
 *
 * DATA FLOW:
 *   Input: Browser File/Blob + filename
 *   Output: Server preview metadata (`uploadId`, CRS, headers, previewRows)
 *     or normalized overlay summary (`layerId`, `jobId`, `validationSummary`)
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Removed duplicated client binary `.shp`/`.dbf`/KML/ZIP
 *     parsers and unified all GIS parsing onto the server preview and
 *     normalize endpoints while preserving shared pure GIS helpers.
 *   - 2026-12-28: Exported extractWktParam, extractWktPrimaryName, ensureClosedRing,
 *     and mapGeometryCoordinates (with WKT matching/trimming options) for reuse by
 *     src/server/services/gisUploadService.ts.
 *   - 2026-12-26: Initial implementation for browser-side GIS normalization.
 *
 * AI AGENT NOTES:
 *   - Offline client-side Shapefile parsing is intentionally unsupported;
 *     all GIS parsing runs through the authoritative server codec in
 *     `src/server/services/gisUploadService.ts`.
 * ============================================================
 */

import type { ColumnMapping } from './csvImportUtils';

export type GisFileFormat = 'geojson' | 'kml' | 'kmz' | 'shapefile';

export const GIS_MAX_FEATURES = 10_000;
export const GIS_MAX_COLUMNS = 100;

export type GisImportErrorCode =
  | 'UNSUPPORTED_FORMAT'
  | 'CORRUPTED_ARCHIVE'
  | 'EMPTY_DATASET'
  | 'TOO_MANY_FEATURES'
  | 'UNSUPPORTED_CRS'
  | 'INVALID_COORDINATES'
  | 'PARSE_ERROR'
  | 'UPLOAD_ERROR';

export class GisImportError extends Error {
  readonly code: GisImportErrorCode;
  readonly serverCode?: string;
  readonly statusCode?: number;

  constructor(
    code: GisImportErrorCode,
    message: string,
    options?: { cause?: unknown; serverCode?: string; statusCode?: number },
  ) {
    super(message, options);
    this.name = 'GisImportError';
    this.code = code;
    this.serverCode = options?.serverCode;
    this.statusCode = options?.statusCode;
  }
}

export interface ServerGisCrsInfo {
  name: string;
  epsg: string | null;
  reprojected: boolean;
  southOriented: boolean;
}

export interface ServerGisInvalidFeature {
  index: number;
  reason: string;
}

export interface ServerGisValidationSummary {
  total: number;
  valid: number;
  invalidCount: number;
  missingErfNumber: number;
  missingMunicipality: number;
  missingZoning: number;
  errors: string[];
}

export interface ServerGisPreviewResult {
  uploadId: string;
  fileName: string;
  format: GisFileFormat;
  crs: ServerGisCrsInfo;
  totalFeatureCount: number;
  validFeatureCount: number;
  invalidFeatures: ServerGisInvalidFeature[];
  headers: string[];
  suggestedMapping: ColumnMapping;
  previewRows: Array<Record<string, string | number | boolean | null>>;
  validationSummary: ServerGisValidationSummary;
}

export interface ServerGisNormalizeResult {
  layerId: string | null;
  jobId: string | null;
  layerName: string;
  fileName: string;
  format: GisFileFormat;
  crs: ServerGisCrsInfo;
  totalFeatureCount: number;
  validFeatureCount: number;
  invalidCount: number;
  validationSummary: ServerGisValidationSummary;
  warning?: string;
}

export type GisFetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface ExtractWktParamOptions {
  doubleQuoteOnly?: boolean;
}

export interface ExtractWktPrimaryNameOptions {
  doubleQuoteOnly?: boolean;
  trim?: boolean;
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

async function resolveDefaultFetch(): Promise<GisFetchFn> {
  const { fetchWithAuthRetry } = await import('./apiConfig');
  return fetchWithAuthRetry;
}

function assertSupportedUploadFileName(fileName: string): GisFileFormat {
  const ext = getFileExtension(fileName);
  if (ext === '.shp') {
    throw new GisImportError(
      'UNSUPPORTED_FORMAT',
      'Shapefiles must be uploaded as a .zip archive containing the .shp and .dbf files (plus optional .prj/.cpg).',
    );
  }
  const format = detectGisFileFormat(fileName);
  if (!format) {
    throw new GisImportError(
      'UNSUPPORTED_FORMAT',
      `Unsupported file format "${ext || fileName}". Supported GIS formats: .geojson, .json, .kml, .kmz, and zipped Shapefile (.zip).`,
    );
  }
  return format;
}

function mapServerErrorCode(serverCode: string | undefined): GisImportErrorCode {
  switch (serverCode) {
    case 'UNSUPPORTED_FORMAT':
      return 'UNSUPPORTED_FORMAT';
    case 'CORRUPT_ARCHIVE':
    case 'EMPTY_ARCHIVE':
    case 'UNSAFE_ARCHIVE_PATH':
    case 'ARCHIVE_ENTRY_LIMIT_EXCEEDED':
    case 'ARCHIVE_SIZE_LIMIT_EXCEEDED':
    case 'SUSPICIOUS_ARCHIVE_RATIO':
      return 'CORRUPTED_ARCHIVE';
    case 'EMPTY_DATASET':
    case 'EMPTY_FILE':
      return 'EMPTY_DATASET';
    case 'FEATURE_LIMIT_EXCEEDED':
      return 'TOO_MANY_FEATURES';
    case 'UNSUPPORTED_CRS':
      return 'UNSUPPORTED_CRS';
    case 'INVALID_GEOMETRY':
      return 'INVALID_COORDINATES';
    case 'INVALID_KML':
    case 'INVALID_KMZ':
    case 'INVALID_GEOJSON':
    case 'INVALID_SHAPEFILE':
    case 'INCOMPLETE_SHAPEFILE':
    case 'UNSAFE_XML_ENTITY':
      return 'PARSE_ERROR';
    default:
      return 'UPLOAD_ERROR';
  }
}

/**
 * Upload a GIS file to the canonical server preview endpoint (`POST /api/import/gis/preview`).
 * The server parses, validates, reprojects, and stages the dataset in durable object storage.
 */
export async function previewGisFileOnServer(
  file: File | Blob,
  options?: { fileName?: string; fetchImpl?: GisFetchFn },
): Promise<ServerGisPreviewResult> {
  const fileName = options?.fileName ?? (file instanceof File ? file.name : 'upload.geojson');
  const expectedFormat = assertSupportedUploadFileName(fileName);

  const formData = new FormData();
  formData.append('file', file, fileName);

  const fetchFn = options?.fetchImpl ?? (await resolveDefaultFetch());
  const res = await fetchFn('/api/import/gis/preview', {
    method: 'POST',
    body: formData,
  });

  const body = (await res.json().catch(() => ({}))) as Partial<ServerGisPreviewResult> & {
    error?: { code?: string; message?: string };
  };

  if (!res.ok || !body.uploadId) {
    throw new GisImportError(
      mapServerErrorCode(body?.error?.code),
      body?.error?.message || `GIS pre-flight validation failed (HTTP ${res.status}).`,
      { serverCode: body?.error?.code, statusCode: res.status },
    );
  }

  return {
    uploadId: body.uploadId,
    fileName: body.fileName ?? fileName,
    format: body.format ?? expectedFormat,
    crs: body.crs ?? {
      name: 'WGS 84 (EPSG:4326)',
      epsg: 'EPSG:4326',
      reprojected: false,
      southOriented: false,
    },
    totalFeatureCount: body.totalFeatureCount ?? 0,
    validFeatureCount: body.validFeatureCount ?? 0,
    invalidFeatures: body.invalidFeatures ?? [],
    headers: body.headers ?? [],
    suggestedMapping: body.suggestedMapping ?? {},
    previewRows: body.previewRows ?? [],
    validationSummary: body.validationSummary ?? {
      total: body.totalFeatureCount ?? 0,
      valid: body.validFeatureCount ?? 0,
      invalidCount: body.invalidFeatures?.length ?? 0,
      missingErfNumber: 0,
      missingMunicipality: 0,
      missingZoning: 0,
      errors: [],
    },
  };
}

/**
 * Upload a GIS file to the canonical server overlay normalizer (`POST /api/import/gis/normalize`).
 * Optionally triggers background CoCT cadastre enrichment updating the same canonical layer record.
 */
export async function normalizeGisFileOnServer(
  file: File | Blob,
  options?: {
    fileName?: string;
    layerName?: string;
    enrichWithCoct?: boolean;
    fetchImpl?: GisFetchFn;
  },
): Promise<ServerGisNormalizeResult> {
  const fileName = options?.fileName ?? (file instanceof File ? file.name : 'upload.geojson');
  const expectedFormat = assertSupportedUploadFileName(fileName);

  const formData = new FormData();
  formData.append('file', file, fileName);
  if (options?.layerName && options.layerName.trim()) {
    formData.append('layerName', options.layerName.trim());
  }
  if (options?.enrichWithCoct) {
    formData.append('enrichWithCoct', 'true');
  }

  const fetchFn = options?.fetchImpl ?? (await resolveDefaultFetch());
  const res = await fetchFn('/api/import/gis/normalize', {
    method: 'POST',
    body: formData,
  });

  const body = (await res.json().catch(() => ({}))) as Partial<ServerGisNormalizeResult> & {
    error?: { code?: string; message?: string };
  };

  if (!res.ok) {
    throw new GisImportError(
      mapServerErrorCode(body?.error?.code),
      body?.error?.message || `Layer upload failed (HTTP ${res.status}).`,
      { serverCode: body?.error?.code, statusCode: res.status },
    );
  }

  return {
    layerId: body.layerId ?? null,
    jobId: body.jobId ?? null,
    layerName: body.layerName ?? stripGisExtension(fileName),
    fileName: body.fileName ?? fileName,
    format: body.format ?? expectedFormat,
    crs: body.crs ?? {
      name: 'WGS 84 (EPSG:4326)',
      epsg: 'EPSG:4326',
      reprojected: false,
      southOriented: false,
    },
    totalFeatureCount: body.totalFeatureCount ?? 0,
    validFeatureCount: body.validFeatureCount ?? 0,
    invalidCount: body.invalidCount ?? 0,
    validationSummary: body.validationSummary ?? {
      total: body.totalFeatureCount ?? 0,
      valid: body.validFeatureCount ?? 0,
      invalidCount: body.invalidCount ?? 0,
      missingErfNumber: 0,
      missingMunicipality: 0,
      missingZoning: 0,
      errors: [],
    },
    ...(body.warning ? { warning: body.warning } : {}),
  };
}
