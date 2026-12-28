/**
 * ============================================================
 * FILE: src/components/map/layerHierarchyRegistry.ts
 * PURPOSE:
 *   Declarative five-tier cartographic layer hierarchy registry and
 *   minimal move-plan calculator for MapLibre GL layers. Classifies
 *   exact layer IDs, dynamic prefixes, and fallback layers into the
 *   canonical stack without introducing any React layer ordering props
 *   or importing maplibre-gl into the MapPage entry chunk.
 *
 * RESPONSIBILITIES:
 *   - Define the five canonical cartographic tiers (0 raster/terrain
 *     through 4 draw chrome and annotations)
 *   - Map exact layer IDs and dynamic prefixes deterministically to tiers
 *   - Assign unregistered third-party or future overlays to tier 1 by
 *     default so they never cover buffers, selections, or draw handles
 *   - Compute minimal, stable moveLayer() operations via Longest
 *     Non-Decreasing Subsequence (LNDS) with zero moves when already sorted
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript domain module consumed by useLayerOrderReconciler
 *   and unit tests. Contains zero maplibre-gl or react-map-gl imports
 *   so MapPage's lazy vendor-gis chunk boundary remains intact.
 *
 * KEY ELEMENTS:
 *   - LAYER_TIER, LayerTier, DEFAULT_LAYER_TIER
 *   - EXACT_LAYER_TIERS, PREFIX_LAYER_TIERS
 *   - StyleLayerDescriptor, LayerMove
 *   - classifyLayerTier(layerId, layerType?)
 *   - isLayerOrderValid(layers)
 *   - computeLayerMoves(layers)
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input:
 *     MapLibre style layer descriptors ({ id, type? }[]) from map.getStyle().layers
 *   Output:
 *     Numeric LayerTier classifications and minimal LayerMove[] instructions
 *     ({ id, targetLayerId? }) consumed by map.moveLayer()
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation enforcing the five-tier stack
 *     documented in docs/engineering/domains/design-tokens.md ("Map layer ordering").
 *
 * AI AGENT NOTES:
 *   - Do NOT import maplibre-gl or react-map-gl/maplibre in this file.
 *   - Keep unknown/unregistered vector layers defaulting to Tier 1
 *     (VECTOR_OVERLAY) so they never obscure buffers, selections, or draw chrome.
 * ============================================================
 */

export const LAYER_TIER = {
  RASTER: 0,
  VECTOR_OVERLAY: 1,
  BUFFER: 2,
  SELECTION: 3,
  DRAW_CHROME: 4,
} as const;

export type LayerTier = (typeof LAYER_TIER)[keyof typeof LAYER_TIER];

export const DEFAULT_LAYER_TIER: LayerTier = LAYER_TIER.VECTOR_OVERLAY;

export interface StyleLayerDescriptor {
  id: string;
  type?: string;
}

export interface LayerMove {
  /** Layer ID to reposition via map.moveLayer(id, targetLayerId). */
  id: string;
  /** Existing layer ID immediately above the destination slot, or undefined to move to top. */
  targetLayerId?: string;
}

