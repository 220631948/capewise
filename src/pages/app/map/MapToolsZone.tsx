/**
 * ============================================================
 * FILE: src/pages/app/map/MapToolsZone.tsx
 * PURPOSE:
 *   Domain orchestrator zone for active spatial GIS tools (Draw, Buffer,
 *   Measure, Selection, Geoprocessing) on /app/map. Manages parameter panels,
 *   measurement HUDs, and intersection result displays with mutual exclusivity.
 *
 * RESPONSIBILITIES:
 *   - Render SpatialActionPill with tool selection modes
 *   - Coordinate ParametricBufferPanel and IntersectionResultsPanel
 *   - Render SiteMeasurementHUD when measuring mode is active
 *   - Render ArcGisSpatialGeoprocessingHUD when geoprocessing is requested
 *   - Render Similar Parcels highlight banner when similarity results exist
 *   - Forward spatial calculations to spatialWorkerBridge.ts
 *   - Apply isolation: isolate and semantic z-index tokens
 *
 * ARCHITECTURE ROLE:
 *   One of 4 extracted zone orchestrators composing MapPage.tsx.
 *
 * KEY ELEMENTS:
 *   - MapToolsZone (exported functional component)
 *   - MapToolsZoneProps interface
 *
 * DEPENDENCIES:
 *   - react (Suspense), lucide-react (Ruler, Layers, X)
 *   - @/components/map/toolbars/SpatialActionPill
 *   - @/components/map/buffer/ParametricBufferPanel
 *   - @/components/map/intersection/IntersectionResultsPanel
 *   - @/components/map/SiteMeasurementHUD
 *   - @/components/map/ArcGisSpatialGeoprocessingHUD
 *   - @/store/overlayRegistryStore (useOverlayRegistry)
 *   - @/services/spatialWorkerBridge
 *
 * DATA FLOW:
 *   Input: Tool states, selection counts, buffer parameters, parcel coordinates
 *   Output: Dispatches geometric actions, measurements, and buffer results
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Consolidated SiteMeasurementHUD, ParametricBufferPanel,
 *     IntersectionResultsPanel, and CorridorWayleavePanel into a single
 *     right-docked tool slot ([data-overlay-id="map-tool-dock"]) anchored below
 *     map-top-hud-band, inset by --hud-control-stack-clearance + rightOffset,
 *     height-constrained above OverviewMiniMap, and layered with z-controls
 *     above --z-status so status pills never paint over active tool panels.
 *   - 2026-12-31: Added geoprocessingDataProvenance (defaulting to 'live-cadastre')
 *     and onGeoprocessingProvenanceChange props forwarded to ArcGisSpatialGeoprocessingHUD.
 *   - 2026-12-29: Updated SiteMeasurementHUD onClear to delete drawn features from
 *     DrawControl (via onClearMeasurement) and reset liveMeasurement, and onClose to
 *     clear isMeasuringMode + liveMeasurement while returning to select mode.
 *   - 2026-12-28: Consolidated top HUD overlays (SpatialActionPill,
 *     topLeftHudSlot telemetry/scope, and statusOverlaySlot) into a shared
 *     responsive flex/grid slot band (side-by-side at >=1280px, vertical rows
 *     below 1280px) to eliminate top-HUD bounding-box collisions.
 *   - 2026-12-26: Converted SiteMeasurementHUD and ArcGisSpatialGeoprocessingHUD to React.lazy() inside existing local Suspense wrappers.
 *    - 2026-11-29 (unslop pass 8/9): the intersecting-parcel count is now quiet mono
 *     text with a centre-dot separator instead of a filled rounded-full pill (L4).
 *     Sparkles animate-pulse on the Similar-Parcels HUD tile replaced with a static
 *     Layers glyph in the amber text role (M1). Remaining transition-all sites
 *     name the property each element actually changes (L17).
 *   - 2026-11-13 (Phase 4): lazy-mounts SelectionWorkbench for select-by-attribute /
 *     select-by-location and FeatureAttributeTable for the generic attribute table;
 *     new optional getSelectionFeatures prop supplies the vector snapshot; circle
 *     entry routes to the parametric buffer (single circle engine).
 *   - 2026-11-07: Workstream 2 refactor: Refined Spatial Studio aesthetic (adaptive glassmorphism, surface tokens, 44px touch targets), dynamic rightOffset integration via useMapWorkspace for drawer collision avoidance, clear vertical spacing below MapSearchZone, and replaced text-white with text-surface-50.
 *   - 2026-11-07: Added responsive top margin and padding to spatial action pill to prevent notch collision.
 *   - 2026-11-07: Converted ParametricBufferPanel and IntersectionResultsPanel to React.lazy() to resolve [INEFFECTIVE_DYNAMIC_IMPORT] warnings.
 *   - 2026-11-01 (PERF-005): `bbox` imported from `@turf/bbox` instead of the
 *     `@turf/turf` barrel. NOTE: this component still has zero importers — it is
 *     converted for bundle hygiene only; deletion is a separate owner decision.
 *   - 2026-10-04: Extracted from MapPage.tsx monolith per Phase 2 Decomposition.
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-26: Normalized similar parcels floating HUD to neutral-900/95 to prevent dark-mode white inversion.
 *
 * AI AGENT NOTES:
 *   - Ensure only one contextual tool is expanded at a time (INV-02).
 *   - Hide all floating HUDs when mobile sheet is open (<1024px).
 * ============================================================
 */

