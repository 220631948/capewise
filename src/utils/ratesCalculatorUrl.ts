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
 *   - buildMapParcelPath
 *
 * DEPENDENCIES:
 *   - @/services/SpatialComputationService (CoctRatesCategory)
 *   - @/components/property/coctUtilityTariffs (CoctWaterMeterSizeMm)
 *
 * DATA FLOW:
 *   Input: URLSearchParams or parcel context fields
 *   Output: validated calculator inputs or canonical /rates and /app/map URL paths
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added optional sg26 query support and optional suburb/sg26/tab options on
 *     buildMapParcelPath() for unified PublicParcelContext cross-tool handoffs.
 *   - 2026-12-28: Added pure buildMapParcelPath() helper for /app/map?erf= handoffs.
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
  sg26?: string | null;
}

export interface MapParcelPathOptions {
  suburb?: string | null;
  sg26?: string | null;
  tab?: string | null;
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
  const sg26 = typeof input.sg26 === 'string' ? input.sg26.trim().toUpperCase() : '';
  if (sg26) {
    params.set('sg26', sg26);
  }
  return params;
}

export function buildRatesCalculatorPath(input: RatesCalculatorQueryInput): string {
  const query = buildRatesCalculatorSearchParams(input).toString();
  return query ? `/rates?${query}` : '/rates';
}

export function buildMapParcelPath(
  erfNumber?: string | null,
  options?: MapParcelPathOptions
): string {
  const trimmedErf = typeof erfNumber === 'string' ? erfNumber.trim() : '';
  const trimmedSuburb = typeof options?.suburb === 'string' ? options.suburb.trim() : '';
  const trimmedSg26 = typeof options?.sg26 === 'string' ? options.sg26.trim().toUpperCase() : '';
  const trimmedTab = typeof options?.tab === 'string' ? options.tab.trim() : '';

  if (!trimmedSuburb && !trimmedSg26 && !trimmedTab) {
    if (!trimmedErf) {
      return '/app/map';
    }
    return `/app/map?erf=${encodeURIComponent(trimmedErf)}`;
  }

  const params = new URLSearchParams();
  if (trimmedErf) {
    params.set('erf', trimmedErf);
  }
  if (trimmedSuburb) {
    params.set('allotmentArea', trimmedSuburb);
  }
  if (trimmedSg26) {
    params.set('sg26', trimmedSg26);
  }
  if (trimmedTab) {
    params.set('tab', trimmedTab);
  }
  const query = params.toString();
  return query ? `/app/map?${query}` : '/app/map';
}
