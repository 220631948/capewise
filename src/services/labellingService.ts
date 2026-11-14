/**
 * ============================================================
 * FILE: src/services/labellingService.ts
 * PURPOSE:
 *   Feature labelling service for MapLibre GL. Handles
 *   label placement, collision detection, decluttering,
 *   scale-dependent visibility, and per-layer label configuration.
 *
 * RESPONSIBILITIES:
 *   - Generate MapLibre symbol layer paint/layout for labels
 *   - Handle label placement (point, line, polygon)
 *   - Collision detection and decluttering
 *   - Scale-dependent visibility
 *   - Per-layer label configuration
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by ActiveVectorLayer, SymbologyPanel,
 *   and any label rendering workflow.
 *
 * KEY ELEMENTS:
 *   - LabelPlacement enum
 *   - LabelConfig interface
 *   - LabellingService class
 *   - buildLabelLayout() — MapLibre layout object
 *   - buildLabelPaint() — MapLibre paint object
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * CHANGE NOTES:
 *   - 2026-11-12: Created for Phase 3 Cartography (Part B.10)
 * ============================================================
 */

export enum LabelPlacement {
  POINT = 'point',
  LINE = 'line',
  LINE_CENTER = 'line-center',
  POLYGON_CENTROID = 'polygon-centroid',
  POLYGON_INTERNAL = 'polygon-internal',
  POLYGON_OFFSET = 'polygon-offset',
}

export enum LabelAnchor {
  CENTER = 'center',
  LEFT = 'left',
  RIGHT = 'right',
  TOP = 'top',
  BOTTOM = 'bottom',
  TOP_LEFT = 'top-left',
  TOP_RIGHT = 'top-right',
  BOTTOM_LEFT = 'bottom-left',
  BOTTOM_RIGHT = 'bottom-right',
}

export interface LabelConfig {
  /** Field to use for label text */
  field: string;
  /** Placement strategy */
  placement: LabelPlacement;
  /** Font family (MapLibre font stack) */
  fontFamily?: string[];
  /** Font size in pixels */
  fontSize?: number;
  /** Font weight */
  fontWeight?: string;
  /** Text colour (hex) */
  textColor?: string;
  /** Halo colour */
  haloColor?: string;
  /** Halo width */
  haloWidth?: number;
  /** Halo blur */
  haloBlur?: number;
  /** Text background colour */
  textBackgroundColor?: string;
  /** Text background padding */
  textBackgroundPadding?: [number, number];
  /** Text background border radius */
  textBackgroundBorderRadius?: number;
  /** Anchor point */
  anchor?: LabelAnchor;
  /** Offset [x, y] in pixels */
  offset?: [number, number];
  /** Minimum distance between labels (pixels) */
  minDistance?: number;
  /** Allow label overlap */
  allowOverlap?: boolean;
  /** Ignore placement conflicts */
  ignorePlacement?: boolean;
  /** Optional text transform */
  textTransform?: 'none' | 'uppercase' | 'lowercase';
  /** Letter spacing */
  letterSpacing?: number;
  /** Line height */
  lineHeight?: number;
  /** Max label length (characters) */
  maxLength?: number;
  /** Text to show when field is null/empty */
  placeholder?: string;
  /** Optional expression for dynamic label */
  expression?: unknown[];
  /** Min zoom for label visibility */
  minZoom?: number;
  /** Max zoom for label visibility */
  maxZoom?: number;
  /** Priority (higher = drawn first) */
  priority?: number;
  /** Optional text rotation (degrees) */
  textRotation?: number;
  /** Rotation alignment */
  textRotationAlignment?: 'map' | 'viewport' | 'auto';
}

export interface LabelLayerConfig {
  id: string;
  sourceId: string;
  sourceLayer?: string;
  config: LabelConfig;
  /** Filter expression for which features get labels */
  filter?: unknown[];
  /** Min zoom for this label layer */
  minZoom?: number;
  /** Max zoom for this label layer */
  maxZoom?: number;
}

/**
 * Default label configurations for common use cases
 */
