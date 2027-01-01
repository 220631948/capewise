/**
 * ============================================================
 * FILE: src/utils/microDeveloperScreenerUrl.ts
 * PURPOSE:
 *   Pure, SSR-safe URL query-parameter parsing and shareable link
 *   builder for the public City of Cape Town SSRU and PT1/PT2
 *   micro-developer yield screener route (/micro-developer).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate zone, area, gfa, parking, unitSize, sg26, erf, and suburb params
 *   - Identify General Residential zones (GR1-GR6) and supported micro-developer zones (SR1, SR2, GR1-GR6)
 *   - Normalize parking zone tokens ('Standard' / 'STANDARD', 'PT1', 'PT2') consistently
 *   - Build canonical URLSearchParams and /micro-developer?... paths
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by MicroDeveloperScreenerPage,
 *   MicroDeveloperScreenerPanel, and SecondDwellingScreenerPanel (GR1-GR6 cross-link).
 *
 * KEY ELEMENTS:
 *   - MicroDeveloperZone, MICRO_DEVELOPER_SUPPORTED_ZONES, GENERAL_RESIDENTIAL_ZONES
 *   - MicroDeveloperQueryInput
 *   - isGeneralResidentialZone, isMicroDeveloperSupportedZone
 *   - parseMicroDeveloperZone, parseMicroDeveloperParkingZone, parseMicroDeveloperUnitSize
 *   - buildMicroDeveloperSearchParams, buildMicroDeveloperPath
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/OpportunityScoringService (ParkingZone type-only)
 *   - @/utils/secondDwellingScreenerUrl (parseScreenerErfArea, parseScreenerExistingGfa)
 *
 * DATA FLOW:
 *   Input: URLSearchParams values or screener state snapshot
 *   Output: Validated micro-developer screener inputs and canonical /micro-developer?... paths
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for public /micro-developer SSRU and PT1/PT2 yield screener launch.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (no window/document access).
 *   - Never fabricate a missing zoning code when callers omit or pass empty values.
 * ============================================================
 */

import type { ParkingZone } from '@/services/permitwise/OpportunityScoringService';
import {
  parseScreenerErfArea,
  parseScreenerExistingGfa,
} from '@/utils/secondDwellingScreenerUrl';

export const GENERAL_RESIDENTIAL_ZONES = [
  'GR1',
  'GR2',
  'GR3',
  'GR4',
  'GR5',
  'GR6',
] as const;

export const MICRO_DEVELOPER_SUPPORTED_ZONES = [
  'SR1',
  'SR2',
  ...GENERAL_RESIDENTIAL_ZONES,
] as const;

export type GeneralResidentialZone = (typeof GENERAL_RESIDENTIAL_ZONES)[number];
export type MicroDeveloperZone = (typeof MICRO_DEVELOPER_SUPPORTED_ZONES)[number];

export interface MicroDeveloperQueryInput {
  zone?: string | null;
  area?: number | null;
  gfa?: number | null;
  parking?: ParkingZone | 'Standard' | string | null;
  unitSize?: number | null;
  sg26?: string | null;
  erf?: string | null;
  suburb?: string | null;
}

const SUPPORTED_ZONE_SET = new Set<string>(MICRO_DEVELOPER_SUPPORTED_ZONES);
const GENERAL_RESIDENTIAL_SET = new Set<string>(GENERAL_RESIDENTIAL_ZONES);

const VALID_PARKING_MAP: Record<string, ParkingZone> = {
  standard: 'STANDARD',
  pt1: 'PT1',
  pt2: 'PT2',
};

export const MIN_SSRU_UNIT_SIZE_SQM = 18;
export const MAX_SSRU_UNIT_SIZE_SQM = 120;

/**
 * Returns true when the zoning code is a City of Cape Town General Residential zone (GR1-GR6).
 */
export function isGeneralResidentialZone(zoningCode: string | null | undefined): boolean {
  if (!zoningCode) return false;
  return GENERAL_RESIDENTIAL_SET.has(zoningCode.trim().toUpperCase());
}

/**
 * Returns true when the zoning code is supported by the micro-developer SSRU screener (SR1, SR2, GR1-GR6).
 */
export function isMicroDeveloperSupportedZone(
  zoningCode: string | null | undefined
): zoningCode is MicroDeveloperZone {
  if (!zoningCode) return false;
  return SUPPORTED_ZONE_SET.has(zoningCode.trim().toUpperCase());
}

/**
 * Parses a supported micro-developer zoning code without fabricating a default.
 */
export function parseMicroDeveloperZone(raw: string | null): MicroDeveloperZone | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().toUpperCase();
  if (isMicroDeveloperSupportedZone(cleaned)) {
    return cleaned;
  }
  return undefined;
}

/**
 * Parses a City of Cape Town parking zone ('STANDARD' | 'PT1' | 'PT2'),
 * accepting 'Standard' (from /second-dwelling) case-insensitively.
 */
export function parseMicroDeveloperParkingZone(raw: string | null): ParkingZone | undefined {
  if (!raw) return undefined;
  return VALID_PARKING_MAP[raw.trim().toLowerCase()];
}

/**
 * Parses a target SSRU unit size in square metres within realistic bounds (18-120m²).
 */
export function parseMicroDeveloperUnitSize(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (
    Number.isFinite(parsed) &&
    parsed >= MIN_SSRU_UNIT_SIZE_SQM &&
    parsed <= MAX_SSRU_UNIT_SIZE_SQM
  ) {
    return Math.round(parsed);
  }
  return undefined;
}

export { parseScreenerErfArea, parseScreenerExistingGfa };

/**
 * Builds canonical URLSearchParams for sharing or syncing /micro-developer screener state.
 */
export function buildMicroDeveloperSearchParams(
  input: MicroDeveloperQueryInput
): URLSearchParams {
  const params = new URLSearchParams();
  const zone = parseMicroDeveloperZone(input.zone ?? null);
  if (zone) {
    params.set('zone', zone);
  }
  if (typeof input.area === 'number' && Number.isFinite(input.area) && input.area > 0) {
    params.set('area', String(Math.round(input.area)));
  }
  if (typeof input.gfa === 'number' && Number.isFinite(input.gfa) && input.gfa > 0) {
    params.set('gfa', String(Math.round(input.gfa)));
  }
  const parking = parseMicroDeveloperParkingZone(input.parking ?? null);
  if (parking) {
    params.set('parking', parking);
  }
  if (
    typeof input.unitSize === 'number' &&
    Number.isFinite(input.unitSize) &&
    input.unitSize >= MIN_SSRU_UNIT_SIZE_SQM &&
    input.unitSize <= MAX_SSRU_UNIT_SIZE_SQM
  ) {
    params.set('unitSize', String(Math.round(input.unitSize)));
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

/**
 * Builds a shareable /micro-developer?... path.
 */
export function buildMicroDeveloperPath(input: MicroDeveloperQueryInput): string {
  const query = buildMicroDeveloperSearchParams(input).toString();
  return query ? `/micro-developer?${query}` : '/micro-developer';
}
