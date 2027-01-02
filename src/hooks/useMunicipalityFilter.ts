/**
 * ============================================================
 * FILE: src/hooks/useMunicipalityFilter.ts
 * PURPOSE:
 *   Map-level MapLibre filter engine and municipality filter hook.
 *   Compiles unified parcel filters (municipalities, zoning categories,
 *   parcel types, site area bounds, optional valuation bounds) into safe
 *   MapLibre setFilter expressions across vector and PMTiles layers while
 *   preserving each layer's original filter expression and re-applying on
 *   styledata/sourcedata events.
 *
 * RESPONSIBILITIES:
 *   - Detect filterable vector and PMTiles layers in the current map style
 *   - Compile safe MapLibre expressions across heterogeneous attribute schemas
 *   - Preserve and restore each layer's original filter expression on clear
 *   - Detect when active filter criteria (e.g. valuation) are unavailable on
 *     currently loaded tile attributes and publish inline diagnostics
 *   - Compute dynamic EPSG:4326 fitBounds from matching rendered features with
 *     municipality extent fallback
 *   - Keep useMunicipalityFilter() API backward-compatible for MunicipalitySelector
 *
 * ARCHITECTURE ROLE:
 *   Bridge between the unified mapFilterStore and live MapLibre style filters,
 *   plus dynamic extent calculation for Zoom to Fit Results.
 *
 * KEY ELEMENTS:
 *   - isFilterableMapLayer, compileMapFilterExpression, combineWithOriginalFilter
 *   - detectUnavailableFilterCriteria, computeFilterFitBounds
 *   - useMapFilterEngine(mapRef?), MapFilterEngineBridge
 *   - useMunicipalityFilter()
 *
 * DEPENDENCIES:
 *   - react (useEffect)
 *   - react-map-gl/maplibre (useMap, MapRef)
 *   - @/store/mapFilterStore
 *   - ./useVectorLayer (VECTOR_LAYERS)
 *   - @/registry/mapLayerRegistry (MAP_LAYER_REGISTRY)
 *
 * DATA FLOW:
 *   Input:
 *     UnifiedMapFilters from mapFilterStore + live MapLibre map instance
 *   Output:
 *     MapLibre setFilter calls on vector/PMTiles layers + unavailableCriteria
 *     diagnostics pushed to mapFilterStore.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added 'mixed use' category tokens ('mixed use', 'mu1', 'mu2',
 *     'mu3') to ZONING_CATEGORY_TOKENS so Mixed Use filters compile into valid
 *     Cape Town DMS substring clauses.
 *   - 2026-12-30: Added defensive validation on filters.locations in
 *     compileMapFilterExpression via filterKnownWesternCapeLocations so
 *     malformed deep links or legacy location strings never wipe out parcels.
 *   - 2026-12-24: Generalized from municipality-only filtering to full
 *     multi-criterion MapLibre filter engine supporting municipalities,
 *     zoning categories, parcel types, site area bounds, and optional
 *     valuation bounds with unavailable-attribute detection.
 *   - Zero-PII: filter expressions only reference non-personal parcel/tile
 *     attributes (municipality, suburb, zoning, parcel type, area, valuation).
 *   - All bounding boxes are EPSG:4326 [[minLng, minLat], [maxLng, maxLat]]
 *     and reject Null Island [0, 0] and non-finite coordinates.
 *
 * AI AGENT NOTES:
 *   - Mount <MapFilterEngineBridge /> inside <Map> (Viewport) so useMap()
 *     always resolves the active MapLibre instance even when side panels close.
 * ============================================================
 */
import React, { useEffect } from 'react';
import { useMap, type MapRef } from 'react-map-gl/maplibre';
import {
  filterKnownWesternCapeLocations,
  mapFilterStore,
  useMapFilterStore,
  WESTERN_CAPE_MUNICIPALITY_BOUNDS,
  WESTERN_CAPE_PROVINCE_BOUNDS,
  type FilterCriterionKey,
  type UnavailableFilterCriterion,
  type UnifiedMapFilters,
} from '@/store/mapFilterStore';
import { VECTOR_LAYERS } from './useVectorLayer';
import { MAP_LAYER_REGISTRY } from '@/registry/mapLayerRegistry';

const originalFilters = new Map<string, unknown>();