import React, { Suspense, lazy, type RefObject } from "react";
import type { MapRef } from "react-map-gl/maplibre";
import { Ruler, Layers, X } from "lucide-react";
import bbox from "@turf/bbox";
import { cn } from "@/lib/utils";
import { InlineAlert } from "@/components/ui/InlineAlert";
import type { PausableDismissContainerProps } from "@/hooks/usePausableDismiss";
import { SpatialActionPill } from "@/components/map/toolbars/SpatialActionPill";
const ParametricBufferPanel = lazy(() => import("@/components/map/buffer/ParametricBufferPanel").then(m => ({ default: m.ParametricBufferPanel })));
const IntersectionResultsPanel = lazy(() => import("@/components/map/intersection/IntersectionResultsPanel").then(m => ({ default: m.IntersectionResultsPanel })));
const SelectionWorkbench = lazy(() => import("@/components/map/selection/SelectionWorkbench").then(m => ({ default: m.SelectionWorkbench })));
const FeatureAttributeTable = lazy(() => import("@/components/map/selection/FeatureAttributeTable").then(m => ({ default: m.FeatureAttributeTable })));
const SiteMeasurementHUD = lazy(() => import("@/components/map/SiteMeasurementHUD").then(m => ({ default: m.SiteMeasurementHUD })));
const ArcGisSpatialGeoprocessingHUD = lazy(() => import("@/components/map/ArcGisSpatialGeoprocessingHUD").then(m => ({ default: m.ArcGisSpatialGeoprocessingHUD })));
const CorridorWayleavePanel = lazy(() => import("@/components/map/corridor/CorridorWayleavePanel").then(m => ({ default: m.CorridorWayleavePanel })));
import type { CorridorLngLat, CorridorWayleaveScreeningResult } from "@/services/corridor/corridorWayleaveService";
import type { StatutoryParcelProvenance } from "@/source_connectors/cctOpenDataClient";
import { useOverlayRegistry } from "@/store/overlayRegistryStore";
import { useOptionalMapWorkspace } from "./MapWorkspaceContext";
import type { DrawMode } from "@/components/map/DrawToolbar";

