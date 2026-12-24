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
 *     URL search params (location, zoning, type, areaMin, areaMax, priceMin,
 *     priceMax, bedrooms, feature, status) and mapFilterStore snapshots.
 *   Output:
 *     Unified MapFilters object; synchronized URL + store mutations.
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Consolidated with mapFilterStore; added zoning, areaMin,
 *     areaMax; fixed clearFilters() to preserve non-filter search params.
 *   - Zero-PII: only non-personal parcel filter criteria are serialized to URL.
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

export type MapFilters = UnifiedMapFilters;

export const FILTER_SEARCH_PARAM_KEYS = [
  'location',
  'zoning',
  'type',
  'areaMin',
  'areaMax',
  'priceMin',
  'priceMax',
  'bedrooms',
  'feature',
  'status',
] as const;

function parseOptionalNumberParam(value: string | null): number | null {
  if (value === null || value.trim() === '') return null;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

export function parseFiltersFromSearchParams(searchParams: URLSearchParams): MapFilters {
  return normalizeMapFilters({
    locations: searchParams.getAll('location'),
    zoning: searchParams.getAll('zoning'),
    propertyTypes: searchParams.getAll('type'),
    areaMin: parseOptionalNumberParam(searchParams.get('areaMin')),
    areaMax: parseOptionalNumberParam(searchParams.get('areaMax')),
    priceMin: parseOptionalNumberParam(searchParams.get('priceMin')),
    priceMax: parseOptionalNumberParam(searchParams.get('priceMax')),
    bedrooms: searchParams.get('bedrooms') || null,
    features: searchParams.getAll('feature'),
    listingStatus: searchParams.get('status') || 'All',
  });
}

export function applyFiltersToSearchParams(
  prev: URLSearchParams,
  filters: MapFilters,
): URLSearchParams {
  const next = new URLSearchParams(prev);
  const normalized = normalizeMapFilters(filters);

  for (const key of FILTER_SEARCH_PARAM_KEYS) {
    next.delete(key);
  }

  normalized.locations.forEach((loc) => next.append('location', loc));
  normalized.zoning.forEach((zone) => next.append('zoning', zone));
  normalized.propertyTypes.forEach((t) => next.append('type', t));
  if (normalized.areaMin !== null) next.set('areaMin', normalized.areaMin.toString());
  if (normalized.areaMax !== null) next.set('areaMax', normalized.areaMax.toString());
  if (normalized.priceMin !== null) next.set('priceMin', normalized.priceMin.toString());
  if (normalized.priceMax !== null) next.set('priceMax', normalized.priceMax.toString());
  if (normalized.bedrooms) next.set('bedrooms', normalized.bedrooms);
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
  const lastSyncedUrlSignatureRef = useRef<string | null>(null);

  const urlFilters = parseFiltersFromSearchParams(searchParams);
  const urlSignature = serializeFilterSignature(urlFilters);
  const storeSignature = serializeFilterSignature(storeFilters);

  // Sync URL -> mapFilterStore when URL changes (initial load, deep link, browser nav)
  useEffect(() => {
    if (lastSyncedUrlSignatureRef.current !== urlSignature) {
      lastSyncedUrlSignatureRef.current = urlSignature;
      if (!areMapFiltersEqual(mapFilterStore.getState().filters, urlFilters)) {
        mapFilterStore.replaceFilters(urlFilters);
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
