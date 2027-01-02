/**
 * ============================================================
 * FILE: src/utils/adaptiveReuseScreenerUrl.ts
 * PURPOSE:
 *   Pure, SSR-safe URL query-parameter parser and shareable link builder
 *   for the public Cape Town office-to-residential adaptive reuse screener
 *   route (/adaptive-reuse).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate non-PII query parameters: zone, gla, retGla, units,
 *     depth, parking, dcCredit, capex, udzMode, erf, suburb, sg26
 *   - Never fabricate a default zoning code when callers omit or pass empty
 *     or invalid values
 *   - Build canonical URLSearchParams and /adaptive-reuse?... paths for
 *     one-click shareable scenario links
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by AdaptiveReuseScreenerPage,
 *   AdaptiveReuseWorkbench, and PublicParcelContext.
 *
 * KEY ELEMENTS:
 *   - AdaptiveReuseQueryInput
 *   - ParsedAdaptiveReuseQuery
 *   - parseAdaptiveReuseZoning
 *   - parseAdaptiveReuseParkingZone
 *   - parseAdaptiveReuseUdzMode
 *   - parseAdaptiveReuseSearchParams
 *   - buildAdaptiveReuseSearchParams
 *   - buildAdaptiveReusePath
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/OpportunityScoringService (ParkingZone type only)
 *   - @/types/tax (UdzPurchaseMode type only)
 *
 * DATA FLOW:
 *   Input: URLSearchParams or scenario state snapshot
 *   Output: Validated non-PII adaptive reuse parameters or /adaptive-reuse?... URL
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial creation for public /adaptive-reuse funnel.
 *
 * AI AGENT NOTES:
 *   - Keep strictly pure and SSR-safe (zero window/document access).
 *   - POPIA guardrail: accept and serialize ONLY non-PII parcel and
 *     underwriting parameters; never accept or emit buyer emails or owner names.
 *   - Never default an empty or malformed zoning code.
 * ============================================================
 */

import type { ParkingZone } from '@/services/permitwise/OpportunityScoringService';
import type { UdzPurchaseMode } from '@/types/tax';

export interface AdaptiveReuseQueryInput {
  zone?: string | null;
  gla?: number | null;
  retGla?: number | null;
  units?: number | null;
  depth?: number | null;
  parking?: ParkingZone | null;
  dcCredit?: boolean | null;
  capex?: number | null;
  udzMode?: UdzPurchaseMode | null;
  erf?: string | null;
  suburb?: string | null;
  sg26?: string | null;
}

export interface ParsedAdaptiveReuseQuery {
  zone?: string;
  gla?: number;
  retGla?: number;
  units?: number;
  depth?: number;
  parking?: ParkingZone;
  dcCredit?: boolean;
  capex?: number;
  udzMode?: UdzPurchaseMode;
  erf?: string;
  suburb?: string;
  sg26?: string;
}

const VALID_ZONING_CODE_PATTERN = /^[A-Z]{2,4}[0-9]{0,2}$/;

const PARKING_ZONE_LOOKUP: Readonly<Record<string, ParkingZone>> = {
  pt1: 'PT1',
  pt2: 'PT2',
  standard: 'STANDARD',
};

const UDZ_MODE_LOOKUP: Readonly<Record<string, UdzPurchaseMode>> = {
  direct_cost: 'direct_cost',
  developer_purchase: 'developer_purchase',
};

/**
 * Parses a DMS zoning code without fabricating a default.
 * Returns undefined when omitted, empty, or malformed.
 */
export function parseAdaptiveReuseZoning(raw: string | null | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return undefined;
  return VALID_ZONING_CODE_PATTERN.test(cleaned) ? cleaned : undefined;
}

/**
 * Parses a non-negative finite floor area in m² (0 to 500,000 m²).
 */
export function parseAdaptiveReuseArea(raw: string | null | undefined): number | undefined {
  if (typeof raw !== 'string' || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 500_000) {
    return Math.round(parsed);
  }
  return undefined;
}

/**
 * Parses proposed residential flat count (0 to 5,000 units).
 */
export function parseAdaptiveReuseUnits(raw: string | null | undefined): number | undefined {
  if (typeof raw !== 'string' || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 5_000) {
    return Math.round(parsed);
  }
  return undefined;
}

/**
 * Parses positive finite floor-plate depth in metres (0 < depth <= 60 m).
 */
export function parseAdaptiveReuseDepth(raw: string | null | undefined): number | undefined {
  if (typeof raw !== 'string' || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed > 0 && parsed <= 60) {
    return Math.round(parsed * 10) / 10;
  }
  return undefined;
}

/**
 * Parses DMS Table 13 parking zone ('PT1' | 'PT2' | 'STANDARD').
 */
