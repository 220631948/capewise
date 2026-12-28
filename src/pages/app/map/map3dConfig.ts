/**
 * ============================================================
 * FILE: src/pages/app/map/map3dConfig.ts
 * PURPOSE:
 *   Pure 3D terrain lifecycle, DEM source split, camera Reset North state
 *   consistency, and runtime CSS-token-driven 3D shading (building extrusions,
 *   hillshade, sky atmosphere, and directional light) helpers for MapPage.
 *
 * RESPONSIBILITIES:
 *   - Export canonical split DEM source IDs (aws-terrarium-dem and
 *     aws-terrarium-dem-hillshade) and 3D camera/exaggeration bounds
 *   - Gate MapLibre terrainSpecification on isMapReady and mounted DEM source
 *   - Compute consistent Reset North camera pitch and is3DMap state
 *   - Resolve MapLibre paint, sky, and directional light colors at runtime
 *     from src/index.css semantic CSS custom properties with zero raw hex
 *
 * ARCHITECTURE ROLE:
 *   Pure spatial configuration module consumed by MapPage, MapViewportModule,
 *   UnifiedMapControlStack, and unit tests.
 *
 * KEY ELEMENTS:
 *   - TERRAIN_DEM_SOURCE_ID, HILLSHADE_DEM_SOURCE_ID, MAP_3D_MAX_PITCH
 *   - clampTerrainExaggeration, resolveTerrainSpecification
 *   - computeResetNorthCamera
 *   - resolveCssColorToken, build3DBuildingsPaint, buildHillshadePaint
 *   - build3DSkySpecification, build3DLightSpecification
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript; optional DOM Document lookup for runtime CSS vars)
 *
 * DATA FLOW:
 *   Input: Map readiness/mode flags, camera pitch, exaggeration, theme polarity
 *   Output: Gated MapLibre terrain/sky/light/paint specs and camera targets
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation to gate terrain lifecycle, split DEM
 *     sources, raise maxPitch to 75, keep Reset North coherent with 3D state,
 *     and replace hardcoded 3D building/hillshade hex colors with token ramps.
 * ============================================================
 */

export const TERRAIN_DEM_SOURCE_ID = 'aws-terrarium-dem';
export const HILLSHADE_DEM_SOURCE_ID = 'aws-terrarium-dem-hillshade';
export const AWS_TERRARIUM_DEM_TILE_URL =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

export const MAP_3D_MAX_PITCH = 75;
export const DEFAULT_TERRAIN_EXAGGERATION = 1.5;
export const MIN_TERRAIN_EXAGGERATION = 0.5;
export const MAX_TERRAIN_EXAGGERATION = 3.0;

export interface TerrainGatingInput {
  isMapReady: boolean;
  is3DMap: boolean;
  showHillshade: boolean;
  hasTerrainDemSource: boolean;
  exaggeration?: number;
}

export interface TerrainSpec {
  source: string;
  exaggeration: number;
}

export interface ResetNorthInput {
  is3DMap: boolean;
  currentPitch: number;
}

export interface ResetNorthCameraTarget {
  bearing: number;
  pitch: number;
  nextIs3DMap: boolean;
}

/**
 * Clamps terrain exaggeration to [MIN_TERRAIN_EXAGGERATION, MAX_TERRAIN_EXAGGERATION],
 * falling back to DEFAULT_TERRAIN_EXAGGERATION for non-finite inputs.
 */
export function clampTerrainExaggeration(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_TERRAIN_EXAGGERATION;
  }
  const clamped = Math.min(MAX_TERRAIN_EXAGGERATION, Math.max(MIN_TERRAIN_EXAGGERATION, value));
  return Math.round(clamped * 10) / 10;
}

/**
 * Gates MapLibre terrain activation so terrainSpecification is never passed
 * before the map has loaded and the dedicated terrain DEM source is mounted.
 */
export function resolveTerrainSpecification(
  input: TerrainGatingInput,
): TerrainSpec | undefined {
  if (!input.isMapReady) return undefined;
  if (!input.is3DMap && !input.showHillshade) return undefined;
  if (!input.hasTerrainDemSource) return undefined;

  return {
    source: TERRAIN_DEM_SOURCE_ID,
    exaggeration: clampTerrainExaggeration(input.exaggeration),
  };
}

/**
 * Computes the Reset North camera target while keeping `is3DMap` and pitch
 * mutually consistent:
 * - In 3D mode with active tilt (`currentPitch > 0`), resets bearing to 0 and
 *   preserves the current 3D pitch.
 * - In 2D mode (or if pitch is already flattened to `<= 0`), resets bearing
 *   and pitch to 0 and ensures `nextIs3DMap` is false.
 */
export function computeResetNorthCamera(
  input: ResetNorthInput,
): ResetNorthCameraTarget {
  const safePitch =
    typeof input.currentPitch === 'number' && Number.isFinite(input.currentPitch)
      ? Math.max(0, input.currentPitch)
      : 0;

  if (input.is3DMap && safePitch > 0) {
    return {
      bearing: 0,
      pitch: safePitch,
      nextIs3DMap: true,
    };
  }

  return {
    bearing: 0,
    pitch: 0,
    nextIs3DMap: false,
  };
}

