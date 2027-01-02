/**
 * ============================================================
 * FILE: src/utils/pbsaScreenerUrl.ts
 * PURPOSE:
 *   Pure URL query-parameter parsing and shareable link builder for the
 *   public Cape Town PBSA student accommodation compliance and NSFAS
 *   bed-yield screener (/pbsa-screener).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate parcel identity (erf, suburb, sg26), zoning,
 *     valuation, bed count, monthly rent per bed, academic months,
 *     operating expense ratio, parking zone, requested use, and optional
 *     NSFAS annual accommodation cap query parameters
 *   - Fail closed on invalid or missing values without fabricating defaults
 *   - Build canonical URLSearchParams and /pbsa-screener?... paths
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by PbsaScreenerPage,
 *   PbsaStudentWorkbenchTab, and unit tests.
 *
 * KEY ELEMENTS:
 *   - PbsaScreenerQueryInput
 *   - parsePbsaValuation, parsePbsaZone, parsePbsaBeds, parsePbsaMonthlyRent
 *   - parsePbsaAcademicMonths, parsePbsaOpexRatio, parsePbsaParkingZone
 *   - parsePbsaRequestedUse, parsePbsaNsfasCap
 *   - buildPbsaScreenerSearchParams, buildPbsaScreenerPath
 *
 * DEPENDENCIES:
 *   - ./ratesCalculatorUrl (parseRatesValuation)
 *   - @/services/permitwise/PbsaComplianceService (type-only)
 *
 * DATA FLOW:
 *   Input: URL query strings or PBSA screener state fields
 *   Output: Validated screener inputs or canonical /pbsa-screener URL path
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created for public /pbsa-screener shareable scenario URLs.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (no window/document access).
 *   - Never fabricate default zoning codes or NSFAS rent caps.
 * ============================================================
 */

import { parseRatesValuation } from './ratesCalculatorUrl';
import type {
  PbsaParkingZone,
  PbsaRequestedUse,
} from '@/services/permitwise/PbsaComplianceService';

export interface PbsaScreenerQueryInput {
  erf?: string | null;
  suburb?: string | null;
  sg26?: string | null;
  zone?: string | null;
  val?: number | null;
  beds?: number | null;
  rent?: number | null;
  months?: number | null;
  opex?: number | null;
  parking?: PbsaParkingZone | null;
  use?: PbsaRequestedUse | null;
  nsfas?: number | null;
}

const STRICT_ZONE_CODE_RE = /^[A-Z]{2,4}\d{0,2}$/;
const PREFIXED_DMS_ZONE_RE = /^([A-Z]{2,4}\d{1,2})(?:$|[\s:\-/])/;

export function parsePbsaValuation(raw: string | null): number | undefined {
  return parseRatesValuation(raw);
}

export function parsePbsaZone(raw: string | null): string | undefined {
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

export function parsePbsaBeds(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 1000) {
    return parsed;
  }
  return undefined;
}

export function parsePbsaMonthlyRent(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed > 0 && parsed <= 500_000) {
    return Math.round(parsed);
  }
  return undefined;
}

export function parsePbsaAcademicMonths(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 12) {
    return Math.round(parsed);
  }
  return undefined;
}

export function parsePbsaOpexRatio(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) {
    return Number(parsed.toFixed(2));
  }
  return undefined;
}

export function parsePbsaParkingZone(raw: string | null): PbsaParkingZone | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const normalized = raw.trim().toUpperCase();
  if (normalized === 'STANDARD') return 'Standard';
  if (normalized === 'PT1') return 'PT1';
  if (normalized === 'PT2') return 'PT2';
  return undefined;
}

export function parsePbsaRequestedUse(raw: string | null): PbsaRequestedUse | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'auto') return 'Auto';
  if (normalized === 'boarding house' || normalized === 'boarding_house' || normalized === 'boarding') {
    return 'Boarding house';
  }
  if (normalized === 'institution' || normalized === 'student residence') {
    return 'Institution';
  }
  return undefined;
}

export function parsePbsaNsfasCap(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed > 0 && parsed <= 5_000_000) {
    return Math.round(parsed);
  }
  return undefined;
}

export function buildPbsaScreenerSearchParams(input: PbsaScreenerQueryInput): URLSearchParams {
  const params = new URLSearchParams();

  const erf = typeof input.erf === 'string' ? input.erf.trim() : '';
  if (erf) params.set('erf', erf);

  const suburb = typeof input.suburb === 'string' ? input.suburb.trim() : '';
  if (suburb) params.set('suburb', suburb);

  const sg26 = typeof input.sg26 === 'string' ? input.sg26.trim().toUpperCase() : '';
  if (sg26) params.set('sg26', sg26);

  const zone = typeof input.zone === 'string' ? parsePbsaZone(input.zone) : undefined;
  if (zone) params.set('zone', zone);

  if (typeof input.val === 'number' && Number.isFinite(input.val) && input.val >= 0) {
    params.set('val', String(Math.round(input.val)));
  }

  if (
    typeof input.beds === 'number' &&
    Number.isInteger(input.beds) &&
    input.beds >= 1 &&
    input.beds <= 1000
  ) {
    params.set('beds', String(input.beds));
  }

  if (typeof input.rent === 'number' && Number.isFinite(input.rent) && input.rent > 0) {
    params.set('rent', String(Math.round(input.rent)));
  }

  if (
    typeof input.months === 'number' &&
    Number.isFinite(input.months) &&
    input.months >= 1 &&
    input.months <= 12
  ) {
    params.set('months', String(Math.round(input.months)));
  }

  if (
    typeof input.opex === 'number' &&
    Number.isFinite(input.opex) &&
    input.opex >= 0 &&
    input.opex <= 100
  ) {
    params.set('opex', String(Number(input.opex.toFixed(2))));
  }

  if (input.parking === 'Standard' || input.parking === 'PT1' || input.parking === 'PT2') {
    params.set('parking', input.parking);
  }

  if (
    input.use === 'Auto' ||
    input.use === 'Boarding house' ||
    input.use === 'Institution'
  ) {
    params.set('use', input.use);
  }

  if (typeof input.nsfas === 'number' && Number.isFinite(input.nsfas) && input.nsfas > 0) {
    params.set('nsfas', String(Math.round(input.nsfas)));
  }

  return params;
}

export function buildPbsaScreenerPath(input: PbsaScreenerQueryInput): string {
  const query = buildPbsaScreenerSearchParams(input).toString();
  return query ? `/pbsa-screener?${query}` : '/pbsa-screener';
}
