/**
 * ============================================================
 * FILE: src/pages/app/map/resolveMapSearchQuery.ts
 * PURPOSE:
 *   Cancellable multi-tier resolver for the `/app/map?q=...` free-text search
 *   parameter. Resolves queries in strict priority order without polluting
 *   `mapFilterStore.locations`:
 *     1. Public municipal areas (`searchMunicipalAreas`) and `/api/suburbs`
 *     2. Local offline cadastre (`searchOfflineCadastre`)
 *     3. Forward geocoding (`geocodeAddress`) for authenticated users
 *
 * RESPONSIBILITIES:
 *   - Resolve `/app/map?q=...` into validated EPSG:4326 `[lng, lat]` camera
 *     targets (and optional `[minLng, minLat, maxLng, maxLat]` bounds)
 *   - Reject Null Island `[0, 0]`, non-finite, and out-of-bounds coordinates
 *   - Short-circuit unauthenticated street queries with the canonical guest
 *     sign-in notice instead of calling `/api/geocode/forward`
 *   - Return a plain-language recovery message when no tier matches
 *   - Honor `AbortSignal` across every async boundary so stale lookups never
 *     hijack the map camera
 *
 * ARCHITECTURE ROLE:
 *   Pure async helper module consumed by `src/pages/app/MapPage.tsx` inside its
 *   URL synchronization effect and unit-tested independently via dependency
 *   injection.
 *
 * KEY ELEMENTS:
 *   - GUEST_ADDRESS_SEARCH_AUTH_NOTICE
 *   - MapSearchQueryResolution (discriminated union)
 *   - resolveMapSearchQuery(rawQuery, options, deps?)
 *
 * DEPENDENCIES:
 *   - @/utils/capeTownMunicipalSearch (searchMunicipalAreas, MunicipalAreaCode)
 *   - @/utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - @/services/offlineCadastreService (lazy dynamic import)
 *   - @/services/geocodingService (lazy dynamic import)
 *
 * DATA FLOW:
 *   Input:  raw `?q=` string, auth status, optional `AbortSignal`, optional deps
 *   Output: `MapSearchQueryResolution` (`resolved` | `auth_required` | `not_found` | `deferred_auth` | `aborted` | `empty`)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created multi-tier `?q=` map search resolver with EPSG:4326
 *     coordinate validation, Null-Island rejection, guest sign-in guidance,
 *     and AbortController cancellation.
 *
 * AI AGENT NOTES:
 *   - Always return coordinates in EPSG:4326 `[lng, lat]` order.
 *   - Never call `/api/geocode/forward` when `isAuthenticated` is false.
 * ============================================================
 */

import {
  searchMunicipalAreas,
  type MunicipalAreaCode,
} from '@/utils/capeTownMunicipalSearch';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '@/utils/coordinateGuards';
import type { OfflineParcelMetadata } from '@/services/offlineCadastreService';
import type { GeocodeResult } from '@/services/geocodingService';
import type { SuburbListItem } from '@/types/suburb';

/**
 * Matches the existing guest sign-in notice in `src/hooks/useErfSearch.ts`.
 */
export const GUEST_ADDRESS_SEARCH_AUTH_NOTICE =
  'Sign in to search addresses and places by name.';

export type MapSearchResolutionTier =
  | 'municipal_area'
  | 'suburb'
  | 'offline_cadastre'
  | 'geocode';

export type MapSearchQueryResolution =
  | {
      status: 'resolved';
      tier: MapSearchResolutionTier;
      query: string;
      label: string;
      /** Validated EPSG:4326 `[lng, lat]` pair. */
      center: [number, number];
      zoom: number;
      /** Optional validated EPSG:4326 `[minLng, minLat, maxLng, maxLat]` bbox. */
      bbox?: [number, number, number, number];
      source: string;
      offlineRecord?: OfflineParcelMetadata;
    }
  | {
      status: 'auth_required';
      query: string;
      notice: string;
    }
  | {
      status: 'deferred_auth';
      query: string;
    }
  | {
      status: 'not_found';
      query: string;
      message: string;
    }
  | {
      status: 'aborted';
      query: string;
    }
  | {
      status: 'empty';
      query: string;
    };

