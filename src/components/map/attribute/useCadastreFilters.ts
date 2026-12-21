/**
 * ============================================================
 * FILE: src/components/map/attribute/useCadastreFilters.ts
 * PURPOSE:
 *   Business-logic hook for the cadastral attribute table.
 *   Isolates debounced filtering, sorting, and selection math
 *   from the presentation layer (CadastreDataTableModal) so
 *   filtering can be unit-tested, debounced, and reused without
 *   touching JSX. Keeps the modal thin and respects separation
 *   of concerns with a 250ms debounce guard against render thrash.
 *
 * RESPONSIBILITIES:
 *   - Debounce global search (250ms) and per-column filters (250ms)
 *   - Compute filteredData via AND of selected-only, global search,
 *     per-column (erf/suburb/zoning/valuation range), and zoning pill
 *   - Sort via SortField + SortOrder with stable string/number branches
 *   - Derive totals (totalValuation, totalExtent) for footer
 *   - Expose helpers: clearPerColumnFilters, setSort, toggleSelectedOnly
 *
 * ARCHITECTURE ROLE:
 *   Pure logic layer consumed by CadastreDataTableModal and any
 *   future attribute-table variants. Sits between
 *   cctOpenDataClient CADASTRE_PARCELS_STORE and the table JSX.
 *   No Firestore I/O; memoizes to avoid thrash on large >500 row sets.
 *
 * KEY ELEMENTS:
 *   - SortField, SortOrder, PerColumnFilters, ColumnKey types (re-exported)
 *   - useCadastreFilters(params) hook
 *   - deriveFilteredRows, deriveSortedRows helpers
 *
 * DEPENDENCIES:
 *   - react (useState, useMemo, useEffect)
 *   - @/types/domain (ParcelRecord reference for EPSG note)
 *
 * DATA FLOW:
 *   Input:
 *     rawData (CadastreParcelRecord[]), searchInput, perColumnFilters,
 *     selectedZoningCategory, showSelectedOnly, effectiveSelectedIds,
 *     sortField, sortOrder
 *   Output:
 *     filteredData, sortedData, totalValuation, totalExtent, debouncedSearch
 *
 * CHANGE NOTES:
 *   - Debounce interval is 250ms per spec, not 2000ms viewport debounce
 *   - Per-column filters intentionally debounced separately to prevent
 *     number-input jitter on large datasets
 *
 * AI AGENT NOTES:
 *   - EPSG:4326 not transformed here; filtering is attribute-only
 *   - Keep sort branches exhaustive — adding a SortField requires a new branch
 *   - Do not import presentation components here; logic only
 * ============================================================
 */

import { useState, useEffect, useMemo } from 'react';
import type { CadastreParcelRecord } from '@/components/map/CadastreDataTableModal';

export type SortField =
  'erfNumber' | 'suburb' | 'zoningCode' | 'extentM2' | 'valuationZar' | 'monthlyRatesZar';
export type SortOrder = 'asc' | 'desc';
export type ColumnKey =
  | 'erfNumber'
  | 'address'
  | 'allotmentArea'
  | 'zoning'
  | 'extent'
  | 'valuation'
  | 'rates'
  | 'coords'
  | 'actions';

export interface PerColumnFilters {
  erfNumber: string;
  suburb: string;
  zoningCode: string;
  valuationMin: string;
  valuationMax: string;
}

export interface UseCadastreFiltersParams {
  rawData: CadastreParcelRecord[];
  searchInput: string;
  perColumnFilters: PerColumnFilters;
  selectedZoningCategory: string;
  showSelectedOnly: boolean;
  effectiveSelectedIds: Set<string>;
  sortField: SortField;
  sortOrder: SortOrder;
  debounceMs?: number;
}

