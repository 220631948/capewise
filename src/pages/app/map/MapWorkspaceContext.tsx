/**
 * ============================================================
 * FILE: src/pages/app/map/MapWorkspaceContext.tsx
 * PURPOSE:
 *   Domain context provider and hook for the CapeWise Map Workspace.
 *   Provides unified reactive access to GIS map canvas state, tool modes,
 *   active layer configurations, selection state, and panel visibility
 *   across the 4 zone orchestrators and drawer components without prop-drilling.
 *
 * RESPONSIBILITIES:
 *   - Manage and expose viewport & camera state (EPSG:4326 coords, zoom, pitch, bearing)
 *   - Manage active tool states (Draw, Buffer, Measure, Geoprocessing)
 *   - Manage vector/raster layer sets, basemap styles, and opacities
 *   - Manage selected parcel(s), spatial selection sets, and hover telemetry
 *   - Manage workspace layout panels (left discovery rail, right detail drawer, modals)
 *
 * ARCHITECTURE ROLE:
 *   State management root for /app/map composing MapCanvasZone, MapToolsZone,
 *   MapStatusZone, MapSearchZone, and MapWorkspacePanels.
 *
 * KEY ELEMENTS:
 *   - MapWorkspaceContext
 *   - MapWorkspaceProvider
 *   - useMapWorkspace (consumer hook with fail-safe error message)
 *
 * DEPENDENCIES:
 *   - React (createContext, useContext, useState, useRef, useMemo, useCallback)
 *   - ErfRecord from '@/hooks/useErfSearch'
 *
 * CHANGE NOTES:
 *   - 2026-11-07: Added dynamic rightOffset telemetry for HUD collision avoidance and drawer offset.
 *   - 2026-11-07: Authored as part of MapPage Phase 2 Full Zone Deconstruction
 *     (DEC-ARCH-01 and DEC-STATE-02).
 * ============================================================
 */

import React, { createContext, useContext, useState, useRef, useMemo, useCallback, type ReactNode } from "react";
import type { ErfRecord } from "@/hooks/useErfSearch";

export interface MapViewState {
  latitude: number;
  longitude: number;
  zoom: number;
  pitch?: number;
  bearing?: number;
}

export interface MapWorkspaceAccordionState {
  layers: boolean;
  algoliaSearch: boolean;
  filters: boolean;
  crime: boolean;
  system: boolean;
  drawing: boolean;
  controls: boolean;
  municipality?: boolean;
}

export interface MapWorkspaceContextValue {
  // Viewport & Canvas
  viewState: MapViewState;
  setViewState: React.Dispatch<React.SetStateAction<MapViewState>>;
  initialViewState: MapViewState;
  mapRef: React.RefObject<any>;
  isMapReady: boolean;
  setIsMapReady: (ready: boolean) => void;
  isMapLoading: boolean;
  setIsMapLoading: (loading: boolean) => void;
  isMapMoving: boolean;
  setIsMapMoving: (moving: boolean) => void;
  webglAvailable: boolean;
  setWebglAvailable: (avail: boolean) => void;
  canMountMap: boolean;
  setCanMountMap: (can: boolean) => void;
  viewportBBox: [number, number, number, number] | null;
  setViewportBBox: (bbox: [number, number, number, number] | null) => void;

  // Basemap & Styles
  baseMap: string;
  setBaseMap: (bm: string) => void;
  is3DMap: boolean;
  setIs3DMap: (is3D: boolean) => void;
  mapTheme: string;
  setMapTheme: (theme: string) => void;
  showHillshade: boolean;
  setShowHillshade: (show: boolean) => void;
  showProjectPulse: boolean;
  setShowProjectPulse: (show: boolean) => void;

  // Layer State
  activeLayers: string[];
  setActiveLayers: React.Dispatch<React.SetStateAction<string[]>>;
  selectedLayerId: string | null;
  setSelectedLayerId: (id: string | null) => void;
  layerOpacities: Record<string, number>;
  setLayerOpacities: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  onToggleLayer: (layerId: string) => void;
  onOpacityChange: (layerId: string, opacity: number) => void;

