/**
 * ============================================================
 * FILE: src/utils/secondDwellingCalculatorUrl.ts
 * PURPOSE:
 *   Pure URL query-parameter parsing and shareable link builder for the
 *   standalone public Cape Town second-dwelling eligibility calculator
 *   (/second-dwelling).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate zoning (SR1 | SR2), area (erf m²), optional gfa
 *     (existing main house m²), and parking (Standard | PT1 | PT2) query params
 *   - Reject negative, zero, non-finite, or unrecognized values safely
 *   - Build canonical /second-dwelling?... search params and paths
 *
 * ARCHITECTURE ROLE:
 *   Pure SSR-safe utility consumed by SecondDwellingCalculatorPage and
 *   SecondDwellingCalculatorPanel.
 *
 * KEY ELEMENTS:
 *   - SecondDwellingZoningCode
 *   - SecondDwellingParkingZone
 *   - DEFAULT_SECOND_DWELLING_ZONING
 *   - DEFAULT_SECOND_DWELLING_AREA_SQM
 *   - DEFAULT_SECOND_DWELLING_PARKING_ZONE
 *   - parseSecondDwellingZoning
 *   - parseSecondDwellingArea
 *   - parseSecondDwellingGfa
 *   - parseSecondDwellingParking
 *   - buildSecondDwellingSearchParams
 *   - buildSecondDwellingPath
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript; zero DOM or network dependencies)
 *
 * DATA FLOW:
 *   Input: URLSearchParams values or calculator state snapshot
 *   Output: validated calculator inputs or canonical /second-dwelling URL path
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for standalone client-only /second-dwelling route.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (no window/document access).
 * ============================================================
 */

export type SecondDwellingZoningCode = 'SR1' | 'SR2';
export type SecondDwellingParkingZone = 'Standard' | 'PT1' | 'PT2';

export const DEFAULT_SECOND_DWELLING_ZONING: SecondDwellingZoningCode = 'SR1';
export const DEFAULT_SECOND_DWELLING_AREA_SQM = 500;
export const DEFAULT_SECOND_DWELLING_PARKING_ZONE: SecondDwellingParkingZone = 'Standard';

export const MAX_SECOND_DWELLING_ERF_AREA_SQM = 100_000;
export const MAX_SECOND_DWELLING_EXISTING_GFA_SQM = 50_000;

export interface SecondDwellingCalculatorQueryInput {
  zoning?: SecondDwellingZoningCode | null;
  area?: number | null;
  gfa?: number | null;
  parking?: SecondDwellingParkingZone | null;
}

export function parseSecondDwellingZoning(
  raw: string | null
): SecondDwellingZoningCode | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toUpperCase();
  if (normalized === 'SR1' || normalized === 'SR2') {
    return normalized;
  }
  return undefined;
}

export function parseSecondDwellingArea(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw.trim());
  if (
    Number.isFinite(parsed) &&
    parsed > 0 &&
    parsed <= MAX_SECOND_DWELLING_ERF_AREA_SQM
  ) {
    return Math.round(parsed);
  }
  return undefined;
}

export function parseSecondDwellingGfa(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw.trim());
  if (
    Number.isFinite(parsed) &&
    parsed > 0 &&
    parsed <= MAX_SECOND_DWELLING_EXISTING_GFA_SQM
  ) {
    return Math.round(parsed);
  }
  return undefined;
}

export function parseSecondDwellingParking(
  raw: string | null
): SecondDwellingParkingZone | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toUpperCase();
  if (normalized === 'STANDARD') return 'Standard';
  if (normalized === 'PT1') return 'PT1';
  if (normalized === 'PT2') return 'PT2';
  return undefined;
}

export function buildSecondDwellingSearchParams(
  input: SecondDwellingCalculatorQueryInput
): URLSearchParams {
  const params = new URLSearchParams();

  if (input.zoning && parseSecondDwellingZoning(input.zoning)) {
    params.set('zoning', input.zoning);
  }

  if (
    typeof input.area === 'number' &&
    Number.isFinite(input.area) &&
    input.area > 0 &&
    input.area <= MAX_SECOND_DWELLING_ERF_AREA_SQM
  ) {
    params.set('area', String(Math.round(input.area)));
  }

  if (
    typeof input.gfa === 'number' &&
    Number.isFinite(input.gfa) &&
    input.gfa > 0 &&
    input.gfa <= MAX_SECOND_DWELLING_EXISTING_GFA_SQM
  ) {
    params.set('gfa', String(Math.round(input.gfa)));
  }

  if (input.parking && parseSecondDwellingParking(input.parking)) {
    params.set('parking', input.parking);
  }

  return params;
}

export function buildSecondDwellingPath(
  input: SecondDwellingCalculatorQueryInput
): string {
  const query = buildSecondDwellingSearchParams(input).toString();
  return query ? `/second-dwelling?${query}` : '/second-dwelling';
}
