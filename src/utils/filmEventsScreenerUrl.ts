/**
 * ============================================================
 * FILE: src/utils/filmEventsScreenerUrl.ts
 * PURPOSE:
 *   Pure URL query-parameter parser and shareable link builder for the
 *   public Cape Town film and events location permit screener
 *   (/film-events-screener).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate non-PII query parameters (mode, scale, date, erf,
 *     suburb, lng, lat, road, noise, night, public)
 *   - Validate EPSG:4326 [lng, lat] coordinates via coordinateGuards.ts
 *     (rejecting Null Island [0, 0] and non-finite inputs)
 *   - Build canonical URLSearchParams and /film-events-screener?... paths
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by FilmEventsScreenerPage and unit tests.
 *
 * KEY ELEMENTS:
 *   - parseFilmEventsMode, parseFilmEventsScale, parseShootDateIso
 *   - parseScreenerLngLat, parseBooleanFlag
 *   - buildFilmEventsScreenerSearchParams, buildFilmEventsScreenerPath
 *
 * DEPENDENCIES:
 *   - ./coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - @/services/permitwise/filmEventsComplianceScreener (types)
 *
 * DATA FLOW:
 *   Input:  URL query strings or screener state fields (non-sensitive only)
 *   Output: Validated screener inputs or canonical /film-events-screener path
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created for /film-events-screener shareable URL state sync.
 *
 * AI AGENT NOTES:
 *   - Never serialize personal data (email, phone, applicant name) into URL params.
 *   - Keep pure and SSR-safe (no window/document access).
 * ============================================================
 */

import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from './coordinateGuards';
import type {
  EventScalePreset,
  FilmEventsMode,
  FilmEventsScalePreset,
  FilmScalePreset,
} from '../services/permitwise/filmEventsComplianceScreener';

export interface FilmEventsScreenerQueryInput {
  mode?: FilmEventsMode | null;
  scale?: FilmEventsScalePreset | null;
  date?: string | null;
  erf?: string | null;
  suburb?: string | null;
  coordinates?: readonly [number, number] | null;
  requiresRoadClosure?: boolean;
  usesAmplifiedSoundOrGenerators?: boolean;
  nightOperations?: boolean;
  publicSpaceOrPark?: boolean;
}

const FILM_SCALES: readonly FilmScalePreset[] = ['micro', 'small', 'medium', 'large'];
const EVENT_SCALES: readonly EventScalePreset[] = [
  'small_event',
  'medium_event',
  'large_event',
  'major_event',
];
const DATE_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseFilmEventsMode(raw: string | null): FilmEventsMode | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'film' || normalized === 'event') {
    return normalized;
  }
  return undefined;
}

export function parseFilmEventsScale(
  raw: string | null,
  mode?: FilmEventsMode,
): FilmEventsScalePreset | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const normalized = raw.trim().toLowerCase();
  if (mode === 'film') {
    return FILM_SCALES.includes(normalized as FilmScalePreset)
      ? (normalized as FilmScalePreset)
      : undefined;
  }
  if (mode === 'event') {
    return EVENT_SCALES.includes(normalized as EventScalePreset)
      ? (normalized as EventScalePreset)
      : undefined;
  }
  if (FILM_SCALES.includes(normalized as FilmScalePreset)) {
    return normalized as FilmScalePreset;
  }
  if (EVENT_SCALES.includes(normalized as EventScalePreset)) {
    return normalized as EventScalePreset;
  }
  return undefined;
}

export function parseShootDateIso(raw: string | null): string | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const trimmed = raw.trim();
  const match = DATE_ISO_RE.exec(trimmed);
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return undefined;
  }
  return trimmed;
}

export function parseScreenerLngLat(
  rawLng: string | null,
  rawLat: string | null,
): [number, number] | undefined {
  if (!rawLng || !rawLat || rawLng.trim() === '' || rawLat.trim() === '') {
    return undefined;
  }
  const lng = Number(rawLng);
  const lat = Number(rawLat);
  if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
    return undefined;
  }
  return [Number(lng.toFixed(6)), Number(lat.toFixed(6))];
}

export function parseBooleanFlag(raw: string | null): boolean {
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

export function buildFilmEventsScreenerSearchParams(
  input: FilmEventsScreenerQueryInput,
): URLSearchParams {
  const params = new URLSearchParams();
  if (input.mode) {
    params.set('mode', input.mode);
  }
  if (input.scale) {
    const validScale = parseFilmEventsScale(input.scale, input.mode ?? undefined);
    if (validScale) {
      params.set('scale', validScale);
    }
  }
  const validDate = input.date ? parseShootDateIso(input.date) : undefined;
  if (validDate) {
    params.set('date', validDate);
  }
  const erf = typeof input.erf === 'string' ? input.erf.trim() : '';
  if (erf) {
    params.set('erf', erf);
  }
  const suburb = typeof input.suburb === 'string' ? input.suburb.trim() : '';
  if (suburb) {
    params.set('suburb', suburb);
  }
  if (
    input.coordinates &&
    isValidLngLat(input.coordinates[0], input.coordinates[1], NULL_ISLAND_EPSILON_1E4)
  ) {
    params.set('lng', input.coordinates[0].toFixed(5));
    params.set('lat', input.coordinates[1].toFixed(5));
  }
  if (input.requiresRoadClosure) {
    params.set('road', '1');
  }
  if (input.usesAmplifiedSoundOrGenerators) {
    params.set('noise', '1');
  }
  if (input.nightOperations) {
    params.set('night', '1');
  }
  if (input.publicSpaceOrPark) {
    params.set('public', '1');
  }
  return params;
}

export function buildFilmEventsScreenerPath(input: FilmEventsScreenerQueryInput): string {
  const query = buildFilmEventsScreenerSearchParams(input).toString();
  return query ? `/film-events-screener?${query}` : '/film-events-screener';
}
