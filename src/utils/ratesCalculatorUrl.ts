/**
 * ============================================================
 * FILE: src/utils/ratesCalculatorUrl.ts
 * PURPOSE:
 *   Pure URL query-parameter parsing, zoning-to-category inference,
 *   and shareable link builder for the City of Cape Town FY2026/27
 *   municipal rates calculator (/rates).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate val, cat, meter, erf, and suburb query params
 *   - Infer CoctRatesCategory (residential | commercial | industrial) from zoning
 *   - Build clean /rates?... paths for deep links and shareable URLs
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by RatesCalculatorPage, RatesCalculatorPanel,
 *   ValuationTab, and RatesServicesScorecard.
 *
 * KEY ELEMENTS:
 *   - VALID_RATES_METER_SIZES_MM
 *   - parseRatesCategory
 *   - parseRatesMeterSize
 *   - parseRatesValuation
 *   - inferRatesCategoryFromZoning
 *   - buildRatesCalculatorSearchParams
 *   - buildRatesCalculatorPath
 *
 * DEPENDENCIES:
 *   - @/services/SpatialComputationService (CoctRatesCategory)
 *   - @/components/property/coctUtilityTariffs (CoctWaterMeterSizeMm)
 *
 * DATA FLOW:
 *   Input: URLSearchParams or parcel context fields
 *   Output: validated calculator inputs or canonical /rates URL path
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to unify /rates query parsing, industrial category
 *     support, and parcel fallback deep links.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (no window/document access).
 * ============================================================
 */

import type { CoctRatesCategory } from '@/services/SpatialComputationService';
import type { CoctWaterMeterSizeMm } from '@/components/property/coctUtilityTariffs';

export const VALID_RATES_METER_SIZES_MM: readonly CoctWaterMeterSizeMm[] = [
  15, 20, 25, 40, 50, 80, 100, 150,
] as const;

export interface RatesCalculatorQueryInput {
  val?: number | null;
  cat?: CoctRatesCategory | null;
  meter?: CoctWaterMeterSizeMm | null;
  erf?: string | null;
  suburb?: string | null;
  str?: boolean | null;
  rooms?: number | null;
  resident?: boolean | null;
}

export function parseStrShockMode(raw: string | null): boolean {
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === '1' || normalized === 'true';
}

export function parseStrGuestRooms(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 50) {
    return parsed;
  }
  return undefined;
}

export function parseStrResidentOperator(raw: string | null): boolean | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === '1' || normalized === 'true') return true;
  if (normalized === '0' || normalized === 'false') return false;
  return undefined;
}

export function parseRatesCategory(raw: string | null): CoctRatesCategory | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'residential' || normalized === 'commercial' || normalized === 'industrial') {
    return normalized;
  }
  return undefined;
}

export function parseRatesMeterSize(raw: string | null): CoctWaterMeterSizeMm | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (
    Number.isFinite(parsed) &&
    (VALID_RATES_METER_SIZES_MM as readonly number[]).includes(parsed)
  ) {
    return parsed as CoctWaterMeterSizeMm;
  }
  return undefined;
}

export function parseRatesValuation(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0) {
    return parsed;
  }
  return undefined;
}

export function inferRatesCategoryFromZoning(zoning?: string | null): CoctRatesCategory {
  if (!zoning) return 'residential';
  const upper = zoning.toUpperCase();
  if (/(?:^|[\s\-_/])(GI|IND)(?:[\d\s\-_/]|$)|\bINDUSTRIAL\b/.test(upper)) {
    return 'industrial';
  }
  if (
    /(?:^|[\s\-_/])(GB|MU|LB|CI|BUS|COM)(?:[\d\s\-_/]|$)|\bCOMMERCIAL\b|\bBUSINESS\b/.test(upper) &&
    !/\bSINGLE RESIDENTIAL\b/.test(upper)
  ) {
    return 'commercial';
  }
  return 'residential';
}

export function buildRatesCalculatorSearchParams(input: RatesCalculatorQueryInput): URLSearchParams {
  const params = new URLSearchParams();
  if (typeof input.val === 'number' && Number.isFinite(input.val) && input.val >= 0) {
    params.set('val', String(Math.round(input.val)));
  }
  if (input.cat && parseRatesCategory(input.cat)) {
    params.set('cat', input.cat);
  }
  if (
    typeof input.meter === 'number' &&
    (VALID_RATES_METER_SIZES_MM as readonly number[]).includes(input.meter)
  ) {
    params.set('meter', String(input.meter));
  }
  const erf = typeof input.erf === 'string' ? input.erf.trim() : '';
  if (erf) {
    params.set('erf', erf);
  }
  const suburb = typeof input.suburb === 'string' ? input.suburb.trim() : '';
  if (suburb) {
    params.set('suburb', suburb);
  }
  if (input.str === true) {
    params.set('str', '1');
    if (
      typeof input.rooms === 'number' &&
      Number.isInteger(input.rooms) &&
      input.rooms >= 1 &&
      input.rooms <= 50
    ) {
      params.set('rooms', String(input.rooms));
    }
    if (typeof input.resident === 'boolean') {
      params.set('resident', input.resident ? '1' : '0');
    }
  }
  return params;
}

export function buildRatesCalculatorPath(input: RatesCalculatorQueryInput): string {
  const query = buildRatesCalculatorSearchParams(input).toString();
  return query ? `/rates?${query}` : '/rates';
}