const ZONING_CATEGORY_TOKENS: Record<string, string[]> = {
  residential: ['residential', 'sr1', 'sr2', 'gr1', 'gr2', 'gr3', 'gr4', 'gr5', 'gr6', 'single res', 'general res'],
  commercial: ['commercial', 'business', 'gb1', 'gb2', 'gb3', 'gb4', 'gb5', 'gb6', 'gb7', 'mu1', 'mu2', 'mu3', 'mixed use'],
  industrial: ['industrial', 'gi1', 'gi2', 'ri1', 'ri2', 'risk industry', 'general ind'],
  'mixed use': ['mixed use', 'mu1', 'mu2', 'mu3'],
  agricultural: ['agricultural', 'agriculture', 'ag', 'ru', 'rural', 'farm'],
  'open space': ['open space', 'os1', 'os2', 'os3', 'public open', 'private open'],
  transport: ['transport', 'tr1', 'tr2', 'road', 'rail'],
  'local business': ['local business', 'lb1', 'lb2'],
  'community use': ['community', 'co1', 'co2', 'institutional', 'civic'],
};

const PARCEL_TYPE_TOKENS: Record<string, string[]> = {
  erf: ['erf', 'erven', 'urban', 'cadastre'],
  farm: ['farm', 'portion', 'rural'],
  'public place': ['public place', 'public open', 'os2', 'park', 'road'],
  agricultural: ['agricultural', 'agriculture', 'ag', 'farm', 'rural'],
};

const MUNICIPALITY_PROPERTY_KEYS = [
  'municipality',
  'MUNICNAME',
  'MUNICIPALITY',
  'DISTRICT_N',
  'DISTRICT',
  'suburb',
  'SUBURB',
  'suburb_name',
] as const;

const ZONING_PROPERTY_KEYS = [
  'INT_ZONE_CODE',
  'INT_ZONE_C',
  'INT_ZONE',
  'ZONING_CODE',
  'ZONINGCODE',
  'ZONING',
  'CODE_DESC',
  'CODE',
  'INT_ZONE_D',
  'ZONE_CODE',
  'zoningCode',
  'zoning',
  'dms_zoning',
] as const;

const PARCEL_TYPE_PROPERTY_KEYS = [
  'parcelType',
  'parcel_type',
  'PRCL_TYPE',
  'PROPERTY_TYPE',
  'propertyType',
  'type',
  'CATEGORY',
  'FARM_NAME',
  'zoning',
  'ZONING',
] as const;

const AREA_PROPERTY_KEYS = [
  'areaM2',
  'AREA_M2',
  'GEOM_AREA',
  'calc_area',
  'area',
  'extentM2',
] as const;

const VALUATION_PROPERTY_KEYS = [
  'valuation',
  'valuationZar',
  'VALUATION',
  'marketValue',
  'price',
] as const;

function buildCoalesceStringExpr(keys: readonly string[]): unknown[] {
  return ['downcase', ['to-string', ['coalesce', ...keys.map((k) => ['get', k]), '']]];
}

function buildCoalesceNumberExpr(keys: readonly string[]): unknown[] {
  return ['to-number', ['coalesce', ...keys.map((k) => ['get', k]), -1], -1];
}

function hasAnyKey(props: Record<string, unknown> | null | undefined, keys: readonly string[]): boolean {
  if (!props) return false;
  for (const key of keys) {
    const val = props[key];
    if (val !== undefined && val !== null && val !== '') {
      return true;
    }
  }
  return false;
}

export function isFilterableMapLayer(layerId: string, allLayerIds: string[]): boolean {
  if (
    layerId.endsWith('-clusters') ||
    layerId.endsWith('-cluster-count')
  ) {
    return false;
  }
  const matchesKnown = allLayerIds.some(
    (id) =>
      layerId === `layer-${id}` ||
      layerId === `layer-${id}-lines` ||
      layerId === `layer-${id}-fill` ||
      layerId === `layer-${id}-line` ||
      layerId === `layer-${id}-unclustered-point` ||
      layerId === `layer-${id}-tenant-overlay-fill` ||
      layerId === `layer-${id}-tenant-overlay-line` ||
      layerId === `layer-${id}-tenant-overlay-point`,
  );
  return (
    matchesKnown ||
    layerId.includes('wcgp-') ||
    layerId.includes('cadastre') ||
    layerId.includes('zoning') ||
    layerId.includes('erf_boundaries')
  );
}

