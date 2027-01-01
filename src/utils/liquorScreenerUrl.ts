/**
 * ============================================================
 * FILE: src/utils/liquorScreenerUrl.ts
 * PURPOSE:
 *   Pure URL query-parameter parsing and builder utilities for the public
 *   Cape Town WCLA Liquor Licensing Siting Screener (/liquor-screener).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate optional URL query params (erf, suburb, zone, licence,
 *     subtype, close, sunday) without throwing on malformed input
 *   - Build canonical /liquor-screener?... shareable and handoff URLs
 *
 * ARCHITECTURE ROLE:
 *   Zero-I/O URL utility shared by LiquorScreenerPage and HospitalityScreenerPage.
 *
 * KEY ELEMENTS:
 *   - LiquorScreenerUrlParams
 *   - parseLiquorLicenceType, parseLiquorVenueSubtype, parseLiquorClosingHour
 *   - buildLiquorScreenerSearchParams, buildLiquorScreenerPath
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/LiquorComplianceService (LiquorLicenceType, LiquorVenueSubtype)
 *   - @/services/permitwise/dms2015Registry (normalizeDmsZoningCode)
 *
 * DATA FLOW:
 *   Input:  Raw URLSearchParams or typed screening inputs
 *   Output: Validated screening parameters or canonical /liquor-screener URL path
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for /liquor-screener and /hospitality-screener handoff.
 * ============================================================
 */

import type {
  LiquorLicenceType,
  LiquorVenueSubtype,
} from '@/services/permitwise/LiquorComplianceService';
import { normalizeDmsZoningCode } from '@/services/permitwise/dms2015Registry';

const VALID_SUBTYPES: ReadonlySet<LiquorVenueSubtype> = new Set([
  'restaurant_bar',
  'hotel_lounge',
  'place_of_entertainment',
  'tavern',
  'liquor_shop',
  'micro_manufacturer_taproom',
]);

export interface LiquorScreenerUrlParams {
  erf?: string | null;
  suburb?: string | null;
  zone?: string | null;
  licence?: LiquorLicenceType | null;
  subtype?: LiquorVenueSubtype | null;
  close?: number | null;
  sunday?: boolean | null;
}

export function parseLiquorLicenceType(raw: string | null | undefined): LiquorLicenceType | null {
  if (raw === 'on_consumption' || raw === 'off_consumption') {
    return raw;
  }
  return null;
}

export function parseLiquorVenueSubtype(raw: string | null | undefined): LiquorVenueSubtype | null {
  if (raw && VALID_SUBTYPES.has(raw as LiquorVenueSubtype)) {
    return raw as LiquorVenueSubtype;
  }
  return null;
}

export function parseLiquorClosingHour(raw: string | null | undefined): number | null {
  if (!raw || raw.trim() === '') return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return null;
  const rounded = Math.round(parsed);
  if (rounded < 0 || rounded > 28) return null;
  return rounded;
}

export function parseLiquorZone(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  const normalized = normalizeDmsZoningCode(raw.trim());
  return normalized || raw.trim().toUpperCase();
}

export function buildLiquorScreenerSearchParams(
  params: LiquorScreenerUrlParams,
): URLSearchParams {
  const sp = new URLSearchParams();
  const erf = params.erf?.trim();
  const suburb = params.suburb?.trim();
  const zone = params.zone?.trim();

  if (erf) sp.set('erf', erf);
  if (suburb) sp.set('suburb', suburb);
  if (zone) sp.set('zone', zone);
  if (params.licence) sp.set('licence', params.licence);
  if (params.subtype) sp.set('subtype', params.subtype);
  if (typeof params.close === 'number' && Number.isFinite(params.close)) {
    sp.set('close', String(Math.round(params.close)));
  }
  if (params.sunday === true) {
    sp.set('sunday', '1');
  }
  return sp;
}

export function buildLiquorScreenerPath(params: LiquorScreenerUrlParams): string {
  const query = buildLiquorScreenerSearchParams(params).toString();
  return query ? `/liquor-screener?${query}` : '/liquor-screener';
}
