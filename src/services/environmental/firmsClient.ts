/**
 * ============================================================
 * FILE: src/services/environmental/firmsClient.ts
 * PURPOSE:
 *   Shared server-side NASA EOSDIS FIRMS client for live VIIRS thermal
 *   anomaly CSV fetching, bounding-box querying, response-size bounds,
 *   timeout enforcement, and deterministic GeoJSON/CSV normalization.
 *
 * RESPONSIBILITIES:
 *   - Build bounded NASA FIRMS area CSV URLs for Western Cape monitoring.
 *   - Enforce AbortSignal timeouts and maximum response byte limits.
 *   - Parse acq_date, acq_time, ISO-8601 acq_datetime, and bright_ti4
 *     (mapped to brightness and brightnessKelvin) without fabricating data.
 *   - Validate EPSG:4326 [longitude, latitude] coordinates and reject Null Island.
 *   - Fail closed with typed FirmsClientError on missing API keys or upstream errors.
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for NASA FIRMS transport and parsing, consumed by
 *   both src/services/environmental/wildfireRiskService.ts and
 *   src/server/routes/contextRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - fetchFirmsHotspots()
 *   - parseFirmsCsv()
 *   - parseFirmsPayload()
 *   - parseFirmsAcquisitionDatetime()
 *   - toFirmsFeatureCollection()
 *   - FirmsClientError
 *
 * DEPENDENCIES:
 *   - Standard Web Fetch API (fetch, Response, AbortSignal, TextEncoder).
 *
 * DATA FLOW:
 *   Input: FIRMS query options (mapKey or explicit endpoint, bbox, dayRange, timeoutMs).
 *   Output: normalized FirmsDetection[] and redacted provenance endpoint.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from contextRoutes.ts and wildfireRiskService.ts to
 *     eliminate duplicate FIRMS parsers, relative URL failures, and silent 200 fallbacks.
 *
 * AI AGENT NOTES:
 *   - Never log or emit FIRMS_MAP_KEY in provenance or error payloads.
 *   - Never fabricate timestamps (no new Date().toISOString() fallback).
 *   - Keep all coordinates in EPSG:4326 [longitude, latitude] order.
 * ============================================================
 */

export const WESTERN_CAPE_BBOX: readonly [number, number, number, number] = [17.5, -35.0, 24.5, -30.5];
export const DEFAULT_FIRMS_SOURCE = 'VIIRS_NOAA20_NRT';
export const DEFAULT_FIRMS_DAY_RANGE = 1;
export const DEFAULT_FIRMS_TIMEOUT_MS = 4_000;
export const MAX_FIRMS_RESPONSE_BYTES = 1_000_000;

export type FirmsClientErrorReason =
  | 'missing_api_key'
  | 'timeout'
  | 'upstream_error'
  | 'invalid_response';

export class FirmsClientError extends Error {
  public readonly reason: FirmsClientErrorReason;
  public readonly statusCode?: number;

  public constructor(reason: FirmsClientErrorReason, message: string, statusCode?: number) {
    super(message);
    this.name = 'FirmsClientError';
    this.reason = reason;
    this.statusCode = statusCode;
  }
}

export interface FirmsDetection {
  id: string;
  coordinates: [number, number]; // EPSG:4326 [longitude, latitude]
  acqDate?: string;
  acqTime?: string;
  acqDatetime?: string;
  brightTi4?: number;
  brightnessKelvin?: number;
  confidence: string;
  satellite: string;
}

export interface FirmsGeoJsonFeature {
  type: 'Feature';
  id: string;
  geometry: {
    type: 'Point';
    coordinates: [number, number];
  };
  properties: {
    acq_date: string | null;
    acq_time: string | null;
    acq_datetime: string | null;
    bright_ti4: number | null;
    brightness: number | null;
    brightnessKelvin: number | null;
    confidence: string;
    satellite: string;
  };
}

export interface FirmsFeatureCollection {
  type: 'FeatureCollection';
  features: FirmsGeoJsonFeature[];
}

export interface FirmsFetchOptions {
  endpoint?: string;
  mapKey?: string;
  bbox?: readonly [number, number, number, number];
  source?: string;
  dayRange?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxResponseBytes?: number;
  defaultSatellite?: string;
}