export interface CompileFilterOptions {
  /**
   * Optional set of criteria known to be unavailable on the target layer's
   * loaded tile attributes; skipped so missing tile columns never wipe out
   * all rendered parcels silently.
   */
  skipCriteria?: ReadonlySet<FilterCriterionKey>;
}

/**
 * Compiles unified filter selections into a safe MapLibre filter expression,
 * or returns null if no applicable filter predicates remain.
 */
export function compileMapFilterExpression(
  filters: UnifiedMapFilters,
  options?: CompileFilterOptions,
): unknown[] | null {
  const skip = options?.skipCriteria ?? new Set<FilterCriterionKey>();
  const clauses: unknown[] = [];

  // 1. Municipalities / locations (guarded against unrecognized free text)
  if (filters.locations.length > 0 && !skip.has('municipality')) {
    const validLocations = filterKnownWesternCapeLocations(
      filters.locations,
      'useMunicipalityFilter',
    );
    if (validLocations.length > 0) {
      const muniExpr = buildCoalesceStringExpr(MUNICIPALITY_PROPERTY_KEYS);
      const locationClauses = validLocations.map((loc) => {
        const lower = loc.trim().toLowerCase();
        if (lower === 'city of cape town' || lower === 'cape town') {
          return [
            'any',
            ['==', muniExpr, 'city of cape town'],
            ['==', muniExpr, 'cape town'],
            ['>=', ['index-of', 'cape town', muniExpr], 0],
          ];
        }
        return [
          'any',
          ['==', muniExpr, lower],
          ['>=', ['index-of', lower, muniExpr], 0],
        ];
      });
      clauses.push(locationClauses.length === 1 ? locationClauses[0] : ['any', ...locationClauses]);
    }
  }

  // 2. Zoning categories (and raw DMS zoning codes)
  if (filters.zoning.length > 0 && !skip.has('zoning')) {
    const zoningExpr = buildCoalesceStringExpr(ZONING_PROPERTY_KEYS);
    const tokenSet = new Set<string>();
    for (const z of filters.zoning) {
      const lower = z.trim().toLowerCase();
      if (!lower) continue;
      tokenSet.add(lower);
      const mapped = ZONING_CATEGORY_TOKENS[lower];
      if (mapped) {
        mapped.forEach((tok) => tokenSet.add(tok));
      }
    }
    const zoningClauses = Array.from(tokenSet).map((tok) => [
      '>=',
      ['index-of', tok, zoningExpr],
      0,
    ]);
    if (zoningClauses.length > 0) {
      clauses.push(zoningClauses.length === 1 ? zoningClauses[0] : ['any', ...zoningClauses]);
    }
  }

  // 3. Parcel types
  if (filters.propertyTypes.length > 0 && !skip.has('parcelType')) {
    const typeExpr = buildCoalesceStringExpr(PARCEL_TYPE_PROPERTY_KEYS);
    const erfExpr = buildCoalesceStringExpr(['erfNumber', 'ERF_NO', 'erf_no']);
    const typeClauses = filters.propertyTypes.map((pt) => {
      const lower = pt.trim().toLowerCase();
      const tokens = PARCEL_TYPE_TOKENS[lower] ?? [lower];
      const tokenMatches: unknown[] = tokens.map((tok) => [
        '>=',
        ['index-of', tok, typeExpr],
        0,
      ]);
      if (lower === 'erf') {
        tokenMatches.push(['!=', erfExpr, '']);
      }
      return tokenMatches.length === 1 ? tokenMatches[0] : ['any', ...tokenMatches];
    });
    clauses.push(typeClauses.length === 1 ? typeClauses[0] : ['any', ...typeClauses]);
  }

  // 4. Site area bounds (m²)
  if ((filters.areaMin !== null || filters.areaMax !== null) && !skip.has('area')) {
    const areaExpr = buildCoalesceNumberExpr(AREA_PROPERTY_KEYS);
    if (filters.areaMin !== null && filters.areaMin > 0) {
      clauses.push(['>=', areaExpr, filters.areaMin]);
    }
    if (filters.areaMax !== null) {
      clauses.push(['all', ['>=', areaExpr, 0], ['<=', areaExpr, filters.areaMax]]);
    }
  }

  // 5. Optional valuation bounds (ZAR)
  if ((filters.priceMin !== null || filters.priceMax !== null) && !skip.has('valuation')) {
    const valExpr = buildCoalesceNumberExpr(VALUATION_PROPERTY_KEYS);
    if (filters.priceMin !== null && filters.priceMin > 0) {
      clauses.push(['>=', valExpr, filters.priceMin]);
    }
    if (filters.priceMax !== null) {
      clauses.push(['all', ['>=', valExpr, 0], ['<=', valExpr, filters.priceMax]]);
    }
  }

  if (clauses.length === 0) return null;
  if (clauses.length === 1) return clauses[0] as unknown[];
  return ['all', ...clauses];
}