export const EXACT_LAYER_TIERS: Readonly<Record<string, LayerTier>> = {
  // Tier 0: Basemap rasters, terrain hillshade, and style background
  background: LAYER_TIER.RASTER,
  'open-mapgl-basemap-layer': LAYER_TIER.RASTER,
  'open-mapgl-hybrid-labels-layer': LAYER_TIER.RASTER,
  'hillshade-layer': LAYER_TIER.RASTER,

  // Tier 1: Vector fills, lines, masks, choropleths, heatmaps, and imported overlays
  'capewise-3d-buildings-fill': LAYER_TIER.VECTOR_OVERLAY,
  'project-mask-layer': LAYER_TIER.VECTOR_OVERLAY,
  'contours-lines': LAYER_TIER.VECTOR_OVERLAY,
  'user-location-halo': LAYER_TIER.VECTOR_OVERLAY,
  'user-location-point': LAYER_TIER.VECTOR_OVERLAY,
  'project-pulse-heat': LAYER_TIER.VECTOR_OVERLAY,
  'project-pulse-point': LAYER_TIER.VECTOR_OVERLAY,
  'suburb-anomaly-fill': LAYER_TIER.VECTOR_OVERLAY,
  'suburb-anomaly-line': LAYER_TIER.VECTOR_OVERLAY,
  'suburb-anomaly-symbol': LAYER_TIER.VECTOR_OVERLAY,
  'price-valuation-heatmap-layer': LAYER_TIER.VECTOR_OVERLAY,
  'price-valuation-point-layer': LAYER_TIER.VECTOR_OVERLAY,
  'dev-apps-circle-marker': LAYER_TIER.VECTOR_OVERLAY,
  'crime-circles-layer': LAYER_TIER.VECTOR_OVERLAY,
  'solar-circles-layer': LAYER_TIER.VECTOR_OVERLAY,
  'shared-annotations-layer': LAYER_TIER.VECTOR_OVERLAY,
  'land-use-layer': LAYER_TIER.VECTOR_OVERLAY,
  'zonation-overlay-layer': LAYER_TIER.VECTOR_OVERLAY,
  'zonation-overlay-labels': LAYER_TIER.VECTOR_OVERLAY,
  'heritage-overlay-layer': LAYER_TIER.VECTOR_OVERLAY,
  'd3-zoning-intensity-layer': LAYER_TIER.VECTOR_OVERLAY,
  'capewise-assembled-parcels-fill': LAYER_TIER.VECTOR_OVERLAY,
  'capewise-assembled-parcels-line': LAYER_TIER.VECTOR_OVERLAY,
  'capewise-zoning-envelope-extrusion': LAYER_TIER.VECTOR_OVERLAY,
  'capewise-zoning-envelope-outline': LAYER_TIER.VECTOR_OVERLAY,
  'infrastructure-lines': LAYER_TIER.VECTOR_OVERLAY,
  'infrastructure-points': LAYER_TIER.VECTOR_OVERLAY,
  'agent-scratchpad-fill': LAYER_TIER.VECTOR_OVERLAY,
  'agent-scratchpad-line': LAYER_TIER.VECTOR_OVERLAY,
  'agent-scratchpad-point': LAYER_TIER.VECTOR_OVERLAY,
  'planning-isochrones-fill': LAYER_TIER.VECTOR_OVERLAY,
  'planning-isochrones-line': LAYER_TIER.VECTOR_OVERLAY,
  'planning-floodlines-fill': LAYER_TIER.VECTOR_OVERLAY,
  'planning-floodlines-line': LAYER_TIER.VECTOR_OVERLAY,
  'planning-hotspots-circles': LAYER_TIER.VECTOR_OVERLAY,
  'planning-hotspots-glow': LAYER_TIER.VECTOR_OVERLAY,
  'neighborhood-amenities-halo': LAYER_TIER.VECTOR_OVERLAY,
  'neighborhood-amenities-circle': LAYER_TIER.VECTOR_OVERLAY,
  'neighborhood-amenities-labels': LAYER_TIER.VECTOR_OVERLAY,

  // Tier 2: Buffers
  'geoprocessing-buffer-fill': LAYER_TIER.BUFFER,
  'geoprocessing-buffer-line': LAYER_TIER.BUFFER,
  'capewise-parametric-buffer-fill': LAYER_TIER.BUFFER,
  'capewise-parametric-buffer-line': LAYER_TIER.BUFFER,
  'buffer-fill': LAYER_TIER.BUFFER,
  'buffer-line': LAYER_TIER.BUFFER,
  'neighborhood-buffer-fill': LAYER_TIER.BUFFER,
  'neighborhood-buffer-line': LAYER_TIER.BUFFER,

  // Tier 3: Hover and selection highlights
  'similar-parcels-fill': LAYER_TIER.SELECTION,
  'similar-parcels-line': LAYER_TIER.SELECTION,
  'hover-highlight-layer': LAYER_TIER.SELECTION,
  'capewise-selection-fill': LAYER_TIER.SELECTION,
  'capewise-selection-glow': LAYER_TIER.SELECTION,
  'capewise-selection-line': LAYER_TIER.SELECTION,
  'capewise-selection-point': LAYER_TIER.SELECTION,
  'capewise-selection-point-halo': LAYER_TIER.SELECTION,
  'selected-erf-zoning-fill': LAYER_TIER.SELECTION,
  'selected-erf-zoning-line': LAYER_TIER.SELECTION,
  'selected-erf-zoning-glow': LAYER_TIER.SELECTION,
  'selection-highlight-fill': LAYER_TIER.SELECTION,
  'selection-highlight-layer': LAYER_TIER.SELECTION,
  'selected-erf-fill': LAYER_TIER.SELECTION,
  'selected-erf-line': LAYER_TIER.SELECTION,
  'selected-erf-glow': LAYER_TIER.SELECTION,

  // Tier 4: Draw chrome and drawing annotations
  guide: LAYER_TIER.DRAW_CHROME,
  'annotation-fill': LAYER_TIER.DRAW_CHROME,
  'annotation-line': LAYER_TIER.DRAW_CHROME,
  'annotation-label': LAYER_TIER.DRAW_CHROME,
  'drawing-annotation-images': LAYER_TIER.DRAW_CHROME,
};

