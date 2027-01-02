/**
 * ============================================================
 * FILE: src/server/services/firmsLoader.ts
 * PURPOSE:
 *   Shared server-side NASA EOSDIS FIRMS VIIRS CSV loader and parser
 *   used by both GET /api/context/fires and wildfireRiskService.
 *
 * RESPONSIBILITIES:
 *   - Fetch NASA FIRMS VIIRS NRT CSV using server-only FIRMS_MAP_KEY.
 *   - Enforce AbortSignal timeout and response byte-size bounds.
 *   - Parse latitude, longitude, bright_ti4, brightness, confidence,
 *     satellite, acq_date, and acq_time into normalized records with
 *     UTC ISO acq_datetime timestamps.
 *   - Validate EPSG:4326 bounds and reject Null-Island [0, 0] rows.
 *   - Fail loud with typed FirmsLoaderError reasons without fabricating fires.
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for server-side FIRMS fetching and CSV
 *   normalization, eliminating HTTP loopback calls and contract drift.
 *
 * KEY ELEMENTS:
 *   - FirmsNormalizedRecord
 *   - FirmsLoaderError
 *   - buildFirmsIsoDatetime()
 *   - buildFirmsProvenanceEndpoint()
 *   - parseFirmsCsv()
 *   - loadFirmsRecords()
 *
 * DEPENDENCIES:
 *   - Global fetch / AbortSignal (Node 20+ / 24+)
 *   - process.env.FIRMS_MAP_KEY (server-only)
 *
 * DATA FLOW:
 *   Input: optional timeout, byte limit, dataset, bbox, dayRange, fetchImpl.
 *   Output: normalized FirmsNormalizedRecord[] with UTC acq_datetime.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Default FIRMS NRT dayRange to 3 (72-hour active window) and
 *     expose buildFirmsProvenanceEndpoint() so provenance reports /3.
 *   - 2026-12-30: Extracted shared server-side FIRMS loader so both
 *     contextRoutes.ts and wildfireRiskService.ts share one CSV parser
 *     and in-process fetch path without exposing FIRMS_MAP_KEY.
 *
 * AI AGENT NOTES:
 *   - Never include FIRMS_MAP_KEY in returned provenance strings or errors.
 *   - Never convert missing keys, timeouts, or upstream failures into empty data.
 * ============================================================
 */

export const WESTERN_CAPE_FIRMS_BBOX = '17.5,-35.0,24.5,-30.5';
export const DEFAULT_FIRMS_DATASET = 'VIIRS_NOAA20_NRT';
export const DEFAULT_FIRMS_DAY_RANGE = 3;
export const DEFAULT_FIRMS_TIMEOUT_MS = 10_000;
export const DEFAULT_FIRMS_MAX_BYTES = 1_000_000;
export const DEFAULT_FIRMS_BRIGHTNESS_KELVIN = 320;
export const DEFAULT_FIRMS_SATELLITE = 'VIIRS_NOAA20';

export function buildFirmsProvenanceEndpoint(
  dayRange: number = DEFAULT_FIRMS_DAY_RANGE,
  dataset: string = DEFAULT_FIRMS_DATASET,
  bbox: string = WESTERN_CAPE_FIRMS_BBOX,
): string {
  return `nasa-firms:${dataset}/${bbox}/${dayRange}`;
}

export const IN_PROCESS_FIRMS_PROVENANCE_ENDPOINT =
  buildFirmsProvenanceEndpoint(DEFAULT_FIRMS_DAY_RANGE);

export type FirmsLoaderErrorReason =
  | 'missing_api_key'
  | 'timeout'
  | 'upstream_error'
  | 'invalid_response';

export class FirmsLoaderError extends Error {
  public readonly reason: FirmsLoaderErrorReason;
  public readonly upstreamStatus?: number;

  public constructor(
    reason: FirmsLoaderErrorReason,
    message: string,
    upstreamStatus?: number,
  ) {
    super(message);
    this.name = 'FirmsLoaderError';
    this.reason = reason;
    this.upstreamStatus = upstreamStatus;
  }
}

export interface FirmsNormalizedRecord {
  latitude: number;
  longitude: number;
  bright_ti4: number | null;
  brightness: number;
  confidence: string;
  satellite: string;
  acq_date: string | null;
  acq_time: string | null;
  acq_datetime: string | null;
}

export interface LoadFirmsOptions {
  apiKey?: string;
  dataset?: string;
  bbox?: string;
  dayRange?: number;
  timeoutMs?: number;
  maxBytes?: number;
  fetchImpl?: typeof fetch;
}

function parseFiniteFloat(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Combines NASA FIRMS `acq_date` (YYYY-MM-DD) and optional UTC `acq_time`
 * (HHMM / HMM / HH:MM) into a validated UTC ISO-8601 timestamp string.
 */
export function buildFirmsIsoDatetime(
  acqDate?: unknown,
  acqTime?: unknown,
): string | null {
  if (acqDate === undefined || acqDate === null) return null;
  const dateStr = String(acqDate).trim();
  if (!dateStr) return null;

  // Already includes a time component (ISO datetime)
  if (dateStr.includes('T') || dateStr.includes(' ')) {
    const parsed = Date.parse(dateStr);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }

  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!dateMatch) {
    const parsed = Date.parse(dateStr);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);

  let hours = 0;
  let minutes = 0;

  if (acqTime !== undefined && acqTime !== null) {
    const rawTime = String(acqTime).trim();
    if (rawTime !== '') {
      const compactTime = rawTime.replace(/:/g, '');
      if (!/^\d{1,4}$/.test(compactTime)) {
        return null;
      }
      const padded = compactTime.padStart(4, '0');
      hours = Number(padded.slice(0, 2));
      minutes = Number(padded.slice(2, 4));
      if (hours > 23 || minutes > 59) {
        return null;
      }
    }
  }

  const date = new Date(Date.UTC(year, month - 1, day, hours, minutes, 0, 0));
  if (
    !Number.isFinite(date.getTime())
    || date.getUTCFullYear() !== year
    || date.getUTCMonth() + 1 !== month
    || date.getUTCDate() !== day
  ) {
    return null;
  }

  return date.toISOString();
}

