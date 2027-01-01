/**
 * ============================================================
 * FILE: src/pages/app/map/MapStatusZone.tsx
 * PURPOSE:
 *   Domain orchestrator zone for map status surfaces, bottom controls,
 *   telemetry displays, attribution bars, and the collapsible legend on /app/map.
 *   Slice 1 toolbar hierarchy: Unified stack owns camera+layers+nav only;
 *   this zone owns the canonical time-series utility trigger.
 *
 * RESPONSIBILITIES:
 *   - Render UnifiedMapControlStack in bottom-right zone of canvas (camera/nav/layers only)
 *   - Render time-series utility trigger in bottom-right zone above the control stack
 *   - Render ViewportStatusBar at canvas bottom (EPSG:4326 coordinates, zoom, scale)
 *   - Render ViewportStatusBar at canvas bottom (EPSG:4326 coordinates, zoom, scale)
 *   - Render MapLegend in bottom-left zone with collapsible utility state
 *   - Render orientation telemetry (bearing/pitch) in top-left zone
 *   - Render OverviewMiniMap in bottom-right zone above the control stack
 *   - Render LayerAttributionBar for active injected open-data layers
 *   - Apply isolation: isolate and semantic z-index tokens (--z-controls, --z-status)
 *
 * ARCHITECTURE ROLE:
 *   One of 4 extracted zone orchestrators composing MapPage.tsx.
 *
 * KEY ELEMENTS:
 *   - MapStatusZone (exported functional component)
 *   - MapStatusZoneProps interface
 *
 * DEPENDENCIES:
 *   - react (Suspense), lucide-react
 *   - @/components/map/controls/UnifiedMapControlStack
 *   - @/components/map/controls/MapStatusHUD
 *   - @/components/map/MapLegend
 *   - @/components/map/OverviewMiniMap
 *   - @/components/map/LayerAttributionBar
 *   - @/components/map/SpatialDiagnosticsOverlay
 *   - @/store/overlayRegistryStore (useOverlayRegistry)
 *
 * DATA FLOW:
 *   Input: Viewport coordinates, map theme, active layer states, callbacks
 *   Output: Camera resets, style toggles, layer attribution removals
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Placed Yr timeline trigger beside UnifiedMapControlStack (flex-row-reverse)
 *     and adjusted OverviewMiniMap right inset to 8.5rem so 3D control stack clears
 *     MapWorkbenchActions vertically at 1024x768.
 *   - 2026-12-28: Exported MapTopLeftHud for consolidated responsive top HUD
 *     slot flow, mounted GuestMapTip and MapLegend in a shared bottom-left
 *     flex-col-reverse stack anchored to --hud-bottom-left-clearance, and
 *     yielded OverviewMiniMap while a control-stack flyout is open.
 *   - 2026-12-28: Forward onPanBy, onRotateBy, onPitchBy, bearing, and pitch
 *     into UnifiedMapControlStack for single-pointer camera pad controls.
 *   - 2026-12-27: Forward `isDarkSurface` to OverviewMiniMap so dark basemaps
 *     and dark-intelligence map themes both select dark overview tiles.
 *    - 2026-11-29 (unslop pass 8): bearing caption moved to sentence case with normal
 *     tracking at 11px (L10). Top-left, mini-map and control-stack wrappers
 *     transition left / right rather than transition-all (L17). The Google Live
 *     Traffic ring is deliberately untouched - it reports a genuinely live feed.
 *   - 2026-11-07: Workstream 2 refactor: Refined Spatial Studio aesthetic (adaptive glassmorphism, surface tokens, 44px touch targets), dynamic rightOffset integration via useMapWorkspace for drawer collision avoidance, and font-mono tabular-nums telemetry readouts.
 *   - 2026-11-07: Added safe-area-inset and max-viewport bounds on mobile controls to prevent notch and edge overflows.
 *   - 2026-11-07: Converted MapLegend and UnifiedMapControlStack to React.lazy() with Suspense to resolve [INEFFECTIVE_DYNAMIC_IMPORT] warnings and isolate bundle chunks.
 *   - 2026-10-04: Extracted from MapPage.tsx monolith per Phase 2 Decomposition.
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-26: Normalized telemetry and floating overlays to dark technical tokens (neutral-900) to prevent dark-mode white inversion.
 *   - 2026-11-29: no longer mounts a second SpatialDiagnosticsOverlay — the pill used to stack two copies in the same bottom-left slot. Forwards onLocateUser to the control stack. Whole-zone bail on the mobile sheet is unchanged.
 *
 * AI AGENT NOTES:
 *   - Never mount floating controls using fixed window offsets.
 *   - Keep all elements contained within the parent map viewport panel.
 * ============================================================
 */

