/**
 * ============================================================
 * FILE: src/utils/scopedViewportQuery.ts
 * PURPOSE:
 *   Shared MapLibre viewport query helper that projects a geographic
 *   EPSG:4326 bounding box to screen coordinates via `map.project` and
 *   invokes `map.queryRenderedFeatures` scoped to active analysis (or
 *   parcel/zoning) layers rather than base-map layers.
 *
 * RESPONSIBILITIES:
 *   - Resolve active CapeWise analysis layers (or parcel/zoning layers)
 *     from the live MapLibre style while excluding base-map/chrome layers
 *   - Project geographic [minLng, minLat, maxLng, maxLat] bounds into
 *     rotation-safe screen bounds [[minX, minY], [maxX, maxY]]
 *   - Gracefully fall back to omitting the `layers` option only when the
 *     current map style has no matching analysis layers
 *
 * ARCHITECTURE ROLE:
 *   Shared spatial query adapter consumed by MapPage.tsx analysis handlers
 *   and useSimilarParcels.ts to avoid full-viewport unfiltered scans.
 *
 * KEY ELEMENTS:
 *   - resolveActiveAnalysisLayers()
 *   - projectBBoxToScreenBounds()
 *   - queryScopedRenderedFeatures()
 *
 * DEPENDENCIES:
 *   - None (duck-typed MapLibre GL map interface for zero bundle overhead
 *     and straightforward unit testing)
 *
 * DATA FLOW:
 *   Input:
 *     MapLibre map instance + optional geographic bbox and layer scope mode
 *   Output:
 *     Rendered GeoJSON features inside the projected bounds on active layers
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to replace unfiltered map.queryRenderedFeatures()
 *     calls in MapPage.tsx and useSimilarParcels.ts.
 *
 * AI AGENT NOTES:
 *   - Geographic bbox ordering is always [minLng, minLat, maxLng, maxLat].
 *   - Never pass nonexistent layer IDs to MapLibre queryRenderedFeatures
 *     (MapLibre throws if a requested layer ID is missing from the style).
 * ============================================================
 */

export type ViewportQueryLayerMode = 'analysis' | 'parcel-zoning';

export interface StyleLayerLike {
  id: string;
  type?: string;
}

export interface MapQueryableLike {
  project?: (lngLat: [number, number]) => { x: number; y: number };
  getStyle?: () => { layers?: StyleLayerLike[] } | undefined;
  getLayer?: (id: string) => unknown;
  queryRenderedFeatures: (
    geometryOrOptions?:
      | [[number, number], [number, number]]
      | { layers?: string[] },
    options?: { layers?: string[] }
  ) => unknown[];
}

export interface ScopedViewportQueryOptions {
  /** Geographic EPSG:4326 bounding box [minLng, minLat, maxLng, maxLat]. */
  bbox?: [number, number, number, number] | null;
  /** Optional explicit candidate layer IDs to include when present on the map. */
  candidateLayerIds?: string[];
  /** Layer selection scope: general CapeWise analysis layers or parcel/zoning layers. */
  mode?: ViewportQueryLayerMode;
}

const EXCLUDED_LAYER_TYPES = new Set(['background', 'raster', 'hillshade']);

const EXCLUDED_LAYER_ID_PATTERNS: RegExp[] = [
  /^background$/i,
  /^capewise-slot-/i,
  /^open-mapgl-/i,
  /^project-mask-/i,
  /^hillshade-/i,
  /^ee-historical-layer-/i,
  /^hover-highlight-/i,
  /^selection-highlight-/i,
  /^radius-buffer/i,
  /^geoprocessing-buffer/i,
  /^buffer-/i,
  /^selected-erf-/i,
  /^similar-parcels-/i,
  /-cluster-count$/i,
];

const ANALYSIS_LAYER_ID_PATTERNS: RegExp[] = [
  /^layer-/i,
  /^imported-(fill|line|circle|clusters)-/i,
  /^injected-opendata-(fill|line|circle)-/i,
  /^land-use-layer$/i,
  /^zonation-overlay-layer$/i,
  /^heritage-overlay-layer$/i,
  /^d3-zoning-intensity-layer$/i,
  /^capewise-assembled-parcels-(fill|line)$/i,
  /^price-valuation-point-layer$/i,
  /^crime-circles-layer$/i,
  /^solar-circles-layer$/i,
  /^shared-annotations-layer$/i,
  /^annotation-(fill|line)$/i,
  /^planning-(floodlines|hotspots)-/i,
  /^suburb-anomaly-fill$/i,
  /^dev-apps-/i,
  /^infrastructure-/i,
];

