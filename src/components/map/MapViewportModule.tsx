/**
 * ============================================================
 * FILE: src/components/map/MapViewportModule.tsx
 * PURPOSE:
 *   Owns the asynchronously loaded react-map-gl/MapLibre canvas and its CSS.
 *   Keeping these imports in this module lets MapPage render an immediate
 *   lightweight fallback while Vite fetches the map chunk and stylesheet.
 * RESPONSIBILITIES:
 *   - Mount the React Map, sources/layers supplied by MapPage, and attribution
 *   - Configure MapLibre and its worker URL from the shared runtime config
 *   - Attach the real MapRef to the eager, lightweight camera-intent bridge
 *   - Mark the bridge ready only after MapLibre fires onLoad
 * ARCHITECTURE ROLE:
 *   Async map boundary below MapPage; imported only after deferred map mount.
 * KEY ELEMENTS:
 *   - MapViewportModule
 *   - MapViewportModuleProps
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (React components)
 *   - maplibre-gl/dist/maplibre-gl.css (async CSS chunk)
 *   - @/utils/maplibreConfig and ./mapRefBridge
 * DATA FLOW:
 *   Input: map options, child layers, callbacks, and MapRefBridge.
 *   Output: mounted MapLibre canvas; onLoad releases queued camera intents.
 * CHANGE NOTES:
 *   - 2026-10-30: MapLibre/CSS stay inside the dynamic chunk; named React
 *     wrappers are used instead of raw MapLibre constructors.
 * AI AGENT NOTES:
 *   - Do not statically import this module from MapPage or its eager helpers.
 *   - Keep the bridge attached through map load; do not flush intents on ref attach.
 * ============================================================
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useCallback, useEffect, useRef, useState } from "react";
import Map, { AttributionControl } from "react-map-gl/maplibre";
import "maplibre-gl/dist/maplibre-gl.css";
import { maplibregl, maplibreWorkerUrl, defaultTransformRequest } from "@/utils/maplibreConfig";
import { useMapResilience, type MapResilienceSnapshot } from "@/hooks/useMapResilience";
import { cn } from "@/lib/utils";
import type { MapRefBridge } from "./mapRefBridge";
import {
  attachWebGLContextRecovery,
  DEFAULT_WEBGL_RECOVERY_TIMEOUT_MS,
  type RecoverableMapInstance,
  type WebGLRecoveryStatus,
} from "./webglContextRecovery";
import { WebGLRecoveryOverlay } from "./WebGLRecoveryOverlay";

type MapViewportModuleProps = {
  bridge: MapRefBridge;
  className?: string;
  id?: string;
  attributionControl?: boolean;
  padding?: unknown;
  preserveDrawingBuffer?: boolean;
  initialViewState?: unknown;
  onMove?: (event: any) => void;
  onMoveEnd?: (event: any) => void;
  onMouseMove?: (event: any) => void;
  onMouseLeave?: (event: any) => void;
  onMouseOut?: (event: any) => void;
  onClick?: (event: any) => void;
  onContextMenu?: (event: any) => void;
  onLoad?: (event: any) => void;
  onIdle?: (event: any) => void;
  onError?: (event: any) => void;
  onResilienceChange?: (snapshot: MapResilienceSnapshot) => void;
  remountKey?: number;  mapStyle?: unknown;
  interactiveLayerIds?: string[];
  terrain?: unknown;
  style?: React.CSSProperties;
  children?: React.ReactNode;
};

const DEFAULT_MAP_STYLE: React.CSSProperties = { width: "100%", height: "100%" };

function extractCanvasAndMap(mapRef: unknown): {
  canvas: HTMLCanvasElement | null;
  map: (RecoverableMapInstance & {
    getCenter?: () => { lng: number; lat: number };
    getZoom?: () => number;
    getPitch?: () => number;
    getBearing?: () => number;
    getCanvas?: () => HTMLCanvasElement | null;
  }) | null;
} {
  if (!mapRef || typeof mapRef !== "object") {
    return { canvas: null, map: null };
  }
  const refObj = mapRef as {
    getMap?: () => unknown;
    getCanvas?: () => HTMLCanvasElement | null;
  };
  const rawMap = typeof refObj.getMap === "function" ? refObj.getMap() : mapRef;
  if (!rawMap || typeof rawMap !== "object") {
    return { canvas: null, map: null };
  }
  const map = rawMap as RecoverableMapInstance & {
    getCenter?: () => { lng: number; lat: number };
    getZoom?: () => number;
    getPitch?: () => number;
    getBearing?: () => number;
    getCanvas?: () => HTMLCanvasElement | null;
  };
  const canvas =
    typeof map.getCanvas === "function"
      ? map.getCanvas()
      : typeof refObj.getCanvas === "function"
        ? refObj.getCanvas()
        : null;
  return { canvas, map };
}

const MapViewportModule = React.memo(function MapViewportModule({
  bridge,
  className,
  id,
  attributionControl = false,
  padding,
  preserveDrawingBuffer = true,
  initialViewState,
  onMove,
  onMoveEnd,
  onMouseMove,
  onMouseLeave,
  onMouseOut,
  onClick,
  onContextMenu,
  onLoad,
  onIdle,
  onError,
  onResilienceChange,
  remountKey: externalRemountKey = 0,  mapStyle,
  interactiveLayerIds,
  terrain,
  style,
  children,
}: MapViewportModuleProps) {
  const { attachCanvas, remountKey } = useMapResilience({
    surface: "app-map",
    onStateChange: onResilienceChange,
  });

  const handleMapRef = useCallback((mapRef: unknown | null) => {
    bridge.attach(mapRef);
    const canvas =
      (mapRef as { getMap?: () => { getCanvas?: () => HTMLCanvasElement } } | null)?.getMap?.()?.getCanvas?.() ??
      (mapRef as { getCanvas?: () => HTMLCanvasElement } | null)?.getCanvas?.() ??
      null;
    attachCanvas(canvas);
  }, [attachCanvas, bridge]);

  const handleLoad = useCallback((event: any) => {
    const canvas =
      event?.target?.getCanvas?.() ??
      (bridge.getMap() as { getCanvas?: () => HTMLCanvasElement } | null)?.getCanvas?.() ??
      null;
    if (canvas) {
      attachCanvas(canvas);
    }
    bridge.markReady();
    onLoad?.(event);
  }, [attachCanvas, bridge, onLoad]);
  return (
    <div className={cn("w-full h-full relative", className)}>
      <Map
          key={`${externalRemountKey}-${remountKey}`}          ref={handleMapRef}
          id={id}
          mapLib={maplibregl}
          workerUrl={maplibreWorkerUrl}
          transformRequest={defaultTransformRequest}
          attributionControl={false}
          padding={padding as never}
          {...(preserveDrawingBuffer ? { preserveDrawingBuffer: true } : {})}
          initialViewState={(remountViewState ?? initialViewState) as never}
          onMove={onMove}
          onMoveEnd={onMoveEnd}
          onMouseMove={onMouseMove}
          onMouseLeave={onMouseLeave}
          onMouseOut={onMouseOut}
          onClick={onClick}
          onContextMenu={onContextMenu}
          onLoad={handleLoad}
          onIdle={onIdle}
          onError={onError}
          mapStyle={mapStyle as never}
          interactiveLayerIds={interactiveLayerIds}
          terrain={terrain as never}
          style={style ?? DEFAULT_MAP_STYLE}
        >
          {children}
          {attributionControl && (
            <AttributionControl
              position="bottom-right"
              compact={false}
              style={{ marginRight: "8px", marginBottom: "8px" }}
            />
          )}
      </Map>
      <WebGLRecoveryOverlay status={webglStatus} onRemount={handleManualRemount} />
    </div>
  );
});

MapViewportModule.displayName = "MapViewportModule";

export type { MapViewportModuleProps };
export default MapViewportModule;
