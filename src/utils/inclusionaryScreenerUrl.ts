/**
 * ============================================================
 * FILE: src/utils/inclusionaryScreenerUrl.ts
 * PURPOSE:
 *   Pure URL query-parameter parsing, shareable link builder, and indicative
 *   SHRZ corridor reference coordinate resolver for the public Cape Town
 *   inclusionary housing & SHRZ screener (/inclusionary-housing).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate non-PII query parameters (erf, suburb, zone, area,
 *     setAside, bonus, parking, corridor)
 *   - Build canonical URLSearchParams and /inclusionary-housing?... paths
 *     without ever serializing buyer emails or personal owner data
 *   - Compute deterministic indicative WGS84 [lng, lat] reference coordinates
 *     inside each COCT_SHRZ_BOUNDARIES polygon for manual corridor modeling
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by InclusionaryScreenerPage and unit tests.
 *
 * KEY ELEMENTS:
 *   - INCLUSIONARY_MANUAL_ZONES
 *   - parseInclusionaryZone, parseInclusionaryArea, parseInclusionarySetAside,
 *     parseInclusionaryBonus, parseInclusionaryParkingZone, parseInclusionaryCorridor
 *   - getShrzCorridorReferenceCoord
 *   - buildInclusionaryScreenerSearchParams, buildInclusionaryScreenerPath
 *
 * DEPENDENCIES:
 *   - @/data/coctShrzBoundaries (COCT_SHRZ_BOUNDARIES)
 *   - @/services/planning/InclusionaryIncentiveService (InclusionaryParkingZone)
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input: URL query strings or non-sensitive screener state fields
 *   Output: Validated screener inputs, corridor reference point, or canonical URL path
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for public /inclusionary-housing screener.
 *
 * AI AGENT NOTES:
 *   - Never serialize personal data (email, phone, buyer name) into URL params.
 *   - Keep pure and SSR-safe (no window/document access).
 *   - Coordinates returned by getShrzCorridorReferenceCoord are strictly
 *     indicative corridor reference points, never fabricated parcel centroids.
 * ============================================================
 */

import { COCT_SHRZ_BOUNDARIES } from '@/data/coctShrzBoundaries';
import type { InclusionaryParkingZone } from '@/services/planning/InclusionaryIncentiveService';
import { isValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '@/utils/coordinateGuards';

export interface InclusionaryScreenerQueryInput {
  erf?: string | null;
  suburb?: string | null;
  zone?: string | null;
  area?: number | null;
  setAside?: number | null;
  bonus?: number | null;
  parking?: InclusionaryParkingZone | null;
  corridor?: string | null;
}

export interface InclusionaryManualZoneOption {
  code: string;
  label: string;
}

export const INCLUSIONARY_MANUAL_ZONES: readonly InclusionaryManualZoneOption[] = [
  { code: 'GR2', label: 'GR2 — General Residential Subzone 2' },
  { code: 'GR3', label: 'GR3 — General Residential Subzone 3' },
  { code: 'GR4', label: 'GR4 — General Residential Subzone 4' },
  { code: 'GR5', label: 'GR5 — General Residential Subzone 5' },
  { code: 'GR6', label: 'GR6 — General Residential Subzone 6' },
  { code: 'MU1', label: 'MU1 — Mixed Use Subzone 1' },
  { code: 'MU2', label: 'MU2 — Mixed Use Subzone 2' },
  { code: 'MU3', label: 'MU3 — Mixed Use Subzone 3' },
  { code: 'GB1', label: 'GB1 — General Business Subzone 1' },
  { code: 'GB2', label: 'GB2 — General Business Subzone 2' },
  { code: 'GB3', label: 'GB3 — General Business Subzone 3' },
  { code: 'GB4', label: 'GB4 — General Business Subzone 4' },
  { code: 'GB5', label: 'GB5 — General Business Subzone 5' },
  { code: 'GB7', label: 'GB7 — General Business Subzone 7 (CBD)' },
  { code: 'LB1', label: 'LB1 — Local Business Subzone 1' },
  { code: 'LB2', label: 'LB2 — Local Business Subzone 2' },
  { code: 'SR1', label: 'SR1 — Single Residential 1' },
  { code: 'SR2', label: 'SR2 — Single Residential 2' },
] as const;

const STRICT_ZONE_CODE_RE = /^[A-Z]{2,4}\d{0,2}$/;
const PREFIXED_DMS_ZONE_RE = /^([A-Z]{2,4}\d{1,2})(?:$|[\s:\-/])/;

export function parseInclusionaryZone(raw: string | null): string | undefined {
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

export function parseInclusionaryArea(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 50 && parsed <= 500_000) {
    return Math.round(parsed);
  }
  return undefined;
}

export function parseInclusionarySetAside(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) {
    return Math.round(parsed);
  }
  return undefined;
}