const PARCEL_ZONING_LAYER_ID_PATTERNS: RegExp[] = [
  /erf/i,
  /cadastre/i,
  /parcel/i,
  /properties/i,
  /zoning/i,
  /zonation/i,
  /land[_-]use/i,
  /single_residential/i,
  /general_business/i,
  /mixed_land_use/i,
  /private_business_property/i,
  /public_open_space/i,
  /municipal_utility_reserves/i,
  /buildable_envelope/i,
  /udz/i,
  /\bsdf\b/i,
  /^imported-fill-/i,
  /^injected-opendata-fill-/i,
  /^capewise-assembled-parcels-fill$/i,
];

function isExcludedLayer(layer: StyleLayerLike): boolean {
  if (layer.type && EXCLUDED_LAYER_TYPES.has(layer.type)) {
    return true;
  }
  return EXCLUDED_LAYER_ID_PATTERNS.some((re) => re.test(layer.id));
}

function matchesAnalysisLayer(id: string): boolean {
  return ANALYSIS_LAYER_ID_PATTERNS.some((re) => re.test(id));
}

function matchesParcelZoningLayer(id: string): boolean {
  return PARCEL_ZONING_LAYER_ID_PATTERNS.some((re) => re.test(id));
}

/**
 * Resolves active queryable layer IDs present on the current MapLibre style,
 * filtering out base-map, raster, background, and UI highlight chrome layers.
 * Returns an empty array when the style has no matching layers so callers can
 * safely fall back to omitting the `layers` option on custom styles.
 */
export function resolveActiveAnalysisLayers(
  map: MapQueryableLike | null | undefined,
  options?: { candidateLayerIds?: string[]; mode?: ViewportQueryLayerMode }
): string[] {
  if (!map) return [];
  const mode = options?.mode ?? 'analysis';
  const result = new Set<string>();

  const styleLayers = map.getStyle?.()?.layers;
  if (Array.isArray(styleLayers)) {
    for (const layer of styleLayers) {
      if (!layer?.id || isExcludedLayer(layer)) continue;
      if (mode === 'parcel-zoning') {
        if (matchesParcelZoningLayer(layer.id)) {
          result.add(layer.id);
        }
      } else if (matchesAnalysisLayer(layer.id)) {
        result.add(layer.id);
      }
    }
  }

  if (Array.isArray(options?.candidateLayerIds)) {
    for (const id of options.candidateLayerIds) {
      if (!id || EXCLUDED_LAYER_ID_PATTERNS.some((re) => re.test(id))) continue;
      if (typeof map.getLayer === 'function' && !map.getLayer(id)) continue;
      if (mode === 'parcel-zoning' && !matchesParcelZoningLayer(id)) continue;
      result.add(id);
    }
  }

  return Array.from(result);
}

/**
 * Projects an EPSG:4326 geographic bounding box [minLng, minLat, maxLng, maxLat]
 * into screen pixel bounds [[minX, minY], [maxX, maxY]] via `map.project`.
 * Projects all four corners so bounds stay accurate under map rotation or pitch.
 */
export function projectBBoxToScreenBounds(
  map: MapQueryableLike | null | undefined,
  bbox: [number, number, number, number] | null | undefined
): [[number, number], [number, number]] | null {
  if (!map || !bbox || typeof map.project !== 'function') return null;
  const [minLng, minLat, maxLng, maxLat] = bbox;
  if (
    !Number.isFinite(minLng) ||
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLng) ||
    !Number.isFinite(maxLat)
  ) {
    return null;
  }

  try {
    const corners: Array<[number, number]> = [
      [minLng, minLat],
      [maxLng, minLat],
      [maxLng, maxLat],
      [minLng, maxLat],
    ];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const corner of corners) {
      const pt = map.project(corner);
      if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
        return null;
      }
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }

    if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
    return [
      [minX, minY],
      [maxX, maxY],
    ];
  } catch {
    return null;
  }
}

/**
 * Queries rendered features scoped to projected geographic bounds (when provided)
 * and active analysis/parcel layers. Falls back to omitting `{ layers }` only
 * when the map style has no matching analysis layers.
 */
export function queryScopedRenderedFeatures(
  map: MapQueryableLike | null | undefined,
  options?: ScopedViewportQueryOptions
): any[] {
  if (!map || typeof map.queryRenderedFeatures !== 'function') return [];

  const screenBounds = options?.bbox
    ? projectBBoxToScreenBounds(map, options.bbox)
    : null;
  const layers = resolveActiveAnalysisLayers(map, {
    candidateLayerIds: options?.candidateLayerIds,
    mode: options?.mode,
  });

  if (screenBounds) {
    return layers.length > 0
      ? map.queryRenderedFeatures(screenBounds, { layers })
      : map.queryRenderedFeatures(screenBounds);
  }

  return layers.length > 0
    ? map.queryRenderedFeatures({ layers })
    : map.queryRenderedFeatures();
}
