/**
 * ============================================================
 * FILE: src/services/environmental/firmsClient.ts
 * PURPOSE:
 *   Shared server-side NASA EOSDIS FIRMS VIIRS client and CSV-to-GeoJSON
 *   normalizer used by both GET /api/context/fires and wildfireRiskService.
 *
 * RESPONSIBILITIES:
 *   - Build NASA FIRMS Area CSV URLs for the Western Cape bounding box.
 *   - Enforce explicit API key presence (fail-closed, never keyless 200 empty).
 *   - Apply strict timeout and response-size bounds to upstream FIRMS calls.
 *   - Parse FIRMS CSV rows into EPSG:4326 GeoJSON Point features preserving
 *     acq_date, acq_time, acq_datetime, bright_ti4, brightness, confidence,
 *     and satellite without fabricating missing timestamps.
 *
 * ARCHITECTURE ROLE:
 *   Shared server transport and parser eliminating duplicate FIRMS logic and
 *   relative '/api/context/fires' server-side fetch failures.
 *
 * KEY ELEMENTS:
 *   - buildFirmsAreaCsvUrl()
 *   - combineFirmsAcquisitionDateTime()
 *   - parseFirmsCsvToGeoJson()
 *   - fetchFirmsGeoJson()
 *   - FirmsClientError
 *
 * DEPENDENCIES:
 *   - Standard Fetch API and AbortSignal.timeout.
 *
 * DATA FLOW:
 *   Input: FIRMS_MAP_KEY (or explicit URL), optional fetchImpl and timeoutMs.
 *   Output: GeoJSON FeatureCollection with full FIRMS acquisition metadata.
 *
 * CHANGE NOTES:
 *   - Created for Phase 1 wildfire pipeline contract remediation.
 *
 * AI AGENT NOTES:
 *   - Never fabricate timestamps when acq_date is missing.
 *   - Always emit Point geometry coordinates in EPSG:4326 [longitude, latitude].
 * ============================================================
 */

export const WESTERN_CAPE_FIRMS_BBOX = '17.5,-35.0,24.5,-30.5';
export const DEFAULT_FIRMS_SOURCE = 'VIIRS_NOAA20_NRT';
export const DEFAULT_FIRMS_DAYS = 1;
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

  public constructor(
    reason: FirmsClientErrorReason,
    message: string,
    statusCode?: number,
  ) {
    super(message);
    this.name = 'FirmsClientError';
    this.reason = reason;
    this.statusCode = statusCode;
  }
}

export interface FirmsGeoJsonFeature {
  type: 'Feature';
  id: string;
  geometry: {
    type: 'Point';
    coordinates: [number, number];
  };
  properties: {
    brightness: number | null;
    bright_ti4: number | null;
    confidence: string;
    satellite: string;
    acq_date: string | null;
    acq_time: string | null;
    acq_datetime: string | null;
  };
}

export interface FirmsGeoJsonCollection {
  type: 'FeatureCollection';
  features: FirmsGeoJsonFeature[];
}

export interface FetchFirmsGeoJsonOptions {
  apiKey?: string;
  source?: string;
  bbox?: string;
  days?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

export function buildFirmsAreaCsvUrl(
  apiKey: string,
  options: { source?: string; bbox?: string; days?: number } = {},
): string {
  const source = options.source ?? DEFAULT_FIRMS_SOURCE;
  const bbox = options.bbox ?? WESTERN_CAPE_FIRMS_BBOX;
  const days = options.days ?? DEFAULT_FIRMS_DAYS;
  return `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${apiKey}/${source}/${bbox}/${days}`;
}

/**
 * Combines NASA FIRMS `acq_date` (YYYY-MM-DD) and optional `acq_time` (HHMM / HMM)
 * into a canonical UTC ISO-8601 string. Returns null if `acq_date` is missing or invalid.
 */
export function combineFirmsAcquisitionDateTime(
  acqDate?: unknown,
  acqTime?: unknown,
): string | null {
  const dateStr = typeof acqDate === 'string' ? acqDate.trim() : '';
  if (!dateStr) return null;

  // If already a full ISO timestamp, validate and return it directly.
  if (dateStr.includes('T')) {
    const parsed = Date.parse(dateStr);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }

  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!dateMatch) {
    const parsed = Date.parse(dateStr);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }

  const rawTime = acqTime === undefined || acqTime === null ? '' : String(acqTime).trim();
  const digits = rawTime.replace(/\D/g, '');
  let hours = 0;
  let minutes = 0;
  if (digits.length > 0 && digits.length <= 4) {
    const padded = digits.padStart(4, '0');
    const parsedHours = Number.parseInt(padded.slice(0, 2), 10);
    const parsedMinutes = Number.parseInt(padded.slice(2, 4), 10);
    if (parsedHours >= 0 && parsedHours <= 23 && parsedMinutes >= 0 && parsedMinutes <= 59) {
      hours = parsedHours;
      minutes = parsedMinutes;
    }
  }