export function parseInclusionaryBonus(raw: string | null): number | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) {
    return Math.round(parsed);
  }
  return undefined;
}

export function parseInclusionaryParkingZone(
  raw: string | null
): InclusionaryParkingZone | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const upper = raw.trim().toUpperCase();
  if (upper === 'STANDARD') return 'Standard';
  if (upper === 'PT1') return 'PT1';
  if (upper === 'PT2') return 'PT2';
  return undefined;
}

export function parseInclusionaryCorridor(raw: string | null): string | undefined {
  if (!raw || raw.trim() === '') return undefined;
  const trimmed = raw.trim();
  if (trimmed === 'none') return 'none';
  const match = COCT_SHRZ_BOUNDARIES.find((zone) => zone.id === trimmed);
  return match ? match.id : undefined;
}

/**
 * Returns a deterministic indicative WGS84 [lng, lat] reference point inside
 * the specified COCT_SHRZ_BOUNDARIES polygon for manual corridor screening.
 * Returns null if corridorId is empty, 'none', or unrecognized so callers
 * never silently fabricate parcel coordinates.
 */
export function getShrzCorridorReferenceCoord(
  corridorId: string | null | undefined
): [number, number] | null {
  if (!corridorId || corridorId === 'none') return null;
  const zone = COCT_SHRZ_BOUNDARIES.find((item) => item.id === corridorId);
  if (!zone) return null;

  const ring = zone.geometry.coordinates[0];
  if (!ring || ring.length < 4) return null;

  // Exclude closing vertex (duplicate of first vertex) when averaging ring vertices
  const uniqueCount = ring.length - 1;
  let sumLng = 0;
  let sumLat = 0;
  for (let i = 0; i < uniqueCount; i += 1) {
    sumLng += ring[i][0];
    sumLat += ring[i][1];
  }

  const avgLng = Math.round((sumLng / uniqueCount) * 10000) / 10000;
  const avgLat = Math.round((sumLat / uniqueCount) * 10000) / 10000;

  if (!isValidLngLat(avgLng, avgLat, NULL_ISLAND_EPSILON_1E4)) {
    return null;
  }

  return [avgLng, avgLat];
}

export function buildInclusionaryScreenerSearchParams(
  input: InclusionaryScreenerQueryInput
): URLSearchParams {
  const params = new URLSearchParams();

  const erf = typeof input.erf === 'string' ? input.erf.trim() : '';
  if (erf) {
    params.set('erf', erf);
  }

  const suburb = typeof input.suburb === 'string' ? input.suburb.trim() : '';
  if (suburb) {
    params.set('suburb', suburb);
  }

  const zone = typeof input.zone === 'string' ? parseInclusionaryZone(input.zone) : undefined;
  if (zone) {
    params.set('zone', zone);
  }

  if (typeof input.area === 'number' && Number.isFinite(input.area) && input.area >= 50) {
    params.set('area', String(Math.round(Math.min(500_000, input.area))));
  }

  if (
    typeof input.setAside === 'number' &&
    Number.isFinite(input.setAside) &&
    input.setAside >= 0 &&
    input.setAside <= 100
  ) {
    params.set('setAside', String(Math.round(input.setAside)));
  }

  if (
    typeof input.bonus === 'number' &&
    Number.isFinite(input.bonus) &&
    input.bonus >= 0 &&
    input.bonus <= 100
  ) {
    params.set('bonus', String(Math.round(input.bonus)));
  }

  if (input.parking) {
    params.set('parking', input.parking);
  }

  const corridor =
    typeof input.corridor === 'string' ? parseInclusionaryCorridor(input.corridor) : undefined;
  if (corridor && corridor !== 'none') {
    params.set('corridor', corridor);
  }

  return params;
}

export function buildInclusionaryScreenerPath(input: InclusionaryScreenerQueryInput): string {
  const query = buildInclusionaryScreenerSearchParams(input).toString();
  return query ? `/inclusionary-housing?${query}` : '/inclusionary-housing';
}
