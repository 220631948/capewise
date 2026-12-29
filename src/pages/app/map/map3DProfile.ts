/**
 * ============================================================
 * FILE: src/pages/app/map/map3DProfile.ts
 * PURPOSE:
 *   Pure, deterministic cartographic profile resolver for CapeWise's unified
 *   3D map mode. Adapts 3D building extrusion color ramps, opacity, vertical
 *   gradients, terrain hillshade paint, and MapLibre 3D directional lighting
 *   to the active basemap family and map theme.
 *
 * RESPONSIBILITIES:
 *   - Classify (mapTheme, baseMap, isDarkSurface) into a canonical 3D surface
 *     family (`dark-vector`, `imagery`, `light-vector`, `high-contrast`)
 *   - Produce height-interpolated MapLibre `fill-extrusion-color` expressions,
 *     tuned `fill-extrusion-opacity`, and `fill-extrusion-vertical-gradient`
 *     settings for `capewise-3d-buildings-fill`
 *   - Produce theme-aware `hillshade` paint properties for `hillshade-layer`
 *     that avoid harsh `#ffffff` glare on dark surfaces
 *   - Produce coordinated MapLibre 3D `light` specifications so extruded
 *     massing and terrain relief maintain balanced contrast across basemaps
 *
 * ARCHITECTURE ROLE:
 *   Pure style-expression module consumed by `src/pages/app/MapPage.tsx` and
 *   verified directly in WebGL-free Node unit tests.
 *
 * KEY ELEMENTS:
 *   - Map3DSurfaceFamily
 *   - Map3DProfileInput
 *   - Map3DVisualProfile
 *   - resolveMap3DSurfaceFamily
 *   - resolveMap3DProfile
 *
 * DEPENDENCIES:
 *   - @/types/spatial (UnifiedBaseStyle — type-only)
 *
 * DATA FLOW:
 *   Input: { mapTheme, baseMap, isDarkSurface }
 *   Output: Map3DVisualProfile ({ surfaceFamily, buildingsPaint, hillshadePaint, light })
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation to replace static `#1e293b` building
 *     extrusions and hardcoded `#ffffff` hillshade highlights in unified 3D mode.
 * ============================================================
 */

import type { UnifiedBaseStyle } from '@/types/spatial';

export type Map3DSurfaceFamily =
  | 'dark-vector'
  | 'imagery'
  | 'light-vector'
  | 'high-contrast';

export interface Map3DProfileInput {
  mapTheme: string;
  baseMap: UnifiedBaseStyle;
  isDarkSurface: boolean;
}

export type Map3DHeightColorExpression = readonly [
  'interpolate',
  readonly ['linear'],
  readonly ['coalesce', readonly ['get', 'render_height'], number],
  ...Array<number | string>,
];

export type Map3DNumericFeatureExpression = readonly [
  'coalesce',
  readonly ['get', 'render_height' | 'render_min_height'],
  number,
];

export interface Map3DBuildingsPaint {
  'fill-extrusion-color': Map3DHeightColorExpression;
  'fill-extrusion-height': Map3DNumericFeatureExpression;
  'fill-extrusion-base': Map3DNumericFeatureExpression;
  'fill-extrusion-opacity': number;
  'fill-extrusion-vertical-gradient': boolean;
}

export interface Map3DHillshadePaint {
  'hillshade-shadow-color': string;
  'hillshade-highlight-color': string;
  'hillshade-accent-color': string;
  'hillshade-exaggeration': number;
}

export interface Map3DLightConfig {
  anchor: 'map' | 'viewport';
  color: string;
  intensity: number;
  position: [number, number, number];
}

export interface Map3DVisualProfile {
  surfaceFamily: Map3DSurfaceFamily;
  buildingsPaint: Map3DBuildingsPaint;
  hillshadePaint: Map3DHillshadePaint;
  light: Map3DLightConfig;
}

const HEIGHT_INPUT: readonly ['coalesce', readonly ['get', 'render_height'], number] = [
  'coalesce',
  ['get', 'render_height'],
  0,
];

const BUILDING_HEIGHT_EXPR: Map3DNumericFeatureExpression = ['coalesce', ['get', 'render_height'], 0];
const BUILDING_BASE_EXPR: Map3DNumericFeatureExpression = ['coalesce', ['get', 'render_min_height'], 0];

function buildHeightRamp(stops: ReadonlyArray<readonly [number, string]>): Map3DHeightColorExpression {
  const flatStops: Array<number | string> = [];
  for (const [heightMeters, color] of stops) {
    flatStops.push(heightMeters, color);
  }
  return ['interpolate', ['linear'], HEIGHT_INPUT, ...flatStops];
}

/**
 * Classifies the active map theme and basemap into one of four 3D cartographic
 * surface families:
 * - `high-contrast`: `high-contrast-review` theme (takes precedence over basemap)
 * - `imagery`: `satellite` or `hybrid` aerial raster basemaps
 * - `dark-vector`: dark basemap or `dark-intelligence` surface
 * - `light-vector`: `streets`, `terrain`, and light neutral basemaps
 */
