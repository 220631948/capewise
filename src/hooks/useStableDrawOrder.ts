/**
 * ============================================================
 * FILE: src/hooks/useStableDrawOrder.ts
 * PURPOSE:
 *   Enforces stable draw-layer ordering (mapbox-gl-draw layers stay on top)
 *   after basemap switches and style changes. Extracted from MapCanvas.tsx
 *   so it does NOT statically import react-map-gl/maplibre, keeping
 *   vendor-gis out of the MapPage entry chunk for the /app/map perf recovery.
 * RESPONSIBILITIES:
 *   - Listen to map 'styledata' and 'idle' events
 *   - Debounce (320ms) enforcement that moveLayer()s gl-draw-* / guide layers
 *     to the end of the style layer stack
 *   - Gate behind isStyleLoaded() to avoid operating on an unready style
 *   - Cleanup listeners and timeouts on unmount
 * ARCHITECTURE ROLE:
 *   MapPage calls this hook with its mapRef proxy; it keeps draw layers
 *   visually on top of other vector layers without importing maplibre-gl.
 * KEY ELEMENTS:
 *   - useStableDrawOrder(mapRef, deps, isBasemapSwitching)
 * DEPENDENCIES:
 *   - React (useRef, useEffect) only — no maplibre-gl import
 * DATA FLOW:
 *   Input: mapRef (object with .current?.getMap?.()), deps array, isBasemapSwitching flag
 *   Output: side effects on map layer ordering; cleanup on unmount
 * CHANGE NOTES:
 *   - 2026-10-30: Extracted from src/components/map/MapCanvas.tsx (which statically
 *     imports react-map-gl/maplibre controls at line 82) to avoid pulling vendor-gis
 *     into MapPage's entry chunk.
 *   - Waits for the attached map instance instead of treating the bridge as the map.
 * AI AGENT NOTES:
 *   - Do NOT import maplibre-gl or react-map-gl/maplibre in this file.
 *   - mapRef is expected to have .current?.getMap?.() returning a maplibre Map instance.
 * ============================================================
 */
import { useEffect, useRef } from 'react';

export function useStableDrawOrder(
  mapRef: React.RefObject<any>,
  deps: unknown[],
  isBasemapSwitching = false
) {
  const timerRef = useRef<number | null>(null);
  const depsKey = deps.map((d) => String(d)).join('|');

  useEffect(() => {
    const current = mapRef.current;
    const map = current?.getMap ? current.getMap() : current;
    if (!map || isBasemapSwitching) return;

    let enforcing = false; // re-entrancy guard: moveLayer fires styledata

    const enforce = () => {
      try {
        if (enforcing) return;
        if (typeof map.isStyleLoaded === 'function' && !map.isStyleLoaded()) return;
        const style = map.getStyle?.();
        if (!style?.layers) return;
        const drawLayers = style.layers.filter(
          (l: any) => l.id.startsWith('gl-draw-') || l.id === 'guide'
        );
        if (drawLayers.length === 0) return;
        const lastIds = style.layers.slice(-drawLayers.length).map((l: any) => l.id);
        const drawIds = drawLayers.map((l: any) => l.id);
        const alreadyOnTop = drawIds.every((id: string) => lastIds.includes(id));
        if (alreadyOnTop) return;
        enforcing = true;
        drawLayers.forEach((layer: any) => {
          if (map.getLayer?.(layer.id)) map.moveLayer(layer.id);
        });
        enforcing = false;
      } catch {
        // map may be torn down mid-transition
        enforcing = false;
      }
    };

    const debounced = () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(enforce, 320) as unknown as number;
    };

    map.on?.('styledata', debounced);
    const tid = window.setTimeout(enforce, 600) as unknown as number;

    return () => {
      window.clearTimeout(tid);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      map.off?.('styledata', debounced);
    };
  }, [mapRef, depsKey, isBasemapSwitching]);
}
