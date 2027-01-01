/**
 * ============================================================
 * FILE: src/utils/auctionUnderwriterUrl.ts
 * PURPOSE:
 *   Pure, SSR-safe URL query-parameter parsing and shareable link builder
 *   for the public Cape Town Distressed Auction Underwriting Screener
 *   (/auction-underwriter).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate numeric, category, advance-month, boolean, and
 *     parcel query parameters for /auction-underwriter
 *   - Build canonical URLSearchParams and /auction-underwriter?... paths
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by AuctionUnderwriterPage and unit tests.
 *   Zero Turf or SpatialComputationService imports.
 *
 * KEY ELEMENTS:
 *   - AuctionUnderwriterQueryInput
 *   - parseAuctionNonNegativeNumber
 *   - parseAuctionMarginPct
 *   - parseAuctionCategory
 *   - parseAuctionAdvanceMonths
 *   - parseAuctionBoolean
 *   - buildAuctionUnderwriterSearchParams
 *   - buildAuctionUnderwriterPath
 *
 * DEPENDENCIES:
 *   - @/services/municipalRatesService (CoctRatesCategory)
 *   - @/services/permitwise/distressedAuctionUnderwriter (AuctionAdvanceMonths, bounds)
 *
 * DATA FLOW:
 *   Input: URL query strings or screener state fields
 *   Output: Validated screener inputs or canonical /auction-underwriter path
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created for /auction-underwriter shareable URL sync.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (no window/document access).
 *   - Never import SpatialComputationService or @turf/*.
 * ============================================================
 */

import type { CoctRatesCategory } from '@/services/municipalRatesService';
import {
  AUCTION_MAX_ADVANCE_MONTHS,
  AUCTION_MIN_ADVANCE_MONTHS,
  type AuctionAdvanceMonths,
} from '@/services/permitwise/distressedAuctionUnderwriter';

export interface AuctionUnderwriterQueryInput {
  arv?: number | null;
  val?: number | null;
  cat?: CoctRatesCategory | null;
  rehab?: number | null;
  margin?: number | null;
  reserve?: number | null;
  hold?: number | null;
  adv?: AuctionAdvanceMonths | number | null;
  s118_1?: number | null;
  s118_3?: number | null;
  levies?: number | null;
  transfer?: number | null;
  evict_mo?: number | null;
  evict_fee?: number | null;
  finance?: number | null;
  vat?: boolean | null;
  stress118_3?: boolean | null;
  erf?: string | null;
  suburb?: string | null;
}

export function parseAuctionNonNegativeNumber(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0) {
    return parsed;
  }
  return undefined;
}

export function parseAuctionMarginPct(raw: string | null): number | undefined {
  const parsed = parseAuctionNonNegativeNumber(raw);
  if (parsed !== undefined && parsed < 100) {
    return parsed;
  }
  return undefined;
}

export function parseAuctionCategory(raw: string | null): CoctRatesCategory | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'residential' || normalized === 'commercial' || normalized === 'industrial') {
    return normalized;
  }
  return undefined;
}

export function parseAuctionAdvanceMonths(raw: string | null): AuctionAdvanceMonths | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (
    Number.isInteger(parsed) &&
    parsed >= AUCTION_MIN_ADVANCE_MONTHS &&
    parsed <= AUCTION_MAX_ADVANCE_MONTHS
  ) {
    return parsed as AuctionAdvanceMonths;
  }
  return undefined;
}

export function parseAuctionBoolean(raw: string | null): boolean | undefined {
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

function setNonNegativeIntParam(
  params: URLSearchParams,
  key: string,
  value: number | null | undefined
): void {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    params.set(key, String(Math.round(value)));
  }
}

export function buildAuctionUnderwriterSearchParams(
  input: AuctionUnderwriterQueryInput
): URLSearchParams {
  const params = new URLSearchParams();
  setNonNegativeIntParam(params, 'arv', input.arv);
  setNonNegativeIntParam(params, 'val', input.val);
  if (input.cat && parseAuctionCategory(input.cat)) {
    params.set('cat', input.cat);
  }
  setNonNegativeIntParam(params, 'rehab', input.rehab);
  if (typeof input.margin === 'number' && Number.isFinite(input.margin) && input.margin >= 0 && input.margin < 100) {
    params.set('margin', String(Math.round(input.margin * 10) / 10));
  }
  setNonNegativeIntParam(params, 'reserve', input.reserve);
  setNonNegativeIntParam(params, 'hold', input.hold);
  if (
    typeof input.adv === 'number' &&
    Number.isInteger(input.adv) &&
    input.adv >= AUCTION_MIN_ADVANCE_MONTHS &&
    input.adv <= AUCTION_MAX_ADVANCE_MONTHS
  ) {
    params.set('adv', String(input.adv));
  }
  setNonNegativeIntParam(params, 's118_1', input.s118_1);
  setNonNegativeIntParam(params, 's118_3', input.s118_3);
  setNonNegativeIntParam(params, 'levies', input.levies);
  setNonNegativeIntParam(params, 'transfer', input.transfer);
  setNonNegativeIntParam(params, 'evict_mo', input.evict_mo);
  setNonNegativeIntParam(params, 'evict_fee', input.evict_fee);
  setNonNegativeIntParam(params, 'finance', input.finance);

  if (typeof input.vat === 'boolean') {
    params.set('vat', input.vat ? '1' : '0');
  }
  if (typeof input.stress118_3 === 'boolean') {
    params.set('stress118_3', input.stress118_3 ? '1' : '0');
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

export function buildAuctionUnderwriterPath(input: AuctionUnderwriterQueryInput): string {
  const query = buildAuctionUnderwriterSearchParams(input).toString();
  return query ? `/auction-underwriter?${query}` : '/auction-underwriter';
}
