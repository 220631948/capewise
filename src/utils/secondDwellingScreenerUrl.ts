/**
 * ============================================================
 * FILE: src/utils/secondDwellingScreenerUrl.ts
 * PURPOSE:
 *   Pure, SSR-safe URL query-parameter parsing and shareable link
 *   builder for the public City of Cape Town MPBL §35 second-dwelling
 *   screener route (/second-dwelling).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate zone, area, gfa, parking, sg26, erf, and suburb params
 *   - Never fabricate a missing zoning code when callers omit or pass empty values
 *   - Build canonical URLSearchParams and /second-dwelling?... paths
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by SecondDwellingScreenerPage and
 *   SecondDwellingScreenerPanel.
 *
 * KEY ELEMENTS:
 *   - ScreenerParkingZone
 *   - SecondDwellingQueryInput
 *   - ScreenerMapHrefInput
 *   - parseScreenerZoning
 *   - parseScreenerErfArea
 *   - parseScreenerExistingGfa
 *   - parseScreenerParkingZone
 *   - isSingleResidentialZone
 *   - buildSecondDwellingSearchParams
 *   - buildSecondDwellingPath
 *   - buildScreenerMapHref
 *
 * DEPENDENCIES:
 *   - Pure TypeScript (no DOM or window dependencies)
 *
 * DATA FLOW:
 *   Input: URLSearchParams values or screener state snapshot
 *   Output: Validated screener inputs, canonical /second-dwelling path, or stateful /app/map href
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added buildScreenerMapHref to preserve erf, suburb, and sg26 on /app/map handoffs.
 *   - 2026-12-28: Created for public /second-dwelling MPBL §35 screener.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (no window/document access).
 *   - Never default an empty or unrecognized zoning code to SR1 in parseScreenerZoning.
 * ============================================================
 */

export type ScreenerParkingZone = 'Standard' | 'PT1' | 'PT2';

export interface SecondDwellingQueryInput {
  zone?: string | null;
  area?: number | null;
  gfa?: number | null;
  parking?: ScreenerParkingZone | null;
  sg26?: string | null;
  erf?: string | null;
  suburb?: string | null;
}

const VALID_PARKING_ZONES: Record<string, ScreenerParkingZone> = {
  standard: 'Standard',
  pt1: 'PT1',
  pt2: 'PT2',
};

const VALID_ZONING_CODE_PATTERN = /^[A-Z]{2,4}[0-9]{0,2}$/;

/**
 * Parses a zoning code query parameter without fabricating a default.
 * Returns undefined when omitted, empty, or malformed.
 */
export function parseScreenerZoning(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return undefined;
  if (VALID_ZONING_CODE_PATTERN.test(cleaned)) {
    return cleaned;
  }
  return undefined;
}

/**
 * Parses a positive finite erf area in square metres (clamped to realistic bounds).
 */
export function parseScreenerErfArea(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed > 0 && parsed <= 1_000_000) {
    return Math.round(parsed);
  }
  return undefined;
}

/**
 * Parses an optional positive finite existing main dwelling GFA in square metres.
 */
export function parseScreenerExistingGfa(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed > 0 && parsed <= 100_000) {
    return Math.round(parsed);
  }
  return undefined;
}

/**
 * Parses the City of Cape Town parking zone ('Standard' | 'PT1' | 'PT2').
 */
export function parseScreenerParkingZone(raw: string | null): ScreenerParkingZone | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase();
  return VALID_PARKING_ZONES[normalized];
}

/**
 * Returns true if the normalized zoning code is SR1 or SR2 (eligible for MPBL §35).
 */
export function isSingleResidentialZone(zoningCode: string | null | undefined): boolean {
  if (!zoningCode) return false;
  const clean = zoningCode.trim().toUpperCase();
  return clean === 'SR1' || clean === 'SR2';
}

/**
 * Builds canonical URLSearchParams for sharing or syncing screener state.
 */
export function buildSecondDwellingSearchParams(
  input: SecondDwellingQueryInput
): URLSearchParams {
  const params = new URLSearchParams();
  const zone = parseScreenerZoning(input.zone ?? null);
  if (zone) {
    params.set('zone', zone);
  }
  if (typeof input.area === 'number' && Number.isFinite(input.area) && input.area > 0) {
    params.set('area', String(Math.round(input.area)));
  }
  if (typeof input.gfa === 'number' && Number.isFinite(input.gfa) && input.gfa > 0) {
    params.set('gfa', String(Math.round(input.gfa)));
  }
  const parking = parseScreenerParkingZone(input.parking ?? null);
  if (parking) {
    params.set('parking', parking);
  }
  const sg26 = typeof input.sg26 === 'string' ? input.sg26.trim().toUpperCase() : '';
  if (sg26) {
    params.set('sg26', sg26);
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

export interface ScreenerMapHrefInput {
  erf?: string | null;
  suburb?: string | null;
  sg26?: string | null;
}

/**
 * Builds a shareable /second-dwelling?... path.
 */
export function buildSecondDwellingPath(input: SecondDwellingQueryInput): string {
  const query = buildSecondDwellingSearchParams(input).toString();
  return query ? `/second-dwelling?${query}` : '/second-dwelling';
}

/**
 * Builds a stateful /app/map?... handoff link preserving active parcel parameters
 * alongside tab=planning, falling back to /app/map?tab=planning when no parcel is active.
 */
export function buildScreenerMapHref(input: ScreenerMapHrefInput = {}): string {
  const params = new URLSearchParams();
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
  params.set('tab', 'planning');
  return `/app/map?${params.toString()}`;
}