export interface FirmsFetchResult {
  detections: FirmsDetection[];
  endpoint: string;
}

function parseFiniteNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function isValidCoordinatePair(longitude: number | undefined, latitude: number | undefined): boolean {
  if (longitude === undefined || latitude === undefined) return false;
  if (longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) return false;
  if (Math.abs(longitude) < 0.001 && Math.abs(latitude) < 0.001) return false;
  return true;
}

/**
 * Normalize NASA FIRMS `acq_time` (1-4 digit UTC HHMM) to zero-padded 4-digit string.
 * Returns undefined if empty or out of valid 00:00..23:59 range.
 */
export function normalizeFirmsAcqTime(rawTime: unknown): string | undefined {
  if (rawTime === null || rawTime === undefined) return undefined;
  const trimmed = String(rawTime).trim();
  if (!trimmed) return undefined;
  if (!/^\d{1,4}$/.test(trimmed)) return undefined;
  const padded = trimmed.padStart(4, '0');
  const hours = Number(padded.slice(0, 2));
  const minutes = Number(padded.slice(2, 4));
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return undefined;
  return padded;
}

/**
 * Derive an ISO-8601 UTC acquisition timestamp from FIRMS fields (`acq_datetime`,
 * `acquisitionDate`, or `acq_date` + optional `acq_time`). Returns undefined if
 * missing or invalid — never fabricates a timestamp.
 */
export function parseFirmsAcquisitionDatetime(
  rawAcqDate: unknown,
  rawAcqTime?: unknown,
  rawAcqDatetime?: unknown,
): { acqDate?: string; acqTime?: string; acqDatetime?: string } {
  const acqDateStr = rawAcqDate === null || rawAcqDate === undefined ? '' : String(rawAcqDate).trim();
  const acqTimeProvided = rawAcqTime !== null && rawAcqTime !== undefined && String(rawAcqTime).trim() !== '';
  const normalizedTime = normalizeFirmsAcqTime(rawAcqTime);

  if (rawAcqDatetime !== null && rawAcqDatetime !== undefined) {
    const dtStr = String(rawAcqDatetime).trim();
    if (dtStr) {
      const parsed = Date.parse(dtStr);
      if (Number.isFinite(parsed)) {
        const iso = new Date(parsed).toISOString();
        return {
          acqDate: acqDateStr || iso.slice(0, 10),
          acqTime: normalizedTime ?? `${iso.slice(11, 13)}${iso.slice(14, 16)}`,
          acqDatetime: iso,
        };
      }
    }
  }

  if (!acqDateStr) {
    return {};
  }

  // Standard NASA FIRMS YYYY-MM-DD date format
  if (/^\d{4}-\d{2}-\d{2}$/.test(acqDateStr)) {
    // If acq_time was supplied but malformed, reject timestamp rather than silently shifting to midnight.
    if (acqTimeProvided && !normalizedTime) {
      return { acqDate: acqDateStr };
    }
    const hh = normalizedTime ? normalizedTime.slice(0, 2) : '00';
    const mm = normalizedTime ? normalizedTime.slice(2, 4) : '00';
    const candidate = `${acqDateStr}T${hh}:${mm}:00.000Z`;
    const parsed = Date.parse(candidate);
    if (!Number.isFinite(parsed)) {
      return {};
    }
    return {
      acqDate: acqDateStr,
      acqTime: normalizedTime,
      acqDatetime: new Date(parsed).toISOString(),
    };
  }

  // Fallback for full ISO-8601 strings passed inside acq_date / acquisitionDate
  const parsed = Date.parse(acqDateStr);
  if (Number.isFinite(parsed)) {
    const iso = new Date(parsed).toISOString();
    return {
      acqDate: iso.slice(0, 10),
      acqTime: normalizedTime ?? `${iso.slice(11, 13)}${iso.slice(14, 16)}`,
      acqDatetime: iso,
    };
  }

  return {};
}

function formatBbox(bbox: readonly [number, number, number, number]): string {
  return bbox.map((coord) => (Number.isInteger(coord) ? coord.toFixed(1) : String(coord))).join(',');
}