export interface MapToolsZoneProps {
  spatialSelection: any;
  handleSelectionModeChange: (mode: any) => void;
  drawMode: DrawMode;
  setDrawMode: (mode: DrawMode) => void;
  showBuffer: boolean;
  setShowBuffer: React.Dispatch<React.SetStateAction<boolean>>;
  isMeasuringMode: boolean;
  setIsMeasuringMode: React.Dispatch<React.SetStateAction<boolean>>;
  lassoFeedback: string | null;
  onDismissLassoFeedback?: () => void;
  lassoFeedbackKeepOpen?: boolean;
  onToggleLassoFeedbackKeepOpen?: () => void;
  lassoFeedbackContainerProps?: PausableDismissContainerProps;
  isBufferPicking: boolean;
  setIsBufferPicking: React.Dispatch<React.SetStateAction<boolean>>;
  isBufferPanelOpen: boolean;
  setIsBufferPanelOpen: React.Dispatch<React.SetStateAction<boolean>>;
  parametricBuffer: any;
  selectedParcelCenter: [number, number] | null;
  intersectionError: string | null;
  setIntersectionError: (err: string | null) => void;
  toast: any;
  mapRef: RefObject<MapRef | null>;
  setIsSpreadsheetOpen: (open: boolean) => void;
  similarParcelsState: any;
  setSimilarParcelsState: (state: any) => void;
  liveMeasurement: any;
  setLiveMeasurement: (m: any) => void;
  /** Deletes drawn measurement features from DrawControl and resets live measurement state. */
  onClearMeasurement?: () => void;
  selectedErf: any;
  showGeoprocessing: boolean;
  setShowGeoprocessing: (show: boolean) => void;
  centerCoordinate?: [number, number];
  onSelectParcelsFromGeoprocessing?: (parcels: any[]) => void;
  geoprocessingDataProvenance?: StatutoryParcelProvenance;
  onGeoprocessingProvenanceChange?: (provenance: StatutoryParcelProvenance) => void;
  activePolygon?: any;
  onBufferGenerated?: (buffer: any) => void;
  onOpenSpreadsheet?: (parcels: any[]) => void;
  onCreateDeal?: (dealData: any) => Promise<void> | void;
  /** Returns the current vector feature snapshot for attribute/location queries. */
  getSelectionFeatures?: () => GeoJSON.Feature[] | Promise<GeoJSON.Feature[]>;
  /** Copies a shareable map link for the current viewport and active layers. */
  onShareLinkClick?: () => void;
  /** Top-left orientation telemetry, live traffic, and geographic scope slot. */
  topLeftHudSlot?: React.ReactNode;
  /** Map canvas status overlay slot (loading, zoom-gated, empty-state pills). */
  statusOverlaySlot?: React.ReactNode;
  /** Linear corridor wayleave screener state & callbacks. */
  isCorridorPanelOpen?: boolean;
  onToggleCorridorPanel?: () => void;
  corridorCoordinates?: readonly CorridorLngLat[] | null;
  corridorHalfWidthMeters?: number;
  onCorridorHalfWidthChange?: (meters: number) => void;
  onStartCorridorDraw?: () => void;
  isCorridorScreening?: boolean;
  corridorScreeningError?: string | null;
  corridorResult?: CorridorWayleaveScreeningResult | null;
  onRescreenCorridor?: () => void;
  onClearCorridor?: () => void;
}

