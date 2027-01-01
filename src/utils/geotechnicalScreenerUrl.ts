/**
 * ============================================================
 * FILE: src/utils/geotechnicalScreenerUrl.ts
 * PURPOSE:
 *   Pure, SSR-safe URL query-parameter parsing and shareable link
 *   builder for the CapeWise geotechnical & basement excavation
 *   screener route (/geotechnical).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate sg26, erf, suburb, depth, basements, retaining,
 *     slope, lng, and lat query parameters
 *   - Build canonical URLSearchParams and /geotechnical?... paths
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by GeotechnicalScreenerPage,
 *   GeotechnicalScreeningCard, and ParcelDetailPage deep links.
 *
 * KEY ELEMENTS:
 *   - GeotechnicalQueryInput
 *   - parseGeotechnicalDepth, parseGeotechnicalBasements,
 *     parseGeotechnicalRetainingHeight, parseGeotechnicalSlope,
 *     parseGeotechnicalCoordinate
 *   - buildGeotechnicalSearchParams, buildGeotechnicalPath
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript; SSR-safe)
 *
 * DATA FLOW:
 *   Input:  URLSearchParams values or screener state snapshot
 *   Output: Validated geotechnical screener inputs and canonical /geotechnical?... paths
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created for /geotechnical excavation screener URL query sync.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (no window/document access).
 * ============================================================
 */

export interface GeotechnicalQueryInput {
  sg26?: string | null;
  erf?: string | null;
  suburb?: string | null;
  depth?: number | null;
  basements?: number | null;
  retaining?: number | null;
  slope?: number | null;
  lng?: number | null;
  lat?: number | null;
}

export const MAX_EXCAVATION_DEPTH_M = 30;
export const MAX_BASEMENT_LEVELS = 6;
export const MAX_RETAINING_HEIGHT_M = 20;
export const MAX_SLOPE_PERCENT = 100;

export function parseGeotechnicalDepth(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0 && parsed <= MAX_EXCAVATION_DEPTH_M) {
    return Math.round(parsed * 10) / 10;
  }
  return undefined;
}

export function parseGeotechnicalBasements(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0 && parsed <= MAX_BASEMENT_LEVELS) {
    return Math.floor(parsed);
  }
  return undefined;
}

export function parseGeotechnicalRetainingHeight(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0 && parsed <= MAX_RETAINING_HEIGHT_M) {
    return Math.round(parsed * 10) / 10;
  }
  return undefined;
}

export function parseGeotechnicalSlope(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0 && parsed <= MAX_SLOPE_PERCENT) {
    return Math.round(parsed * 10) / 10;
  }
  return undefined;
}

export function parseGeotechnicalCoordinate(
  raw: string | null,
  axis: 'lng' | 'lat'
): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return undefined;
  if (axis === 'lng' && parsed >= -180 && parsed <= 180) {
    return Math.round(parsed * 100000) / 100000;
  }
  if (axis === 'lat' && parsed >= -90 && parsed <= 90) {
    return Math.round(parsed * 100000) / 100000;
  }
  return undefined;
}

export function buildGeotechnicalSearchParams(
  input: GeotechnicalQueryInput
): URLSearchParams {
  const params = new URLSearchParams();
  const sg26 = typeof input.sg26 === 'string' ? input.sg26.trim().toUpperCase() : '';
  if (sg26) params.set('sg26', sg26);

  const erf = typeof input.erf === 'string' ? input.erf.trim() : '';
  if (erf) params.set('erf', erf);

  const suburb = typeof input.suburb === 'string' ? input.suburb.trim() : '';
  if (suburb) params.set('suburb', suburb);

  if (
    typeof input.depth === 'number' &&
    Number.isFinite(input.depth) &&
    input.depth >= 0 &&
    input.depth <= MAX_EXCAVATION_DEPTH_M
  ) {
    params.set('depth', String(Math.round(input.depth * 10) / 10));
  }

  if (
    typeof input.basements === 'number' &&
    Number.isFinite(input.basements) &&
    input.basements >= 0 &&
    input.basements <= MAX_BASEMENT_LEVELS
  ) {
    params.set('basements', String(Math.floor(input.basements)));
  }

  if (
    typeof input.retaining === 'number' &&
    Number.isFinite(input.retaining) &&
    input.retaining >= 0 &&
    input.retaining <= MAX_RETAINING_HEIGHT_M
  ) {
    params.set('retaining', String(Math.round(input.retaining * 10) / 10));
  }

  if (
    typeof input.slope === 'number' &&
    Number.isFinite(input.slope) &&
    input.slope >= 0 &&
    input.slope <= MAX_SLOPE_PERCENT
  ) {
    params.set('slope', String(Math.round(input.slope * 10) / 10));
  }

  if (
    typeof input.lng === 'number' &&
    Number.isFinite(input.lng) &&
    input.lng >= -180 &&
    input.lng <= 180
  ) {
    params.set('lng', String(Math.round(input.lng * 100000) / 100000));
  }

  if (
    typeof input.lat === 'number' &&
    Number.isFinite(input.lat) &&
    input.lat >= -90 &&
    input.lat <= 90
  ) {
    params.set('lat', String(Math.round(input.lat * 100000) / 100000));
  }

  return params;
}

export function buildGeotechnicalPath(input: GeotechnicalQueryInput): string {
  const query = buildGeotechnicalSearchParams(input).toString();
  return query ? `/geotechnical?${query}` : '/geotechnical';
}
