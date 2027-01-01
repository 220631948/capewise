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
 *   - 2027-01-01: Removed hardcoded compact={false} on AttributionControl so
 *     MapLibre dynamically collapses attribution below 640px without covering ScaleControl.
 *   - 2026-12-30: Wrapped canvas in shared MapResilienceShell (surface="app-map",
 *     fallbackMode="none"), exposed resilienceRef handle, and removed dual remountKey.
 *   - 2026-10-30: MapLibre/CSS stay inside the dynamic chunk; named React
 *     wrappers are used instead of raw MapLibre constructors.
 * AI AGENT NOTES:
 *   - Do not statically import this module from MapPage or its eager helpers.
 *   - Keep the bridge attached through map load; do not flush intents on ref attach.
 * ============================================================
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useCallback, useEffect, useRef } from "react";
import Map, { AttributionControl } from "react-map-gl/maplibre";
import "maplibre-gl/dist/maplibre-gl.css";
import { maplibregl, maplibreWorkerUrl, defaultTransformRequest } from "@/utils/maplibreConfig";
import type { MapResilienceSnapshot } from "@/hooks/useMapResilience";
import { MapResilienceShell, type MapResilienceHandle } from "./MapResilienceShell";
import { cn } from "@/lib/utils";
import type { MapRefBridge } from "./mapRefBridge";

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
  resilienceRef?: React.Ref<MapResilienceHandle>;
  mapStyle?: unknown;
  interactiveLayerIds?: string[];
  terrain?: unknown;
  style?: React.CSSProperties;
  children?: React.ReactNode;
};

const DEFAULT_MAP_STYLE: React.CSSProperties = { width: "100%", height: "100%" };

type MapViewportCanvasProps = Omit<
  MapViewportModuleProps,
  "className" | "onResilienceChange" | "resilienceRef"
> & {
  attachCanvas: (nextCanvas: EventTarget | null) => void;
  remountKey: number;
};

function MapViewportCanvas({
  bridge,
  attachCanvas,
  remountKey,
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
  mapStyle,
  interactiveLayerIds,
  terrain,
  style,
  children,
}: MapViewportCanvasProps) {
  const cleanupAttributionObserverRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupAttributionObserverRef.current?.();
      cleanupAttributionObserverRef.current = null;
    };
  }, []);

  const attachCompactAttributionAutoCollapse = useCallback(
    (mapInstance: {
      getContainer?: () => HTMLElement;
      on?: (event: string, listener: () => void) => void;
      off?: (event: string, listener: () => void) => void;
    } | null) => {
      cleanupAttributionObserverRef.current?.();
      cleanupAttributionObserverRef.current = null;

      if (!attributionControl || !mapInstance) return;
      const container = mapInstance.getContainer?.();
      if (!container) return;

      let userInteracted = false;
      const collapseIfCompact = () => {
        if (userInteracted) return;
        container
          .querySelectorAll(".maplibregl-ctrl-attrib.maplibregl-compact.maplibregl-compact-show")
          .forEach((el) => {
            el.classList.remove("maplibregl-compact-show");
          });
      };
      const scheduleCollapse = () => {
        if (userInteracted) return;
        queueMicrotask(collapseIfCompact);
      };
      const handleContainerClick = (event: MouseEvent) => {
        const target = event.target as HTMLElement | null;
        if (target?.closest(".maplibregl-ctrl-attrib-button")) {
          userInteracted = true;
        }
      };

      container.addEventListener("click", handleContainerClick, true);
      mapInstance.on?.("styledata", scheduleCollapse);
      mapInstance.on?.("sourcedata", scheduleCollapse);
      mapInstance.on?.("resize", scheduleCollapse);
      scheduleCollapse();

      cleanupAttributionObserverRef.current = () => {
        container.removeEventListener("click", handleContainerClick, true);
        mapInstance.off?.("styledata", scheduleCollapse);
        mapInstance.off?.("sourcedata", scheduleCollapse);
        mapInstance.off?.("resize", scheduleCollapse);
      };
    },
    [attributionControl]
  );

  const handleMapRef = useCallback((mapRef: unknown | null) => {
    bridge.attach(mapRef);
    const mapInstance =
      (mapRef as { getMap?: () => any } | null)?.getMap?.() ??
      (mapRef as any) ??
      null;
    const canvas = mapInstance?.getCanvas?.() ?? null;
    attachCanvas(canvas);
    attachCompactAttributionAutoCollapse(mapInstance);
  }, [attachCanvas, attachCompactAttributionAutoCollapse, bridge]);

  const handleLoad = useCallback((event: any) => {
    const mapInstance =
      event?.target ??
      (bridge.getMap() as {
        getCanvas?: () => HTMLCanvasElement;
        getContainer?: () => HTMLElement;
      } | null);
    const canvas = mapInstance?.getCanvas?.() ?? null;
    if (canvas) {
      attachCanvas(canvas);
    }
    const container = mapInstance?.getContainer?.() ?? null;
    if (container) {
      queueMicrotask(() => {
        container
          .querySelectorAll(".maplibregl-ctrl-attrib.maplibregl-compact.maplibregl-compact-show")
          .forEach((el: Element) => {
            el.classList.remove("maplibregl-compact-show");
          });
      });
    }
    bridge.markReady();
    onLoad?.(event);
  }, [attachCanvas, bridge, onLoad]);

  return (
    <Map
      key={remountKey}
      ref={handleMapRef}
      id={id}
      mapLib={maplibregl}
      workerUrl={maplibreWorkerUrl}
      transformRequest={defaultTransformRequest}
      attributionControl={false}
      padding={padding as never}
      {...(preserveDrawingBuffer ? { preserveDrawingBuffer: true } : {})}
      initialViewState={initialViewState as never}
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
          style={{ marginRight: "8px", marginBottom: "8px" }}
        />
      )}
    </Map>
  );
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
  resilienceRef,
  mapStyle,
  interactiveLayerIds,
  terrain,
  style,
  children,
}: MapViewportModuleProps) {
  return (
    <MapResilienceShell
      ref={resilienceRef}
      surface="app-map"
      fallbackMode="none"
      onStateChange={onResilienceChange}
      className={cn("w-full h-full relative", className)}
    >
      {({ attachCanvas, remountKey }) => (
        <MapViewportCanvas
          bridge={bridge}
          attachCanvas={attachCanvas}
          remountKey={remountKey}
          id={id}
          attributionControl={attributionControl}
          padding={padding}
          preserveDrawingBuffer={preserveDrawingBuffer}
          initialViewState={initialViewState}
          onMove={onMove}
          onMoveEnd={onMoveEnd}
          onMouseMove={onMouseMove}
          onMouseLeave={onMouseLeave}
          onMouseOut={onMouseOut}
          onClick={onClick}
          onContextMenu={onContextMenu}
          onLoad={onLoad}
          onIdle={onIdle}
          onError={onError}
          mapStyle={mapStyle}
          interactiveLayerIds={interactiveLayerIds}
          terrain={terrain}
          style={style}
        >
          {children}
        </MapViewportCanvas>
      )}
    </MapResilienceShell>
  );
});

MapViewportModule.displayName = "MapViewportModule";

export type { MapViewportModuleProps };
export default MapViewportModule;
