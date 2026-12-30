/**
 * ============================================================
 * FILE: src/pages/app/map/mapSearchQueryResolver.ts
 * PURPOSE:
 *   Resolves free-text `?q=` search parameters on /app/map against the live
 *   City of Cape Town cadastre address lookup (GET /api/commercial/lookup/address)
 *   and suburb registry (GET /api/suburbs) without activating municipality filters.
 *
 * RESPONSIBILITIES:
 *   - Classify direct ERF queries submitted via `?q=`
 *   - Query GET /api/commercial/lookup/address?q=... with AbortSignal support
 *   - Fall back to GET /api/suburbs?search=... for suburb queries and 503/empty states
 *   - Return a structured discriminated union for MapPage (single_parcel, suburb_match,
 *     candidates, unavailable, not_found, empty)
 *
 * ARCHITECTURE ROLE:
 *   Pure async helper consumed by src/pages/app/MapPage.tsx for `?q=` deep-link
 *   resolution from landing hero submissions.
 *
 * KEY ELEMENTS:
 *   - MapSearchAddressCandidate
 *   - MapSearchSuburbCandidate
 *   - MapSearchQueryResolution
 *   - resolveMapSearchQuery
 *
 * DEPENDENCIES:
 *   - @/utils/areaSlug (toAreaSlug)
 *
 * DATA FLOW:
 *   Input:  Raw `?q=` query string, optional AbortSignal and fetch implementation
 *   Output: MapSearchQueryResolution describing navigation or inline candidate UI
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to resolve /app/map?q=... queries cleanly without
 *     routing street addresses into mapFilters.locations.
 * ============================================================
 */

import { toAreaSlug } from '@/utils/areaSlug';

export interface MapSearchAddressCandidate {
  sg26Code?: string;
  erfNumber: string;
  suburb: string;
  address: string;
  zoning?: string;
  extentM2?: number | null;
  coordinates?: [number, number] | null;
}

export interface MapSearchSuburbCandidate {
  suburb: string;
  propertyCount?: number;
}

export type MapSearchQueryResolution =
  | { status: 'empty' }
  | {
      status: 'single_parcel';
      query: string;
      erfNumber: string;
      match?: MapSearchAddressCandidate;
    }
  | {
      status: 'suburb_match';
      query: string;
      suburb: string;
      areaPath: string;
    }
  | {
      status: 'candidates';
      query: string;
      addresses: MapSearchAddressCandidate[];
      suburbs: MapSearchSuburbCandidate[];
    }
  | {
      status: 'unavailable';
      query: string;
      message: string;
    }
  | {
      status: 'not_found';
      query: string;
      message: string;
    };

export interface ResolveMapSearchQueryOptions {
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
}

const ERF_QUERY_PATTERN = /^(?:erf\s*#?\s*)?(\d{1,7}(?:[-/]\d{1,4})?)$/i;
const MIN_ADDRESS_QUERY_LEN = 3;
const MAX_ADDRESS_QUERY_LEN = 120;
const MAX_ADDRESS_CANDIDATES = 8;
const MAX_SUBURB_CANDIDATES = 6;

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || err.message === 'Aborted')
  );
}