/**
 * Resolves a semantic CSS custom property from `src/index.css` at runtime via
 * `getComputedStyle(document.documentElement)`. Falls back to a valid CSS
 * `rgb(...)` string in non-DOM/SSR test environments so MapLibre always
 * receives a valid color without embedding raw hex literals in source files.
 */
export function resolveCssColorToken(
  tokenName: string,
  fallbackRgb: string,
  doc?: Document | null,
): string {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!targetDoc || !targetDoc.documentElement || typeof getComputedStyle !== 'function') {
    return fallbackRgb;
  }
  try {
    const resolved = getComputedStyle(targetDoc.documentElement)
      .getPropertyValue(tokenName)
      .trim();
    return resolved.length > 0 ? resolved : fallbackRgb;
  } catch {
    return fallbackRgb;
  }
}

/**
 * Builds the `fill-extrusion` paint specification for `capewise-3d-buildings-fill`
 * with vertical gradients enabled and a height-based color ramp resolved from
 * `src/index.css` semantic tokens.
 */
export function build3DBuildingsPaint(
  isDarkSurface: boolean,
  doc?: Document | null,
): Record<string, unknown> {
  const lowRise = resolveCssColorToken(
    '--surface-300',
    isDarkSurface ? 'rgb(71, 85, 105)' : 'rgb(203, 213, 225)',
    doc,
  );
  const midRise = resolveCssColorToken(
    '--surface-400',
    isDarkSurface ? 'rgb(100, 116, 139)' : 'rgb(148, 163, 184)',
    doc,
  );
  const highRise = resolveCssColorToken(
    '--color-primary-500',
    isDarkSurface ? 'rgb(86, 183, 228)' : 'rgb(0, 102, 153)',
    doc,
  );
  const tower = resolveCssColorToken(
    isDarkSurface ? '--color-primary-300' : '--color-primary-700',
    isDarkSurface ? 'rgb(125, 211, 252)' : 'rgb(3, 105, 161)',
    doc,
  );

  return {
    'fill-extrusion-vertical-gradient': true,
    'fill-extrusion-color': [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'render_height'], 0],
      0,
      lowRise,
      18,
      midRise,
      45,
      highRise,
      90,
      tower,
    ],
    'fill-extrusion-height': ['get', 'render_height'],
    'fill-extrusion-base': ['get', 'render_min_height'],
    'fill-extrusion-opacity': 0.8,
  };
}

/**
 * Builds the `hillshade` paint specification resolved from `src/index.css`
 * semantic tokens.
 */
export function buildHillshadePaint(doc?: Document | null): Record<string, unknown> {
  return {
    'hillshade-shadow-color': resolveCssColorToken('--fg-secondary', 'rgb(71, 85, 105)', doc),
    'hillshade-highlight-color': resolveCssColorToken('--bg-elevated', 'rgb(255, 255, 255)', doc),
    'hillshade-accent-color': resolveCssColorToken('--border-default', 'rgb(203, 213, 225)', doc),
  };
}

/**
 * Builds the MapLibre `sky` atmosphere specification for unified 3D mode using
 * `src/index.css` semantic tokens.
 */
export function build3DSkySpecification(
  isDarkSurface: boolean,
  doc?: Document | null,
): Record<string, unknown> {
  const skyColor = resolveCssColorToken(
    isDarkSurface ? '--bg-canvas' : '--color-primary-300',
    isDarkSurface ? 'rgb(15, 23, 42)' : 'rgb(125, 211, 252)',
    doc,
  );
  const horizonColor = resolveCssColorToken(
    isDarkSurface ? '--color-primary-900' : '--color-primary-100',
    isDarkSurface ? 'rgb(12, 74, 110)' : 'rgb(224, 242, 254)',
    doc,
  );
  const fogColor = resolveCssColorToken(
    isDarkSurface ? '--bg-elevated' : '--bg-canvas',
    isDarkSurface ? 'rgb(30, 41, 59)' : 'rgb(248, 250, 252)',
    doc,
  );

  return {
    'sky-color': skyColor,
    'sky-horizon-blend': isDarkSurface ? 0.45 : 0.5,
    'horizon-color': horizonColor,
    'horizon-fog-blend': 0.5,
    'fog-color': fogColor,
    'fog-ground-blend': isDarkSurface ? 0.45 : 0.5,
    'atmosphere-blend': [
      'interpolate',
      ['linear'],
      ['zoom'],
      0,
      isDarkSurface ? 0.75 : 0.8,
      12,
      isDarkSurface ? 0.45 : 0.5,
      16,
      0.2,
    ],
  };
}

/**
 * Builds the MapLibre directional `light` specification for 3D building
 * extrusion shading using `src/index.css` semantic tokens.
 */
export function build3DLightSpecification(
  isDarkSurface: boolean,
  doc?: Document | null,
): Record<string, unknown> {
  const lightColor = resolveCssColorToken(
    isDarkSurface ? '--color-primary-100' : '--bg-elevated',
    isDarkSurface ? 'rgb(224, 242, 254)' : 'rgb(255, 255, 255)',
    doc,
  );

  return {
    anchor: 'map',
    color: lightColor,
    intensity: isDarkSurface ? 0.35 : 0.45,
    position: [1.15, 210, 35],
  };
}