  // Selection & Parcel Inspection
  selectedErf: ErfRecord | null;
  setSelectedErf: (erf: ErfRecord | null) => void;
  selectedParcelsList: ErfRecord[];
  setSelectedParcelsList: (parcels: ErfRecord[]) => void;
  hoveredParcel: any;
  setHoveredParcel: (p: any) => void;
  popupInfo: any;
  setPopupInfo: (info: any) => void;

  // Tools & Spatial Modes
  drawMode: string;
  setDrawMode: (mode: any) => void;
  activeTool: string;
  setActiveTool: (tool: string) => void;
  isMeasuringMode: boolean;
  setIsMeasuringMode: (m: boolean) => void;
  showBuffer: boolean;
  setShowBuffer: (b: boolean) => void;
  isBufferPicking: boolean;
  setIsBufferPicking: (b: boolean) => void;
  isBufferPanelOpen: boolean;
  setIsBufferPanelOpen: (b: boolean) => void;
  showSpatialBuilder: boolean;
  setShowSpatialBuilder: (show: boolean) => void;
  showGeoprocessing: boolean;
  setShowGeoprocessing: (show: boolean) => void;

  // Panels & Workspace UI
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  rightOffset: number;
  rightDrawerTab: string;
  setRightDrawerTab: (tab: string) => void;
  isPanelExpanded: boolean;
  setIsPanelExpanded: (expanded: boolean) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  isMapFullscreen: boolean;
  setIsMapFullscreen: (fs: boolean) => void;
  accordionOpen: MapWorkspaceAccordionState;
  setAccordionOpen: React.Dispatch<React.SetStateAction<MapWorkspaceAccordionState>>;
  toggleAccordion: (key: keyof MapWorkspaceAccordionState) => void;

  // Telemetry & Utility Toggles
  showCrosshair: boolean;
  setShowCrosshair: (show: boolean) => void;
  isTimeSeriesActive: boolean;
  setIsTimeSeriesActive: (active: boolean) => void;
  isTrafficActive: boolean;
  setIsTrafficActive: (active: boolean) => void;
  mousePos: { x: number; y: number } | null;
  setMousePos: (pos: { x: number; y: number } | null) => void;
}

const DEFAULT_VIEW_STATE: MapViewState = {
  longitude: 18.4241,
  latitude: -33.9249,
  zoom: 12,
  pitch: 0,
  bearing: 0,
};

const DEFAULT_ACCORDIONS: MapWorkspaceAccordionState = {
  layers: true,
  algoliaSearch: false,
  filters: false,
  crime: false,
  system: false,
  drawing: false,
  controls: false,
  municipality: false,
};

const MapWorkspaceContext = createContext<MapWorkspaceContextValue | null>(null);

export interface MapWorkspaceProviderProps {
  children?: ReactNode;
  initialState?: Partial<MapWorkspaceContextValue>;
}

