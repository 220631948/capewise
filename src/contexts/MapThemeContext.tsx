/**
 * ============================================================
 * FILE: src/contexts/MapThemeContext.tsx
 * PURPOSE:
 *   Single authoritative map theme context for all 2D, 3D, vector,
 *   and overview minimap surfaces. Subscribes to ThemeContext,
 *   resolves 'system' live via prefers-color-scheme, tracks explicit
 *   user/session basemap and map-theme overrides separately from
 *   derived defaults, and exposes a single memoized cartographic
 *   styling contract via useMapTheme().
 *
 * RESPONSIBILITIES:
 *   - Subscribe to useTheme() from ThemeContext and resolve 'system'
 *     live via window.matchMedia('(prefers-color-scheme: dark)')
 *   - Track explicit user/URL/preference basemap and mapTheme overrides
 *     separately from app-theme-derived defaults
 *   - Compute memoized isDarkSurface, canvasBackground, miniMapTileUrl,
 *     and vectorThemeConfig (cadastre, highContrast, labelColor, haloColor)
 *   - Keep context value and mutators referentially stable to prevent
 *     unnecessary MapLibre styledata reloads on pan/zoom/hover
 *
 * ARCHITECTURE ROLE:
 *   Workspace-scoped React context wrapping MapPage (/app/map) and
 *   Map3DPage (/app/map3d) so non-map routes incur zero overhead.
 *
 * KEY ELEMENTS:
 *   - MapThemeProvider, useMapTheme
 *   - resolveVectorThemeConfig, resolveMapThemeContract
 *   - MapThemeContextValue, VectorThemeConfig, MapThemeOverrideState
 *   - MAP_CANVAS_BACKGROUNDS, MINIMAP_TILE_URLS
 *
 * DEPENDENCIES:
 *   - react (createContext, useCallback, useContext, useEffect, useMemo, useState)
 *   - @/contexts/ThemeContext (useTheme)
 *   - @/types/spatial (UnifiedBaseStyle)
 *
 * DATA FLOW:
 *   Input:
 *     ThemeContext.theme, prefers-color-scheme media query, optional
 *     initial override props, and explicit override setter calls
 *   Output:
 *     Memoized MapThemeContextValue consumed by MapPage, Map3DPage,
 *     OverviewMiniMap, SourceManager, and ActiveVectorLayer
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation unifying map theme resolution across
 *     2D, 3D, vector, and minimap surfaces.
 * ============================================================
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import type { UnifiedBaseStyle } from '@/types/spatial';

export type ResolvedAppTheme = 'light' | 'dark';
export type MapThemePreset = 'analyst-neutral' | 'dark-intelligence' | 'high-contrast-review';

export const MAP_CANVAS_BACKGROUNDS = {
  light: '#f8fafc',
  dark: '#0f172a',
} as const;

export const MINIMAP_TILE_URLS = {
  light: 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
  dark: 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
} as const;

export interface VectorThemeConfig {
  cadastreColor: string;
  cadastreWidth: number;
  cadastreOpacity: number;
  basinOpacity: number;
  highContrast: boolean;
  labelColor: string;
  haloColor: string;
  basemapSaturation: number;
  basemapContrast: number;
  basemapBrightness: number;
  invertBasemap: boolean;
  selectionColor: string;
}

export interface MapThemeOverrideState {
  hasExplicitBaseMap: boolean;
  hasExplicitMapTheme: boolean;
  explicitBaseMap: UnifiedBaseStyle | null;
  explicitMapTheme: string | null;
}

export interface MapThemeDerivedContract {
  resolvedAppTheme: ResolvedAppTheme;
  mapTheme: string;
  baseMap: UnifiedBaseStyle;
  isDarkSurface: boolean;
  canvasBackground: string;
  miniMapTileUrl: string;
  vectorThemeConfig: VectorThemeConfig;
  overrides: MapThemeOverrideState;
}

export interface MapThemeContextValue extends MapThemeDerivedContract {
  setBaseMapOverride: (nextBaseMap: UnifiedBaseStyle) => void;
  setMapThemeOverride: (nextMapTheme: string) => void;
  resetOverrides: () => void;
}

export interface MapThemeProviderProps {
  children: React.ReactNode;
  /** Optional default basemap used when app theme is light and no override is active. */
  defaultLightBaseMap?: UnifiedBaseStyle;
  /** Optional initial explicit basemap override (e.g. from URL ?base=...). */
  initialBaseMap?: UnifiedBaseStyle;
  /** When true, initialBaseMap is treated as an explicit override that survives app theme toggles. */
  hasInitialBaseMapOverride?: boolean;
  /** Optional initial explicit mapTheme override (e.g. from user preferences). */
  initialMapTheme?: string;
  /** When true, initialMapTheme is treated as an explicit override. */
  hasInitialMapThemeOverride?: boolean;
}

