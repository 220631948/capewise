/**
 * ============================================================
 * FILE: src/types/mapbox-gl-draw.d.ts
 * PURPOSE:
 *   Minimal local TypeScript module declaration for @mapbox/mapbox-gl-draw.
 *   Replaces @types/mapbox__mapbox-gl-draw to eliminate its transitive
 *   proprietary mapbox-gl dependency from package-lock.json while preserving
 *   strict typecheck coverage across DrawControl, MapPage, and mapDrawModeControl.
 *
 * RESPONSIBILITIES:
 *   - Type the MapboxDraw constructor, static modes/lib.theme, and instance API
 *   - Type @mapbox/mapbox-gl-draw CSS side-effect import
 *
 * ARCHITECTURE ROLE:
 *   Ambient type declaration consumed by TypeScript (tsconfig.json includes src/**\/*).
 *
 * DEPENDENCIES:
 *   - @types/geojson (GeoJSON namespace)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace @types/mapbox__mapbox-gl-draw and drop
 *     proprietary mapbox-gl from the dependency tree.
 * ============================================================
 */

declare module '@mapbox/mapbox-gl-draw' {
  import type * as GeoJSON from 'geojson';

  export interface MapboxDrawControls {
    point?: boolean;
    line_string?: boolean;
    polygon?: boolean;
    trash?: boolean;
    combine_features?: boolean;
    uncombine_features?: boolean;
  }

  export interface MapboxDrawOptions {
    keybindings?: boolean;
    touchEnabled?: boolean;
    boxSelect?: boolean;
    clickBuffer?: number;
    touchBuffer?: number;
    controls?: MapboxDrawControls;
    displayControlsDefault?: boolean;
    styles?: Array<Record<string, unknown>>;
    modes?: Record<string, unknown>;
    defaultMode?: string;
    userProperties?: boolean;
    suppressAPIEvents?: boolean;
  }

  export default class MapboxDraw {
    static modes: Record<string, unknown>;
    static lib: {
      theme: Array<Record<string, unknown>>;
      [key: string]: unknown;
    };

    constructor(options?: MapboxDrawOptions);

    add(geojson: GeoJSON.Feature | GeoJSON.FeatureCollection | GeoJSON.Geometry): string[];
    get(featureId: string): GeoJSON.Feature | undefined;
    getAll(): GeoJSON.FeatureCollection;
    getSelected(): GeoJSON.FeatureCollection;
    getSelectedIds(): string[];
    getMode(): string;
    delete(featureIds: string | string[]): this;
    deleteAll(): this;
    changeMode(mode: string, options?: Record<string, unknown>): this;
    setFeatureProperty(featureId: string, property: string, value: unknown): this;
    onAdd(map: unknown): HTMLElement;
    onRemove(map: unknown): void;
  }
}

declare module '@mapbox/mapbox-gl-draw/dist/mapbox-gl-draw.css' {}