function normalizeAddressCandidates(
  raw: unknown,
): MapSearchAddressCandidate[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const normalized: MapSearchAddressCandidate[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Partial<MapSearchAddressCandidate>;
    const erfNumber = typeof item.erfNumber === 'string' ? item.erfNumber.trim() : '';
    if (!erfNumber) continue;
    const suburb = typeof item.suburb === 'string' ? item.suburb.trim() : '';
    const address = typeof item.address === 'string' ? item.address.trim() : '';
    const dedupeKey = item.sg26Code?.trim() || `${erfNumber}::${address.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    normalized.push({
      sg26Code: item.sg26Code,
      erfNumber,
      suburb,
      address,
      zoning: item.zoning,
      extentM2: item.extentM2,
      coordinates: item.coordinates,
    });
    if (normalized.length >= MAX_ADDRESS_CANDIDATES) break;
  }

  return normalized;
}

function normalizeSuburbCandidates(
  raw: unknown,
): MapSearchSuburbCandidate[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const normalized: MapSearchSuburbCandidate[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Partial<MapSearchSuburbCandidate>;
    const suburb = typeof item.suburb === 'string' ? item.suburb.trim() : '';
    if (!suburb) continue;
    const key = suburb.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push({
      suburb,
      propertyCount: typeof item.propertyCount === 'number' ? item.propertyCount : undefined,
    });
    if (normalized.length >= MAX_SUBURB_CANDIDATES) break;
  }

  return normalized;
}

async function fetchSuburbs(
  query: string,
  fetchFn: typeof fetch,
  signal?: AbortSignal,
): Promise<MapSearchSuburbCandidate[]> {
  try {
    const res = await fetchFn(
      `/api/suburbs?search=${encodeURIComponent(query)}&pageSize=${MAX_SUBURB_CANDIDATES}`,
      { signal },
    );
    if (!res.ok) return [];
    const payload = (await res.json()) as { suburbs?: unknown };
    return normalizeSuburbCandidates(payload?.suburbs);
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) {
      throw err;
    }
    return [];
  }
}

/**
 * Resolves a `?q=` map search query against the City of Cape Town street
 * address lookup endpoint with a fallback check against `/api/suburbs`.
 */
export async function resolveMapSearchQuery(
  rawQuery: string,
  options: ResolveMapSearchQueryOptions = {},
): Promise<MapSearchQueryResolution> {
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return { status: 'empty' };
  }

  const erfMatch = ERF_QUERY_PATTERN.exec(trimmed);
  if (erfMatch) {
    return {
      status: 'single_parcel',
      query: trimmed,
      erfNumber: erfMatch[1],
    };
  }

  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const signal = options.signal;

  if (typeof fetchFn !== 'function') {
    return {
      status: 'unavailable',
      query: trimmed,
      message:
        'Address lookup is temporarily unavailable. All Cape Town parcels remain visible on the map.',
    };
  }

  let addressStatus: 'ok' | 'unavailable' | 'skipped' = 'skipped';
  let addresses: MapSearchAddressCandidate[] = [];

  if (
    trimmed.length >= MIN_ADDRESS_QUERY_LEN &&
    trimmed.length <= MAX_ADDRESS_QUERY_LEN
  ) {
    try {
      const addressRes = await fetchFn(
        `/api/commercial/lookup/address?q=${encodeURIComponent(trimmed)}`,
        { signal },
      );
      if (addressRes.ok) {
        const payload = (await addressRes.json()) as { results?: unknown };
        addresses = normalizeAddressCandidates(payload?.results);
        addressStatus = 'ok';
      } else {
        addressStatus = 'unavailable';
      }
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) {
        throw err;
      }
      addressStatus = 'unavailable';
    }
  }

  if (signal?.aborted) {
    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const hasDigits = /\d/.test(trimmed);

  // If the address endpoint returned a single match for a numbered street query,
  // resolve directly without an unnecessary suburb round-trip.
  if (addressStatus === 'ok' && addresses.length === 1 && hasDigits) {
    return {
      status: 'single_parcel',
      query: trimmed,
      erfNumber: addresses[0].erfNumber,
      match: addresses[0],
    };
  }

  // Fallback check against /api/suburbs when no address matched, address lookup
  // was unavailable/skipped, or the query has no digits (possible suburb name
  // submitted before hero autocomplete debounced).
  const shouldCheckSuburbs =
    addresses.length === 0 || addressStatus !== 'ok' || !hasDigits;
  const suburbs = shouldCheckSuburbs
    ? await fetchSuburbs(trimmed, fetchFn, signal)
    : [];

  const exactSuburb = suburbs.find(
    (item) => item.suburb.toLowerCase() === trimmed.toLowerCase(),
  );

  // Exact digitless suburb submission (e.g. "Claremont" pressed before 300ms debounce)
  if (!hasDigits && exactSuburb) {
    return {
      status: 'suburb_match',
      query: trimmed,
      suburb: exactSuburb.suburb,
      areaPath: `/app/areas/${toAreaSlug(exactSuburb.suburb)}`,
    };
  }

  if (addressStatus === 'ok' && addresses.length === 1) {
    return {
      status: 'single_parcel',
      query: trimmed,
      erfNumber: addresses[0].erfNumber,
      match: addresses[0],
    };
  }

  if (addresses.length > 1) {
    return {
      status: 'candidates',
      query: trimmed,
      addresses,
      suburbs,
    };
  }

  if (exactSuburb) {
    return {
      status: 'suburb_match',
      query: trimmed,
      suburb: exactSuburb.suburb,
      areaPath: `/app/areas/${toAreaSlug(exactSuburb.suburb)}`,
    };
  }

  if (suburbs.length === 1) {
    return {
      status: 'suburb_match',
      query: trimmed,
      suburb: suburbs[0].suburb,
      areaPath: `/app/areas/${toAreaSlug(suburbs[0].suburb)}`,
    };
  }

  if (suburbs.length > 1) {
    return {
      status: 'candidates',
      query: trimmed,
      addresses: [],
      suburbs,
    };
  }

  if (addressStatus === 'unavailable') {
    return {
      status: 'unavailable',
      query: trimmed,
      message:
        'City of Cape Town address lookup is temporarily unavailable. All parcels remain visible on the map.',
    };
  }

  return {
    status: 'not_found',
    query: trimmed,
    message: `No matching Cape Town parcel or suburb was found for "${trimmed}". All parcels remain visible on the map.`,
  };
}
