/**
 * ============================================================
 * FILE: src/pages/app/map/MapCanvasZone.tsx
 * PURPOSE:
 *   Domain orchestrator zone for the MapLibre GL WebGL canvas, 2D/3D map
 *   rendering, vector/raster layer sources, and interactive feature picking on /app/map.
 *
 * RESPONSIBILITIES:
 *   - Host MapLibre GL Map component via react-map-gl/maplibre
 *   - Render fallback when WebGL hardware acceleration is unavailable
 *   - Mount UnifiedMapContainer with auto-resize listeners
 *   - Enforce zero double-padding (rely on physical Panel resizing for centering)
 *   - Render crosshairs, FeaturePopup, and MapCanvasStatusOverlay
 *   - Manage MapCanvasControls and MapLibre AttributionControl
 *   - Apply isolation: isolate to establish canvas stacking root
 *
 * ARCHITECTURE ROLE:
 *   One of 4 extracted zone orchestrators composing MapPage.tsx.
 *
 * KEY ELEMENTS:
 *   - MapCanvasZone (exported functional component)
 *   - MapCanvasZoneProps interface
 *
 * DEPENDENCIES:
 *   - react, react-map-gl/maplibre (Map, AttributionControl)
 *   - @/components/map/UnifiedMapContainer
 *   - @/components/map/MapCanvas (MapCanvasControls, MapCanvasStatusOverlay)
 *   - @/components/map/FeaturePopup
 *   - @/components/map/CoreMapViewer
 *   - @/utils/maplibreConfig (maplibregl, maplibreWorkerUrl, defaultTransformRequest)
 *
 * DATA FLOW:
 *   Input: Map state, layer styles, layer sources, viewport event handlers
 *   Output: Dispatches onMove, onMoveEnd, onMouseMove, onContextMenu
 *
 * CHANGE NOTES:
 *    - 2026-11-29 (unslop pass 8/9): loading copy de-shouted and ellipsis dropped (C1).
 *     WebGL-unavailable AlertTriangle is now static - an error state is never live
 *     (M11). Crosshair tooltip transitions the properties it changes
 *     ([opacity,transform,filter]) rather than transition-all (L17). NOTE: this
 *     zone still has zero importers and is not mounted - changes are audit-hygiene
 *     only.
 *   - 2026-10-04: Extracted from MapPage.tsx monolith per Phase 2 Decomposition.
 *   - 2026-10-04: Dropped dynamicCameraPadding to fix double-offsetting bug.
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-26: Normalized WebGL fallback and reticle tooltip to dark technical tokens (neutral-900/950) to prevent dark-mode white inversion.
 *
 * AI AGENT NOTES:
 *   - Never apply camera padding when the parent Panel already handles width resizing.
 *   - Keep canvas element inside isolation: isolate.
 * ============================================================
 */