export interface ResolveMapSearchQueryOptions {
  isAuthenticated: boolean;
  /** True while Firebase Auth is still initializing; defers guest/auth Tier 3 decision. */
  isAuthLoading?: boolean;
  signal?: AbortSignal;
}

export interface SuburbChoroplethFeatureLike {
  properties?: {
    suburb?: string;
    OFC_SBRB_NAME?: string;
    name?: string;
  } | null;
  geometry?: GeoJSON.Geometry | null;
}

export interface ResolveMapSearchQueryDeps {
  searchMunicipalAreas?: (query: string) => MunicipalAreaCode[];
  fetchSuburbs?: (query: string, signal?: AbortSignal) => Promise<SuburbListItem[]>;
  fetchSuburbChoropleth?: (signal?: AbortSignal) => Promise<SuburbChoroplethFeatureLike[]>;
  searchOfflineCadastre?: (
    query: string,
    options?: { limit?: number },
  ) => Promise<OfflineParcelMetadata[]>;
  geocodeAddress?: (
    address: string,
    options?: { signal?: AbortSignal },
  ) => Promise<GeocodeResult[]>;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: string }).name === 'AbortError';
}

function validateBbox(
  bbox: unknown,
): [number, number, number, number] | undefined {
  if (!Array.isArray(bbox) || bbox.length !== 4) return undefined;
  const [minLng, minLat, maxLng, maxLat] = bbox;
  if (
    !isValidLngLat(minLng, minLat, NULL_ISLAND_EPSILON_1E4) ||
    !isValidLngLat(maxLng, maxLat, NULL_ISLAND_EPSILON_1E4)
  ) {
    return undefined;
  }
  if (minLng > maxLng || minLat > maxLat) return undefined;
  return [minLng, minLat, maxLng, maxLat];
}

function extractBoundsAndCenterFromGeometry(
  geometry: GeoJSON.Geometry | null | undefined,
): { center: [number, number]; bbox?: [number, number, number, number] } | null {
  if (!geometry) return null;

  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  let count = 0;

  const visit = (coords: unknown): void => {
    if (!Array.isArray(coords) || coords.length === 0) return;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      const lng = coords[0];
      const lat = coords[1];
      if (isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
        if (lng < minLng) minLng = lng;
        if (lat < minLat) minLat = lat;
        if (lng > maxLng) maxLng = lng;
        if (lat > maxLat) maxLat = lat;
        count += 1;
      }
      return;
    }
    for (const child of coords) {
      visit(child);
    }
  };

  if (geometry.type === 'GeometryCollection') {
    for (const g of geometry.geometries) {
      const inner = extractBoundsAndCenterFromGeometry(g);
      if (inner) return inner;
    }
    return null;
  }

  visit(geometry.coordinates);
  if (count === 0) return null;

  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  if (!isValidLngLat(centerLng, centerLat, NULL_ISLAND_EPSILON_1E4)) {
    return null;
  }

  const bbox =
    minLng < maxLng && minLat < maxLat
      ? validateBbox([minLng, minLat, maxLng, maxLat])
      : undefined;

  return { center: [centerLng, centerLat], bbox };
}

async function defaultFetchSuburbs(
  query: string,
  signal?: AbortSignal,
): Promise<SuburbListItem[]> {
  const res = await fetch(
    `/api/suburbs?search=${encodeURIComponent(query)}&pageSize=6`,
    { signal },
  );
  if (!res.ok) return [];
  const data = (await res.json()) as { suburbs?: SuburbListItem[] };
  return Array.isArray(data?.suburbs) ? data.suburbs : [];
}

