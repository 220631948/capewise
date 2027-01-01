/**
 * ============================================================
 * FILE: src/utils/semigrationScreenerUrl.ts
 * PURPOSE:
 *   Pure URL query-parameter parsing, shareable link builder, and coordinate
 *   extraction helpers for the public Cape Town semigration accessibility
 *   screener (/semigration-screener).
 *
 * RESPONSIBILITIES:
 *   - Parse and sanitize erf and suburb URL query parameters
 *   - Build canonical URLSearchParams and /semigration-screener?... paths
 *   - Validate EPSG:4326 [longitude, latitude] coordinates from parcel lookup payloads
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by SemigrationScreenerPage and unit tests.
 *
 * KEY ELEMENTS:
 *   - parseSemigrationErf
 *   - parseSemigrationSuburb
 *   - buildSemigrationScreenerSearchParams
 *   - buildSemigrationScreenerPath
 *   - extractValidWgs84Origin
 *
 * DEPENDENCIES:
 *   - @/types/spatial (Wgs84Coord, isValidWgs84Coord, nullIslandGuard)
 *
 * DATA FLOW:
 *   Input: URL query strings, screener erf/suburb state, or lookup payload coordinates
 *   Output: Sanitized query values, canonical /semigration-screener URL path, or Wgs84Coord
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for /semigration-screener shareable query parameter sync.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (no window/document access).
 * ============================================================
 */

import { isValidWgs84Coord, nullIslandGuard, type Wgs84Coord } from '@/types/spatial';

export interface SemigrationScreenerQueryInput {
  erf?: string | null;
  suburb?: string | null;
}

const MAX_ERF_LENGTH = 32;
const MAX_SUBURB_LENGTH = 80;

export function parseSemigrationErf(raw: string | null): string {
  if (!raw) return '';
  return raw.trim().slice(0, MAX_ERF_LENGTH);
}

export function parseSemigrationSuburb(raw: string | null): string {
  if (!raw) return '';
  return raw.trim().slice(0, MAX_SUBURB_LENGTH);
}

export function buildSemigrationScreenerSearchParams(
  input: SemigrationScreenerQueryInput
): URLSearchParams {
  const params = new URLSearchParams();
  const erf = typeof input.erf === 'string' ? parseSemigrationErf(input.erf) : '';
  if (erf) {
    params.set('erf', erf);
  }
  const suburb = typeof input.suburb === 'string' ? parseSemigrationSuburb(input.suburb) : '';
  if (suburb) {
    params.set('suburb', suburb);
  }
  return params;
}

export function buildSemigrationScreenerPath(input: SemigrationScreenerQueryInput): string {
  const query = buildSemigrationScreenerSearchParams(input).toString();
  return query ? `/semigration-screener?${query}` : '/semigration-screener';
}

export function extractValidWgs84Origin(rawCoordinates: unknown): Wgs84Coord | null {
  if (!Array.isArray(rawCoordinates) || rawCoordinates.length !== 2) {
    return null;
  }
  const lon = Number(rawCoordinates[0]);
  const lat = Number(rawCoordinates[1]);
  const candidate: Wgs84Coord = [lon, lat];
  if (!isValidWgs84Coord(candidate)) {
    return null;
  }
  try {
    nullIslandGuard(candidate);
  } catch {
    return null;
  }
  return candidate;
}