export function parseAdaptiveReuseParkingZone(
  raw: string | null | undefined,
): ParkingZone | undefined {
  if (typeof raw !== 'string') return undefined;
  return PARKING_ZONE_LOOKUP[raw.trim().toLowerCase()];
}

/**
 * Parses boolean DC conversion credit flag ('1'/'true' or '0'/'false').
 */
export function parseAdaptiveReuseDcCredit(raw: string | null | undefined): boolean | undefined {
  if (typeof raw !== 'string') return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === '1' || normalized === 'true') return true;
  if (normalized === '0' || normalized === 'false') return false;
  return undefined;
}

/**
 * Parses non-negative qualifying conversion capex in ZAR (0 to R10,000,000,000).
 */
export function parseAdaptiveReuseCapex(raw: string | null | undefined): number | undefined {
  if (typeof raw !== 'string' || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 10_000_000_000) {
    return Math.round(parsed);
  }
  return undefined;
}

/**
 * Parses SARS Section 13quat UDZ purchase mode ('direct_cost' | 'developer_purchase').
 */
export function parseAdaptiveReuseUdzMode(
  raw: string | null | undefined,
): UdzPurchaseMode | undefined {
  if (typeof raw !== 'string') return undefined;
  return UDZ_MODE_LOOKUP[raw.trim().toLowerCase()];
}

/**
 * Parses all supported non-PII query parameters from URLSearchParams.
 */
export function parseAdaptiveReuseSearchParams(
  params: URLSearchParams,
): ParsedAdaptiveReuseQuery {
  const erf = params.get('erf')?.trim() || undefined;
  const suburb = params.get('suburb')?.trim() || undefined;
  const sg26 = params.get('sg26')?.trim().toUpperCase() || undefined;

  return {
    zone: parseAdaptiveReuseZoning(params.get('zone')),
    gla: parseAdaptiveReuseArea(params.get('gla')),
    retGla: parseAdaptiveReuseArea(params.get('retGla')),
    units: parseAdaptiveReuseUnits(params.get('units')),
    depth: parseAdaptiveReuseDepth(params.get('depth')),
    parking: parseAdaptiveReuseParkingZone(params.get('parking')),
    dcCredit: parseAdaptiveReuseDcCredit(params.get('dcCredit')),
    capex: parseAdaptiveReuseCapex(params.get('capex')),
    udzMode: parseAdaptiveReuseUdzMode(params.get('udzMode')),
    erf,
    suburb,
    sg26,
  };
}

/**
 * Builds canonical non-PII URLSearchParams for sharing or syncing adaptive reuse state.
 */
export function buildAdaptiveReuseSearchParams(
  input: AdaptiveReuseQueryInput,
): URLSearchParams {
  const params = new URLSearchParams();

  const zone = parseAdaptiveReuseZoning(input.zone);
  if (zone) {
    params.set('zone', zone);
  }
  if (typeof input.gla === 'number' && Number.isFinite(input.gla) && input.gla >= 0 && input.gla <= 500_000) {
    params.set('gla', String(Math.round(input.gla)));
  }
  if (
    typeof input.retGla === 'number' &&
    Number.isFinite(input.retGla) &&
    input.retGla >= 0 &&
    input.retGla <= 500_000
  ) {
    params.set('retGla', String(Math.round(input.retGla)));
  }
  if (typeof input.units === 'number' && Number.isFinite(input.units) && input.units >= 0 && input.units <= 5_000) {
    params.set('units', String(Math.round(input.units)));
  }
  if (typeof input.depth === 'number' && Number.isFinite(input.depth) && input.depth > 0 && input.depth <= 60) {
    params.set('depth', String(Math.round(input.depth * 10) / 10));
  }
  const parking = parseAdaptiveReuseParkingZone(input.parking);
  if (parking) {
    params.set('parking', parking);
  }
  if (typeof input.dcCredit === 'boolean') {
    params.set('dcCredit', input.dcCredit ? '1' : '0');
  }
  if (
    typeof input.capex === 'number' &&
    Number.isFinite(input.capex) &&
    input.capex >= 0 &&
    input.capex <= 10_000_000_000
  ) {
    params.set('capex', String(Math.round(input.capex)));
  }
  const udzMode = parseAdaptiveReuseUdzMode(input.udzMode);
  if (udzMode) {
    params.set('udzMode', udzMode);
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

/**
 * Builds a shareable /adaptive-reuse?... path containing only non-PII parameters.
 */
export function buildAdaptiveReusePath(input: AdaptiveReuseQueryInput = {}): string {
  const query = buildAdaptiveReuseSearchParams(input).toString();
  return query ? `/adaptive-reuse?${query}` : '/adaptive-reuse';
}
