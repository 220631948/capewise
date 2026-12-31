/**
 * ============================================================
 * FILE: src/utils/sellReadyUrl.ts
 * PURPOSE:
 *   Pure URL query-parameter parsing and shareable link builder for the
 *   public Cape Town Seller Pre-Listing Compliance Screener (/sell-ready).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate val, cat, months, gas, fence, water, beetle,
 *     erf, and suburb query parameters
 *   - Build canonical URLSearchParams and /sell-ready?... shareable paths
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by SellReadyPage, RatesCalculatorPage,
 *   and unit tests.
 *
 * KEY ELEMENTS:
 *   - SellReadyQueryInput
 *   - parseSellReadyAdvanceMonths
 *   - parseSellReadyBoolean
 *   - parseSellReadyWaterSource
 *   - buildSellReadySearchParams
 *   - buildSellReadyPath
 *
 * DEPENDENCIES:
 *   - ./ratesCalculatorUrl (parseRatesValuation, parseRatesCategory)
 *   - @/services/municipalRatesService (CoctRatesCategory)
 *   - @/services/permitwise/sellerComplianceScreener (SellReadyAdvanceMonths, SellerWaterSupplyType)
 *
 * DATA FLOW:
 *   Input: URL query strings or screener state fields
 *   Output: Validated screener inputs or canonical /sell-ready URL path
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for /sell-ready shareable query parameter sync.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (no window/document access).
 * ============================================================
 */

import type { CoctRatesCategory } from '@/services/municipalRatesService';
import {
  SELL_READY_MAX_ADVANCE_MONTHS,
  SELL_READY_MIN_ADVANCE_MONTHS,
  type SellReadyAdvanceMonths,
  type SellerWaterSupplyType,
} from '@/services/permitwise/sellerComplianceScreener';
import { parseRatesCategory, parseRatesValuation } from './ratesCalculatorUrl';

export interface SellReadyQueryInput {
  val?: number | null;
  cat?: CoctRatesCategory | null;
  months?: SellReadyAdvanceMonths | number | null;
  gas?: boolean | null;
  fence?: boolean | null;
  water?: SellerWaterSupplyType | null;
  beetle?: boolean | null;
  erf?: string | null;
  suburb?: string | null;
}

export function parseSellReadyValuation(raw: string | null): number | undefined {
  return parseRatesValuation(raw);
}

export function parseSellReadyCategory(raw: string | null): CoctRatesCategory | undefined {
  return parseRatesCategory(raw);
}

export function parseSellReadyAdvanceMonths(
  raw: string | null
): SellReadyAdvanceMonths | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (
    Number.isInteger(parsed) &&
    parsed >= SELL_READY_MIN_ADVANCE_MONTHS &&
    parsed <= SELL_READY_MAX_ADVANCE_MONTHS
  ) {
    return parsed as SellReadyAdvanceMonths;
  }
  return undefined;
}

export function parseSellReadyBoolean(raw: string | null): boolean | undefined {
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

export function parseSellReadyWaterSource(
  raw: string | null
): SellerWaterSupplyType | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'municipal' || normalized === 'borehole' || normalized === 'both') {
    return normalized;
  }
  return undefined;
}

export function buildSellReadySearchParams(input: SellReadyQueryInput): URLSearchParams {
  const params = new URLSearchParams();
  if (typeof input.val === 'number' && Number.isFinite(input.val) && input.val >= 0) {
    params.set('val', String(Math.round(input.val)));
  }
  if (input.cat && parseRatesCategory(input.cat)) {
    params.set('cat', input.cat);
  }
  if (
    typeof input.months === 'number' &&
    Number.isInteger(input.months) &&
    input.months >= SELL_READY_MIN_ADVANCE_MONTHS &&
    input.months <= SELL_READY_MAX_ADVANCE_MONTHS
  ) {
    params.set('months', String(input.months));
  }
  if (typeof input.gas === 'boolean') {
    params.set('gas', input.gas ? '1' : '0');
  }
  if (typeof input.fence === 'boolean') {
    params.set('fence', input.fence ? '1' : '0');
  }
  if (input.water && parseSellReadyWaterSource(input.water)) {
    params.set('water', input.water);
  }
  if (typeof input.beetle === 'boolean') {
    params.set('beetle', input.beetle ? '1' : '0');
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

export function buildSellReadyPath(input: SellReadyQueryInput): string {
  const query = buildSellReadySearchParams(input).toString();
  return query ? `/sell-ready?${query}` : '/sell-ready';
}
