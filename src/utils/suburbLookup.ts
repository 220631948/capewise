/**
 * ============================================================
 * FILE: src/utils/suburbLookup.ts
 * PURPOSE:
 *   Shared client-side helpers for looking up verified Cape Town suburbs
 *   via GET /api/suburbs (distinguishing HTTP 429/502/504 and network errors
 *   from HTTP 200 empty matches) and computing validated EPSG:4326 bounding
 *   boxes for POST /api/analytics/area-summary.
 *
 * RESPONSIBILITIES:
 *   - Query GET /api/suburbs using normalizeAreaSlug and hyphenated fallback
 *   - Classify HTTP 429, 502, 504, other non-OK statuses, and network errors
 *   - Compute and validate EPSG:4326 suburb bounding boxes (<= 2 deg span)
 *
 * ARCHITECTURE ROLE:
 *   Pure client utility shared by AreaDetailPage and comparisonDossierService.
 *   Avoids importing Turf so eager/page bundles stay slim.
 *
 * KEY ELEMENTS:
 *   - AREA_SUMMARY_MAX_BBOX_SPAN_DEG
 *   - SuburbLookupError
 *   - SuburbLookupResult
 *   - fetchSuburbForAreaId
 *   - computeValidatedSuburbBbox
 *
 * DEPENDENCIES:
 *   - @/utils/areaSlug (normalizeAreaSlug, matchSuburbForAreaId)
 *   - @/types/suburb (SuburbListItem)
 *
 * DATA FLOW:
 *   Input: areaId slug or GeoJSON Polygon/MultiPolygon
 *   Output: matched SuburbListItem + source label, or validated bbox tuple
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to unify /api/suburbs lookup error handling and
 *     client-side EPSG:4326 bounding box validation for AreaDetailPage and
 *     Compare area hydration.
 *
 * AI AGENT NOTES:
 *   - Keep AREA_SUMMARY_MAX_BBOX_SPAN_DEG aligned with
 *     src/server/routes/areaSummaryRoutes.ts (2 degrees).
 * ============================================================
 */

import { matchSuburbForAreaId, normalizeAreaSlug } from '@/utils/areaSlug';
import type { SuburbListItem } from '@/types/suburb';

/** Mirrors AREA_SUMMARY_MAX_BBOX_SPAN_DEG in src/server/routes/areaSummaryRoutes.ts. */
export const AREA_SUMMARY_MAX_BBOX_SPAN_DEG = 2;

export interface SuburbLookupResult {
  suburb: SuburbListItem | null;
  source: string | null;
}

export class SuburbLookupError extends Error {
  readonly status: number | null;
  readonly code: string | null;

  constructor(message: string, status: number | null = null, code: string | null = null) {
    super(message);
    this.name = 'SuburbLookupError';
    this.status = status;
    this.code = code;
  }
}

function mapSuburbHttpError(status: number, payload: Record<string, unknown> | null): SuburbLookupError {
  const code = typeof payload?.error === 'string' ? payload.error : null;
  const detail = typeof payload?.detail === 'string' ? payload.detail : null;

  if (status === 429) {
    return new SuburbLookupError(
      'Too many suburb requests right now. Please wait a moment and try again.',
      429,
      code ?? 'RATE_LIMITED',
    );
  }
  if (status === 504) {
    return new SuburbLookupError(
      detail || 'The City of Cape Town valuation roll timed out before responding. Please try again.',
      504,
      code ?? 'UPSTREAM_TIMEOUT',
    );
  }
  if (status === 502 || status === 503) {
    return new SuburbLookupError(
      detail || 'The City of Cape Town valuation roll is temporarily unavailable. Please try again.',
      status,
      code ?? 'UPSTREAM_UNAVAILABLE',
    );
  }

  return new SuburbLookupError(
    detail || code || `Unable to load suburb valuation data (HTTP ${status}).`,
    status,
    code,
  );
}

/**
 * Fetches a verified suburb record from GET /api/suburbs for an :areaId slug.
 * Throws SuburbLookupError on HTTP 429, 502, 504, other non-OK statuses, or
 * network failures. Returns `{ suburb: null, source }` only when the server
 * returns HTTP 200 with no matching suburb.
 */