async function defaultFetchSuburbChoropleth(
  signal?: AbortSignal,
): Promise<SuburbChoroplethFeatureLike[]> {
  const res = await fetch('/api/suburbs/choropleth?metric=medianValueZar', {
    signal,
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { features?: SuburbChoroplethFeatureLike[] };
  return Array.isArray(data?.features) ? data.features : [];
}

function pickBestSuburbMatch(
  suburbs: SuburbListItem[],
  query: string,
): SuburbListItem | null {
  if (!suburbs.length) return null;
  const needle = query.toLowerCase();
  const exact = suburbs.find((item) => item.suburb.trim().toLowerCase() === needle);
  if (exact) return exact;
  const startsWith = suburbs.find((item) =>
    item.suburb.trim().toLowerCase().startsWith(needle),
  );
  return startsWith ?? suburbs[0];
}

/**
 * Resolves a `/app/map?q=...` free-text query across public suburbs/municipal
 * areas, local offline cadastre, and (when authenticated) forward geocoding.
 */
export async function resolveMapSearchQuery(
  rawQuery: string,
  options: ResolveMapSearchQueryOptions,
  deps: ResolveMapSearchQueryDeps = {},
): Promise<MapSearchQueryResolution> {
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return { status: 'empty', query: '' };
  }
  if (options.signal?.aborted) {
    return { status: 'aborted', query: trimmed };
  }

  const municipalLookup = deps.searchMunicipalAreas ?? searchMunicipalAreas;
  const suburbsFetch = deps.fetchSuburbs ?? defaultFetchSuburbs;
  const choroplethFetch = deps.fetchSuburbChoropleth ?? defaultFetchSuburbChoropleth;

  // Tier 1a: Public static Cape Town municipal area registry
  const municipalMatches = municipalLookup(trimmed);
  for (const area of municipalMatches) {
    if (isValidLngLat(area.center.lng, area.center.lat, NULL_ISLAND_EPSILON_1E4)) {
      return {
        status: 'resolved',
        tier: 'municipal_area',
        query: trimmed,
        label: area.suburb,
        center: [area.center.lng, area.center.lat],
        zoom: area.zoom || 14,
        bbox: validateBbox(area.bbox),
        source: 'Cape Town Area Index',
      };
    }
  }

  // Tier 1b: Public GET /api/suburbs?search=...
  try {
    const suburbs = await suburbsFetch(trimmed, options.signal);
    if (options.signal?.aborted) {
      return { status: 'aborted', query: trimmed };
    }
    const matchedSuburb = pickBestSuburbMatch(suburbs, trimmed);
    if (matchedSuburb) {
      // Check inline geometry first
      const inlineGeo = extractBoundsAndCenterFromGeometry(matchedSuburb.geometry);
      if (inlineGeo) {
        return {
          status: 'resolved',
          tier: 'suburb',
          query: trimmed,
          label: matchedSuburb.suburb,
          center: inlineGeo.center,
          zoom: 14,
          bbox: inlineGeo.bbox,
          source: 'Cape Town Suburb Directory',
        };
      }

      // Check if matched suburb name maps to a known municipal area
      const areaFallback = municipalLookup(matchedSuburb.suburb).find((a) =>
        isValidLngLat(a.center.lng, a.center.lat, NULL_ISLAND_EPSILON_1E4),
      );
      if (areaFallback) {
        return {
          status: 'resolved',
          tier: 'suburb',
          query: trimmed,
          label: matchedSuburb.suburb,
          center: [areaFallback.center.lng, areaFallback.center.lat],
          zoom: areaFallback.zoom || 14,
          bbox: validateBbox(areaFallback.bbox),
          source: 'Cape Town Suburb Directory',
        };
      }

      // Fall back to public suburb choropleth boundaries for exact polygon bounds
      try {
        const features = await choroplethFetch(options.signal);
        if (options.signal?.aborted) {
          return { status: 'aborted', query: trimmed };
        }
        const targetLower = matchedSuburb.suburb.trim().toLowerCase();
        const featureMatch = features.find((f) => {
          const name = (
            f.properties?.suburb ??
            f.properties?.OFC_SBRB_NAME ??
            f.properties?.name ??
            ''
          )
            .trim()
            .toLowerCase();
          return name === targetLower;
        });
        const featureGeo = extractBoundsAndCenterFromGeometry(featureMatch?.geometry);
        if (featureGeo) {
          return {
            status: 'resolved',
            tier: 'suburb',
            query: trimmed,
            label: matchedSuburb.suburb,
            center: featureGeo.center,
            zoom: 14,
            bbox: featureGeo.bbox,
            source: 'Cape Town Suburb Directory',
          };
        }
      } catch (err) {
        if (isAbortError(err) || options.signal?.aborted) {
          return { status: 'aborted', query: trimmed };
        }
      }
    }
  } catch (err) {
    if (isAbortError(err) || options.signal?.aborted) {
      return { status: 'aborted', query: trimmed };
    }
  }

  if (options.signal?.aborted) {
    return { status: 'aborted', query: trimmed };
  }

  // Tier 2: Local offline cadastre lookup
  try {
    const offlineLookup =
      deps.searchOfflineCadastre ??
      (await import('@/services/offlineCadastreService')).searchOfflineCadastre;
    if (options.signal?.aborted) {
      return { status: 'aborted', query: trimmed };
    }
    const offlineHits = await offlineLookup(trimmed, { limit: 5 });
    if (options.signal?.aborted) {
      return { status: 'aborted', query: trimmed };
    }
    const validOfflineHit = offlineHits.find(
      (hit) =>
        hit?.center &&
        isValidLngLat(hit.center.lng, hit.center.lat, NULL_ISLAND_EPSILON_1E4),
    );
    if (validOfflineHit) {
      return {
        status: 'resolved',
        tier: 'offline_cadastre',
        query: trimmed,
        label:
          validOfflineHit.address ||
          (validOfflineHit.erfNumber ? `ERF ${validOfflineHit.erfNumber}` : trimmed),
        center: [validOfflineHit.center.lng, validOfflineHit.center.lat],
        zoom: 17,
        source: 'Local Property Cache',
        offlineRecord: validOfflineHit,
      };
    }
  } catch (err) {
    if (isAbortError(err) || options.signal?.aborted) {
      return { status: 'aborted', query: trimmed };
    }
  }

  if (options.signal?.aborted) {
    return { status: 'aborted', query: trimmed };
  }

  // Tier 3: Authenticated forward geocoding (/api/geocode/forward)
  if (!options.isAuthenticated) {
    if (options.isAuthLoading) {
      return { status: 'deferred_auth', query: trimmed };
    }
    return {
      status: 'auth_required',
      query: trimmed,
      notice: GUEST_ADDRESS_SEARCH_AUTH_NOTICE,
    };
  }

  try {
    const geocodeLookup =
      deps.geocodeAddress ??
      (await import('@/services/geocodingService')).geocodeAddress;
    if (options.signal?.aborted) {
      return { status: 'aborted', query: trimmed };
    }
    const geocodeResults = await geocodeLookup(trimmed, { signal: options.signal });
    if (options.signal?.aborted) {
      return { status: 'aborted', query: trimmed };
    }
    const validGeocode = geocodeResults.find((r) =>
      isValidLngLat(r?.lng, r?.lat, NULL_ISLAND_EPSILON_1E4),
    );
    if (validGeocode) {
      return {
        status: 'resolved',
        tier: 'geocode',
        query: trimmed,
        label: validGeocode.formattedAddress || validGeocode.address || trimmed,
        center: [validGeocode.lng, validGeocode.lat],
        zoom: 17,
        source: 'Address Search',
      };
    }
  } catch (err) {
    if (isAbortError(err) || options.signal?.aborted) {
      return { status: 'aborted', query: trimmed };
    }
  }

  return {
    status: 'not_found',
    query: trimmed,
    message: `No map location matched "${trimmed}". Try a Cape Town suburb, ERF number, or street address.`,
  };
}