export const MapToolsZone: React.FC<MapToolsZoneProps> = ({
  spatialSelection,
  handleSelectionModeChange,
  drawMode,
  setDrawMode,
  showBuffer,
  setShowBuffer,
  isMeasuringMode,
  setIsMeasuringMode,
  lassoFeedback,
  onDismissLassoFeedback,
  lassoFeedbackKeepOpen,
  onToggleLassoFeedbackKeepOpen,
  lassoFeedbackContainerProps,
  isBufferPicking,
  setIsBufferPicking,
  isBufferPanelOpen,
  setIsBufferPanelOpen,
  parametricBuffer,
  selectedParcelCenter,
  intersectionError,
  setIntersectionError,
  toast,
  mapRef,
  setIsSpreadsheetOpen,
  similarParcelsState,
  setSimilarParcelsState,
  liveMeasurement,
  setLiveMeasurement,
  onClearMeasurement,
  selectedErf,
  showGeoprocessing,
  setShowGeoprocessing,
  centerCoordinate,
  onSelectParcelsFromGeoprocessing,
  geoprocessingDataProvenance = 'live-cadastre',
  onGeoprocessingProvenanceChange,
  activePolygon,
  onBufferGenerated,
  onOpenSpreadsheet,
  onCreateDeal,
  getSelectionFeatures,
  onShareLinkClick,
  topLeftHudSlot,
  statusOverlaySlot,
  isCorridorPanelOpen = false,
  onToggleCorridorPanel,
  corridorCoordinates = null,
  corridorHalfWidthMeters = 15,
  onCorridorHalfWidthChange,
  onStartCorridorDraw,
  isCorridorScreening = false,
  corridorScreeningError = null,
  corridorResult = null,
  onRescreenCorridor,
  onClearCorridor,
}) => {
  const [isQueryBuilderOpen, setIsQueryBuilderOpen] = React.useState(false);
  const [isAttributeTableOpen, setIsAttributeTableOpen] = React.useState(false);
  const [toolDockTopPx, setToolDockTopPx] = React.useState<number | null>(null);
  const topHudBandRef = React.useRef<HTMLDivElement | null>(null);
  const isMobileSheetOpen = useOverlayRegistry((s) => s.isMobileSheetOpen);
  const workspace = useOptionalMapWorkspace();
  const rightOffset = workspace?.rightOffset ?? 0;
  const isSpatialBuilderOpen = useOverlayRegistry((s) => s.showSpatialBuilder);

  React.useEffect(() => {
    const band = topHudBandRef.current;
    if (!band) return;

    const updateTop = () => {
      const nextTop = Math.ceil(band.offsetTop + band.offsetHeight + 8);
      if (Number.isFinite(nextTop) && nextTop > 0) {
        setToolDockTopPx((prev) => (prev === nextTop ? prev : nextTop));
      }
    };

    updateTop();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(updateTop);
      observer.observe(band);
    }
    window.addEventListener("resize", updateTop);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updateTop);
    };
  }, [isSpatialBuilderOpen, isMobileSheetOpen, lassoFeedback, isBufferPicking]);

  const hasRightDockedTool = Boolean(
    (isCorridorPanelOpen &&
      onToggleCorridorPanel &&
      onCorridorHalfWidthChange &&
      onStartCorridorDraw &&
      onRescreenCorridor &&
      onClearCorridor) ||
      showBuffer ||
      isBufferPanelOpen ||
      parametricBuffer.bufferFeature ||
      intersectionError ||
      isMeasuringMode ||
      liveMeasurement
  );

  if (isMobileSheetOpen) {
    return null;
  }

  return (
    <div
      data-zone="map-tools"
      className="absolute inset-0 pointer-events-none isolate z-[var(--z-tool-strip,30)]"
    >
      {/* Consolidated Responsive Top HUD Slot Band:
          - >=1280px (xl): 3-column grid keeping telemetry/scope in col 1 beside centered SpatialActionPill + status pills in col 2
          - <1280px: clean vertical flex rows (Row 1: SpatialActionPill, Row 2: telemetry/scope, Row 3: status pills) */}
      <div
        ref={topHudBandRef}
        data-overlay-id="map-top-hud-band"
        className={cn(
          "pointer-events-none absolute left-[var(--hud-side-inset)] right-[var(--hud-control-stack-clearance)] xl:inset-x-[var(--hud-side-inset)] flex flex-col items-center gap-2 transition-[top] duration-300 xl:grid xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] xl:items-start xl:gap-x-3 xl:gap-y-2",
          isSpatialBuilderOpen
            ? "top-[calc(var(--hud-top-inset)+16.75rem)] sm:top-[calc(var(--hud-top-inset)+16.5rem)]"
            : "top-[calc(var(--hud-top-inset)+3.75rem)]"
        )}
      >
        {/* Slot 1: Top-Center Spatial Action Pill */}
        <div className="order-1 xl:order-none xl:col-start-2 xl:row-start-1 flex flex-col items-center gap-2 pointer-events-auto max-w-full">
          <SpatialActionPill
            selectionMode={spatialSelection.mode}
            onSelectionModeChange={handleSelectionModeChange}
            selectedCount={spatialSelection.selectedCount}
            onClearSelection={() => {
              spatialSelection.clear();
              setIntersectionError(null);
              toast({
                title: "Selection cleared",
                description: "All selected features have been cleared.",
              });
            }}
            drawMode={drawMode}
            onDrawModeChange={(mode) => setDrawMode(mode as DrawMode)}
            isBufferActive={showBuffer}
            onToggleBuffer={() => setShowBuffer((prev) => !prev)}
            isCorridorActive={isCorridorPanelOpen}
            onToggleCorridor={onToggleCorridorPanel}
            isMeasuring={isMeasuringMode}
            onToggleMeasure={() => setIsMeasuringMode((prev) => !prev)}
            onOpenQueryBuilder={getSelectionFeatures ? () => setIsQueryBuilderOpen((prev) => !prev) : undefined}
            onOpenAttributeTable={getSelectionFeatures ? () => setIsAttributeTableOpen((prev) => !prev) : undefined}
            isAttributeTableOpen={isAttributeTableOpen}
            onSelectByCircle={() => {
              setShowBuffer(true);
              setIsBufferPicking(true);
              setIsBufferPanelOpen(true);
              toast({
                title: "Circle selection",
                description: "Click the map to place the centre, then set the radius in Buffer Tools.",
              });
            }}
            onShareLinkClick={onShareLinkClick}
          />
          {lassoFeedback && (
            <InlineAlert
              variant="info"
              icon={false}
              onDismiss={onDismissLassoFeedback}
              dismissLabel="Dismiss selection instruction"
              keepOpen={lassoFeedbackKeepOpen}
              onToggleKeepOpen={onToggleLassoFeedbackKeepOpen}
              className="rounded-full px-3 py-1.5 items-center text-xs font-medium shadow-sm backdrop-blur-md max-w-full"
              {...lassoFeedbackContainerProps}
            >
              <span>{lassoFeedback}</span>
            </InlineAlert>
          )}
          {isBufferPicking && (
            <div className="rounded-full border border-state-warning/30 bg-state-warning/10 px-3 py-1 text-xs font-bold text-state-warning shadow-sm backdrop-blur-md dark:text-state-warning max-w-full text-center">
              Buffer picking: click map to set center • EPSG:4326 [lng, lat]
            </div>
          )}
        </div>

        {/* Slot 2: Orientation Telemetry, Live Traffic, and Geographic Scope */}
        {topLeftHudSlot && (
          <div className="order-2 w-full min-w-0 xl:order-none xl:col-start-1 xl:row-start-1 xl:row-span-2 pointer-events-none">
            {topLeftHudSlot}
          </div>
        )}

        {/* Slot 3: Canvas Status Overlay (loading, zoom-gated, empty-state, error) */}
        {statusOverlaySlot && (
          <div className="order-3 xl:order-none xl:col-start-2 xl:row-start-2 flex flex-col items-center gap-2 max-w-full pointer-events-none">
            {statusOverlaySlot}
          </div>
        )}
      </div>

      {/* Select-by-attribute / select-by-location workbench */}
      {isQueryBuilderOpen && getSelectionFeatures && (
        <div className="absolute left-1/2 top-[calc(var(--hud-top-inset)+8.5rem)] z-[var(--z-tool-strip,30)] max-h-[calc(100vh-12rem)] -translate-x-1/2 overflow-y-auto px-1 pointer-events-auto w-full sm:w-auto flex justify-center">
          <Suspense fallback={null}>
            <SelectionWorkbench
              getFeatures={getSelectionFeatures}
              sourceFeatures={(spatialSelection.selectedFeatures ?? []).map((entry: { feature: GeoJSON.Feature }) => entry.feature)}
              selectedCount={spatialSelection.selectedCount ?? 0}
              onApply={(action, features) => {
                spatialSelection.applySelectionAction(action, features);
                toast({
                  title: `${features.length} feature${features.length === 1 ? '' : 's'} selected`,
                  description: `Selection action: ${action}.`,
                });
              }}
              onClear={() => spatialSelection.clear()}
              onClose={() => setIsQueryBuilderOpen(false)}
              onOpenTable={getSelectionFeatures ? () => setIsAttributeTableOpen(true) : undefined}
            />
          </Suspense>
        </div>
      )}

      {/* Generic feature attribute table (map ↔ table selection sync) */}
      {isAttributeTableOpen && getSelectionFeatures && (
        <div className="pointer-events-none absolute inset-x-[var(--hud-side-inset)] bottom-[var(--hud-bottom-inset)] z-[var(--z-tool-strip,30)] flex justify-center">
          <Suspense fallback={null}>
            <FeatureAttributeTable
              getFeatures={getSelectionFeatures}
              selectedIds={spatialSelection.selectedIds ?? new Set<string>()}
              onApplySelection={(action, features) => {
                spatialSelection.applySelectionAction(action, features);
              }}
              onClearSelection={() => spatialSelection.clear()}
              onClose={() => setIsAttributeTableOpen(false)}
              className="pointer-events-auto w-full max-w-[72rem]"
            />
          </Suspense>
        </div>
      )}

      {/* Unified Right-Docked Tool Slot:
          Hosts CorridorWayleavePanel, ParametricBufferPanel, IntersectionResultsPanel,
          and SiteMeasurementHUD in one slot anchored below map-top-hud-band,
          inset by --hud-control-stack-clearance + rightOffset, height-constrained
          above OverviewMiniMap, and layered above --z-status via z-controls. */}
      {hasRightDockedTool && (
        <div
          data-overlay-id="map-tool-dock"
          style={{
            top: toolDockTopPx !== null ? `${toolDockTopPx}px` : undefined,
            maxHeight:
              toolDockTopPx !== null
                ? `calc(100% - ${toolDockTopPx}px - var(--hud-attribution-clearance) - 4.75rem)`
                : undefined,
            right: rightOffset
              ? `calc(var(--hud-control-stack-clearance) + ${rightOffset}px)`
              : "var(--hud-control-stack-clearance)",
          }}
          className={cn(
            "absolute z-controls flex flex-col items-end gap-3 overflow-y-auto pointer-events-auto transition-[right,top] duration-300 max-w-[calc(100%-var(--hud-control-stack-clearance)-var(--hud-side-inset))] sm:max-w-[min(45vw,24rem)]",
            toolDockTopPx === null &&
              (isSpatialBuilderOpen
                ? "top-[calc(var(--hud-top-inset)+23.5rem)] max-h-[calc(100%-var(--hud-top-inset)-23.5rem-var(--hud-attribution-clearance)-4.75rem)]"
                : "top-[calc(var(--hud-top-inset)+10.75rem)] max-h-[calc(100%-var(--hud-top-inset)-10.75rem-var(--hud-attribution-clearance)-4.75rem)]")
          )}
        >
          {isCorridorPanelOpen && onToggleCorridorPanel && onCorridorHalfWidthChange && onStartCorridorDraw && onRescreenCorridor && onClearCorridor && (
            <div data-overlay-id="corridor-wayleave-panel" className="w-full">
              <Suspense fallback={null}>
                <CorridorWayleavePanel
                  coordinates={corridorCoordinates}
                  halfWidthMeters={corridorHalfWidthMeters}
                  onHalfWidthChange={onCorridorHalfWidthChange}
                  isDrawingLine={drawMode === 'line'}
                  onStartDrawLine={onStartCorridorDraw}
                  isScreening={isCorridorScreening}
                  screeningError={corridorScreeningError}
                  result={corridorResult}
                  onRescreen={onRescreenCorridor}
                  onClear={onClearCorridor}
                  onClose={onToggleCorridorPanel}
                />
              </Suspense>
            </div>
          )}

          {showBuffer && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsBufferPanelOpen((v) => !v)}
                aria-pressed={isBufferPanelOpen}
                aria-label={
                  isBufferPanelOpen
                    ? "Hide Buffer — parametric buffer tools"
                    : "Buffer Tools — show parametric buffer tools"
                }
                className="inline-flex min-h-[44px] min-w-[44px] items-center gap-2 rounded-xl border border-border-control bg-elevated/85 px-3.5 py-2 text-xs font-bold text-fg-secondary shadow-xl backdrop-blur-md hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
              >
                <Ruler
                  className="h-4 w-4 text-primary-600 dark:text-primary-400"
                  aria-hidden
                />
                {isBufferPanelOpen ? "Hide Buffer" : "Buffer Tools"}
              </button>
              {parametricBuffer.bufferFeature && (
                <span className="font-mono tabular-nums text-[11px] text-fg-secondary">
                  · {parametricBuffer.intersectingFlat.length} intersecting
                </span>
              )}
            </div>
          )}

          {isBufferPanelOpen && (
            <div data-overlay-id="parametric-buffer-panel" className="w-full">
              <Suspense fallback={null}>
                <ParametricBufferPanel
                  hook={parametricBuffer}
                  selectedCenter={selectedParcelCenter}
                  onUseSelectedCenter={() => {
                    if (selectedParcelCenter) {
                      parametricBuffer.setCenter(selectedParcelCenter);
                      toast({
                        title: "Center set to selection",
                        description: `[${selectedParcelCenter[0].toFixed(5)}, ${selectedParcelCenter[1].toFixed(5)}] EPSG:4326`,
                      });
                    } else {
                      toast({
                        title: "No selection",
                        description: "Select a parcel first or pick on map.",
                        variant: "destructive",
                      });
                    }
                  }}
                  onPickOnMap={() => setIsBufferPicking((v) => !v)}
                  isPicking={isBufferPicking}
                  onGenerateWithFeatures={async () => {
                    let centerToUse: [number, number] | null =
                      parametricBuffer.center ?? selectedParcelCenter;
                    if (!centerToUse && selectedParcelCenter) {
                      parametricBuffer.setCenter(selectedParcelCenter);
                      centerToUse = selectedParcelCenter;
                    }
                    if (!centerToUse) {
                      toast({
                        title: "No center",
                        description:
                          "Pick a center via selected parcel or map click.",
                        variant: "destructive",
                      });
                      return;
                    }
                    try {
                      const result = await parametricBuffer.generate({
                        center: centerToUse,
                        distance: parametricBuffer.distance,
                        unit: parametricBuffer.unit,
                      });
                      if (result) {
                        setIntersectionError(null);
                        toast({
                          title: "Buffer generated",
                          description: `Turf buffer steps 64 • ${parametricBuffer.distance} ${parametricBuffer.unit} • EPSG:4326`,
                        });
                      } else if (parametricBuffer.error) {
                        setIntersectionError(parametricBuffer.error);
                      }
                    } catch (e: any) {
                      setIntersectionError(e?.message || String(e));
                    }
                  }}
                  onClose={() => setIsBufferPanelOpen(false)}
                />
              </Suspense>
            </div>
          )}

          {(parametricBuffer.bufferFeature || intersectionError) && (
            <div data-overlay-id="intersection-results-panel" className="w-full">
              <Suspense fallback={null}>
                <IntersectionResultsPanel
                  grouped={parametricBuffer.intersectingGrouped as any}
                  flat={parametricBuffer.intersectingFlat as any}
                  bufferPresent={!!parametricBuffer.bufferFeature}
                  error={intersectionError ?? parametricBuffer.error}
                  onRowClick={(feature) => {
                    const f = feature as GeoJSON.Feature;
                    try {
                      const b = bbox(f as any);
                      mapRef.current?.fitBounds(
                        [
                          [b[0], b[1]],
                          [b[2], b[3]],
                        ],
                        { padding: 80, duration: 900, maxZoom: 18 },
                      );
                    } catch {
                      const lngLat = (f.geometry as GeoJSON.Point)?.coordinates as
                        [number, number] | undefined;
                      if (lngLat)
                        mapRef.current?.flyTo({
                          center: lngLat,
                          zoom: 17,
                          duration: 900,
                        });
                    }
                    try {
                      spatialSelection.toggleOne(f);
                    } catch {
                      // Ignore feature selection error if geometry is unselectable
                    }
                  }}
                  onShowInTable={() => setIsSpreadsheetOpen(true)}
                  onClear={() => {
                    parametricBuffer.clear();
                    setIntersectionError(null);
                  }}
                />
              </Suspense>
            </div>
          )}

          {(isMeasuringMode || liveMeasurement) && (
            <div data-overlay-id="site-measurement-hud" className="w-full">
              <Suspense fallback={null}>
                <SiteMeasurementHUD
                  activeMode={drawMode}
                  onModeChange={(mode) => setDrawMode(mode)}
                  measurement={liveMeasurement}
                  selectedErfArea={selectedErf?.areaSqm}
                  onClear={() => {
                    onClearMeasurement?.();
                    setLiveMeasurement(null);
                  }}
                  onClose={() => {
                    setIsMeasuringMode(false);
                    setLiveMeasurement(null);
                    setDrawMode('select');
                  }}
                />
              </Suspense>
            </div>
          )}
        </div>
      )}

      {/* Similar Parcels Floating Intelligence HUD */}
      {similarParcelsState && (
        <div className="absolute bottom-[calc(var(--hud-bottom-inset)+4.25rem)] left-1/2 -translate-x-1/2 pointer-events-auto bg-elevated/85 backdrop-blur-md border border-state-warning/50 rounded-xl shadow-xl p-3 text-fg-primary max-w-xl w-[92%] sm:w-auto motion-enter-up">
          <div className="flex items-center justify-between gap-4 border-b border-border-default/70 pb-2">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-state-warning/20 text-state-warning dark:text-state-warning rounded-xl border border-state-warning/40">
                <Layers className="w-4 h-4" />
              </div>
              <div>
                <h4 className="font-bold text-xs text-state-warning dark:text-state-warning flex items-center gap-1.5">
                  Similar Parcels Highlighted (
                  <span className="font-mono tabular-nums">{similarParcelsState.matches.length}</span> Matches)
                </h4>
                <p className="text-[10px] text-fg-secondary">
                  Anchor: ERF <span className="font-mono tabular-nums">{similarParcelsState.anchor.erfNo}</span> (
                  {similarParcelsState.anchor.suburb}) • Zoning:{" "}
                  {similarParcelsState.anchor.zoning}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSimilarParcelsState(null)}
              aria-label="Clear similar parcel highlights"
              className="text-surface-500 hover:text-fg-primary min-h-[44px] min-w-[44px] flex items-center justify-center p-2 rounded-lg hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex gap-2 mt-2.5 overflow-x-auto pb-1 max-w-full">
            {similarParcelsState.matches.map((m: any) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  mapRef.current?.flyTo({
                    center: m.lngLat,
                    zoom: 17.5,
                    duration: 1200,
                  });
                }}
                className="shrink-0 bg-muted/90 hover:bg-muted/80 border border-state-warning/30 hover:border-state-warning p-2 rounded-xl text-left transition-colors min-w-[140px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono tabular-nums font-bold text-xs text-fg-primary">
                    ERF {m.erfNo}
                  </span>
                  <span className="text-[11px] bg-state-warning/20 text-state-warning dark:text-state-warning px-1.5 py-0.5 rounded font-bold font-mono tabular-nums">
                    {m.similarityScore}%
                  </span>
                </div>
                <p className="text-[10px] text-fg-secondary mt-0.5 truncate">
                  Zoning: {m.zoning}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ArcGIS Spatial Geoprocessing HUD */}
      {showGeoprocessing && (
        <Suspense fallback={null}>
          <ArcGisSpatialGeoprocessingHUD
            isOpen={showGeoprocessing}
            onClose={() => setShowGeoprocessing(false)}
            center={
              centerCoordinate ||
              (mapRef.current?.getCenter()
                ? [mapRef.current.getCenter().lng, mapRef.current.getCenter().lat]
                : [18.4241, -33.9249])
            }
            activePolygon={activePolygon}
            dataProvenance={geoprocessingDataProvenance}
            onProvenanceChange={onGeoprocessingProvenanceChange}
            onSelectParcels={onSelectParcelsFromGeoprocessing}
            onBufferGenerated={onBufferGenerated}
            onOpenSpreadsheet={onOpenSpreadsheet}
            onCreateDeal={onCreateDeal}
          />
        </Suspense>
      )}
    </div>
  );
};