/**
 * Safely combines a layer's original MapLibre filter expression with a compiled
 * user filter expression. Returns originalFilter (or null) when userFilter is null.
 */
export function combineWithOriginalFilter(
  originalFilter: unknown,
  userFilter: unknown[] | null,
): unknown {
  if (!userFilter) {
    return originalFilter ?? null;
  }
  if (!originalFilter) {
    return userFilter;
  }
  if (Array.isArray(originalFilter) && originalFilter[0] === 'all') {
    const userJson = JSON.stringify(userFilter);
    const isAlreadyPresent = originalFilter.some((f) => JSON.stringify(f) === userJson);
    if (isAlreadyPresent) {
      return originalFilter;
    }
    return [...originalFilter, userFilter];
  }
  return ['all', originalFilter, userFilter];
}

export interface RenderedFeatureLike {
  properties?: Record<string, unknown> | null;
  geometry?: {
    type?: string;
    coordinates?: unknown;
  } | null;
}

/**
 * Inspects rendered features (and whether PMTiles cadastre is active) to identify
 * active filter criteria whose backing attributes are unavailable on currently
 * loaded tile data.
 */
export function detectUnavailableFilterCriteria(
  filters: UnifiedMapFilters,
  renderedFeatures: readonly RenderedFeatureLike[],
  hasPmtilesCadastre: boolean,
): UnavailableFilterCriterion[] {
  const unavailable: UnavailableFilterCriterion[] = [];
  const sample = renderedFeatures.slice(0, 120);
  const hasSample = sample.length > 0;

  // Valuation bounds: PMTiles cadastre is strictly zero-PII and carries only
  // sg26, erfNumber, zoning, suburb, areaM2 (no valuation column).
  if (filters.priceMin !== null || filters.priceMax !== null) {
    const hasValuation = hasSample && sample.some((f) => hasAnyKey(f.properties, VALUATION_PROPERTY_KEYS));
    if (!hasValuation && (hasSample || hasPmtilesCadastre)) {
      unavailable.push({
        criterion: 'valuation',
        label: 'Valuation bounds',
        reason:
          'Valuation attributes are not available on the currently loaded cadastral tiles; parcels are shown without valuation filtering.',
      });
    }
  }

  // Site area bounds
  if ((filters.areaMin !== null || filters.areaMax !== null) && hasSample) {
    const hasArea = sample.some((f) => hasAnyKey(f.properties, AREA_PROPERTY_KEYS));
    if (!hasArea) {
      unavailable.push({
        criterion: 'area',
        label: 'Site area bounds',
        reason:
          'Site area attributes are not present on the currently loaded map layers; showing features without area filtering.',
      });
    }
  }

  // Zoning categories
  if (filters.zoning.length > 0 && hasSample) {
    const hasZoning = sample.some((f) => hasAnyKey(f.properties, ZONING_PROPERTY_KEYS));
    if (!hasZoning) {
      unavailable.push({
        criterion: 'zoning',
        label: 'Zoning category',
        reason:
          'Zoning attributes are not present on the currently loaded map layers; activate the Zoning or Cadastre layer to filter by zoning.',
      });
    }
  }

  // Municipality
  if (filters.locations.length > 0 && hasSample) {
    const hasMunicipality = sample.some((f) =>
      hasAnyKey(f.properties, MUNICIPALITY_PROPERTY_KEYS),
    );
    if (!hasMunicipality) {
      unavailable.push({
        criterion: 'municipality',
        label: 'Municipality',
        reason:
          'Municipality attributes are not present on the currently loaded map layers; use Zoom to Fit Results to frame the selected municipality.',
      });
    }
  }

  return unavailable;
}