  const isoCandidate = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}T${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00.000Z`;
  const parsed = Date.parse(isoCandidate);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function normalizeAcqTime(raw?: string): string | null {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length > 0 && digits.length <= 4) {
    return digits.padStart(4, '0');
  }
  return trimmed;
}

function parseFiniteNumber(raw?: string): number | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const value = Number.parseFloat(trimmed);
  return Number.isFinite(value) ? value : null;
}

/**
 * Parses NASA FIRMS Area CSV text into a GeoJSON FeatureCollection with
 * EPSG:4326 [longitude, latitude] Point features and full acquisition fields.
 */
export function parseFirmsCsvToGeoJson(csvText: string): FirmsGeoJsonCollection {
  const lines = csvText.trim().split(/\r?\n/);
  const features: FirmsGeoJsonFeature[] = [];

  if (lines.length <= 1) {
    return { type: 'FeatureCollection', features };
  }

  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const latIdx = headers.indexOf('latitude');
  const lonIdx = headers.indexOf('longitude');
  const brightTi4Idx = headers.indexOf('bright_ti4');
  const brightnessIdx = headers.indexOf('brightness');
  const confIdx = headers.indexOf('confidence');
  const satIdx = headers.indexOf('satellite');
  const acqDateIdx = headers.indexOf('acq_date');
  const acqTimeIdx = headers.indexOf('acq_time');

  if (latIdx < 0 || lonIdx < 0) {
    return { type: 'FeatureCollection', features };
  }

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(',').map((c) => c.trim());
    if (cols.length <= Math.max(latIdx, lonIdx)) continue;

    const fLat = Number.parseFloat(cols[latIdx]);
    const fLon = Number.parseFloat(cols[lonIdx]);
    if (
      !Number.isFinite(fLat) ||
      !Number.isFinite(fLon) ||
      fLon < -180 ||
      fLon > 180 ||
      fLat < -90 ||
      fLat > 90
    ) {
      continue;
    }

    const brightTi4 = brightTi4Idx >= 0 ? parseFiniteNumber(cols[brightTi4Idx]) : null;
    const brightnessFallback = brightnessIdx >= 0 ? parseFiniteNumber(cols[brightnessIdx]) : null;
    const brightness = brightTi4 ?? brightnessFallback;
    const acqDate = acqDateIdx >= 0 && cols[acqDateIdx] ? cols[acqDateIdx] : null;
    const acqTime = acqTimeIdx >= 0 ? normalizeAcqTime(cols[acqTimeIdx]) : null;
    const acqDatetime = combineFirmsAcquisitionDateTime(acqDate, acqTime);
    const confidence = confIdx >= 0 && cols[confIdx] ? cols[confIdx] : 'nominal';
    const satellite = satIdx >= 0 && cols[satIdx] ? cols[satIdx] : 'VIIRS_NOAA20';

    features.push({
      type: 'Feature',
      id: `firms-${i - 1}`,
      geometry: {
        type: 'Point',
        coordinates: [fLon, fLat],
      },
      properties: {
        brightness,
        bright_ti4: brightTi4 ?? brightnessFallback,
        confidence,
        satellite,
        acq_date: acqDate,
        acq_time: acqTime,
        acq_datetime: acqDatetime,
      },
    });
  }

  return { type: 'FeatureCollection', features };
}

/**
 * Fetches live NASA FIRMS VIIRS NRT detections and returns a normalized
 * GeoJSON FeatureCollection. Fails closed with FirmsClientError when
 * FIRMS_MAP_KEY is missing or upstream fails.
 */
export async function fetchFirmsGeoJson(
  options: FetchFirmsGeoJsonOptions = {},
): Promise<{ collection: FirmsGeoJsonCollection; endpoint: string }> {
  const apiKey = (options.apiKey ?? process.env.FIRMS_MAP_KEY ?? '').trim();
  if (!apiKey) {
    throw new FirmsClientError(
      'missing_api_key',
      'FIRMS_MAP_KEY is not configured in the server environment.',
    );
  }

  const url = buildFirmsAreaCsvUrl(apiKey, {
    source: options.source,
    bbox: options.bbox,
    days: options.days,
  });
  const redactedEndpoint = buildFirmsAreaCsvUrl('[REDACTED]', {
    source: options.source,
    bbox: options.bbox,
    days: options.days,
  });

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_FIRMS_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_FIRMS_RESPONSE_BYTES;
  const signal = AbortSignal.timeout(timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(url, { signal });
  } catch (error) {
    if (
      signal.aborted ||
      (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
    ) {
      throw new FirmsClientError('timeout', 'NASA FIRMS request timed out.');
    }
    throw new FirmsClientError('upstream_error', 'NASA FIRMS upstream request failed.');
  }

  if (!response.ok) {
    throw new FirmsClientError(
      'upstream_error',
      `NASA FIRMS returned HTTP ${response.status}.`,
      response.status,
    );
  }

  const contentLength = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new FirmsClientError('invalid_response', 'NASA FIRMS response exceeded the size limit.');
  }

  const csvText = await response.text();
  if (new TextEncoder().encode(csvText).byteLength > maxBytes) {
    throw new FirmsClientError('invalid_response', 'NASA FIRMS response exceeded the size limit.');
  }

  return {
    collection: parseFirmsCsvToGeoJson(csvText),
    endpoint: redactedEndpoint,
  };
}
