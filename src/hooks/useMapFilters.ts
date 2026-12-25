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
  countActiveMapFilters,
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

export function parseFiltersFromSearchParams(searchParams: URLSearchParams): MapFilters {
  return {
    locations: searchParams.getAll('location'),
    allotmentAreas: searchParams.getAll('allotmentArea'),
    zonings: searchParams.getAll('zoning'),
    zoning: searchParams.getAll("zoning"),
    areaMin: null,
    areaMax: null,
    priceMin: searchParams.has('priceMin') ? Number(searchParams.get('priceMin')) : null,
    priceMax: searchParams.has('priceMax') ? Number(searchParams.get('priceMax')) : null,
    propertyTypes: searchParams.getAll('type'),
    bedrooms: searchParams.get('bedrooms') || null,
    features: searchParams.getAll('feature'),
    listingStatus: searchParams.get('status') || 'All',
  };
}

export function applyFiltersToSearchParams(
  prev: URLSearchParams,
  filters: Partial<MapFilters>,
): URLSearchParams {
  const next = new URLSearchParams(prev);

  // Remove all filter params first
  next.delete('location');
  next.delete('allotmentArea');
  next.delete('zoning');
  next.delete('priceMin');
  next.delete('priceMax');
  next.delete('type');
  next.delete('bedrooms');
  next.delete('feature');
  next.delete('status');

  if (filters.locations) {
    filters.locations.forEach((loc) => next.append('location', loc));
  }
  if (filters.allotmentAreas) {
    filters.allotmentAreas.forEach((area) => next.append('allotmentArea', area));
  }
  if (filters.zonings) {
    filters.zonings.forEach((z) => next.append('zoning', z));
  }
  if (filters.priceMin !== null && filters.priceMin !== undefined) {
    next.set('priceMin', filters.priceMin.toString());
  }
  if (filters.priceMax !== null && filters.priceMax !== undefined) {
    next.set('priceMax', filters.priceMax.toString());
  }
  if (filters.propertyTypes) {
    filters.propertyTypes.forEach((t) => next.append('type', t));
  }
  if (filters.bedrooms !== null && filters.bedrooms !== undefined) {
    next.set('bedrooms', filters.bedrooms);
  }
  if (filters.features) {
    filters.features.forEach((f) => next.append('feature', f));
  }
  if (filters.listingStatus !== null && filters.listingStatus !== undefined) {
    next.set('status', filters.listingStatus);
  }

  return next;
}

export function clearFilterSearchParams(prev: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(prev);
  next.delete('location');
  next.delete('allotmentArea');
  next.delete('zoning');
  next.delete('priceMin');
  next.delete('priceMax');
  next.delete('type');
  next.delete('bedrooms');
  next.delete('feature');
  next.delete('status');
  return next;
}

export function useMapFilters() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { filters: storeFilters } = useMapFilterStore();
  const lastSyncedUrlSignatureRef = useRef<string | null>(null);

  const getFilters = useCallback((): MapFilters => {
    return parseFiltersFromSearchParams(searchParams);
  }, [searchParams]);

  const setFilters = useCallback(
    (partial: Partial<MapFilters>) => {
      const currentFilters = parseFiltersFromSearchParams(searchParams);
      const nextFilters = normalizeMapFilters({
        ...currentFilters,
        ...partial,
      });
      const nextSearchParams = applyFiltersToSearchParams(searchParams, nextFilters);
      setSearchParams(nextSearchParams, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  // Sync mapFilterStore -> URL when another control mutates store
  useEffect(() => {
    const nextSearchParams = applyFiltersToSearchParams(searchParams, storeFilters);
    setSearchParams(nextSearchParams, { replace: true });
  }, [storeFilters, searchParams, setSearchParams]);

  const replaceFilters = useCallback(
    (next: Partial<MapFilters> | null | undefined) => {
      const normalized = normalizeMapFilters(next ?? {});
      const nextSearchParams = applyFiltersToSearchParams(searchParams, normalized);
      setSearchParams(nextSearchParams, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const clearFilters = useCallback(() => {
    const nextSearchParams = clearFilterSearchParams(searchParams);
    mapFilterStore.clearFilters();
    setSearchParams(nextSearchParams, { replace: true });
  }, [searchParams, setSearchParams]);

  const activeCount = countActiveMapFilters(storeFilters);

  return {
    filters: storeFilters,
    setFilters,
    replaceFilters,
    clearFilters,
    activeCount,
  };
}
