/**
 * ============================================================
 * FILE: src/hooks/useMapFilters.ts
 * PURPOSE:
 *   Synchronizes unified map parcel filters (municipalities, zoning categories,
 *   parcel types, site area bounds, optional valuation bounds) between React
 *   Router URL search parameters and mapFilterStore so filter state is
 *   shareable, deep-linkable, and live across FilterPanel, MunicipalitySelector,
 *   MapPage, and MapLibre layer filters.
 *
 * RESPONSIBILITIES:
 *   - Parse and normalize filters from URLSearchParams
 *   - Write filter mutations back to URLSearchParams (preserving non-filter params)
 *   - Bidirectionally synchronize URL search params with mapFilterStore
 *   - Clear filter params without clobbering unrelated params (erf, tab, view)
 *   - Report accurate active filter count
 *
 * ARCHITECTURE ROLE:
 *   URL-backed state contract for parcel filtering, shared across map UI and
 *   the live MapLibre filter engine.
 *
 * KEY ELEMENTS:
 *   - MapFilters (type alias of UnifiedMapFilters)
 *   - parseFiltersFromSearchParams / applyFiltersToSearchParams
 *   - useMapFilters() -> { filters, setFilters, replaceFilters, clearFilters, activeCount }
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useRef)
 *   - react-router (useSearchParams)
 *   - @/store/mapFilterStore
 *
 * DATA FLOW:
 *   Input:
 *     search params (location, allotmentArea, zoning, priceMin, priceMax, type, bedrooms, feature, status)
 *   Output:
 *     Unified MapFilters object; synchronized URL + store mutations.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Accepted `suburb` as a fallback alias for `allotmentArea`
 *     when parsing URL search params and added `suburb` to FILTER_SEARCH_PARAM_KEYS
 *     so updates and clears strip legacy `suburb` parameters.
 *   - 2026-12-30: Added defensive validation on `location` search parameters via
 *     filterKnownWesternCapeLocations so malformed deep links never wipe out parcels.
 *   - 2026-12-27: Serialized and hydrated areaMin, areaMax, and merged
 *     deduplicated zoning/zonings params; restored bidirectional URL <-> store sync.
 *   - 2026-12-24: Added allotmentAreas (`allotmentArea` param) and zonings (`zoning` param) for watchlist map preview sync.
 *   - 'view' param is excluded from the activeCount tally
 *   - null/NaN price values are deleted rather than stored
 *
 * AI AGENT NOTES:
 *   - Multi-value params use repeated keys (getAll/append).
 * ============================================================
 */
import { useSearchParams } from 'react-router';
import { useCallback, useEffect, useRef } from 'react';
import {
  areMapFiltersEqual,
  countActiveMapFilters,
  EMPTY_MAP_FILTERS,
  filterKnownWesternCapeLocations,
  mapFilterStore,
  normalizeMapFilters,
  useMapFilterStore,
} from '@/store/mapFilterStore';

export interface MapFilters {
  locations: string[];
  allotmentAreas: string[];
  zonings: string[];
  zoning: string[];
  areaMin: number | null;
  areaMax: number | null;
  priceMin: number | null;
  priceMax: number | null;
  propertyTypes: string[];
  bedrooms: string | null;
  features: string[];
  listingStatus: string;
}

export const FILTER_SEARCH_PARAM_KEYS = [
  'location',
  'allotmentArea',
  'suburb',
  'zoning',
  'areaMin',
  'areaMax',
  'priceMin',
  'priceMax',
  'type',
  'bedrooms',
  'feature',
  'status',
] as const;