export function useCadastreFilters(params: UseCadastreFiltersParams) {
  const {
    rawData,
    searchInput,
    perColumnFilters,
    selectedZoningCategory,
    showSelectedOnly,
    effectiveSelectedIds,
    sortField,
    sortOrder,
    debounceMs = 250,
  } = params;

  const [debouncedSearch, setDebouncedSearch] = useState(searchInput);
  const [debouncedPerColumnFilters, setDebouncedPerColumnFilters] = useState(perColumnFilters);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput), debounceMs);
    return () => clearTimeout(t);
  }, [searchInput, debounceMs]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedPerColumnFilters(perColumnFilters), debounceMs);
    return () => clearTimeout(t);
  }, [perColumnFilters, debounceMs]);

  const filteredData = useMemo(() => {
    return rawData.filter((item) => {
      if (showSelectedOnly && effectiveSelectedIds.size > 0) {
        const hit = effectiveSelectedIds.has(item.id) || effectiveSelectedIds.has(item.erfNumber);
        if (!hit) return false;
      }
      if (debouncedSearch.trim()) {
        const q = debouncedSearch.toLowerCase();
        const matches =
          item.erfNumber.toLowerCase().includes(q) ||
          item.address.toLowerCase().includes(q) ||
          item.suburb.toLowerCase().includes(q) ||
          item.zoningCode.toLowerCase().includes(q) ||
          item.zoningDescription.toLowerCase().includes(q) ||
          item.allotmentArea.toLowerCase().includes(q);
        if (!matches) return false;
      }
      if (debouncedPerColumnFilters.erfNumber.trim()) {
        if (
          !item.erfNumber.toLowerCase().includes(debouncedPerColumnFilters.erfNumber.toLowerCase())
        )
          return false;
      }
      if (debouncedPerColumnFilters.suburb.trim()) {
        if (
          !item.suburb.toLowerCase().includes(debouncedPerColumnFilters.suburb.toLowerCase()) &&
          !item.address.toLowerCase().includes(debouncedPerColumnFilters.suburb.toLowerCase())
        )
          return false;
      }
      if (debouncedPerColumnFilters.zoningCode.trim()) {
        if (
          !item.zoningCode
            .toLowerCase()
            .includes(debouncedPerColumnFilters.zoningCode.toLowerCase()) &&
          !item.zoningDescription
            .toLowerCase()
            .includes(debouncedPerColumnFilters.zoningCode.toLowerCase())
        )
          return false;
      }
      if (debouncedPerColumnFilters.valuationMin.trim()) {
        const min = Number(debouncedPerColumnFilters.valuationMin);
        if (Number.isFinite(min) && item.valuationZar < min) return false;
      }
      if (debouncedPerColumnFilters.valuationMax.trim()) {
        const max = Number(debouncedPerColumnFilters.valuationMax);
        if (Number.isFinite(max) && item.valuationZar > max) return false;
      }
      if (selectedZoningCategory !== 'ALL') {
        if (selectedZoningCategory === 'RESIDENTIAL')
          return item.zoningCode.startsWith('SR') || item.zoningCode.startsWith('GR');
        if (selectedZoningCategory === 'BUSINESS')
          return item.zoningCode.startsWith('GB') || item.zoningCode.startsWith('MU');
        if (selectedZoningCategory === 'OPEN_SPACE')
          return item.zoningCode.startsWith('OS') || item.zoningCode.startsWith('POS');
        if (selectedZoningCategory === 'UTILITY')
          return item.zoningCode.startsWith('UT') || item.zoningCode.startsWith('TR');
      }
      return true;
    });
  }, [
    rawData,
    debouncedSearch,
    selectedZoningCategory,
    showSelectedOnly,
    effectiveSelectedIds,
    debouncedPerColumnFilters,
  ]);

  const sortedData = useMemo(() => {
    return [...filteredData].sort((a, b) => {
      let aVal: string | number = (a[sortField] as unknown as string | number) ?? 0;
      let bVal: string | number = (b[sortField] as unknown as string | number) ?? 0;
      if (typeof aVal === 'string') {
        aVal = aVal.toLowerCase();
        bVal = String(bVal).toLowerCase();
      }
      if (aVal < bVal) return sortOrder === 'asc' ? -1 : 1;
      if (aVal > bVal) return sortOrder === 'asc' ? 1 : -1;
      return 0;
    });
  }, [filteredData, sortField, sortOrder]);

  const totalValuation = useMemo(
    () => filteredData.reduce((acc, c) => acc + c.valuationZar, 0),
    [filteredData]
  );
  const totalExtent = useMemo(
    () => filteredData.reduce((acc, c) => acc + c.extentM2, 0),
    [filteredData]
  );

  return {
    debouncedSearch,
    debouncedPerColumnFilters,
    filteredData,
    sortedData,
    totalValuation,
    totalExtent,
  };
}

export default useCadastreFilters;