export async function fetchSuburbForAreaId(
  areaId: string,
  options?: { signal?: AbortSignal; fetchFn?: typeof fetch },
): Promise<SuburbLookupResult> {
  const normalizedArea = normalizeAreaSlug(areaId);
  if (!areaId || !normalizedArea) {
    return { suburb: null, source: null };
  }

  const fetchImpl = options?.fetchFn ?? fetch;

  const querySuburbs = async (searchTerm: string): Promise<{ suburbs: SuburbListItem[]; source: string | null }> => {
    const params = new URLSearchParams({
      search: searchTerm,
      pageSize: '20',
    });

    let response: Response;
    try {
      response = await fetchImpl(`/api/suburbs?${params.toString()}`, {
        signal: options?.signal,
      });
    } catch (err: unknown) {
      if (
        options?.signal?.aborted ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        throw err;
      }
      throw new SuburbLookupError(
        'Unable to reach the suburb valuation service. Check your connection and try again.',
        null,
        'NETWORK_ERROR',
      );
    }

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      throw mapSuburbHttpError(response.status, payload);
    }

    const data = (await response.json().catch(() => null)) as {
      suburbs?: unknown;
      source?: unknown;
    } | null;

    return {
      suburbs: Array.isArray(data?.suburbs) ? (data.suburbs as SuburbListItem[]) : [],
      source: typeof data?.source === 'string' ? data.source : null,
    };
  };

  const primary = await querySuburbs(normalizedArea);
  let match = matchSuburbForAreaId(areaId, primary.suburbs);
  let sourceLabel = primary.source;

  // Fallback for hyphenated suburb names (e.g., "BO-KAAP") where replacing
  // hyphens with spaces misses substring matching on /api/suburbs.
  if (!match) {
    let decodedRaw = areaId;
    try {
      decodedRaw = decodeURIComponent(areaId);
    } catch {
      // Keep raw areaId if percent-decoding fails
    }
    if (decodedRaw.toLowerCase() !== normalizedArea.toLowerCase()) {
      const fallback = await querySuburbs(decodedRaw);
      match = matchSuburbForAreaId(areaId, fallback.suburbs);
      if (fallback.source) {
        sourceLabel = fallback.source;
      }
    }
  }

  return { suburb: match, source: sourceLabel };
}

export type SuburbBboxValidation =
  | {
      ok: true;
      bbox: [number, number, number, number];
    }
  | {
      ok: false;
      reason: string;
    };

function collectRingPositions(
  geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon,
): Array<[number, number]> | null {
  const positions: Array<[number, number]> = [];

  const appendRings = (rings: unknown): boolean => {
    if (!Array.isArray(rings) || rings.length === 0) return false;
    for (const ring of rings) {
      if (!Array.isArray(ring) || ring.length < 4) return false;
      for (const pos of ring) {
        if (!Array.isArray(pos) || pos.length < 2) return false;
        const lng = Number(pos[0]);
        const lat = Number(pos[1]);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
        positions.push([lng, lat]);
      }
    }
    return true;
  };

  if (geometry.type === 'Polygon') {
    return appendRings(geometry.coordinates) ? positions : null;
  }
  if (geometry.type === 'MultiPolygon') {
    if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) return null;
    for (const poly of geometry.coordinates) {
      if (!appendRings(poly)) return null;
    }
    return positions;
  }
  return null;
}

/**
 * Computes and validates an EPSG:4326 bounding box [minLng, minLat, maxLng, maxLat]
 * from a matched suburb polygon geometry, matching the server guardrails in
 * src/server/routes/areaSummaryRoutes.ts.
 */
export function computeValidatedSuburbBbox(
  geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon | null | undefined,
): SuburbBboxValidation {
  if (!geometry) {
    return {
      ok: false,
      reason:
        'Spatial bounds are unavailable for this suburb because polygon geometry is not present on the valuation record.',
    };
  }

  const positions = collectRingPositions(geometry);
  if (!positions || positions.length === 0) {
    return {
      ok: false,
      reason: 'Spatial bounds are unavailable because the suburb polygon geometry is incomplete.',
    };
  }

  let minLng = Number.POSITIVE_INFINITY;
  let minLat = Number.POSITIVE_INFINITY;
  let maxLng = Number.NEGATIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;

  for (const [lng, lat] of positions) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }

  if (minLng < -180 || maxLng > 180 || minLat < -90 || maxLat > 90) {
    return {
      ok: false,
      reason: 'Spatial bounds fall outside valid EPSG:4326 longitude/latitude limits.',
    };
  }

  if (minLng >= maxLng || minLat >= maxLat) {
    return {
      ok: false,
      reason: 'Spatial bounds are degenerate and cannot form a valid analysis area.',
    };
  }

  if (Math.abs((minLng + maxLng) / 2) < 0.0001 && Math.abs((minLat + maxLat) / 2) < 0.0001) {
    return {
      ok: false,
      reason: 'Spatial bounds are invalid (centered at 0, 0).',
    };
  }

  const lngSpan = maxLng - minLng;
  const latSpan = maxLat - minLat;
  if (lngSpan > AREA_SUMMARY_MAX_BBOX_SPAN_DEG || latSpan > AREA_SUMMARY_MAX_BBOX_SPAN_DEG) {
    return {
      ok: false,
      reason: `Spatial bounds exceed the maximum ${AREA_SUMMARY_MAX_BBOX_SPAN_DEG}° analysis span.`,
    };
  }

  return {
    ok: true,
    bbox: [
      Number(minLng.toFixed(6)),
      Number(minLat.toFixed(6)),
      Number(maxLng.toFixed(6)),
      Number(maxLat.toFixed(6)),
    ],
  };
}
