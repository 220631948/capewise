/**
 * ============================================================
 * FILE: src/pages/app/map/mapThemeSync.ts
 * PURPOSE:
 *   Pure helpers that synchronize default basemap selection, MapLibre
 *   vector theme configuration, canvas background color, and overview minimap
 *   tiles with the active app theme and dark basemap state.
 *
 * RESPONSIBILITIES:
 *   - Derive the default basemap from resolved app theme while respecting
 *     explicit URL, saved preference, and manual user overrides
 *   - Detect whether localStorage holds an explicit persisted basemap
 *   - Compute dark-surface vector themeConfig and MapLibre canvas background
 *   - Select light vs dark Esri overview minimap tile URLs
 *
 * ARCHITECTURE ROLE:
 *   Shared pure logic consumed by MapPage and OverviewMiniMap, and covered
 *   directly by unit tests.
 *
 * KEY ELEMENTS:
 *   - deriveDefaultBaseMap
 *   - hasPersistedLocalBaseMap
 *   - resolveMapThemeConfig
 *   - resolveMapCanvasBackgroundColor
 *   - resolveOverviewMiniMapTileUrl
 *
 * DEPENDENCIES:
 *   - @/contexts/ThemeContext (ResolvedTheme)
 *   - @/lib/mapLocalStateCleanup (MAP_SESSION_STORAGE_KEY)
 *   - @/types/spatial (UnifiedBaseStyle)
 *
 * DATA FLOW:
 *   Input: resolvedTheme, mapTheme, baseMap, override metadata
 *   Output: derived UnifiedBaseStyle, themeConfig, canvas hex, tile URL
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Removed unused `buildMap3DStyle` helper after consolidating
 *     3D styling into `src/pages/app/map/map3DProfile.ts`.
 *   - 2026-12-27: Initial creation to sync 2D/3D map surfaces, vector overlays,
 *     and OverviewMiniMap with app dark mode and dark basemap state.
 * ============================================================
 */

import type { ResolvedTheme } from '@/contexts/ThemeContext';
import { MAP_SESSION_STORAGE_KEY } from '@/lib/mapLocalStateCleanup';
import type { UnifiedBaseStyle } from '@/types/spatial';

export const OVERVIEW_LIGHT_TILE_URL =
  'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}';

export const OVERVIEW_DARK_TILE_URL =
  'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';

export interface DeriveDefaultBaseMapOptions {
  urlBaseMap?: UnifiedBaseStyle | null;
  savedBaseMap?: UnifiedBaseStyle | null;
  manualOverride?: UnifiedBaseStyle | null;
}

export interface MapThemeConfig {
  cadastreColor: string;
  cadastreWidth: number;
  cadastreOpacity: number;
  basinOpacity: number;
  highContrast: boolean;
  labelColor: string;
  basemapSaturation: number;
  basemapContrast: number;
  basemapBrightness: number;
  invertBasemap: boolean;
  selectionColor: string;
}

/**
 * Derives the active 2D basemap from the resolved app theme while preserving
 * precedence: explicit manual override > URL `?base=` > saved preference > theme default.
 */
export function deriveDefaultBaseMap(
  resolvedTheme: ResolvedTheme,
  options: DeriveDefaultBaseMapOptions = {},
): UnifiedBaseStyle {
  if (options.manualOverride) return options.manualOverride;
  if (options.urlBaseMap) return options.urlBaseMap;
  if (options.savedBaseMap) return options.savedBaseMap;
  return resolvedTheme === 'dark' ? 'dark' : 'hybrid';
}

/**
 * Checks whether localStorage already contains a schema-v1 saved map session
 * with an explicit `baseMap` value (distinguishing real saved state from the
 * cold-start fallback in `getSavedMapSessionState`).
 */
export function hasPersistedLocalBaseMap(storage?: Pick<Storage, 'getItem'> | null): boolean {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return false;
  try {
    const raw = store.getItem(MAP_SESSION_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { schemaVersion?: unknown; baseMap?: unknown } | null;
    return (
      parsed?.schemaVersion === 1 &&
      typeof parsed.baseMap === 'string' &&
      parsed.baseMap.trim().length > 0
    );
  } catch {
    return false;
  }
}

/**
 * Computes the vector/cadastre paint configuration for MapPage.
 * Preserves `high-contrast-review` when selected, applies dark-surface styling
 * whenever `isDarkSurface` is true (`mapTheme === 'dark-intelligence' || baseMap === 'dark'`),
 * and otherwise returns the `analyst-neutral` light-surface defaults.
 */
export function resolveMapThemeConfig(
  mapTheme: string,
  isDarkSurface: boolean,
): MapThemeConfig {
  if (mapTheme === 'high-contrast-review') {
    return {
      cadastreColor: '#fbbf24', // amber-400
      cadastreWidth: 2.0,
      cadastreOpacity: 1,
      basinOpacity: 0.2,
      highContrast: true,
      labelColor: '#ffffff',
      basemapSaturation: -1,
      basemapContrast: 0.3,
      basemapBrightness: 1,
      invertBasemap: false,
      selectionColor: '#f59e0b',
    };
  }

  if (isDarkSurface || mapTheme === 'dark-intelligence') {
    return {
      cadastreColor: '#38bdf8', // sky-400
      cadastreWidth: 1.2,
      cadastreOpacity: 0.8,
      basinOpacity: 0.1,
      highContrast: true,
      labelColor: '#94a3b8',
      basemapSaturation: -1,
      basemapContrast: 0.1,
      basemapBrightness: 0.8,
      invertBasemap: true,
      selectionColor: '#fbbf24',
    };
  }

  return {
    cadastreColor: '#f43f5e', // rose-500 erf outline visible on satellite/hybrid
    cadastreWidth: 1.5,
    cadastreOpacity: 1,
    basinOpacity: 0.3,
    highContrast: false,
    labelColor: '#1e293b',
    basemapSaturation: 0,
    basemapContrast: 0,
    basemapBrightness: 1,
    invertBasemap: false,
    selectionColor: '#ef4444',
  };
}

/**
 * Returns the MapLibre canvas background hex color for light vs dark map surfaces.
 */
export function resolveMapCanvasBackgroundColor(isDarkSurface: boolean): '#0f172a' | '#f8fafc' {
  return isDarkSurface ? '#0f172a' : '#f8fafc';
}

/**
 * Returns the Esri Canvas fallback tile URL for OverviewMiniMap.
 */
export function resolveOverviewMiniMapTileUrl(isDarkSurface: boolean): string {
  return isDarkSurface ? OVERVIEW_DARK_TILE_URL : OVERVIEW_LIGHT_TILE_URL;
}