export interface PrefixTierRule {
  prefix: string;
  tier: LayerTier;
}

export const PREFIX_LAYER_TIERS: ReadonlyArray<PrefixTierRule> = [
  // Tier 0: Dynamic rasters and terrain
  { prefix: 'ee-historical-layer-', tier: LAYER_TIER.RASTER },
  { prefix: 'open-mapgl-', tier: LAYER_TIER.RASTER },
  { prefix: 'hillshade-', tier: LAYER_TIER.RASTER },

  // Tier 1: Dynamic vector, choropleth, and imported/injected overlays
  { prefix: 'imported-', tier: LAYER_TIER.VECTOR_OVERLAY },
  { prefix: 'injected-opendata-', tier: LAYER_TIER.VECTOR_OVERLAY },
  { prefix: 'suburb-choropleth-', tier: LAYER_TIER.VECTOR_OVERLAY },
  { prefix: 'suburb-boundaries-', tier: LAYER_TIER.VECTOR_OVERLAY },
  { prefix: 'sectional-units-', tier: LAYER_TIER.VECTOR_OVERLAY },
  { prefix: 'address-points-', tier: LAYER_TIER.VECTOR_OVERLAY },
  { prefix: 'layer-', tier: LAYER_TIER.VECTOR_OVERLAY },

  // Tier 2: Dynamic buffers
  { prefix: 'radius-buffer', tier: LAYER_TIER.BUFFER },
  { prefix: 'geoprocessing-buffer', tier: LAYER_TIER.BUFFER },
  { prefix: 'capewise-parametric-buffer', tier: LAYER_TIER.BUFFER },
  { prefix: 'neighborhood-buffer', tier: LAYER_TIER.BUFFER },

  // Tier 3: Dynamic selection and hover highlights
  { prefix: 'capewise-selection-', tier: LAYER_TIER.SELECTION },
  { prefix: 'selection-highlight-', tier: LAYER_TIER.SELECTION },
  { prefix: 'selected-erf-', tier: LAYER_TIER.SELECTION },
  { prefix: 'hover-highlight-', tier: LAYER_TIER.SELECTION },
  { prefix: 'similar-parcels-', tier: LAYER_TIER.SELECTION },

  // Tier 4: Mapbox GL Draw interactive handles and chrome
  { prefix: 'gl-draw-', tier: LAYER_TIER.DRAW_CHROME },
];