function walkCoordinates(
  coords: unknown,
  onPoint: (lng: number, lat: number) => void,
): void {
  if (!Array.isArray(coords) || coords.length === 0) return;
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    const lng = coords[0];
    const lat = coords[1];
    // Reject Null Island [0, 0] and out-of-range EPSG:4326 coordinates
    if (
      Number.isFinite(lng) &&
      Number.isFinite(lat) &&
      !(lng === 0 && lat === 0) &&
      lng >= -180 &&
      lng <= 180 &&
      lat >= -90 &&
      lat <= 90
    ) {
      onPoint(lng, lat);
    }
    return;
  }
  for (const child of coords) {
    walkCoordinates(child, onPoint);
  }
}

function lookupMunicipalityBounds(
  name: string,
): [[number, number], [number, number]] | null {
  const direct = WESTERN_CAPE_MUNICIPALITY_BOUNDS[name];
  if (direct) return direct;
  const lower = name.trim().toLowerCase();
  for (const [key, bounds] of Object.entries(WESTERN_CAPE_MUNICIPALITY_BOUNDS)) {
    if (key.toLowerCase() === lower || (lower === 'cape town' && key === 'City of Cape Town')) {
      return bounds;
    }
  }
  return null;
}

/**
 * Computes a dynamic EPSG:4326 bounding box [[minLng, minLat], [maxLng, maxLat]]
 * from matching rendered features. Falls back to the combined extent of selected
 * municipalities when no rendered features are available (e.g. zoomed out past
 * cadastral tile visibility), or Western Cape province bounds if none selected.
 */
export function computeFilterFitBounds(
  features: readonly RenderedFeatureLike[],
  selectedMunicipalities: readonly string[],
): {
  bounds: [[number, number], [number, number]];
  source: 'features' | 'municipality' | 'province';
} {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;

  for (const feature of features) {
    if (!feature.geometry?.coordinates) continue;
    walkCoordinates(feature.geometry.coordinates, (lng, lat) => {
      if (lng < minLng) minLng = lng;
      if (lat < minLat) minLat = lat;
      if (lng > maxLng) maxLng = lng;
      if (lat > maxLat) maxLat = lat;
    });
  }

  if (
    Number.isFinite(minLng) &&
    Number.isFinite(minLat) &&
    Number.isFinite(maxLng) &&
    Number.isFinite(maxLat)
  ) {
    // Expand single-point or zero-area bounds slightly so fitBounds has a valid box
    const pad = minLng === maxLng && minLat === maxLat ? 0.002 : 0;
    return {
      bounds: [
        [minLng - pad, minLat - pad],
        [maxLng + pad, maxLat + pad],
      ],
      source: 'features',
    };
  }

  // Fallback to selected municipality extents
  let muniMinLng = Infinity;
  let muniMinLat = Infinity;
  let muniMaxLng = -Infinity;
  let muniMaxLat = -Infinity;

  for (const muni of selectedMunicipalities) {
    const b = lookupMunicipalityBounds(muni);
    if (!b) continue;
    if (b[0][0] < muniMinLng) muniMinLng = b[0][0];
    if (b[0][1] < muniMinLat) muniMinLat = b[0][1];
    if (b[1][0] > muniMaxLng) muniMaxLng = b[1][0];
    if (b[1][1] > muniMaxLat) muniMaxLat = b[1][1];
  }

  if (
    Number.isFinite(muniMinLng) &&
    Number.isFinite(muniMinLat) &&
    Number.isFinite(muniMaxLng) &&
    Number.isFinite(muniMaxLat)
  ) {
    return {
      bounds: [
        [muniMinLng, muniMinLat],
        [muniMaxLng, muniMaxLat],
      ],
      source: 'municipality',
    };
  }

  return {
    bounds: WESTERN_CAPE_PROVINCE_BOUNDS,
    source: 'province',
  };
}

export function getAllKnownFilterableLayerIds(): string[] {
  return Array.from(
    new Set([
      ...VECTOR_LAYERS.map((v) => v.id),
      ...MAP_LAYER_REGISTRY.map((l) => l.id),
      ...MAP_LAYER_REGISTRY.flatMap((l) => l.aliases ?? []),
    ]),
  );
}

/**
 * Generalized map-level filter hook. Applies unified filters from mapFilterStore
 * to all active vector and PMTiles layers on the MapLibre map instance, preserves
 * each layer's original filter, re-applies on styledata/sourcedata, and publishes
 * unavailable-attribute indicators to mapFilterStore.
 */
