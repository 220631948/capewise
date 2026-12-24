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
  areMapFiltersEqual,
  countActiveMapFilters,
  EMPTY_MAP_FILTERS,
  mapFilterStore,
  normalizeMapFilters,
  useMapFilterStore,
  type UnifiedMapFilters,
} from '@/store/mapFilterStore';

export interface MapFilters {
  locations: string[];
  allotmentAreas: string[];
  zonings: string[];
  priceMin: number | null;
  priceMax: number | null;
  propertyTypes: string[];
  bedrooms: string | null;
  features: string[];
  listingStatus: string;
}

export function useMapFilters() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { filters: storeFilters } = useMapFilterStore();
  const lastSyncedUrlSignatureRef = useRef<string | null>(null);

  const getFilters = useCallback((): MapFilters => {
    return {
      locations: searchParams.getAll('location'),
      allotmentAreas: searchParams.getAll('allotmentArea'),
      zonings: searchParams.getAll('zoning'),
      priceMin: searchParams.has('priceMin') ? Number(searchParams.get('priceMin')) : null,
      priceMax: searchParams.has('priceMax') ? Number(searchParams.get('priceMax')) : null,
      propertyTypes: searchParams.getAll('type'),
      bedrooms: searchParams.get('bedrooms') || null,
      features: searchParams.getAll('feature'),
      listingStatus: searchParams.get('status') || 'All',
    };
  }, [searchParams]);

  const setFilters = useCallback((filters: Partial<MapFilters>) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      
      if ('locations' in filters && filters.locations) {
        next.delete('location');
        filters.locations.forEach(loc => next.append('location', loc));
      }

      if ('allotmentAreas' in filters && filters.allotmentAreas) {
        next.delete('allotmentArea');
        filters.allotmentAreas.forEach(area => next.append('allotmentArea', area));
      }

      if ('zonings' in filters && filters.zonings) {
        next.delete('zoning');
        filters.zonings.forEach(z => next.append('zoning', z));
      }
      
      if ('priceMin' in filters) {
        if (filters.priceMin === null || isNaN(filters.priceMin)) next.delete('priceMin');
        else next.set('priceMin', filters.priceMin.toString());
      }
      
      if ('priceMax' in filters) {
        if (filters.priceMax === null || isNaN(filters.priceMax)) next.delete('priceMax');
        else next.set('priceMax', filters.priceMax.toString());
      }
      
      if ('propertyTypes' in filters && filters.propertyTypes) {
        next.delete('type');
        filters.propertyTypes.forEach(t => next.append('type', t));
      }
      
      if ('bedrooms' in filters) {
        if (!filters.bedrooms) next.delete('bedrooms');
        else next.set('bedrooms', filters.bedrooms);
      }
      
      if ('features' in filters && filters.features) {
        next.delete('feature');
        filters.features.forEach(f => next.append('feature', f));
      }
      
      if ('listingStatus' in filters) {
        if (!filters.listingStatus || filters.listingStatus === 'All') next.delete('status');
        else next.set('status', filters.listingStatus);
      }
    }
  }, [urlSignature, urlFilters]);

  // Sync mapFilterStore -> URL when another control (e.g. MunicipalitySelector) mutates store
  useEffect(() => {
    if (
      lastSyncedUrlSignatureRef.current !== null &&
      storeSignature !== lastSyncedUrlSignatureRef.current
    ) {
      lastSyncedUrlSignatureRef.current = storeSignature;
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
      lastSyncedUrlSignatureRef.current = serializeFilterSignature(nextFilters);
      mapFilterStore.replaceFilters(nextFilters);
      setSearchParams((prev) => applyFiltersToSearchParams(prev, nextFilters), {
        replace: true,
      });
    },
    [setSearchParams],
  );

  const replaceFilters = useCallback(
    (next: Partial<MapFilters> | null | undefined) => {
      const normalized = normalizeMapFilters(next);
      lastSyncedUrlSignatureRef.current = serializeFilterSignature(normalized);
      mapFilterStore.replaceFilters(normalized);
      setSearchParams((prev) => applyFiltersToSearchParams(prev, normalized), {
        replace: true,
      });
    },
    [setSearchParams],
  );

  const clearFilters = useCallback(() => {
    lastSyncedUrlSignatureRef.current = serializeFilterSignature(EMPTY_MAP_FILTERS);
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