const RASTER_LAYER_TYPES = new Set(['background', 'raster', 'hillshade']);

/**
 * Deterministically classifies a MapLibre layer ID (and optional layer type)
 * into one of the five canonical cartographic tiers (0-4).
 * Unregistered third-party or future overlay layers default to Tier 1.
 */
export function classifyLayerTier(layerId: string, layerType?: string): LayerTier {
  const exact = EXACT_LAYER_TIERS[layerId];
  if (exact !== undefined) {
    return exact;
  }

  for (const rule of PREFIX_LAYER_TIERS) {
    if (layerId.startsWith(rule.prefix)) {
      return rule.tier;
    }
  }

  if (layerType && RASTER_LAYER_TYPES.has(layerType)) {
    return LAYER_TIER.RASTER;
  }

  return DEFAULT_LAYER_TIER;
}

/**
 * Returns true if the given layer stack already obeys monotonically
 * non-decreasing tier order (0 <= 1 <= 2 <= 3 <= 4).
 */
export function isLayerOrderValid(layers: ReadonlyArray<StyleLayerDescriptor>): boolean {
  let prevTier: number = -1;
  for (let i = 0; i < layers.length; i++) {
    const tier = classifyLayerTier(layers[i].id, layers[i].type);
    if (tier < prevTier) {
      return false;
    }
    prevTier = tier;
  }
  return true;
}

/**
 * Computes the minimal list of map.moveLayer(id, targetLayerId) operations
 * needed to place every layer into canonical tier order while preserving
 * intra-tier relative ordering.
 *
 * Returns an empty array when the stack is already in valid tier order.
 */
export function computeLayerMoves(layers: ReadonlyArray<StyleLayerDescriptor>): LayerMove[] {
  const n = layers.length;
  if (n <= 1) return [];

  const entries = layers.map((layer, index) => ({
    id: layer.id,
    index,
    tier: classifyLayerTier(layer.id, layer.type),
  }));

  // Fast path: zero allocations/moves when already monotonically non-decreasing.
  let alreadySorted = true;
  for (let i = 1; i < n; i++) {
    if (entries[i].tier < entries[i - 1].tier) {
      alreadySorted = false;
      break;
    }
  }
  if (alreadySorted) return [];

  // Longest Non-Decreasing Subsequence (LNDS) over entry tiers gives the
  // largest subset of layers that can remain untouched in-place.
  const dp = new Array<number>(n).fill(1);
  const prev = new Array<number>(n).fill(-1);
  let bestLen = 1;
  let bestEnd = 0;

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < i; j++) {
      if (entries[j].tier <= entries[i].tier && dp[j] + 1 > dp[i]) {
        dp[i] = dp[j] + 1;
        prev[i] = j;
      }
    }
    if (dp[i] > bestLen) {
      bestLen = dp[i];
      bestEnd = i;
    }
  }

  const keepIndices = new Set<number>();
  for (let idx = bestEnd; idx !== -1; idx = prev[idx]) {
    keepIndices.add(idx);
  }

  // Stable target order sorted by tier ascending, preserving original index on ties.
  const ordered = [...entries].sort((a, b) => a.tier - b.tier || a.index - b.index);

  // Walking backwards from the end guarantees ordered[i + 1] is already positioned
  // to the right of every remaining kept layer with index < i, so moving each
  // misplaced layer immediately before ordered[i + 1] (or to the top for i = n - 1)
  // yields the exact stable target order in n - |LNDS| moves.
  const moves: LayerMove[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const entry = ordered[i];
    if (keepIndices.has(entry.index)) continue;
    const nextEntry = i + 1 < n ? ordered[i + 1] : undefined;
    moves.push(
      nextEntry ? { id: entry.id, targetLayerId: nextEntry.id } : { id: entry.id }
    );
  }

  return moves;
}