export function useMapFilterEngine(explicitMapRef?: React.RefObject<MapRef | null> | null) {
  const mapContext = useMap();
  const { filters } = useMapFilterStore();

  useEffect(() => {
    const resolvedMapRef =
      explicitMapRef?.current || mapContext.current || Object.values(mapContext)[0];
    if (!resolvedMapRef) return;
    const maplibreMap = resolvedMapRef.getMap?.();
    if (!maplibreMap) return;

    const allLayerIds = getAllKnownFilterableLayerIds();

    const applyFilter = () => {
      let style;
      try {
        style = maplibreMap.getStyle();
      } catch {
        return;
      }
      if (!style || !style.layers) return;

      const layersToFilter = style.layers.filter((l) =>
        isFilterableMapLayer(l.id, allLayerIds),
      );
      if (layersToFilter.length === 0) {
        mapFilterStore.setUnavailableCriteria([]);
        return;
      }

      const targetLayerIds = layersToFilter.map((l) => l.id);

      // Inspect currently rendered features to detect unavailable tile attributes
      let renderedFeatures: RenderedFeatureLike[] = [];
      try {
        const existingLayerIds = targetLayerIds.filter((id) => Boolean(maplibreMap.getLayer(id)));
        if (existingLayerIds.length > 0 && typeof maplibreMap.queryRenderedFeatures === 'function') {
          renderedFeatures = maplibreMap.queryRenderedFeatures(undefined, {
            layers: existingLayerIds,
          }) as unknown as RenderedFeatureLike[];
        }
      } catch {
        renderedFeatures = [];
      }

      const sources = (style.sources ?? {}) as Record<string, { url?: string }>;
      const hasPmtilesCadastre = Object.values(sources).some(
        (src) => typeof src?.url === 'string' && src.url.startsWith('pmtiles://'),
      );

      const unavailable = detectUnavailableFilterCriteria(
        filters,
        renderedFeatures,
        hasPmtilesCadastre,
      );
      mapFilterStore.setUnavailableCriteria(unavailable);

      const skipCriteria = new Set<FilterCriterionKey>(
        unavailable.map((item) => item.criterion),
      );
      const compiledUserFilter = compileMapFilterExpression(filters, { skipCriteria });

      layersToFilter.forEach((layer) => {
        const layerId = layer.id;
        if (!maplibreMap.getLayer(layerId)) return;

        if (!originalFilters.has(layerId)) {
          try {
            originalFilters.set(layerId, maplibreMap.getFilter(layerId));
          } catch {
            originalFilters.set(layerId, undefined);
          }
        }

        const originalFilter = originalFilters.get(layerId);
        const nextFilter = combineWithOriginalFilter(originalFilter, compiledUserFilter);

        try {
          maplibreMap.setFilter(layerId, nextFilter as any);
        } catch (err) {
          console.warn(`[useMapFilterEngine] Failed to set filter on layer ${layerId}:`, err);
        }
      });
    };

    const handleSourceData = (e: { isSourceLoaded?: boolean }) => {
      if (e?.isSourceLoaded) {
        applyFilter();
      }
    };

    applyFilter();

    maplibreMap.on('styledata', applyFilter);
    maplibreMap.on('sourcedata', handleSourceData);

    return () => {
      maplibreMap.off('styledata', applyFilter);
      maplibreMap.off('sourcedata', handleSourceData);
    };
  }, [explicitMapRef, mapContext, filters]);
}

/**
 * Zero-UI bridge component mounted inside <Map> (Viewport) so useMap() always
 * binds the MapLibre filter engine to the active map instance.
 */
export const MapFilterEngineBridge: React.FC = () => {
  useMapFilterEngine();
  return null;
};

/**
 * Backward-compatible municipality filter hook used by MunicipalitySelector
 * in LayerPanel. Shares state with FilterPanel and URL search params via
 * mapFilterStore.
 */
export function useMunicipalityFilter() {
  const { selectedMunicipality, availableMunicipalities, isLoading } = useMapFilterStore();
  useMapFilterEngine();

  return {
    selectedMunicipality,
    availableMunicipalities,
    isLoading,
    setMunicipality: mapFilterStore.setMunicipality,
    clearMunicipality: mapFilterStore.clearMunicipality,
    fetchMunicipalities: mapFilterStore.fetchMunicipalities,
  };
}
