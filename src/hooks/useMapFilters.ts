/**
 * ============================================================
 * FILE: src/hooks/useMapFilters.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's hooks layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *     search params (location, priceMin, priceMax, type, bedrooms, feature, status)
 *   Output:
 *     MapFilters object; search-param mutations
 *
 * CHANGE NOTES:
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

  const activeCount = Array.from(searchParams.keys()).filter(k => k !== 'view').length;

  return {
    filters: getFilters(),
    setFilters,
    clearFilters,
    activeCount,
  };
}