export function buildFirmsAreaCsvUrl(params: {
  mapKey: string;
  source?: string;
  bbox?: readonly [number, number, number, number];
  dayRange?: number;
}): string {
  const source = params.source ?? DEFAULT_FIRMS_SOURCE;
  const bbox = params.bbox ?? WESTERN_CAPE_BBOX;
  const dayRange = params.dayRange ?? DEFAULT_FIRMS_DAY_RANGE;
  return `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(params.mapKey)}/${source}/${formatBbox(bbox)}/${dayRange}`;
}

export function redactFirmsEndpoint(params: {
  source?: string;
  bbox?: readonly [number, number, number, number];
  dayRange?: number;
}): string {
  const source = params.source ?? DEFAULT_FIRMS_SOURCE;
  const bbox = params.bbox ?? WESTERN_CAPE_BBOX;
  const dayRange = params.dayRange ?? DEFAULT_FIRMS_DAY_RANGE;
  return `https://firms.modaps.eosdis.nasa.gov/api/area/csv/[REDACTED]/${source}/${formatBbox(bbox)}/${dayRange}`;
}

export async function readBoundedResponse(
  response: Response,
  maxBytes: number = MAX_FIRMS_RESPONSE_BYTES,
): Promise<string> {
  const contentLengthHeader = response.headers?.get?.('content-length') ?? null;
  if (contentLengthHeader !== null && contentLengthHeader.trim() !== '') {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new FirmsClientError('invalid_response', 'FIRMS response exceeded the size limit.');
    }
  }
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new FirmsClientError('invalid_response', 'FIRMS response exceeded the size limit.');
  }
  return text;
}

export function normalizeFirmsRecord(
  raw: Record<string, unknown>,
  index: number,
  defaultSatellite: string = 'VIIRS_NOAA20',
): FirmsDetection | null {
  const geometry = raw.geometry as { coordinates?: unknown } | undefined;
  const properties = (raw.properties as Record<string, unknown> | undefined) ?? raw;
  const coordinates = Array.isArray(geometry?.coordinates)
    ? geometry.coordinates
    : [
        properties.longitude ?? properties.lon ?? properties.lng,
        properties.latitude ?? properties.lat,
      ];

  const longitude = parseFiniteNumber(coordinates[0]);
  const latitude = parseFiniteNumber(coordinates[1]);
  if (!isValidCoordinatePair(longitude, latitude)) {
    return null;
  }

  const { acqDate, acqTime, acqDatetime } = parseFirmsAcquisitionDatetime(
    properties.acq_date ?? properties.acquisitionDate,
    properties.acq_time,
    properties.acq_datetime,
  );

  const brightTi4 = parseFiniteNumber(properties.bright_ti4);
  const brightnessKelvin = parseFiniteNumber(
    properties.bright_ti4
      ?? properties.brightness
      ?? properties.brightnessKelvin
      ?? properties.brightness_kelvin,
  );

  const rawConfidence = properties.confidence;
  const confidence =
    rawConfidence !== undefined && rawConfidence !== null && String(rawConfidence).trim() !== ''
      ? String(rawConfidence).trim()
      : 'nominal';

  const rawSatellite = properties.satellite;
  const satellite =
    rawSatellite !== undefined && rawSatellite !== null && String(rawSatellite).trim() !== ''
      ? String(rawSatellite).trim()
      : defaultSatellite;

  return {
    id: String(raw.id ?? properties.id ?? `firms-${index}`),
    coordinates: [longitude!, latitude!],
    acqDate,
    acqTime,
    acqDatetime,
    brightTi4,
    brightnessKelvin,
    confidence,
    satellite,
  };
}

export function parseFirmsCsv(
  text: string,
  defaultSatellite: string = 'VIIRS_NOAA20',
): FirmsDetection[] {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  if (lines.length < 2) return [];

  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const detections: FirmsDetection[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const raw: Record<string, string | undefined> = {};
    for (let j = 0; j < headers.length; j++) {
      raw[headers[j]] = cols[j]?.trim();
    }
    const detection = normalizeFirmsRecord(raw, i - 1, defaultSatellite);
    if (detection) {
      detections.push(detection);
    }
  }

  return detections;
}

