/**
 * ============================================================
 * FILE: src/pages/app/map/useMapRuntime.ts
 * PURPOSE:
 *   Owns the map runtime + lifecycle state cluster extracted from
 *   MapPage.tsx (Slice 1, Stage 1). Behaviour-preserving move — values,
 *   setters and initial values are identical to the inline declarations
 *   this replaces, so every consumer sees the same contract.
 *
 * RESPONSIBILITIES:
 *   - Hold showCrosshair, isMapMoving, mapsAuthError, canMountMap, the
 *     mapViewportBundle/error/retry trio, isMapLoading, isMapReady,
 *     is3DMap and activeHeatmapMode, each with its setter
 *   - Own the MapViewportBundle type (moved verbatim from MapPage.tsx —
 *     one definition, imported back by the host)
 *   - Keep all loaders, effects and bundle consumers in MapPage (the host):
 *     this hook returns state + setters only, matching the pattern proven
 *     by useMapChromeState, useParcelSelection, useRadiusAnalysis and
 *     useDrawingAuthoring
 *
 * ARCHITECTURE ROLE:
 *   React hook consumed by MapPage (src/pages/app/MapPage.tsx). No inputs;
 *   returns exactly the eleven state slots MapPage declared inline.
 *
 * KEY ELEMENTS:
 *   - MapViewportBundle (type, moved from MapPage)
 *   - useMapRuntime()
 *
 * DEPENDENCIES:
 *   - react (useState)
 *   - type HeatmapMode from @/types/spatial
 *
 * DATA FLOW:
 *   Input: none.
 *   Output: the eleven state slots + setters, plus the MapViewportBundle
 *   type for the host's async viewport-module loader.
 *
 * CHANGE NOTES:
 *   - 2026-11-30: Extracted from MapPage.tsx (Slice 1, Stage 1 commit 3).
 *     Defaults preserved: crosshair hidden, map idle, no auth error,
 *     canvas unmounted, no viewport bundle, no load error, retry count 0,
 *     map not loading/ready, 2D mode, heatmap 'none'.
 *
 * AI AGENT NOTES:
 *   - mapsAuthError reads `window.googleMapsAuthFailed` in its initialiser
 *     (browser-only, preserved verbatim) — tests must render inside jsdom,
 *     never via SSR, or the initialiser throws.
 *   - The MapViewportBundle type must stay the single definition; the host
 *     imports it from here. Never re-declare it locally in MapPage again.
 * ============================================================
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- component-type members and the auth flag read are preserved verbatim from MapPage */
import { useState } from 'react';
import type { HeatmapMode } from '@/types/spatial';

export type MapViewportBundle = {
  Viewport: React.ComponentType<any>;
  Source: React.ComponentType<any>;
  Layer: React.ComponentType<any>;
  Marker: React.ComponentType<any>;
};

export function useMapRuntime() {
  const [showCrosshair, setShowCrosshair] = useState(false);
  const [isMapMoving, setIsMapMoving] = useState(false);
  const [mapsAuthError, setMapsAuthError] = useState(() =>
    Boolean((window as any).googleMapsAuthFailed)
  );
  // Defer MapLibre WebGL canvas mount until first idle frame to protect FCP and initial layout paint
  const [canMountMap, setCanMountMap] = useState(false);
  const [mapViewportBundle, setMapViewportBundle] = useState<MapViewportBundle | null>(null);
  const [mapViewportLoadError, setMapViewportLoadError] = useState(false);
  const [mapViewportRetryCount, setMapViewportRetryCount] = useState(0);
  const [isMapLoading, setIsMapLoading] = useState(false);
  const [isMapReady, setIsMapReady] = useState(false);
  const [is3DMap, setIs3DMap] = useState(false);
  const [activeHeatmapMode, setActiveHeatmapMode] = useState<HeatmapMode>('none');

  return {
    showCrosshair,
    setShowCrosshair,
    isMapMoving,
    setIsMapMoving,
    mapsAuthError,
    setMapsAuthError,
    canMountMap,
    setCanMountMap,
    mapViewportBundle,
    setMapViewportBundle,
    mapViewportLoadError,
    setMapViewportLoadError,
    mapViewportRetryCount,
    setMapViewportRetryCount,
    isMapLoading,
    setIsMapLoading,
    isMapReady,
    setIsMapReady,
    is3DMap,
    setIs3DMap,
    activeHeatmapMode,
    setActiveHeatmapMode,
  };
}