import React, { Suspense, lazy, type RefObject } from "react";
import type { MapRef } from "react-map-gl/maplibre";
import { Car, Compass, X } from "lucide-react";
import { cn } from "@/lib/utils";
const MapLegend = lazy(() => import("@/components/map/MapLegend").then(m => ({ default: m.MapLegend })));
const UnifiedMapControlStack = lazy(() => import("@/components/map/controls/UnifiedMapControlStack").then(m => ({ default: m.UnifiedMapControlStack })));
import { MapStatusHUD } from "@/components/map/controls/MapStatusHUD";
const LayerAttributionBar = lazy(() => import("@/components/map/LayerAttributionBar").then(m => ({ default: m.LayerAttributionBar })));
import { GeographicScopeBar } from "@/components/map/GeographicScopeBar";
import { GuestMapTip } from "@/components/map/GuestMapTip";
import { OverviewMiniMap } from "@/components/map/OverviewMiniMap";
import { useGeographicScope } from "@/hooks/useGeographicScope";
import { useOverlayRegistry } from "@/store/overlayRegistryStore";
import { useOptionalMapWorkspace } from "./MapWorkspaceContext";
import type { UnifiedBaseStyle, HeatmapMode } from "@/types/spatial";
import type { Viewpoint } from "./capeTownViewpoints";

export interface MapStatusZoneProps {
  viewState: {
    latitude: number;
    longitude: number;
    zoom: number;
    pitch?: number;
    bearing?: number;
  };
  activeLayers: string[];
  setActiveLayers: React.Dispatch<React.SetStateAction<string[]>>;
  is3D: boolean;
  onToggle3D: () => void;
  onResetNorth: () => void;
  onPanBy?: (offset: [number, number]) => void;
  onRotateBy?: (deltaDegrees: number) => void;
  onPitchBy?: (deltaDegrees: number) => void;
  isMapFullscreen: boolean;
  setIsMapFullscreen: (fs: boolean) => void;
  showCrosshair: boolean;
  onToggleCrosshair: () => void;
  isTimeSeriesActive: boolean;
  onToggleTimeSeries: () => void;
  isTrafficActive: boolean;
  currentBaseMap: UnifiedBaseStyle;
  onSelectBaseMap: (id: UnifiedBaseStyle) => void;
  activeHeatmap: HeatmapMode;
  onSelectHeatmap: (hm: HeatmapMode) => void;
  mapRef: RefObject<MapRef | null>;
  injectedOpenDataLayers: any[];
  onRemoveInjectedLayer: (id: string) => void;
  onUpdateInjectedLayerOpacity: (id: string, opacity: number) => void;
  onToggleInjectedLayerVisibility?: (id: string) => void;
  viewportBBox: [number, number, number, number] | null;
  mapTheme: string;
  isDarkSurface?: boolean;
  getMapStyle: (theme: string) => any;
  handleMiniMapClick: (lng: number, lat: number) => void;
  isMapReady: boolean;
  isPanelExpanded: boolean;
  showGeoprocessing?: boolean;
  /** True while the full-width bottom Table View drawer is open. */
  isTableDrawerOpen?: boolean;
  /** Zoom to the browser's reported location. */
  onLocateUser?: () => void;
  /** Fly to a curated 3D landmark viewpoint. */
  onSelectViewpoint?: (viewpoint: Viewpoint) => void;
  /** Currently active 3D landmark viewpoint name or id. */
  activeViewpoint?: string | null;
}

