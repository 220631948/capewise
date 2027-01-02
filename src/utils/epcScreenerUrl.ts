/**
 * ============================================================
 * FILE: src/utils/epcScreenerUrl.ts
 * PURPOSE:
 *   Pure URL query-parameter parsing and builder utilities for the public
 *   Cape Town DMRE EPC & SANS 10400-XA Compliance Screener (/epc-screener).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate optional non-PII URL query params (erf, suburb,
 *     occupancy, ownership, nfa, kwh) without throwing on malformed input
 *   - Build canonical /epc-screener?... shareable and cross-tool handoff URLs
 *
 * ARCHITECTURE ROLE:
 *   Zero-I/O URL utility shared by EpcScreenerPage and PublicParcelContext.
 *
 * KEY ELEMENTS:
 *   - EpcScreenerUrlParams
 *   - parseEpcOccupancy, parseEpcOwnership, parseEpcPositiveNumber
 *   - buildEpcScreenerSearchParams, buildEpcScreenerPath
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/epcComplianceScreener (EpcOccupancyClass, EpcOwnershipType)
 *
 * DATA FLOW:
 *   Input:  Raw URLSearchParams or typed screening inputs
 *   Output: Validated screening parameters or canonical /epc-screener URL path
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created for public /epc-screener shareable URL sync and
 *     PublicParcelContext cross-route handoffs.
 *
 * AI AGENT NOTES:
 *   - POPIA guardrail: include ONLY non-PII parcel and building parameters
 *     (erf, suburb, occupancy, ownership, nfa, kwh). Never serialize email,
 *     owner name, or phone numbers into query strings.
 * ============================================================
 */

import type {
  EpcOccupancyClass,
  EpcOwnershipType,
} from '@/services/permitwise/epcComplianceScreener';

const VALID_OCCUPANCIES: ReadonlySet<EpcOccupancyClass> = new Set([
  'A1',
  'A2',
  'A3',
  'G1',
]);

export interface EpcScreenerUrlParams {
  erf?: string | null;
  suburb?: string | null;
  occupancy?: EpcOccupancyClass | null;
  ownership?: EpcOwnershipType | null;
  nfa?: number | null;
  kwh?: number | null;
}

export function parseEpcOccupancy(raw: string | null | undefined): EpcOccupancyClass | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase();
  if (VALID_OCCUPANCIES.has(upper as EpcOccupancyClass)) {
    return upper as EpcOccupancyClass;
  }
  return null;
}

export function parseEpcOwnership(raw: string | null | undefined): EpcOwnershipType | null {
  if (!raw) return null;
  const lower = raw.trim().toLowerCase();
  if (lower === 'public' || lower === 'private') {
    return lower;
  }
  return null;
}

export function parseEpcPositiveNumber(
  raw: string | null | undefined,
  maxValue = 50_000_000,
): number | null {
  if (!raw || raw.trim() === '') return null;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.min(maxValue, Math.round(parsed));
}

export function buildEpcScreenerSearchParams(
  params: EpcScreenerUrlParams,
): URLSearchParams {
  const sp = new URLSearchParams();
  const erf = params.erf?.trim();
  const suburb = params.suburb?.trim();

  if (erf) sp.set('erf', erf);
  if (suburb) sp.set('suburb', suburb);
  if (params.occupancy && VALID_OCCUPANCIES.has(params.occupancy)) {
    sp.set('occupancy', params.occupancy);
  }
  if (params.ownership === 'public' || params.ownership === 'private') {
    sp.set('ownership', params.ownership);
  }
  if (typeof params.nfa === 'number' && Number.isFinite(params.nfa) && params.nfa > 0) {
    sp.set('nfa', String(Math.round(params.nfa)));
  }
  if (typeof params.kwh === 'number' && Number.isFinite(params.kwh) && params.kwh > 0) {
    sp.set('kwh', String(Math.round(params.kwh)));
  }
  return sp;
}

export function buildEpcScreenerPath(params: EpcScreenerUrlParams = {}): string {
  const query = buildEpcScreenerSearchParams(params).toString();
  return query ? `/epc-screener?${query}` : '/epc-screener';
}