export function parseFirmsPayload(
  text: string,
  contentType: string | null,
  defaultSatellite: string = 'VIIRS_NOAA20',
): FirmsDetection[] {
  try {
    if (contentType?.includes('json') || text.trimStart().startsWith('{')) {
      const payload = JSON.parse(text) as { features?: unknown[] };
      if (!Array.isArray(payload.features)) {
        throw new FirmsClientError('invalid_response', 'FIRMS JSON response did not contain features.');
      }
      return payload.features
        .map((feature, index) =>
          normalizeFirmsRecord((feature || {}) as Record<string, unknown>, index, defaultSatellite),
        )
        .filter((item): item is FirmsDetection => item !== null);
    }
    return parseFirmsCsv(text, defaultSatellite);
  } catch (error) {
    if (error instanceof FirmsClientError) throw error;
    throw new FirmsClientError('invalid_response', 'FIRMS response could not be parsed.');
  }
}

export function toFirmsFeatureCollection(detections: FirmsDetection[]): FirmsFeatureCollection {
  return {
    type: 'FeatureCollection',
    features: detections.map((detection) => ({
      type: 'Feature',
      id: detection.id,
      geometry: {
        type: 'Point',
        coordinates: detection.coordinates,
      },
      properties: {
        acq_date: detection.acqDate ?? null,
        acq_time: detection.acqTime ?? null,
        acq_datetime: detection.acqDatetime ?? null,
        bright_ti4: detection.brightTi4 ?? null,
        brightness: detection.brightnessKelvin ?? null,
        brightnessKelvin: detection.brightnessKelvin ?? null,
        confidence: detection.confidence,
        satellite: detection.satellite,
      },
    })),
  };
}

export async function fetchFirmsHotspots(options: FirmsFetchOptions = {}): Promise<FirmsFetchResult> {
  const explicitEndpoint = options.endpoint?.trim() || undefined;
  const source = options.source ?? DEFAULT_FIRMS_SOURCE;
  const bbox = options.bbox ?? WESTERN_CAPE_BBOX;
  const dayRange = options.dayRange ?? DEFAULT_FIRMS_DAY_RANGE;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_FIRMS_TIMEOUT_MS;
  const maxResponseBytes = options.maxResponseBytes ?? MAX_FIRMS_RESPONSE_BYTES;
  const defaultSatellite = options.defaultSatellite ?? 'VIIRS_NOAA20';

  let requestUrl: string;
  let provenanceEndpoint: string;

  if (explicitEndpoint) {
    requestUrl = explicitEndpoint;
    provenanceEndpoint = explicitEndpoint;
  } else {
    const mapKey = options.mapKey !== undefined ? options.mapKey.trim() : (process.env.FIRMS_MAP_KEY?.trim() ?? '');
    if (!mapKey) {
      throw new FirmsClientError(
        'missing_api_key',
        'FIRMS_MAP_KEY is not configured in the server environment.',
      );
    }
    requestUrl = buildFirmsAreaCsvUrl({ mapKey, source, bbox, dayRange });
    provenanceEndpoint = redactFirmsEndpoint({ source, bbox, dayRange });
  }

  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response;
  try {
    response = await fetchImpl(requestUrl, { signal });
  } catch (error) {
    if (
      signal.aborted
      || (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
    ) {
      throw new FirmsClientError('timeout', 'NASA FIRMS request timed out.');
    }
    throw new FirmsClientError(
      'upstream_error',
      error instanceof Error ? error.message : 'NASA FIRMS upstream request failed.',
    );
  }

  if (!response.ok) {
    throw new FirmsClientError(
      'upstream_error',
      `NASA FIRMS returned HTTP ${response.status}.`,
      response.status,
    );
  }

  const bodyText = await readBoundedResponse(response, maxResponseBytes);
  const contentType = response.headers?.get?.('content-type') ?? null;
  const detections = parseFirmsPayload(bodyText, contentType, defaultSatellite);

  return {
    detections,
    endpoint: provenanceEndpoint,
  };
}