/**
 * Parses NASA FIRMS VIIRS CSV rows into normalized records with EPSG:4326
 * validation, Null-Island rejection, and UTC `acq_datetime` normalization.
 */
export function parseFirmsCsv(csvText: string): FirmsNormalizedRecord[] {
  const trimmed = csvText.trim();
  if (!trimmed) return [];

  const lines = trimmed.split(/\r?\n/);
  if (lines.length <= 1) return [];

  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const latIdx = headers.indexOf('latitude');
  const lonIdx = headers.indexOf('longitude');
  if (latIdx < 0 || lonIdx < 0) return [];

  const brightTi4Idx = headers.indexOf('bright_ti4');
  const brightnessIdx = headers.indexOf('brightness');
  const confIdx = headers.indexOf('confidence');
  const satIdx = headers.indexOf('satellite');
  const acqDateIdx = headers.indexOf('acq_date');
  const acqTimeIdx = headers.indexOf('acq_time');

  const records: FirmsNormalizedRecord[] = [];
  const requiredCols = Math.max(latIdx, lonIdx);

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    const cols = line.split(',').map((c) => c.trim());
    if (cols.length <= requiredCols) continue;

    const latitude = parseFiniteFloat(cols[latIdx]);
    const longitude = parseFiniteFloat(cols[lonIdx]);
    if (
      latitude === null
      || longitude === null
      || latitude < -90
      || latitude > 90
      || longitude < -180
      || longitude > 180
      || (Math.abs(longitude) < 0.001 && Math.abs(latitude) < 0.001)
    ) {
      continue;
    }

    const brightTi4 = brightTi4Idx >= 0 ? parseFiniteFloat(cols[brightTi4Idx]) : null;
    const rawBrightness = brightnessIdx >= 0 ? parseFiniteFloat(cols[brightnessIdx]) : null;
    const brightness = rawBrightness ?? brightTi4 ?? DEFAULT_FIRMS_BRIGHTNESS_KELVIN;
    const confidence = confIdx >= 0 && cols[confIdx] ? cols[confIdx] : 'nominal';
    const satellite = satIdx >= 0 && cols[satIdx] ? cols[satIdx] : DEFAULT_FIRMS_SATELLITE;
    const acqDate = acqDateIdx >= 0 && cols[acqDateIdx] ? cols[acqDateIdx] : null;
    const acqTime = acqTimeIdx >= 0 && cols[acqTimeIdx] ? cols[acqTimeIdx] : null;
    const acqDatetime = buildFirmsIsoDatetime(acqDate, acqTime);

    records.push({
      latitude,
      longitude,
      bright_ti4: brightTi4,
      brightness,
      confidence,
      satellite,
      acq_date: acqDate,
      acq_time: acqTime,
      acq_datetime: acqDatetime,
    });
  }

  return records;
}

/**
 * Fetches NASA EOSDIS FIRMS VIIRS CSV directly on the server with bounded
 * timeout and response size, returning normalized hotspot records.
 */
export async function loadFirmsRecords(
  options: LoadFirmsOptions = {},
): Promise<FirmsNormalizedRecord[]> {
  const apiKey = (options.apiKey ?? process.env.FIRMS_MAP_KEY ?? '').trim();
  if (!apiKey) {
    throw new FirmsLoaderError(
      'missing_api_key',
      'NASA FIRMS live fire feed unavailable: FIRMS_MAP_KEY is not configured',
    );
  }

  const dataset = options.dataset ?? DEFAULT_FIRMS_DATASET;
  const bbox = options.bbox ?? WESTERN_CAPE_FIRMS_BBOX;
  const dayRange = options.dayRange ?? DEFAULT_FIRMS_DAY_RANGE;
  const timeoutMs = options.timeoutMs ?? DEFAULT_FIRMS_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_FIRMS_MAX_BYTES;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${apiKey}/${dataset}/${bbox}/${dayRange}`;
  const signal = AbortSignal.timeout(timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(url, { signal });
  } catch (err: unknown) {
    const isTimeout =
      signal.aborted
      || (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError'));
    if (isTimeout) {
      throw new FirmsLoaderError('timeout', 'NASA FIRMS upstream request timed out');
    }
    const detail = err instanceof Error ? err.message : 'NASA FIRMS upstream unavailable';
    throw new FirmsLoaderError('upstream_error', detail);
  }

  if (!response.ok) {
    throw new FirmsLoaderError(
      'upstream_error',
      `NASA FIRMS upstream returned HTTP ${response.status}`,
      response.status,
    );
  }

  const rawContentLength = response.headers?.get?.('content-length');
  if (rawContentLength !== null && rawContentLength !== undefined) {
    const contentLength = Number(rawContentLength);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new FirmsLoaderError('invalid_response', 'FIRMS response exceeded the size limit.');
    }
  }

  const csvText = await response.text();
  if (new TextEncoder().encode(csvText).byteLength > maxBytes) {
    throw new FirmsLoaderError('invalid_response', 'FIRMS response exceeded the size limit.');
  }

  return parseFirmsCsv(csvText);
}
