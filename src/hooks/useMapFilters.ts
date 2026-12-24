/**
 * ============================================================
 * FILE: src/hooks/useMapFilters.ts
 * PURPOSE:
 *   Synchronizes map/list filters with the URL search params so filter state is
 *   shareable and deep-linkable.
 *   Handles locations, price bounds, property types, bedrooms, features, and
 *   listing status as multi-value params.
 *
 * RESPONSIBILITIES:
 *   - Read filters from search params
 *   - Write filters back to search params (with replace semantics)
 *   - Clear all filters and report an active filter count
 *
 * ARCHITECTURE ROLE:
 *   URL-as-state layer for property filtering, shared between map and list views.
 *
 * KEY ELEMENTS:
 *   - MapFilters interface
 *   - useMapFilters(), getFilters, setFilters, clearFilters, activeCount
 *
 * DEPENDENCIES:
 *   - react (useCallback)
 *   - react-router (useSearchParams)
 *
 * DATA FLOW:
 *   Input:
 *     search params (location, allotmentArea, zoning, priceMin, priceMax, type, bedrooms, feature, status)
 *   Output:
 *     MapFilters object; search-param mutations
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
import { useCallback } from 'react';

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

      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const clearFilters = useCallback(() => {
    setSearchParams(new URLSearchParams(), { replace: true });
  }, [setSearchParams]);

  const activeCount = Array.from(searchParams.keys()).filter(
    (k) => k !== 'view' && k !== 'erf' && k !== 'tab' && k !== 'focusAnnotation' && k !== 'focusDrawing' && k !== 'focusErf'
  ).length;

  return {
    filters: getFilters(),
    setFilters,
    clearFilters,
    activeCount,
  };
}