export const DEFAULT_LABEL_CONFIGS: Record<string, Partial<LabelConfig>> = {
  // Point features (addresses, POIs)
  point: {
    placement: LabelPlacement.POINT,
    fontSize: 11,
    fontFamily: ['Open Sans Regular', 'Arial Unicode MS Regular'],
    textColor: '#1e293b', // surface-800
    haloColor: '#ffffff',
    haloWidth: 1.5,
    haloBlur: 0,
    anchor: LabelAnchor.CENTER,
    minDistance: 100,
    allowOverlap: false,
    minZoom: 14,
  },
  // Line features (roads, rivers)
  line: {
    placement: LabelPlacement.LINE,
    fontSize: 10,
    fontFamily: ['Open Sans Regular', 'Arial Unicode MS Regular'],
    textColor: '#334155', // surface-700
    haloColor: '#ffffff',
    haloWidth: 1.5,
    haloBlur: 0,
    minDistance: 200,
    allowOverlap: false,
    minZoom: 12,
  },
  // Polygon centroids (suburbs, zones)
  polygonCentroid: {
    placement: LabelPlacement.POLYGON_CENTROID,
    fontSize: 12,
    fontFamily: ['Open Sans Regular', 'Arial Unicode MS Regular'],
    textColor: '#0f172a', // surface-900
    haloColor: '#ffffff',
    haloWidth: 2,
    haloBlur: 0,
    allowOverlap: true,
    minZoom: 10,
  },
  // Polygon internal (largest visible part)
  polygonInternal: {
    placement: LabelPlacement.POLYGON_INTERNAL,
    fontSize: 11,
    fontFamily: ['Open Sans Regular', 'Arial Unicode MS Regular'],
    textColor: '#0f172a',
    haloColor: '#ffffff',
    haloWidth: 1.5,
    haloBlur: 0,
    minDistance: 50,
    minZoom: 12,
  },
  // Line with repeat (roads, transit)
  lineRepeat: {
    placement: LabelPlacement.LINE,
    fontSize: 10,
    fontFamily: ['Open Sans Regular', 'Arial Unicode MS Regular'],
    textColor: '#334155',
    haloColor: '#ffffff',
    haloWidth: 1.5,
    minDistance: 150,
    allowOverlap: false,
    minZoom: 11,
  },
};

export interface LabelLayerOptions {
  id: string;
  sourceId: string;
  sourceLayer?: string;
  field: string;
  placement: LabelPlacement;
  config?: Partial<LabelConfig>;
  filter?: unknown[];
  minZoom?: number;
  maxZoom?: number;
}

export class LabellingService {
  /**
   * Build MapLibre layout object for symbol layer
   */
  static buildLabelLayout(config: LabelConfig, field: string): Record<string, unknown> {
    const layout: Record<string, unknown> = {
      'text-field': config.expression || ['get', field],
      'text-font': config.fontFamily || ['Open Sans Regular', 'Arial Unicode MS Regular'],
      'text-size': config.fontSize ?? 11,
      'text-anchor': config.anchor || 'center',
      'text-allow-overlap': config.allowOverlap ?? false,
      'text-ignore-placement': config.ignorePlacement ?? false,
      'text-optional': true,
      'text-padding': 2,
      'text-variable-anchor': ['center', 'top', 'bottom', 'left', 'right'],
    };

    // Placement-specific settings
    switch (config.placement) {
      case 'line':
      case 'line-center':
        layout['symbol-placement'] = 'line';
        layout['text-keep-upright'] = true;
        layout['text-padding'] = 2;
        break;
      case 'polygon-centroid':
        layout['symbol-placement'] = 'point';
        layout['text-anchor'] = 'center';
        break;
      case 'polygon-internal':
        layout['symbol-placement'] = 'point';
        layout['text-anchor'] = 'center';
        break;
      default:
        layout['symbol-placement'] = 'point';
        layout['text-anchor'] = config.anchor || 'center';
    }

    // Offset
    if (config.offset) {
      layout['text-offset'] = config.offset;
    }

    // Text transform
    if (config.textTransform) {
      layout['text-transform'] = config.textTransform;
    }

    // Letter spacing
    if (config.letterSpacing !== undefined) {
      layout['text-letter-spacing'] = config.letterSpacing;
    }

    // Line height
    if (config.lineHeight !== undefined) {
      layout['text-line-height'] = config.lineHeight;
    }

    // Text rotation
    if (config.textRotation !== undefined) {
      layout['text-rotate'] = config.textRotation;
      layout['text-rotation-alignment'] = config.textRotationAlignment || 'map';
    }

    // Max length / placeholder
    if (config.maxLength) {
      // MapLibre doesn't have native max-length; would need custom expression
    }

    // Priority
    if (config.priority !== undefined) {
      layout['symbol-sort-key'] = config.priority;
    }

    // Min distance / collision
    if (config.minDistance) {
      layout['text-min-distance'] = config.minDistance;
    }

    // Scale-dependent visibility
    if (config.minZoom !== undefined || config.maxZoom !== undefined) {
      // Handled at layer level via minzoom/maxzoom
    }

    // Placeholder for null/empty
    if (config.placeholder) {
      // Use coalesce expression: ['coalesce', ['get', field], placeholder]
    }

    return layout;
  }

