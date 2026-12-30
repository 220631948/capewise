/**
 * ============================================================
 * FILE: src/utils/strScreenerUrl.ts
 * PURPOSE:
 *   Pure URL query-parameter parsing and shareable link builder for the
 *   public Cape Town STR compliance and rates-shock screener (/str-screener).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate val, rooms, guests, resident, zone, erf, and suburb params
 *   - Build canonical URLSearchParams and /str-screener?... paths
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by StrScreenerPage and unit tests.
 *
 * KEY ELEMENTS:
 *   - parseStrValuation
 *   - parseStrRooms
 *   - parseStrGuests
 *   - parseStrResident
 *   - parseStrZone
 *   - buildStrScreenerSearchParams
 *   - buildStrScreenerPath
 *
 * DEPENDENCIES:
 *   - ./ratesCalculatorUrl (parseRatesValuation)
 *
 * DATA FLOW:
 *   Input: URL query strings or screener state fields
 *   Output: Validated screener inputs or canonical /str-screener URL path
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for /str-screener shareable query parameter sync.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (no window/document access).
 * ============================================================
 */

import { parseRatesValuation } from './ratesCalculatorUrl';

export interface StrScreenerQueryInput {
  val?: number | null;
  rooms?: number | null;
  guests?: number | null;
  resident?: boolean | null;
  zone?: string | null;
  erf?: string | null;
  suburb?: string | null;
}

const STRICT_ZONE_CODE_RE = /^[A-Z]{2,4}\d{0,2}$/;
const PREFIXED_DMS_ZONE_RE = /^([A-Z]{2,4}\d{1,2})(?:$|[\s:\-/])/;

export function parseStrValuation(raw: string | null): number | undefined {
  return parseRatesValuation(raw);
}

export function parseStrRooms(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 50) {
    return parsed;
  }
  return undefined;
}

export function parseStrGuests(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 120) {
    return parsed;
  }
  return undefined;
}

export function parseStrResident(raw: string | null): boolean | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === '1' || normalized === 'true' || normalized === 'yes') {
    return true;
  }
  if (normalized === '0' || normalized === 'false' || normalized === 'no') {
    return false;
  }
  return undefined;
}

export function parseStrZone(raw: string | null): string | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const upper = raw.trim().toUpperCase();
  const prefixed = upper.match(PREFIXED_DMS_ZONE_RE);
  if (prefixed) {
    return prefixed[1];
  }
  if (STRICT_ZONE_CODE_RE.test(upper)) {
    return upper;
  }
  return undefined;
}

export function buildStrScreenerSearchParams(input: StrScreenerQueryInput): URLSearchParams {
  const params = new URLSearchParams();
  if (typeof input.val === 'number' && Number.isFinite(input.val) && input.val >= 0) {
    params.set('val', String(Math.round(input.val)));
  }
  if (
    typeof input.rooms === 'number' &&
    Number.isInteger(input.rooms) &&
    input.rooms >= 1 &&
    input.rooms <= 50
  ) {
    params.set('rooms', String(input.rooms));
  }
  if (
    typeof input.guests === 'number' &&
    Number.isInteger(input.guests) &&
    input.guests >= 1 &&
    input.guests <= 120
  ) {
    params.set('guests', String(input.guests));
  }
  if (typeof input.resident === 'boolean') {
    params.set('resident', input.resident ? '1' : '0');
  }
  const zone = typeof input.zone === 'string' ? parseStrZone(input.zone) : undefined;
  if (zone) {
    params.set('zone', zone);
  }
  const erf = typeof input.erf === 'string' ? input.erf.trim() : '';
  if (erf) {
    params.set('erf', erf);
  }
  const suburb = typeof input.suburb === 'string' ? input.suburb.trim() : '';
  if (suburb) {
    params.set('suburb', suburb);
  }
  return params;
}

export function buildStrScreenerPath(input: StrScreenerQueryInput): string {
  const query = buildStrScreenerSearchParams(input).toString();
  return query ? `/str-screener?${query}` : '/str-screener';
}
