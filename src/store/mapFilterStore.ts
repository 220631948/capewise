/**
 * ============================================================
 * FILE: src/store/mapFilterStore.ts
 * PURPOSE:
 *   Unified module-level external store for map parcel filters (municipalities,
 *   zoning categories, parcel types, site area bounds, optional valuation
 *   bounds) and unavailable-criterion diagnostics. Implements a
 *   getState/subscribe interface compatible with React's useSyncExternalStore.
 *
 * RESPONSIBILITIES:
 *   - Hold unified MapFilters state alongside selectedMunicipality (kept in sync
 *     with filters.locations[0] for MunicipalitySelector compatibility)
 *   - Hold availableMunicipalities, isLoading, and unavailableCriteria
 *   - Provide setFilters, replaceFilters, clearFilters, setMunicipality,
 *     clearMunicipality, setUnavailableCriteria, and fetchMunicipalities
 *   - Export shared filter option constants and Western Cape municipality
 *     EPSG:4326 bounding boxes for dynamic Zoom-to-Fit fallback
 *
 * ARCHITECTURE ROLE:
 *   Single client-side filter state authority shared by useMapFilters (URL
 *   sync), FilterPanel, MunicipalitySelector (LayerPanel), useMapFilterEngine
 *   (MapLibre setFilter compiler), and MapPage (Zoom-to-Fit & Saved Views).
 *
 * KEY ELEMENTS:
 *   - UnifiedMapFilters, UnavailableFilterCriterion, StoreType
 *   - ZONING_OPTIONS, PARCEL_TYPE_OPTIONS, WESTERN_CAPE_MUNICIPALITY_BOUNDS
 *   - EMPTY_MAP_FILTERS, countActiveMapFilters, areMapFiltersEqual
 *   - mapFilterStore, useMapFilterStore()
 *
 * DEPENDENCIES:
 *   - react (useSyncExternalStore)
 *
 * DATA FLOW:
 *   Input:
 *     Mutations from FilterPanel, MunicipalitySelector, URL search params,
 *     AI query parser, or saved view restoration; attribute availability
 *     diagnostics from useMapFilterEngine.
 *   Output:
 *     Reactive state snapshots to all subscribed UI and map-layer consumers.
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Consolidated parcel filter state (municipalities, zoning,
 *     parcel types, site area, optional valuation) and unavailable-attribute
 *     indicators into the existing external store while preserving the
 *     selectedMunicipality / setMunicipality / clearMunicipality API.
 *   - Strict zero-PII contract: never store owner personal data in filter state.
 *
 * AI AGENT NOTES:
 *   - Keep the external-store API; do not convert casually to Zustand.
 *   - All municipality bounds are EPSG:4326 [[minLng, minLat], [maxLng, maxLat]].
 * ============================================================
 */
import { useSyncExternalStore } from 'react';

export interface UnifiedMapFilters {
  locations: string[];
  zoning: string[];
  zonings: string[];
  allotmentAreas: string[];
  propertyTypes: string[];
  areaMin: number | null;
  areaMax: number | null;
  priceMin: number | null;
  priceMax: number | null;
  bedrooms: string | null;
  features: string[];
  listingStatus: string;
}

export type FilterCriterionKey =
  | 'municipality'
  | 'zoning'
  | 'parcelType'
  | 'area'
  | 'valuation';

export interface UnavailableFilterCriterion {
  criterion: FilterCriterionKey;
  label: string;
  reason: string;
}

export const ZONING_OPTIONS = [
  'Residential',
  'Commercial',
  'Industrial',
  'Agricultural',
  'Open Space',
  'Transport',
  'Local Business',
  'Community Use',
] as const;

export const PARCEL_TYPE_OPTIONS = [
  'Erf',
  'Farm',
  'Public Place',
  'Agricultural',
] as const;

export const DEFAULT_MUNICIPALITIES = [
  'City of Cape Town',
  'Stellenbosch',
  'Drakenstein',
  'George',
  'Saldanha Bay',
  'Mossel Bay',
  'Overstrand',
  'Knysna',
  'Breede Valley',
  'Swartland',
] as const;

/**
 * EPSG:4326 bounding boxes [[minLng, minLat], [maxLng, maxLat]] for Western Cape
 * municipalities. Used as dynamic fallback when Zoom to Fit Results is triggered
 * while zoomed out past cadastral tile visibility or when no matching features
 * are rendered in the current viewport.
 */