function parseOptionalNumberParam(value: string | null): number | null {
  if (value === null || value.trim() === '') return null;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function mergeUniqueStrings(primary?: string[], secondary?: string[]): string[] {
  return Array.from(
    new Set(
      [...(primary ?? []), ...(secondary ?? [])]
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
}

export function parseFiltersFromSearchParams(searchParams: URLSearchParams): MapFilters {
  const zoningValues = mergeUniqueStrings(searchParams.getAll('zoning'));
  const allotmentAreas = mergeUniqueStrings(
    searchParams.getAll('allotmentArea'),
    searchParams.getAll('suburb'),
  );
  const validLocations = filterKnownWesternCapeLocations(
    searchParams.getAll('location'),
    'useMapFilters',
  );
  return normalizeMapFilters({
    locations: validLocations,
    allotmentAreas,
    zonings: zoningValues,
    zoning: zoningValues,
    areaMin: parseOptionalNumberParam(searchParams.get('areaMin')),
    areaMax: parseOptionalNumberParam(searchParams.get('areaMax')),
    priceMin: parseOptionalNumberParam(searchParams.get('priceMin')),
    priceMax: parseOptionalNumberParam(searchParams.get('priceMax')),
    propertyTypes: searchParams.getAll('type'),
    bedrooms: searchParams.get('bedrooms') || null,
    features: searchParams.getAll('feature'),
    listingStatus: searchParams.get('status') || 'All',
  });
}

export function applyFiltersToSearchParams(
  prev: URLSearchParams,
  filters: Partial<MapFilters>,
): URLSearchParams {
  const next = new URLSearchParams(prev);
  const normalized = normalizeMapFilters(filters);

  // Remove all filter params first
  for (const key of FILTER_SEARCH_PARAM_KEYS) {
    next.delete(key);
  }

  normalized.locations.forEach((loc) => next.append('location', loc));
  normalized.allotmentAreas.forEach((area) => next.append('allotmentArea', area));

  const mergedZonings = mergeUniqueStrings(normalized.zonings, normalized.zoning);
  mergedZonings.forEach((z) => next.append('zoning', z));

  if (normalized.areaMin !== null) {
    next.set('areaMin', normalized.areaMin.toString());
  }
  if (normalized.areaMax !== null) {
    next.set('areaMax', normalized.areaMax.toString());
  }
  if (normalized.priceMin !== null) {
    next.set('priceMin', normalized.priceMin.toString());
  }
  if (normalized.priceMax !== null) {
    next.set('priceMax', normalized.priceMax.toString());
  }
  normalized.propertyTypes.forEach((t) => next.append('type', t));
  if (normalized.bedrooms) {
    next.set('bedrooms', normalized.bedrooms);
  }
  normalized.features.forEach((f) => next.append('feature', f));
  if (normalized.listingStatus && normalized.listingStatus !== 'All') {
    next.set('status', normalized.listingStatus);
  }

  return next;
}

export function clearFilterSearchParams(prev: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(prev);
  for (const key of FILTER_SEARCH_PARAM_KEYS) {
    next.delete(key);
  }
  return next;
}

function serializeFilterSignature(filters: MapFilters): string {
  return JSON.stringify(filters);
}

export function useMapFilters() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { filters: storeFilters } = useMapFilterStore();

  const urlFilters = parseFiltersFromSearchParams(searchParams);
  const urlSignature = serializeFilterSignature(urlFilters);
  const storeSignature = serializeFilterSignature(storeFilters);

  const prevUrlSignatureRef = useRef<string | null>(null);
  const prevStoreSignatureRef = useRef<string>(storeSignature);

  // Sync URL -> mapFilterStore when URL changes (initial load, deep link, browser nav)
  useEffect(() => {
    if (prevUrlSignatureRef.current !== urlSignature) {
      prevUrlSignatureRef.current = urlSignature;
      prevStoreSignatureRef.current = urlSignature;
      if (!areMapFiltersEqual(mapFilterStore.getState().filters, urlFilters)) {
        mapFilterStore.replaceFilters(urlFilters);
      }
    }
  }, [urlSignature, urlFilters]);

  // Sync mapFilterStore -> URL when another control (e.g. MunicipalitySelector) mutates store
  useEffect(() => {
    if (prevUrlSignatureRef.current === null) return;
    if (prevStoreSignatureRef.current !== storeSignature) {
      prevStoreSignatureRef.current = storeSignature;
      setSearchParams(
        (prev) => applyFiltersToSearchParams(prev, mapFilterStore.getState().filters),
        { replace: true },
      );
    }
  }, [storeSignature, setSearchParams]);

  const setFilters = useCallback(
    (partial: Partial<MapFilters>) => {
      const nextFilters = normalizeMapFilters({
        ...mapFilterStore.getState().filters,
        ...partial,
      });
      prevStoreSignatureRef.current = serializeFilterSignature(nextFilters);
      mapFilterStore.replaceFilters(nextFilters);
      setSearchParams((prev) => applyFiltersToSearchParams(prev, nextFilters), {
        replace: true,
      });
    },
    [setSearchParams],
  );

  const replaceFilters = useCallback(
    (next: Partial<MapFilters> | null | undefined) => {
      const normalized = normalizeMapFilters(next ?? {});
      prevStoreSignatureRef.current = serializeFilterSignature(normalized);
      mapFilterStore.replaceFilters(normalized);
      setSearchParams((prev) => applyFiltersToSearchParams(prev, normalized), {
        replace: true,
      });
    },
    [setSearchParams],
  );

  const clearFilters = useCallback(() => {
    prevStoreSignatureRef.current = serializeFilterSignature(EMPTY_MAP_FILTERS);
    mapFilterStore.clearFilters();
    setSearchParams((prev) => clearFilterSearchParams(prev), { replace: true });
  }, [setSearchParams]);

  const activeCount = countActiveMapFilters(storeFilters);

  return {
    filters: storeFilters,
    setFilters,
    replaceFilters,
    clearFilters,
    activeCount,
  };
}