import React, { Suspense, type RefObject } from "react";
import { Map, AttributionControl, type MapRef } from "react-map-gl/maplibre";
import { AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { UnifiedMapContainer } from "@/components/map/UnifiedMapContainer";
import { CoreMapViewer } from "@/components/map/CoreMapViewer";
import { FeaturePopup } from "@/components/map/FeaturePopup";
import { SuburbLayer } from "@/components/map/SuburbLayer";
import {
  MapCanvasControls,
  MapCanvasStatusOverlay,
} from "@/components/map/MapCanvas";
import { maplibregl, maplibreWorkerUrl, defaultTransformRequest } from "@/utils/maplibreConfig";

export interface MapCanvasZoneProps {
  mapRef: RefObject<MapRef | null>;
  is3DMap: boolean;
  baseMap: string;
  webglAvailable: boolean;
  canMountMap: boolean;
  isMapMoving: boolean;
  viewState: {
    latitude: number;
    longitude: number;
    zoom: number;
    pitch?: number;
    bearing?: number;
  };
  setViewState: (vs: any) => void;
  initialViewState: {
    longitude: number;
    latitude: number;
    zoom: number;
    pitch?: number;
    bearing?: number;
  };
  onMove: (evt: any) => void;
  onMoveEnd: (evt: any) => void;
  handleMapMouseMove: (evt: any) => void;
  setHoveredParcel: (p: any) => void;
  setIsMapLoading: (loading: boolean) => void;
  setIsMapReady: (ready: boolean) => void;
  terrainSpecification?: any;
  setContextMenu: (menu: any) => void;
  mapStyle: any;
  memoizedInteractiveLayerIds: string[];
  mousePos: { x: number; y: number } | null;
  setMousePos: (pos: { x: number; y: number } | null) => void;
  showCrosshair: boolean;
  popupInfo: any;
  setPopupInfo: (info: any) => void;
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  setBookmarkDialogOpen: (open: boolean) => void;
  setOsintPending: (pending: any) => void;
  setIsMeasuringMode: (measuring: boolean) => void;
  handleFindSimilar: (erf: any) => void;
  showGeoprocessing: boolean;
  activeLayers: string[];
  selectedErf: any;
  showSpatialBuilder: boolean;
  children?: React.ReactNode; // All MapLibre Source and Layer children
}

export const MapCanvasZone: React.FC<MapCanvasZoneProps> = ({
  mapRef,
  is3DMap,
  baseMap,
  webglAvailable,
  canMountMap,
  isMapMoving,
  viewState,
  setViewState,
  initialViewState,
  onMove,
  onMoveEnd,
  handleMapMouseMove,
  setHoveredParcel,
  setIsMapLoading,
  setIsMapReady,
  terrainSpecification,
  setContextMenu,
  mapStyle,
  memoizedInteractiveLayerIds,
  mousePos,
  setMousePos,
  showCrosshair,
  popupInfo,
  setPopupInfo,
  drawerOpen,
  setDrawerOpen,
  setBookmarkDialogOpen,
  setOsintPending,
  setIsMeasuringMode,
  handleFindSimilar,
  showGeoprocessing,
  activeLayers,
  selectedErf,
  showSpatialBuilder,
  children,
}) => {
  return (
    <div
      data-zone="map-canvas"
      className="absolute inset-0 w-full h-full isolate z-[var(--z-canvas,0)]"
    >
      {/* 3D Map Alternative View */}
      {is3DMap ? (
        <div className="absolute inset-0 z-10 w-full h-full">
          <CoreMapViewer
            mapState={{
              center: { lat: viewState.latitude, lng: viewState.longitude },
              zoom: viewState.zoom,
              pitch: viewState.pitch,
              bearing: viewState.bearing,
              mapType: baseMap,
              is3D: true,
            }}
            onMapStateChange={(newState) => {
              setViewState({
                ...viewState,
                longitude: newState.center.lng,
                latitude: newState.center.lat,
                zoom: newState.zoom,
                pitch: newState.pitch,
                bearing: newState.bearing,
              });
            }}
          />
        </div>
      ) : (
        <div className="w-full h-full relative">
          {!webglAvailable ? (
            <div className="absolute inset-0 flex items-center justify-center bg-surface-50 dark:bg-surface-900 p-6 z-10 text-surface-900 dark:text-surface-50">
              <div className="text-center max-w-md bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-700 p-8 rounded-2xl shadow-2xl">
                <div className="h-12 w-12 bg-amber-500/10 border border-amber-500/20 text-amber-500 rounded-full flex items-center justify-center mx-auto mb-4">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-bold text-surface-900 dark:text-surface-50 mb-2">
                  WebGL Graphics Acceleration Required
                </h3>
                <p className="text-[11px] text-surface-600 dark:text-surface-300 mb-6 leading-relaxed">
                  CapeWise GIS maps require WebGL. Your current browser or
                  sandbox does not have hardware acceleration enabled.
                </p>
              </div>
            </div>
          ) : (
            <UnifiedMapContainer
              className={cn(
                "w-full h-full relative",
                isMapMoving && "map-is-moving",
              )}
              id="unified-map-wrapper"
              onResize={() => {
                mapRef.current?.resize();
              }}
            >
              {!canMountMap ? (
                <div className="w-full h-full relative bg-surface-100 dark:bg-surface-800 flex items-center justify-center">
                  <div className="flex flex-col items-center gap-3">
                    <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary-500 border-t-transparent" />
                    <span className="text-xs font-mono text-surface-500">
                      Initializing GIS map canvas
                    </span>
                  </div>
                </div>
              ) : (
                <Map
                  ref={mapRef}
                  id="map-canvas"
                  mapLib={maplibregl}
                  workerUrl={maplibreWorkerUrl}
                  transformRequest={defaultTransformRequest}
                  attributionControl={false}
                  /* Zero double-padding: let physical Panel shrinkage center the map */
                  padding={undefined}
                  {...({ preserveDrawingBuffer: true } as any)}
                  initialViewState={initialViewState}
                  onMove={onMove}
                  onMoveEnd={onMoveEnd}
                  onMouseMove={handleMapMouseMove}
                  onMouseLeave={() => setHoveredParcel(null)}
                  onLoad={() => {
                    setIsMapLoading(false);
                    setIsMapReady(true);
                  }}
                  terrain={terrainSpecification}
                  onContextMenu={(evt) => {
                    evt.preventDefault();
                    const { lng, lat } = evt.lngLat;
                    setContextMenu({
                      x: evt.point.x,
                      y: evt.point.y,
                      lng,
                      lat,
                    });
                  }}
                  onIdle={() => setIsMapLoading(false)}
                  mapStyle={mapStyle}
                  interactiveLayerIds={memoizedInteractiveLayerIds}
                  onMouseOut={() => {
                    if (mousePos) setMousePos(null);
                  }}
                >
                  {/* Vector, Raster, GeoJSON, and Drawing Layers */}
                  {children}

                  {/* Suburb boundaries — default-on layer for geographic scope selection (Part 3) */}
                  {activeLayers.includes('suburb_boundaries') && (
                    <SuburbLayer visible={true} />
                  )}

                  {/* Feature Popup */}
                  {popupInfo && !drawerOpen && (
                    <Suspense fallback={null}>
                      <FeaturePopup
                        popupInfo={popupInfo}
                        onClose={() => setPopupInfo(null)}
                        onBookmark={() => setBookmarkDialogOpen(true)}
                        onVerify={() => {
                          setOsintPending({
                            layerId: popupInfo.layerId,
                            feature: popupInfo.feature,
                          });
                          setPopupInfo(null);
                        }}
                        onOpenDrawer={() => {
                          setDrawerOpen(true);
                        }}
                        onStartMeasure={() => {
                          setIsMeasuringMode(true);
                        }}
                        onFindSimilar={handleFindSimilar}
                      />
                    </Suspense>
                  )}

                  <MapCanvasControls
                    showNavigation={false}
                    showFullscreen={false}
                    showScale={!showGeoprocessing}
                  />
                  <AttributionControl
                    position="bottom-right"
                    compact={false}
                    style={{ marginRight: "8px", marginBottom: "8px" }}
                  />
                </Map>
              )}
              <MapCanvasStatusOverlay
                activeLayers={activeLayers}
                hasSelection={Boolean(selectedErf) || showSpatialBuilder}
              />

              {/* Crosshair Overlay */}
              {showCrosshair && (
                <div
                  id="map-crosshair"
                  className="absolute inset-0 pointer-events-none flex items-center justify-center z-20"
                >
                  <div className="relative flex items-center justify-center">
                    <div className="absolute w-8 h-0.5 bg-rose-500 shadow-[0_1px_3px_rgba(0,0,0,0.4)] rounded-full" />
                    <div className="absolute h-8 w-0.5 bg-rose-500 shadow-[0_1px_3px_rgba(0,0,0,0.4)] rounded-full" />
                    <div className="absolute w-3.5 h-3.5 rounded-full border-2 border-rose-500 bg-surface-50/50 dark:bg-surface-900/50 shadow-[0_1px_3px_rgba(0,0,0,0.4)]" />

                    <div
                      className={cn(
                        "absolute top-6 whitespace-nowrap bg-surface-50/95 dark:bg-surface-900/95 border border-surface-200/80 dark:border-surface-700/80 text-surface-900 dark:text-surface-50 text-[10px] font-mono py-1 px-2.5 rounded-lg shadow-2xl flex flex-col items-center gap-0.5 backdrop-blur-md transition-[opacity,transform,filter] duration-300 ease-in-out origin-top",
                        isMapMoving
                          ? "opacity-20 scale-95 blur-[0.5px]"
                          : "opacity-100 scale-100",
                      )}
                    >
                      <div className="flex items-center gap-1">
                        <span className="text-rose-600 dark:text-rose-400 font-semibold uppercase tracking-wider text-[11px]">
                          Lat:
                        </span>
                        <span className="font-bold text-surface-900 dark:text-surface-50 tracking-tight">
                          {viewState.latitude.toFixed(6)}°
                        </span>
                      </div>
                      <div className="flex items-center gap-1 border-t border-surface-200/80 dark:border-surface-700/80 pt-0.5 mt-0.5 w-full justify-center">
                        <span className="text-rose-600 dark:text-rose-400 font-semibold uppercase tracking-wider text-[11px]">
                          Lng:
                        </span>
                        <span className="font-bold text-surface-900 dark:text-surface-50 tracking-tight">
                          {viewState.longitude.toFixed(6)}°
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </UnifiedMapContainer>
          )}
        </div>
      )}
    </div>
  );
};