export const WESTERN_CAPE_MUNICIPALITY_BOUNDS: Record<
  string,
  [[number, number], [number, number]]
> = {
  'City of Cape Town': [
    [18.307, -34.358],
    [19.005, -33.471],
  ],
  Stellenbosch: [
    [18.74, -34.05],
    [19.12, -33.78],
  ],
  Drakenstein: [
    [18.85, -33.86],
    [19.22, -33.52],
  ],
  George: [
    [22.15, -34.06],
    [22.72, -33.8],
  ],
  'Saldanha Bay': [
    [17.83, -33.19],
    [18.23, -32.74],
  ],
  'Mossel Bay': [
    [21.74, -34.25],
    [22.25, -33.92],
  ],
  Overstrand: [
    [18.82, -34.78],
    [19.72, -34.25],
  ],
  Knysna: [
    [22.8, -34.12],
    [23.22, -33.85],
  ],
  'Breede Valley': [
    [19.18, -33.85],
    [19.95, -33.35],
  ],
  Swartland: [
    [18.18, -33.58],
    [19.02, -32.92],
  ],
};

export const WESTERN_CAPE_PROVINCE_BOUNDS: [[number, number], [number, number]] = [
  [17.8, -34.85],
  [23.6, -32.4],
];

export const EMPTY_MAP_FILTERS: UnifiedMapFilters = {
  locations: [],
  zoning: [],
  zonings: [],
  allotmentAreas: [],
  propertyTypes: [],
  areaMin: null,
  areaMax: null,
  priceMin: null,
  priceMax: null,
  bedrooms: null,
  features: [],
  listingStatus: 'All',
};

function sanitizeStringArray(arr: unknown): string[] {
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function sanitizeOptionalNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

export function normalizeMapFilters(input?: Partial<UnifiedMapFilters> | null): UnifiedMapFilters {
  if (!input) return { ...EMPTY_MAP_FILTERS };
  return {
    locations: sanitizeStringArray(input.locations),
    zoning: sanitizeStringArray(input.zoning),
    zonings: sanitizeStringArray(input.zonings),
    allotmentAreas: sanitizeStringArray(input.allotmentAreas),
    propertyTypes: sanitizeStringArray(input.propertyTypes),
    areaMin: sanitizeOptionalNumber(input.areaMin),
    areaMax: sanitizeOptionalNumber(input.areaMax),
    priceMin: sanitizeOptionalNumber(input.priceMin),
    priceMax: sanitizeOptionalNumber(input.priceMax),
    bedrooms: typeof input.bedrooms === 'string' && input.bedrooms.trim() ? input.bedrooms.trim() : null,
    features: sanitizeStringArray(input.features),
    listingStatus:
      typeof input.listingStatus === 'string' && input.listingStatus.trim()
        ? input.listingStatus.trim()
        : 'All',
  };
}

export function countActiveMapFilters(filters: UnifiedMapFilters): number {
  let count = 0;
  count += filters.locations.length;
  count += filters.zoning.length;
  count += filters.zonings.length;
  count += filters.allotmentAreas.length;
  count += filters.propertyTypes.length;
  if (filters.areaMin !== null) count += 1;
  if (filters.areaMax !== null) count += 1;
  if (filters.priceMin !== null) count += 1;
  if (filters.priceMax !== null) count += 1;
  if (filters.bedrooms) count += 1;
  count += filters.features.length;
  if (filters.listingStatus && filters.listingStatus !== 'All') count += 1;
  return count;
}

export function areMapFiltersEqual(a: UnifiedMapFilters, b: UnifiedMapFilters): boolean {
  const arrEq = (x: string[], y: string[]) =>
    x.length === y.length && x.every((v, idx) => v === y[idx]);
  return (
    arrEq(a.locations, b.locations) &&
    arrEq(a.zoning, b.zoning) &&
    arrEq(a.zonings, b.zonings) &&
    arrEq(a.allotmentAreas, b.allotmentAreas) &&
    arrEq(a.propertyTypes, b.propertyTypes) &&
    a.areaMin === b.areaMin &&
    a.areaMax === b.areaMax &&
    a.priceMin === b.priceMin &&
    a.priceMax === b.priceMax &&
    a.bedrooms === b.bedrooms &&
    arrEq(a.features, b.features) &&
    a.listingStatus === b.listingStatus
  );
}

function areUnavailableCriteriaEqual(
  a: UnavailableFilterCriterion[],
  b: UnavailableFilterCriterion[],
): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (item, idx) =>
      item.criterion === b[idx].criterion &&
      item.label === b[idx].label &&
      item.reason === b[idx].reason,
  );
}