export function resolveMap3DSurfaceFamily(input: Map3DProfileInput): Map3DSurfaceFamily {
  if (input.mapTheme === 'high-contrast-review') {
    return 'high-contrast';
  }
  if (input.baseMap === 'satellite' || input.baseMap === 'hybrid') {
    return 'imagery';
  }
  if (input.isDarkSurface || input.mapTheme === 'dark-intelligence' || input.baseMap === 'dark') {
    return 'dark-vector';
  }
  return 'light-vector';
}

/**
 * Resolves a complete, pure MapLibre 3D visual profile (building extrusion
 * paint, terrain hillshade paint, and 3D light specification) tailored to the
 * active basemap family and theme.
 */
export function resolveMap3DProfile(input: Map3DProfileInput): Map3DVisualProfile {
  const surfaceFamily = resolveMap3DSurfaceFamily(input);

  switch (surfaceFamily) {
    case 'high-contrast':
      return {
        surfaceFamily,
        buildingsPaint: {
          'fill-extrusion-color': buildHeightRamp([
            [0, '#78350f'],
            [15, '#b45309'],
            [40, '#d97706'],
            [90, '#f59e0b'],
            [160, '#fcd34d'],
          ]),
          'fill-extrusion-height': BUILDING_HEIGHT_EXPR,
          'fill-extrusion-base': BUILDING_BASE_EXPR,
          'fill-extrusion-opacity': 0.88,
          'fill-extrusion-vertical-gradient': true,
        },
        hillshadePaint: {
          'hillshade-shadow-color': '#09090b',
          'hillshade-highlight-color': '#fbbf24',
          'hillshade-accent-color': '#451a03',
          'hillshade-exaggeration': 0.6,
        },
        light: {
          anchor: 'viewport',
          color: '#fef3c7',
          intensity: 0.5,
          position: [1.2, 210, 35],
        },
      };

    case 'imagery':
      return {
        surfaceFamily,
        buildingsPaint: {
          'fill-extrusion-color': buildHeightRamp([
            [0, '#cbd5e1'],
            [15, '#e2e8f0'],
            [40, '#bae6fd'],
            [90, '#7dd3fc'],
            [160, '#38bdf8'],
          ]),
          'fill-extrusion-height': BUILDING_HEIGHT_EXPR,
          'fill-extrusion-base': BUILDING_BASE_EXPR,
          'fill-extrusion-opacity': 0.72,
          'fill-extrusion-vertical-gradient': true,
        },
        hillshadePaint: {
          'hillshade-shadow-color': '#0f172a',
          'hillshade-highlight-color': '#e2e8f0',
          'hillshade-accent-color': '#475569',
          'hillshade-exaggeration': 0.5,
        },
        light: {
          anchor: 'viewport',
          color: '#f8fafc',
          intensity: 0.45,
          position: [1.15, 210, 30],
        },
      };

    case 'dark-vector':
      return {
        surfaceFamily,
        buildingsPaint: {
          'fill-extrusion-color': buildHeightRamp([
            [0, '#334155'],
            [15, '#475569'],
            [40, '#3b82f6'],
            [90, '#60a5fa'],
            [160, '#93c5fd'],
          ]),
          'fill-extrusion-height': BUILDING_HEIGHT_EXPR,
          'fill-extrusion-base': BUILDING_BASE_EXPR,
          'fill-extrusion-opacity': 0.85,
          'fill-extrusion-vertical-gradient': true,
        },
        hillshadePaint: {
          'hillshade-shadow-color': '#020617',
          'hillshade-highlight-color': '#64748b',
          'hillshade-accent-color': '#1e293b',
          'hillshade-exaggeration': 0.45,
        },
        light: {
          anchor: 'viewport',
          color: '#cbd5e1',
          intensity: 0.35,
          position: [1.15, 210, 35],
        },
      };

    case 'light-vector':
    default:
      return {
        surfaceFamily: 'light-vector',
        buildingsPaint: {
          'fill-extrusion-color': buildHeightRamp([
            [0, '#94a3b8'],
            [15, '#64748b'],
            [40, '#475569'],
            [90, '#0284c7'],
            [160, '#0369a1'],
          ]),
          'fill-extrusion-height': BUILDING_HEIGHT_EXPR,
          'fill-extrusion-base': BUILDING_BASE_EXPR,
          'fill-extrusion-opacity': 0.78,
          'fill-extrusion-vertical-gradient': true,
        },
        hillshadePaint: {
          'hillshade-shadow-color': '#475569',
          'hillshade-highlight-color': '#f8fafc',
          'hillshade-accent-color': '#94a3b8',
          'hillshade-exaggeration': 0.55,
        },
        light: {
          anchor: 'viewport',
          color: '#ffffff',
          intensity: 0.4,
          position: [1.15, 210, 30],
        },
      };
  }
}