export interface MapTopLeftHudProps {
  viewState: {
    bearing?: number;
    pitch?: number;
  };
  activeLayers: string[];
  setActiveLayers: React.Dispatch<React.SetStateAction<string[]>>;
}

export const MapTopLeftHud: React.FC<MapTopLeftHudProps> = ({
  viewState,
  activeLayers,
  setActiveLayers,
}) => {
  const { isCitywide } = useGeographicScope();
  const hasTraffic = activeLayers.includes("google-traffic");
  const hasMobileVisibleChild = hasTraffic || !isCitywide;

  return (
    <div
      className={cn(
        "pointer-events-none flex-wrap items-center justify-start gap-2 max-w-full xl:flex-col xl:items-start",
        hasMobileVisibleChild ? "flex" : "hidden md:flex",
      )}
    >
      <div
        data-overlay-id="map-orientation-telemetry"
        className="pointer-events-auto hidden md:flex w-fit items-center gap-2.5 rounded-xl border border-border-default/70 bg-elevated/85 px-3 py-2 text-fg-primary shadow-xl backdrop-blur-md"
        aria-label="Spatial orientation telemetry"
      >
        <Compass
          className="h-4 w-4 shrink-0 text-primary-500 dark:text-primary-400 transition-transform duration-300"
          style={{ transform: `rotate(${-(viewState.bearing || 0)}deg)` }}
          aria-hidden="true"
        />
        <div className="flex flex-col leading-tight">
          <span className="font-mono tabular-nums text-xs font-bold tracking-tight text-fg-primary">
            {Math.round(((viewState.bearing || 0) % 360 + 360) % 360)}°
          </span>
          <span className="text-[11px] tracking-normal text-surface-500">
            {(() => {
              const deg = ((viewState.bearing || 0) % 360 + 360) % 360;
              if (deg >= 337.5 || deg < 22.5) return 'North';
              if (deg < 67.5) return 'NE';
              if (deg < 112.5) return 'East';
              if (deg < 157.5) return 'SE';
              if (deg < 202.5) return 'South';
              if (deg < 247.5) return 'SW';
              if (deg < 292.5) return 'West';
              return 'NW';
            })()}
          </span>
        </div>
        {(viewState.pitch || 0) > 0 && (
          <span className="rounded border border-primary-500/40 bg-primary-500/20 px-1 py-0.5 font-mono tabular-nums text-[11px] font-semibold text-primary-700 dark:text-primary-300">
            {Math.round(viewState.pitch || 0)}° 3D
          </span>
        )}
      </div>

      {/* Live Traffic Overlay Status Pill */}
      {hasTraffic && (
        <div
          className="pointer-events-auto flex items-center gap-2 bg-elevated/85 border border-state-success/40 px-3 py-1.5 rounded-xl shadow-xl backdrop-blur-md motion-enter-down max-w-full overflow-hidden"
          title="Google Live Traffic — Real-Time Flow Active"
        >
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-state-success opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-state-success"></span>
          </span>
          <Car className="w-4 h-4 text-state-success shrink-0" />
          <div className="hidden xl:flex flex-col min-w-0">
            <span className="text-[11px] font-bold text-fg-primary leading-none truncate">
              Google Live Traffic
            </span>
            <span className="text-[10px] text-state-success font-mono tabular-nums mt-0.5 truncate">
              Real-Time Flow Active
            </span>
          </div>
          <span className="xl:hidden text-[11px] font-semibold text-fg-primary whitespace-nowrap">
            Traffic
          </span>
          <button
            onClick={() =>
              setActiveLayers(
                activeLayers.filter((l) => l !== "google-traffic"),
              )
            }
            className="text-surface-500 hover:text-fg-primary ml-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 rounded-lg hover:bg-muted transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            title="Disable Traffic Overlay"
            aria-label="Disable Traffic Overlay"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Geographic Scope Bar — active suburb scope with chips + clear (Part C.12);
          collapse idle citywide badge below 768px so mobile canvas stays unobstructed. */}
      <div className="pointer-events-auto hidden md:block max-w-full">
        <GeographicScopeBar />
      </div>
      {!isCitywide && (
        <div className="pointer-events-auto md:hidden max-w-full">
          <GeographicScopeBar showCitywideIndicator={false} />
        </div>
      )}
    </div>
  );
};

export const MapStatusZone: React.FC<MapStatusZoneProps> = ({
  viewState,
  activeLayers,
  setActiveLayers,
  is3D,
  onToggle3D,
  onResetNorth,
  onPanBy,
  onRotateBy,
  onPitchBy,
  isMapFullscreen,
  setIsMapFullscreen,
  showCrosshair,
  onToggleCrosshair,
  isTimeSeriesActive,
  onToggleTimeSeries,
  isTrafficActive,
  currentBaseMap,
  onSelectBaseMap,
  activeHeatmap,
  onSelectHeatmap,
  mapRef,
  injectedOpenDataLayers,
  onRemoveInjectedLayer,
  onUpdateInjectedLayerOpacity,
  onToggleInjectedLayerVisibility,
  viewportBBox,
  mapTheme,
  isDarkSurface,
  getMapStyle,
  handleMiniMapClick,
  isMapReady,
  isPanelExpanded,
  showGeoprocessing = false,
  isTableDrawerOpen = false,
  onLocateUser,
  onSelectViewpoint,
  activeViewpoint = null,
}) => {
  const isMobileSheetOpen = useOverlayRegistry((s) => s.isMobileSheetOpen);
  const activeControlFlyout = useOverlayRegistry((s) => s.activeControlFlyout);
  const workspace = useOptionalMapWorkspace();
  const rightOffset = workspace?.rightOffset ?? 0;

  // If mobile sheet is open (<1024px), hide floating HUDs per INV-04 mobile policy
  if (isMobileSheetOpen) {
    return null;
  }

  return (
    <div
      data-zone="map-status"
      className="absolute inset-0 pointer-events-none"
    >
      {/* Fullscreen Telemetry HUD */}
      {isMapFullscreen && (
        <MapStatusHUD
          className="bottom-[var(--hud-bottom-inset)] left-1/2 -translate-x-1/2 max-w-[calc(100vw-5rem)] sm:max-w-none"
          latitude={viewState.latitude}
          longitude={viewState.longitude}
          zoom={viewState.zoom}
          activeLayers={activeLayers}
        />
      )}

      {/* Shared Bottom-Left Vertical Flex Stack: GuestMapTip (bottom) + MapLegend (above) */}
      <div
        data-overlay-id="hud-bottom-left-stack"
        className="pointer-events-none absolute bottom-[var(--hud-bottom-left-clearance)] left-[var(--hud-side-inset)] z-[var(--z-tool-strip,30)] flex flex-col-reverse items-start gap-2.5 max-w-[calc(100%-var(--hud-side-inset)-var(--hud-control-stack-clearance))] lg:max-w-[min(24rem,calc(100%-var(--hud-side-inset)-18rem))]"
      >
        <GuestMapTip />
        {!showGeoprocessing && (
          <div className="hidden md:block pointer-events-auto max-w-full">
            <Suspense fallback={null}>
              <MapLegend activeLayers={activeLayers} />
            </Suspense>
          </div>
        )}
      </div>

      {/* Layer Attribution Bar */}
      {injectedOpenDataLayers.length > 0 && (
        <Suspense fallback={null}>
          <LayerAttributionBar
            activeLayers={injectedOpenDataLayers}
            onRemoveLayer={onRemoveInjectedLayer}
            onUpdateOpacity={onUpdateInjectedLayerOpacity}
            onToggleVisibility={onToggleInjectedLayerVisibility}
            className="bottom-[calc(var(--hud-bottom-inset)+2.75rem)] left-[var(--hud-side-inset)] md:left-56 pointer-events-auto max-w-[calc(100vw-1rem)]"
          />
        </Suspense>
      )}

      {/* Overview Mini-Map (Bottom-Right, offset horizontally left of control stack
          so zero bounding-box overlap occurs and Minimize mini-map remains >=44x44px;
          yields while a control-stack flyout is open). */}
      {!isTableDrawerOpen && activeControlFlyout === 'none' && (
        <div
          style={{ right: rightOffset ? `calc(8.5rem + ${rightOffset}px)` : '8.5rem' }}
          className="absolute bottom-[var(--hud-attribution-clearance)] pointer-events-auto hidden lg:block transition-[right] duration-300"
        >
          {isMapReady && (
            <Suspense fallback={null}>
              <OverviewMiniMap
                mainViewState={viewState}
                viewportBBox={viewportBBox}
                mapTheme={mapTheme}
                isDarkSurface={isDarkSurface ?? (mapTheme === 'dark-intelligence' || currentBaseMap === 'dark')}
                getMapStyle={getMapStyle}
                onMiniMapClick={handleMiniMapClick}
              />
            </Suspense>
          )}
        </div>
      )}

      {/* Unified Map Control Stack (Bottom-Right: camera/nav/layers only — Slice 1) */}
      <div
        style={{ right: rightOffset ? `calc(var(--hud-side-inset) + ${rightOffset}px)` : 'var(--hud-side-inset)' }}
        className="absolute bottom-[var(--hud-attribution-clearance)] flex flex-row-reverse items-end gap-2 pointer-events-auto transition-[right] duration-300"
      >
        <Suspense fallback={null}>
          <UnifiedMapControlStack
            currentViewport={viewState}
            is3D={is3D}
            onToggle3D={onToggle3D}
            onResetNorth={onResetNorth}
            onPanBy={onPanBy}
            onRotateBy={onRotateBy}
            onPitchBy={onPitchBy}
            bearing={viewState.bearing ?? 0}
            pitch={viewState.pitch ?? 0}
            onZoomIn={() => mapRef.current?.zoomIn()}
            onZoomOut={() => mapRef.current?.zoomOut()}
            onLocate={onLocateUser}
            onSelectViewpoint={onSelectViewpoint}
            activeViewpoint={activeViewpoint}
            currentBaseMap={currentBaseMap}
            onSelectBaseMap={onSelectBaseMap}
            activeHeatmap={activeHeatmap}
            onToggleHeatmap={onSelectHeatmap}
            isMapFullscreen={isMapFullscreen}
            onToggleFullscreen={() => setIsMapFullscreen(!isMapFullscreen)}
            showCrosshair={showCrosshair}
            onToggleCrosshair={onToggleCrosshair}
            isTrafficActive={isTrafficActive}
            onToggleTraffic={() => {
              if (activeLayers.includes("google-traffic")) {
                setActiveLayers(
                  activeLayers.filter((l) => l !== "google-traffic"),
                );
              } else {
                setActiveLayers([...activeLayers, "google-traffic"]);
              }
            }}
            mapRef={mapRef}
            activeLayers={activeLayers}
            setActiveLayers={setActiveLayers}
            rightOffset={0}
            className="relative bottom-auto right-auto"
          />
        </Suspense>
        {/* Canonical time-series utility trigger (Slice 1: owned by status zone, not Unified stack) */}
        <button
          type="button"
          onClick={onToggleTimeSeries}
          aria-pressed={isTimeSeriesActive}
          aria-label={isTimeSeriesActive ? 'Yr — Close time-series slider' : 'Yr — Open spatial time-series slider'}
          title={isTimeSeriesActive ? 'Hide timeline' : 'Spatial timeline'}
          className="hidden md:flex relative z-controls pointer-events-auto min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-border-control bg-elevated/85 text-fg-secondary shadow-xl backdrop-blur-md transition-colors hover:bg-muted hover:text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring cursor-pointer"
        >
          <span className="text-xs font-mono tabular-nums font-bold" aria-hidden="true" title="Historical Aerial Imagery Year">Yr</span>
        </button>
      </div>

      {/* Spatial Diagnostics Overlay */}
      {/* Spatial diagnostics mount once, in MapPage, so they survive this zone's
          mobile-sheet bail. They used to mount here as well, which stacked two
          copies of the same pill in the same bottom-left slot. */}
    </div>
  );
};