export const MapWorkspaceProvider: React.FC<MapWorkspaceProviderProps> = ({
  children,
  initialState,
}) => {
  // Viewport & Canvas
  const [viewState, setViewState] = useState<MapViewState>(
    initialState?.viewState || DEFAULT_VIEW_STATE
  );
  const mapRef = useRef<any>(null);
  const [isMapReady, setIsMapReady] = useState<boolean>(initialState?.isMapReady ?? false);
  const [isMapLoading, setIsMapLoading] = useState<boolean>(initialState?.isMapLoading ?? false);
  const [isMapMoving, setIsMapMoving] = useState<boolean>(initialState?.isMapMoving ?? false);
  const [webglAvailable, setWebglAvailable] = useState<boolean>(initialState?.webglAvailable ?? true);
  const [canMountMap, setCanMountMap] = useState<boolean>(initialState?.canMountMap ?? true);
  const [viewportBBox, setViewportBBox] = useState<[number, number, number, number] | null>(
    initialState?.viewportBBox ?? null
  );

  // Basemap & Styles
  const [baseMap, setBaseMap] = useState<string>(initialState?.baseMap || "osm-bright");
  const [is3DMap, setIs3DMap] = useState<boolean>(initialState?.is3DMap ?? false);
  const [mapTheme, setMapTheme] = useState<string>(initialState?.mapTheme || "system");
  const [showHillshade, setShowHillshade] = useState<boolean>(initialState?.showHillshade ?? false);
  const [showProjectPulse, setShowProjectPulse] = useState<boolean>(initialState?.showProjectPulse ?? false);

  // Layers
  const [activeLayers, setActiveLayers] = useState<string[]>(
    initialState?.activeLayers || ["cadastre", "zoning", "suburb_boundaries"]
  );
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(
    initialState?.selectedLayerId ?? null
  );
  const [layerOpacities, setLayerOpacities] = useState<Record<string, number>>(
    initialState?.layerOpacities || {}
  );

  const onToggleLayer = useCallback((layerId: string) => {
    setActiveLayers((prev) =>
      prev.includes(layerId) ? prev.filter((id) => id !== layerId) : [...prev, layerId]
    );
  }, []);

  const onOpacityChange = useCallback((layerId: string, opacity: number) => {
    setLayerOpacities((prev) => ({ ...prev, [layerId]: opacity }));
  }, []);

  // Selection & Parcels
  const [selectedErf, setSelectedErf] = useState<ErfRecord | null>(
    initialState?.selectedErf ?? null
  );
  const [selectedParcelsList, setSelectedParcelsList] = useState<ErfRecord[]>(
    initialState?.selectedParcelsList || []
  );
  const [hoveredParcel, setHoveredParcel] = useState<any>(initialState?.hoveredParcel ?? null);
  const [popupInfo, setPopupInfo] = useState<any>(initialState?.popupInfo ?? null);

  // Tools
  const [drawMode, setDrawMode] = useState<string>(initialState?.drawMode || "simple_select");
  const [activeTool, setActiveTool] = useState<string>(initialState?.activeTool || "none");
  const [isMeasuringMode, setIsMeasuringMode] = useState<boolean>(
    initialState?.isMeasuringMode ?? false
  );
  const [showBuffer, setShowBuffer] = useState<boolean>(initialState?.showBuffer ?? false);
  const [isBufferPicking, setIsBufferPicking] = useState<boolean>(
    initialState?.isBufferPicking ?? false
  );
  const [isBufferPanelOpen, setIsBufferPanelOpen] = useState<boolean>(
    initialState?.isBufferPanelOpen ?? false
  );
  const [showSpatialBuilder, setShowSpatialBuilder] = useState<boolean>(
    initialState?.showSpatialBuilder ?? false
  );
  const [showGeoprocessing, setShowGeoprocessing] = useState<boolean>(
    initialState?.showGeoprocessing ?? false
  );

  // Panels
  const [drawerOpen, setDrawerOpen] = useState<boolean>(initialState?.drawerOpen ?? false);
  const rightOffset = useMemo<number>(() => {
    if (!drawerOpen) return 0;
    if (typeof window !== "undefined" && window.innerWidth < 1024) return 0;
    if (typeof window !== "undefined" && window.innerWidth >= 1536) return 540;
    return 480;
  }, [drawerOpen]);
  const [rightDrawerTab, setRightDrawerTab] = useState<string>(
    initialState?.rightDrawerTab || "overview"
  );
  const [isPanelExpanded, setIsPanelExpanded] = useState<boolean>(
    initialState?.isPanelExpanded ?? true
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    initialState?.sidebarCollapsed ?? false
  );
  const [isMapFullscreen, setIsMapFullscreen] = useState<boolean>(
    initialState?.isMapFullscreen ?? false
  );
  const [accordionOpen, setAccordionOpen] = useState<MapWorkspaceAccordionState>(
    initialState?.accordionOpen || DEFAULT_ACCORDIONS
  );

  const toggleAccordion = useCallback((key: keyof MapWorkspaceAccordionState) => {
    setAccordionOpen((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  // Telemetry & Utility
  const [showCrosshair, setShowCrosshair] = useState<boolean>(
    initialState?.showCrosshair ?? false
  );
  const [isTimeSeriesActive, setIsTimeSeriesActive] = useState<boolean>(
    initialState?.isTimeSeriesActive ?? false
  );
  const [isTrafficActive, setIsTrafficActive] = useState<boolean>(
    initialState?.isTrafficActive ?? false
  );
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(
    initialState?.mousePos ?? null
  );

  const contextValue = useMemo<MapWorkspaceContextValue>(
    () => ({
      viewState,
      setViewState,
      initialViewState: DEFAULT_VIEW_STATE,
      mapRef,
      isMapReady,
      setIsMapReady,
      isMapLoading,
      setIsMapLoading,
      isMapMoving,
      setIsMapMoving,
      webglAvailable,
      setWebglAvailable,
      canMountMap,
      setCanMountMap,
      viewportBBox,
      setViewportBBox,
      baseMap,
      setBaseMap,
      is3DMap,
      setIs3DMap,
      mapTheme,
      setMapTheme,
      showHillshade,
      setShowHillshade,
      showProjectPulse,
      setShowProjectPulse,
      activeLayers,
      setActiveLayers,
      selectedLayerId,
      setSelectedLayerId,
      layerOpacities,
      setLayerOpacities,
      onToggleLayer,
      onOpacityChange,
      selectedErf,
      setSelectedErf,
      selectedParcelsList,
      setSelectedParcelsList,
      hoveredParcel,
      setHoveredParcel,
      popupInfo,
      setPopupInfo,
      drawMode,
      setDrawMode,
      activeTool,
      setActiveTool,
      isMeasuringMode,
      setIsMeasuringMode,
      showBuffer,
      setShowBuffer,
      isBufferPicking,
      setIsBufferPicking,
      isBufferPanelOpen,
      setIsBufferPanelOpen,
      showSpatialBuilder,
      setShowSpatialBuilder,
      showGeoprocessing,
      setShowGeoprocessing,
      drawerOpen,
      setDrawerOpen,
      rightOffset,
      rightDrawerTab,
      setRightDrawerTab,
      isPanelExpanded,
      setIsPanelExpanded,
      sidebarCollapsed,
      setSidebarCollapsed,
      isMapFullscreen,
      setIsMapFullscreen,
      accordionOpen,
      setAccordionOpen,
      toggleAccordion,
      showCrosshair,
      setShowCrosshair,
      isTimeSeriesActive,
      setIsTimeSeriesActive,
      isTrafficActive,
      setIsTrafficActive,
      mousePos,
      setMousePos,
    }),
    [
      viewState,
      isMapReady,
      isMapLoading,
      isMapMoving,
      webglAvailable,
      canMountMap,
      viewportBBox,
      baseMap,
      is3DMap,
      mapTheme,
      showHillshade,
      showProjectPulse,
      activeLayers,
      selectedLayerId,
      layerOpacities,
      onToggleLayer,
      onOpacityChange,
      selectedErf,
      selectedParcelsList,
      hoveredParcel,
      popupInfo,
      drawMode,
      activeTool,
      isMeasuringMode,
      showBuffer,
      isBufferPicking,
      isBufferPanelOpen,
      showSpatialBuilder,
      showGeoprocessing,
      drawerOpen,
      rightOffset,
      rightDrawerTab,
      isPanelExpanded,
      sidebarCollapsed,
      isMapFullscreen,
      accordionOpen,
      toggleAccordion,
      showCrosshair,
      isTimeSeriesActive,
      isTrafficActive,
      mousePos,
    ]
  );

  return (
    <MapWorkspaceContext.Provider value={contextValue}>
      {children}
    </MapWorkspaceContext.Provider>
  );
};

export const useOptionalMapWorkspace = (): MapWorkspaceContextValue | null => {
  return useContext(MapWorkspaceContext);
};

export const useMapWorkspace = (): MapWorkspaceContextValue => {
  const context = useContext(MapWorkspaceContext);
  if (!context) {
    throw new Error("useMapWorkspace must be used within a MapWorkspaceProvider");
  }
  return context;
};

export const useOptionalMapWorkspace = (): MapWorkspaceContextValue | null => {
  return useContext(MapWorkspaceContext);
};
