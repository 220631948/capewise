/**
 * ============================================================
 * FILE: src/utils/transferCostUrl.ts
 * PURPOSE:
 *   Pure, SSR-safe URL query-parameter parsing and shareable link
 *   builder for the public Transfer Duty & Holding Cost page
 *   (/transfer-costs).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate price, deposit, rate, term, vat, erf, suburb, and cat query params
 *   - Build clean /transfer-costs?... paths for deep links and shareable URLs
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by TransferCostsPage,
 *   TransferCostsCalculatorPanel, and RatesCalculatorPage cross-links.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_TRANSFER_COST_INPUTS
 *   - parseTransferPrice
 *   - parseTransferDeposit
 *   - parseInterestRatePct
 *   - parseBondTermYears
 *   - parseVatInclusiveFlag
 *   - parseTransferCostSearchParams
 *   - buildTransferCostSearchParams
 *   - buildTransferCostPath
 *
 * DEPENDENCIES:
 *   - @/services/SpatialComputationService (CoctRatesCategory)
 *   - @/utils/ratesCalculatorUrl (parseRatesCategory)
 *
 * DATA FLOW:
 *   Input: URLSearchParams or calculator state fields
 *   Output: validated calculator inputs or canonical /transfer-costs URL path
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created modeled on src/utils/ratesCalculatorUrl.ts for /transfer-costs.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (no window/document access).
 * ============================================================
 */

import type { CoctRatesCategory } from '@/services/SpatialComputationService';
import { parseRatesCategory } from '@/utils/ratesCalculatorUrl';

export const DEFAULT_TRANSFER_COST_INPUTS = {
  price: 2_500_000,
  deposit: 250_000,
  rate: 11.25,
  term: 20,
  vat: false,
  cat: 'residential' as CoctRatesCategory,
} as const;

export const MIN_INTEREST_RATE_PCT = 0;
export const MAX_INTEREST_RATE_PCT = 30;
export const MIN_BOND_TERM_YEARS = 1;
export const MAX_BOND_TERM_YEARS = 30;

export interface TransferCostQueryInput {
  price?: number | null;
  deposit?: number | null;
  rate?: number | null;
  term?: number | null;
  vat?: boolean | null;
  erf?: string | null;
  suburb?: string | null;
  cat?: CoctRatesCategory | null;
}

export interface ParsedTransferCostParams {
  price?: number;
  deposit?: number;
  rate?: number;
  term?: number;
  vat?: boolean;
  erf?: string;
  suburb?: string;
  cat?: CoctRatesCategory;
}

export function parseTransferPrice(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0) {
    return Math.round(parsed);
  }
  return undefined;
}

export function parseTransferDeposit(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0) {
    return Math.round(parsed);
  }
  return undefined;
}

export function parseInterestRatePct(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (
    Number.isFinite(parsed) &&
    parsed >= MIN_INTEREST_RATE_PCT &&
    parsed <= MAX_INTEREST_RATE_PCT
  ) {
    return Number(parsed.toFixed(2));
  }
  return undefined;
}

export function parseBondTermYears(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (
    Number.isFinite(parsed) &&
    parsed >= MIN_BOND_TERM_YEARS &&
    parsed <= MAX_BOND_TERM_YEARS
  ) {
    return Math.round(parsed);
  }
  return undefined;
}

export function parseVatInclusiveFlag(raw: string | null): boolean | undefined {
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

export function parseTransferCostSearchParams(
  params: URLSearchParams
): ParsedTransferCostParams {
  const result: ParsedTransferCostParams = {};
  const price = parseTransferPrice(params.get('price'));
  if (price !== undefined) result.price = price;

  const deposit = parseTransferDeposit(params.get('deposit'));
  if (deposit !== undefined) result.deposit = deposit;

  const rate = parseInterestRatePct(params.get('rate'));
  if (rate !== undefined) result.rate = rate;

  const term = parseBondTermYears(params.get('term'));
  if (term !== undefined) result.term = term;

  const vat = parseVatInclusiveFlag(params.get('vat'));
  if (vat !== undefined) result.vat = vat;

  const erf = params.get('erf')?.trim();
  if (erf) result.erf = erf;

  const suburb = params.get('suburb')?.trim();
  if (suburb) result.suburb = suburb;

  const cat = parseRatesCategory(params.get('cat'));
  if (cat !== undefined) result.cat = cat;

  return result;
}

export function buildTransferCostSearchParams(
  input: TransferCostQueryInput
): URLSearchParams {
  const params = new URLSearchParams();

  if (typeof input.price === 'number' && Number.isFinite(input.price) && input.price >= 0) {
    params.set('price', String(Math.round(input.price)));
  }
  if (typeof input.deposit === 'number' && Number.isFinite(input.deposit) && input.deposit >= 0) {
    params.set('deposit', String(Math.round(input.deposit)));
  }
  if (
    typeof input.rate === 'number' &&
    Number.isFinite(input.rate) &&
    input.rate >= MIN_INTEREST_RATE_PCT &&
    input.rate <= MAX_INTEREST_RATE_PCT
  ) {
    params.set('rate', String(Number(input.rate.toFixed(2))));
  }
  if (
    typeof input.term === 'number' &&
    Number.isFinite(input.term) &&
    input.term >= MIN_BOND_TERM_YEARS &&
    input.term <= MAX_BOND_TERM_YEARS
  ) {
    params.set('term', String(Math.round(input.term)));
  }
  if (input.vat === true) {
    params.set('vat', '1');
  }
  const erf = typeof input.erf === 'string' ? input.erf.trim() : '';
  if (erf) {
    params.set('erf', erf);
  }
  const suburb = typeof input.suburb === 'string' ? input.suburb.trim() : '';
  if (suburb) {
    params.set('suburb', suburb);
  }
  if (input.cat && parseRatesCategory(input.cat)) {
    params.set('cat', input.cat);
  }

  return params;
}

export function buildTransferCostPath(input: TransferCostQueryInput): string {
  const query = buildTransferCostSearchParams(input).toString();
  return query ? `/transfer-costs?${query}` : '/transfer-costs';
}
