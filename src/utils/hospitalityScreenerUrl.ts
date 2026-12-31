/**
 * ============================================================
 * FILE: src/utils/hospitalityScreenerUrl.ts
 * PURPOSE:
 *   Pure URL query-parameter parsing and shareable link builder for the
 *   public Cape Town hospitality and proximity screener (/hospitality-screener).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate non-PII query parameters (use, zone, gfa, parking, erf, suburb)
 *   - Build canonical URLSearchParams and /hospitality-screener?... paths
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by HospitalityScreenerPage and unit tests.
 *
 * KEY ELEMENTS:
 *   - parseHospitalityUse
 *   - parseHospitalityZone
 *   - parseHospitalityGfa
 *   - parseHospitalityParkingZone
 *   - buildHospitalityScreenerSearchParams
 *   - buildHospitalityScreenerPath
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/hospitalityComplianceScreener (types)
 *
 * DATA FLOW:
 *   Input: URL query strings or screener state fields (non-sensitive only)
 *   Output: Validated screener inputs or canonical /hospitality-screener URL path
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for /hospitality-screener shareable query parameter sync.
 *
 * AI AGENT NOTES:
 *   - Never serialize personal data (email, phone, buyer name) into URL params.
 *   - Keep pure and SSR-safe (no window/document access).
 * ============================================================
 */

import type {
  HospitalityParkingZone,
  HospitalityUsePreset,
} from '@/services/permitwise/hospitalityComplianceScreener';

export interface HospitalityScreenerQueryInput {
  use?: HospitalityUsePreset | null;
  zone?: string | null;
  gfa?: number | null;
  parking?: HospitalityParkingZone | null;
  erf?: string | null;
  suburb?: string | null;
}

const STRICT_ZONE_CODE_RE = /^[A-Z]{2,4}\d{0,2}$/;
const PREFIXED_DMS_ZONE_RE = /^([A-Z]{2,4}\d{1,2})(?:$|[\s:\-/])/;

export function parseHospitalityUse(raw: string | null): HospitalityUsePreset | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === 'retail' ||
    normalized === 'restaurant' ||
    normalized === 'liquor_hospitality'
  ) {
    return normalized;
  }
  return undefined;
}

export function parseHospitalityZone(raw: string | null): string | undefined {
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

export function parseHospitalityGfa(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 10 && parsed <= 50_000) {
    return Math.round(parsed);
  }
  return undefined;
}

export function parseHospitalityParkingZone(
  raw: string | null
): HospitalityParkingZone | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const upper = raw.trim().toUpperCase();
  if (upper === 'STANDARD' || upper === 'PT1' || upper === 'PT2') {
    return upper;
  }
  return undefined;
}

export function buildHospitalityScreenerSearchParams(
  input: HospitalityScreenerQueryInput
): URLSearchParams {
  const params = new URLSearchParams();
  if (input.use) {
    params.set('use', input.use);
  }
  const zone = typeof input.zone === 'string' ? parseHospitalityZone(input.zone) : undefined;
  if (zone) {
    params.set('zone', zone);
  }
  if (typeof input.gfa === 'number' && Number.isFinite(input.gfa) && input.gfa >= 10) {
    params.set('gfa', String(Math.round(Math.min(50_000, input.gfa))));
  }
  if (input.parking) {
    params.set('parking', input.parking);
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

export function buildHospitalityScreenerPath(input: HospitalityScreenerQueryInput): string {
  const query = buildHospitalityScreenerSearchParams(input).toString();
  return query ? `/hospitality-screener?${query}` : '/hospitality-screener';
}
