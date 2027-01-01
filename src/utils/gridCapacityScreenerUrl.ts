/**
 * ============================================================
 * FILE: src/utils/gridCapacityScreenerUrl.ts
 * PURPOSE:
 *   Pure, SSR-safe URL query-parameter parsing and shareable link
 *   builder for the public City of Cape Town electrical grid capacity
 *   screener route (/grid-capacity).
 *
 * RESPONSIBILITIES:
 *   - Parse and validate EPSG:4326 lng, lat (rejecting [0, 0] and out-of-range values)
 *   - Parse optional erf, suburb, and sg26 query params cleanly
 *   - Build canonical URLSearchParams and /grid-capacity?... paths
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by GridCapacityScreenerPage and GridCapacitySection.
 *
 * KEY ELEMENTS:
 *   - GridCapacityScreenerQueryInput
 *   - parseGridScreenerCoords
 *   - buildGridCapacityScreenerSearchParams
 *   - buildGridCapacityScreenerPath
 *
 * DEPENDENCIES:
 *   - @/utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input: URLSearchParams values or screener state snapshot
 *   Output: Validated [lng, lat] coordinates or canonical /grid-capacity URL path
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for public /grid-capacity screener launch.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe (no window/document access).
 * ============================================================
 */

import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';

export interface GridCapacityScreenerQueryInput {
  lng?: number | null;
  lat?: number | null;
  erf?: string | null;
  suburb?: string | null;
  sg26?: string | null;
}

/**
 * Parses and validates EPSG:4326 [lng, lat] query parameters.
 * Rejects empty, non-finite, out-of-range, and [0, 0] coordinates.
 */
export function parseGridScreenerCoords(
  rawLng: string | null,
  rawLat: string | null,
): [number, number] | null {
  if (!rawLng || !rawLat) return null;
  const trimmedLng = rawLng.trim();
  const trimmedLat = rawLat.trim();
  if (!trimmedLng || !trimmedLat) return null;
  const lng = Number(trimmedLng);
  const lat = Number(trimmedLat);
  return extractValidLngLat([lng, lat], NULL_ISLAND_EPSILON_1E4);
}

/**
 * Builds canonical URLSearchParams for sharing or syncing /grid-capacity state.
 */
export function buildGridCapacityScreenerSearchParams(
  input: GridCapacityScreenerQueryInput,
): URLSearchParams {
  const params = new URLSearchParams();
  const validCoords =
    typeof input.lng === 'number' && typeof input.lat === 'number'
      ? extractValidLngLat([input.lng, input.lat], NULL_ISLAND_EPSILON_1E4)
      : null;

  if (validCoords) {
    params.set('lng', validCoords[0].toFixed(5));
    params.set('lat', validCoords[1].toFixed(5));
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
 * Builds a shareable /grid-capacity?... path.
 */
export function buildGridCapacityScreenerPath(
  input: GridCapacityScreenerQueryInput,
): string {
  const query = buildGridCapacityScreenerSearchParams(input).toString();
  return query ? `/grid-capacity?${query}` : '/grid-capacity';
}