type StoreType = {
  selectedMunicipality: string | null;
  availableMunicipalities: string[];
  isLoading: boolean;
  filters: UnifiedMapFilters;
  unavailableCriteria: UnavailableFilterCriterion[];
};

let state: StoreType = {
  selectedMunicipality: null,
  availableMunicipalities: [],
  isLoading: false,
  filters: { ...EMPTY_MAP_FILTERS },
  unavailableCriteria: [],
};

type Listener = () => void;
const listeners = new Set<Listener>();

function emit() {
  listeners.forEach((l) => l());
}

export const mapFilterStore = {
  getState: () => state,
  subscribe: (listener: Listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  setMunicipality: (municipality: string | null) => {
    const cleaned = municipality?.trim() || null;
    const nextLocations = cleaned ? [cleaned] : [];
    const nextFilters: UnifiedMapFilters = {
      ...state.filters,
      locations: nextLocations,
    };
    if (
      state.selectedMunicipality === cleaned &&
      areMapFiltersEqual(state.filters, nextFilters)
    ) {
      return;
    }
    state = {
      ...state,
      selectedMunicipality: cleaned,
      filters: nextFilters,
    };
    emit();
  },
  clearMunicipality: () => {
    const nextFilters: UnifiedMapFilters = {
      ...state.filters,
      locations: [],
    };
    if (
      state.selectedMunicipality === null &&
      areMapFiltersEqual(state.filters, nextFilters)
    ) {
      return;
    }
    state = {
      ...state,
      selectedMunicipality: null,
      filters: nextFilters,
    };
    emit();
  },
  setFilters: (partial: Partial<UnifiedMapFilters>) => {
    const nextFilters = normalizeMapFilters({
      ...state.filters,
      ...partial,
    });
    const nextSelectedMunicipality = nextFilters.locations[0] ?? null;
    if (
      state.selectedMunicipality === nextSelectedMunicipality &&
      areMapFiltersEqual(state.filters, nextFilters)
    ) {
      return;
    }
    state = {
      ...state,
      selectedMunicipality: nextSelectedMunicipality,
      filters: nextFilters,
    };
    emit();
  },
  replaceFilters: (next: Partial<UnifiedMapFilters> | null | undefined) => {
    const nextFilters = normalizeMapFilters(next);
    const nextSelectedMunicipality = nextFilters.locations[0] ?? null;
    if (
      state.selectedMunicipality === nextSelectedMunicipality &&
      areMapFiltersEqual(state.filters, nextFilters)
    ) {
      return;
    }
    state = {
      ...state,
      selectedMunicipality: nextSelectedMunicipality,
      filters: nextFilters,
    };
    emit();
  },
  clearFilters: () => {
    const empty = { ...EMPTY_MAP_FILTERS };
    if (
      state.selectedMunicipality === null &&
      areMapFiltersEqual(state.filters, empty) &&
      state.unavailableCriteria.length === 0
    ) {
      return;
    }
    state = {
      ...state,
      selectedMunicipality: null,
      filters: empty,
      unavailableCriteria: [],
    };
    emit();
  },
  setUnavailableCriteria: (criteria: UnavailableFilterCriterion[]) => {
    if (areUnavailableCriteriaEqual(state.unavailableCriteria, criteria)) {
      return;
    }
    state = {
      ...state,
      unavailableCriteria: criteria,
    };
    emit();
  },
  fetchMunicipalities: async () => {
    if (state.availableMunicipalities.length > 0 || state.isLoading) return;

    state = { ...state, isLoading: true };
    emit();

    state = {
      ...state,
      availableMunicipalities: [...DEFAULT_MUNICIPALITIES],
      isLoading: false,
    };
    emit();
  },
};

export function useMapFilterStore() {
  return useSyncExternalStore(mapFilterStore.subscribe, mapFilterStore.getState);
}