  /**
   * Build MapLibre paint object for symbol layer
   */
  static buildLabelPaint(config: LabelConfig): Record<string, unknown> {
    return {
      'text-color': config.textColor || '#1e293b',
      'text-halo-color': config.haloColor || '#ffffff',
      'text-halo-width': config.haloWidth ?? 1.5,
      'text-halo-blur': config.haloBlur ?? 0,
      'text-opacity': 1,
      // Background
      'text-background-color': config.textBackgroundColor,
      'text-background-padding': config.textBackgroundPadding,
      'text-background-border-radius': config.textBackgroundBorderRadius,
    };
  }

  /**
   * Build complete symbol layer config for MapLibre
   */
  static buildLabelLayer(options: LabelLayerOptions): { layout: Record<string, unknown>; paint: Record<string, unknown>; filter?: unknown[] } {
    const mergedConfig: LabelConfig = {
      ...DEFAULT_LABEL_CONFIGS[options.placement],
      ...options.config,
      field: options.field,
      placement: options.placement,
    };

    const layout = this.buildLabelLayout(mergedConfig, options.field);
    const paint = this.buildLabelPaint(mergedConfig);

    return {
      layout,
      paint,
      filter: options.filter,
    };
  }

  /**
   * Create label layer config for a vector layer
   */
  static createLabelLayer(options: LabelLayerOptions): {
    id: string;
    type: 'symbol';
    source: string;
    'source-layer'?: string;
    layout: Record<string, unknown>;
    paint: Record<string, unknown>;
    filter?: unknown[];
    minzoom?: number;
    maxzoom?: number;
  } {
    const layerConfig = this.buildLabelLayer(options);
    const mergedConfig: LabelConfig = {
      ...DEFAULT_LABEL_CONFIGS[options.placement],
      ...options.config,
      field: options.field,
      placement: options.placement,
    };

    return {
      id: options.id,
      type: 'symbol',
      source: options.sourceId,
      'source-layer': options.sourceLayer,
      layout: layerConfig.layout,
      paint: layerConfig.paint,
      filter: options.filter,
      minzoom: options.minZoom ?? mergedConfig.minZoom,
      maxzoom: options.maxZoom ?? mergedConfig.maxZoom,
    };
  }

  /**
   * Get default config for placement type
   */
  static getDefaultConfig(placement: LabelPlacement): Partial<LabelConfig> {
    return DEFAULT_LABEL_CONFIGS[placement] || {};
  }

  /**
   * Scale-dependent label config generator
   */
  static createScaleDependentConfig(
    field: string,
    baseConfig: LabelConfig,
    zoomBreaks: Array<{ minZoom: number; maxZoom?: number; config: Partial<LabelConfig> }>
  ): LabelLayerOptions[] {
    return zoomBreaks.map(zb => ({
      id: `${zb.minZoom}-label`,
      sourceId: '', // to be filled by caller
      field,
      placement: baseConfig.placement,
      config: { ...baseConfig, ...zb.config },
      minZoom: zb.minZoom,
      maxZoom: zb.maxZoom,
    }));
  }
}

/**
 * Label decluttering strategies
 */
export enum DeclutterStrategy {
  NONE = 'none',
  REMOVE_OVERLAPPING = 'remove_overlapping',
  PRIORITY_BASED = 'priority_based',
  CLUSTER = 'cluster',
}

/**
 * Decluttering helper for dense label sets
 */
export function applyDecluttering(
  features: Array<{ id: string; label: string; priority?: number; geometry: any }>,
  strategy: DeclutterStrategy = DeclutterStrategy.PRIORITY_BASED,
  maxLabels: number = 100
): Array<{ id: string; label: string; geometry: any }> {
  if (features.length <= maxLabels) return features;

  switch (strategy) {
    case DeclutterStrategy.PRIORITY_BASED:
      return features
        .sort((a, b) => (b.priority || 0) - (a.priority || 0))
        .slice(0, maxLabels);

    case DeclutterStrategy.REMOVE_OVERLAPPING:
      // Simplified: just limit count
      return features.slice(0, maxLabels);

    case DeclutterStrategy.CLUSTER:
      // Would need clustering algorithm
      return features.slice(0, maxLabels);

    default:
      return features.slice(0, maxLabels);
  }
}

export default {
  LabellingService,
  LabelPlacement,
  LabelAnchor,
  DeclutterStrategy,
  DEFAULT_LABEL_CONFIGS,
  applyDecluttering,
};