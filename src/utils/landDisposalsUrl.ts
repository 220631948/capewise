/**
 * ============================================================
 * FILE: src/utils/landDisposalsUrl.ts
 * PURPOSE:
 *   Pure, SSR-safe URL query-parameter parsing and shareable link
 *   builder for the public City of Cape Town municipal land auctions
 *   screener route (/land-disposals).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate q, suburb, method, price, and erf query params
 *   - Build canonical URLSearchParams and /land-disposals?... paths
 *   - Build /sign-up?... links preserving selected erf and suburb context
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by LandDisposalsPage and
 *   PublicLandDisposalsPanel.
 *
 * KEY ELEMENTS:
 *   - LandDisposalsQueryInput
 *   - parseDisposalPriceBand
 *   - parseDisposalQueryParam
 *   - buildLandDisposalsSearchParams
 *   - buildLandDisposalsPath
 *   - buildSignUpWithLotPath
 *
 * DEPENDENCIES:
 *   - @/services/planning/municipalDisposalService (type ReservePriceBand)
 *
 * DATA FLOW:
 *   Input: URLSearchParams values or active screener filter/selection state
 *   Output: Validated filter values or canonical URL strings
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created for public /land-disposals municipal auctions screener.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (zero window/document dependencies).
 * ============================================================
 */

import type { ReservePriceBand } from '@/services/planning/municipalDisposalService';

export interface LandDisposalsQueryInput {
  q?: string | null;
  suburb?: string | null;
  method?: string | null;
  price?: ReservePriceBand | null;
  erf?: string | null;
}

const VALID_PRICE_BANDS: ReadonlySet<ReservePriceBand> = new Set([
  'all',
  'under_1m',
  '1m_to_5m',
  '5m_to_20m',
  'over_20m',
  'unavailable',
]);

/**
 * Parses a reserve price band query parameter; falls back to 'all' if omitted or invalid.
 */
export function parseDisposalPriceBand(raw: string | null): ReservePriceBand {
  if (!raw) return 'all';
  const cleaned = raw.trim().toLowerCase() as ReservePriceBand;
  return VALID_PRICE_BANDS.has(cleaned) ? cleaned : 'all';
}

/**
 * Parses a trimmed non-empty string query parameter or returns an empty string.
 */
export function parseDisposalQueryParam(raw: string | null): string {
  if (!raw) return '';
  return raw.trim();
}

/**
 * Builds canonical URLSearchParams for /land-disposals, omitting default/empty values.
 */
export function buildLandDisposalsSearchParams(input: LandDisposalsQueryInput): URLSearchParams {
  const params = new URLSearchParams();

  const q = input.q?.trim() ?? '';
  if (q) {
    params.set('q', q);
  }

  const suburb = input.suburb?.trim() ?? '';
  if (suburb && suburb.toLowerCase() !== 'all') {
    params.set('suburb', suburb);
  }

  const method = input.method?.trim() ?? '';
  if (method && method.toLowerCase() !== 'all') {
    params.set('method', method);
  }

  if (input.price && input.price !== 'all' && VALID_PRICE_BANDS.has(input.price)) {
    params.set('price', input.price);
  }

  const erf = input.erf?.trim() ?? '';
  if (erf) {
    params.set('erf', erf);
  }

  return params;
}

/**
 * Builds a shareable /land-disposals?... path from filter and selection state.
 */
export function buildLandDisposalsPath(input: LandDisposalsQueryInput): string {
  const query = buildLandDisposalsSearchParams(input).toString();
  return query ? `/land-disposals?${query}` : '/land-disposals';
}

/**
 * Builds a /sign-up path preserving the selected municipal auction lot's erf and suburb.
 */
export function buildSignUpWithLotPath(input: {
  erfNumber?: string | null;
  suburb?: string | null;
}): string {
  const params = new URLSearchParams();
  params.set('source', 'land-disposals');
  const erf = input.erfNumber?.trim() ?? '';
  if (erf) {
    params.set('erf', erf);
  }
  const suburb = input.suburb?.trim() ?? '';
  if (suburb) {
    params.set('suburb', suburb);
  }
  return `/sign-up?${params.toString()}`;
}