const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

function readSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia(DARK_MEDIA_QUERY).matches;
  } catch {
    return false;
  }
}

/**
 * Pure helper computing the cartographic vector/cadastre/label palette for a
 * given map theme preset and resolved dark-surface state.
 */
export function resolveVectorThemeConfig(mapTheme: string, isDarkSurface: boolean): VectorThemeConfig {
  if (mapTheme === 'high-contrast-review') {
    return {
      cadastreColor: '#fbbf24', // amber-400
      cadastreWidth: 2.0,
      cadastreOpacity: 1,
      basinOpacity: 0.2,
      highContrast: true,
      labelColor: '#ffffff',
      haloColor: '#0f172a',
      basemapSaturation: -1,
      basemapContrast: 0.3,
      basemapBrightness: 1,
      invertBasemap: false,
      selectionColor: '#f59e0b',
    };
  }

  if (mapTheme === 'dark-intelligence' || isDarkSurface) {
    return {
      cadastreColor: '#38bdf8', // sky-400
      cadastreWidth: 1.2,
      cadastreOpacity: 0.8,
      basinOpacity: 0.1,
      highContrast: true,
      labelColor: '#f8fafc', // high-contrast light label for dark tiles
      haloColor: '#0f172a', // dark slate halo for crisp legibility
      basemapSaturation: mapTheme === 'dark-intelligence' ? -1 : 0,
      basemapContrast: mapTheme === 'dark-intelligence' ? 0.1 : 0,
      basemapBrightness: mapTheme === 'dark-intelligence' ? 0.8 : 1,
      invertBasemap: mapTheme === 'dark-intelligence',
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
    haloColor: '#ffffff',
    basemapSaturation: 0,
    basemapContrast: 0,
    basemapBrightness: 1,
    invertBasemap: false,
    selectionColor: '#ef4444',
  };
}

/**
 * Pure helper computing the complete derived map theme contract.
 */
export function resolveMapThemeContract(params: {
  resolvedAppTheme: ResolvedAppTheme;
  explicitBaseMap: UnifiedBaseStyle | null;
  explicitMapTheme: string | null;
  defaultLightBaseMap?: UnifiedBaseStyle;
}): MapThemeDerivedContract {
  const {
    resolvedAppTheme,
    explicitBaseMap,
    explicitMapTheme,
    defaultLightBaseMap = 'hybrid',
  } = params;

  const derivedMapTheme: MapThemePreset =
    resolvedAppTheme === 'dark' ? 'dark-intelligence' : 'analyst-neutral';
  const derivedBaseMap: UnifiedBaseStyle =
    resolvedAppTheme === 'dark' ? 'dark' : defaultLightBaseMap;

  const mapTheme = explicitMapTheme ?? derivedMapTheme;
  const baseMap = explicitBaseMap ?? derivedBaseMap;

  const isDarkSurface =
    resolvedAppTheme === 'dark' ||
    mapTheme === 'dark-intelligence' ||
    baseMap === 'dark';

  const canvasBackground = isDarkSurface
    ? MAP_CANVAS_BACKGROUNDS.dark
    : MAP_CANVAS_BACKGROUNDS.light;

  const miniMapTileUrl = isDarkSurface
    ? MINIMAP_TILE_URLS.dark
    : MINIMAP_TILE_URLS.light;

  const vectorThemeConfig = resolveVectorThemeConfig(mapTheme, isDarkSurface);

  const overrides: MapThemeOverrideState = {
    hasExplicitBaseMap: explicitBaseMap !== null,
    hasExplicitMapTheme: explicitMapTheme !== null,
    explicitBaseMap,
    explicitMapTheme,
  };

  return {
    resolvedAppTheme,
    mapTheme,
    baseMap,
    isDarkSurface,
    canvasBackground,
    miniMapTileUrl,
    vectorThemeConfig,
    overrides,
  };
}

const DEFAULT_DERIVED = resolveMapThemeContract({
  resolvedAppTheme: 'light',
  explicitBaseMap: null,
  explicitMapTheme: null,
  defaultLightBaseMap: 'hybrid',
});

const DEFAULT_MAP_THEME_CONTEXT: MapThemeContextValue = {
  ...DEFAULT_DERIVED,
  setBaseMapOverride: () => undefined,
  setMapThemeOverride: () => undefined,
  resetOverrides: () => undefined,
};

const MapThemeContext = createContext<MapThemeContextValue>(DEFAULT_MAP_THEME_CONTEXT);

export function MapThemeProvider({
  children,
  defaultLightBaseMap = 'hybrid',
  initialBaseMap,
  hasInitialBaseMapOverride = false,
  initialMapTheme,
  hasInitialMapThemeOverride = false,
}: MapThemeProviderProps) {
  const { theme: appTheme } = useTheme();
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(readSystemPrefersDark);

  const [explicitBaseMap, setExplicitBaseMap] = useState<UnifiedBaseStyle | null>(() =>
    hasInitialBaseMapOverride && initialBaseMap ? initialBaseMap : null
  );
  const [explicitMapTheme, setExplicitMapTheme] = useState<string | null>(() =>
    hasInitialMapThemeOverride && initialMapTheme ? initialMapTheme : null
  );

  useEffect(() => {
    if (appTheme !== 'system') return;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;

    const mediaQuery = window.matchMedia(DARK_MEDIA_QUERY);
    setSystemPrefersDark(mediaQuery.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      setSystemPrefersDark(event.matches);
    };

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    }

    // Legacy Safari/jsdom fallback
    if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handleChange);
      return () => mediaQuery.removeListener(handleChange);
    }

    return undefined;
  }, [appTheme]);

  const resolvedAppTheme: ResolvedAppTheme =
    appTheme === 'dark'
      ? 'dark'
      : appTheme === 'light'
      ? 'light'
      : systemPrefersDark
      ? 'dark'
      : 'light';

  const setBaseMapOverride = useCallback((nextBaseMap: UnifiedBaseStyle) => {
    setExplicitBaseMap(nextBaseMap);
  }, []);

  const setMapThemeOverride = useCallback((nextMapTheme: string) => {
    setExplicitMapTheme(nextMapTheme);
  }, []);

  const resetOverrides = useCallback(() => {
    setExplicitBaseMap(null);
    setExplicitMapTheme(null);
  }, []);

  const value = useMemo<MapThemeContextValue>(() => {
    const contract = resolveMapThemeContract({
      resolvedAppTheme,
      explicitBaseMap,
      explicitMapTheme,
      defaultLightBaseMap,
    });
    return {
      ...contract,
      setBaseMapOverride,
      setMapThemeOverride,
      resetOverrides,
    };
  }, [
    resolvedAppTheme,
    explicitBaseMap,
    explicitMapTheme,
    defaultLightBaseMap,
    setBaseMapOverride,
    setMapThemeOverride,
    resetOverrides,
  ]);

  return <MapThemeContext.Provider value={value}>{children}</MapThemeContext.Provider>;
}

export function useMapTheme(): MapThemeContextValue {
  return useContext(MapThemeContext);
}
