/**
 * ============================================================
 * FILE: src/pages/app/map/MapWorkspacePanels.tsx
 * PURPOSE:
 *   Presentational left-rail Layers & Cadastre panel composed into
 *   MapPage via LeftDiscoveryRail.layerPanelContent. Renders only
 *   Open Data access, Active Layers & Stylers (including the Price
 *   Valuation Heatmap overlay toggle), and conditional SAPS Crime
 *   Category controls.
 *
 * RESPONSIBILITIES:
 *   - Collapsed-state quick-action rail (layers, search, municipal filters)
 *   - Expanded-state header (Universal GIS Lookup + Open Data explorer trigger)
 *   - Active Layers & Stylers accordion (LayerPanel + Price Valuation Heatmap)
 *   - Conditional SAPS Crime Category accordion (when crime_heatmap is active)
 *
 * ARCHITECTURE ROLE:
 *   Presentational left-panel shell composed into MapPage via
 *   LeftDiscoveryRail.layerPanelContent.
 *
 * KEY ELEMENTS:
 *   - MapWorkspacePanels (named export, wrapped in React.memo)
 *   - MapWorkspacePanelsProps interface
 *
 * DEPENDENCIES:
 *   - React, lucide-react
 *   - @/components/map/LayerPanel (React.lazy)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: props (activeLayers, accordionOpen, layer & heatmap handlers)
 *   Output: JSX only; no map instance access, no event listeners
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Pruned duplicate Advanced GIS Filters, System & Intelligence,
 *     Drawing & Measurement accordions, and duplicate Table View button. Moved
 *     Price Valuation Heatmap into Active Layers & Stylers so Layers & Cadastre
 *     owns layer controls and Open Data access exclusively.
 *   - 2026-11-29 (unslop pass 8/9): Suspense fallback copy shortened, ellipsis
 *     dropped (C2). Quiet sentence-case mono text for counters and state text.
 *   - 2026-11-07: Added min-44px touch targets, aria-expanded, and focus-visible
 *     rings for WCAG 2.2 AA mobile accessibility.
 *   - 2026-11-07: Converted LayerPanel to React.lazy().
 *
 * AI AGENT NOTES:
 *   - Keep design tokens surface-*, primary-*, state-* only; no raw hex.
 *   - Do not add map instance access, window listeners, or GIS logic here.
 *   - Do not mount FilterPanel, drawing tools, or system utilities here — each
 *     tool owns a single canonical entry point on /app/map.
 * ============================================================
 */

import React, { Suspense, lazy, Dispatch, SetStateAction } from "react";
import {
  Building2,
  ChevronDown,
  Globe,
  Layers,
  Map as MapIcon,
  ShieldAlert,
} from "lucide-react";
import type { DrawMode } from "@/components/map/DrawToolbar";
import type { Annotation } from "@/hooks/useAnnotations";
import { cn } from "@/lib/utils";
import { DisclosureButton } from "@/components/ui/DisclosureButton";
import { ToggleButton } from "@/components/ui/ToggleButton";

const LayerPanel = lazy(() =>
  import("@/components/map/LayerPanel").then((m) => ({ default: m.LayerPanel }))
);

export interface MapWorkspacePanelsProps {
  isExpanded: boolean;
  accordionOpen: {
    layers: boolean;
    algoliaSearch?: boolean;
    crime: boolean;
  };
  setAccordionOpen: (
    next: (
      prev: MapWorkspacePanelsProps["accordionOpen"]
    ) => MapWorkspacePanelsProps["accordionOpen"]
  ) => void;
  activeLayers: string[];
  selectedLayerId: string | null;
  onSelectLayer: (layerId: string | null) => void;
  onToggleLayer: (layerId: string) => void;
  onReorderActiveLayers: (layers: string[]) => void;
  baseMap: string;
  setBaseMap: (baseMap: string) => void;
  is3DMap: boolean;
  setIs3DMap: (is3D: boolean) => void;
  mapTheme: string;
  setMapTheme: (theme: string) => void;
  showHillshade: boolean;
  setShowHillshade: (show: boolean) => void;
  showProjectPulse: boolean;
  setShowProjectPulse: (show: boolean) => void;
  showSuburbChoropleth?: boolean;
  setShowSuburbChoropleth?: (show: boolean) => void;
  suburbChoroplethLoading?: boolean;
  suburbChoroplethError?: string | null;
  importedLayersLoading?: boolean;
  historicalYear: number | null;
  setHistoricalYear: (year: number | null) => void;
  layerOpacities: Record<string, number>;
  onOpacityChange: (layerId: string, opacity: number) => void;
  crimeCategory: "burglary" | "contact" | "theft";
  setCrimeCategory: (cat: "burglary" | "contact" | "theft") => void;
  showPriceHeatmap: boolean;
  onTogglePriceHeatmap: () => void;
  setIsOpenDataModalOpen: (open: boolean) => void;
  setIsPanelExpanded: (expanded: boolean) => void;
  setFilterPanelOpen: (open: boolean) => void;
  setFilterAccordion: (open: boolean) => void;
  onZoomToFitFilters: () => void;
  drawMode?: DrawMode;
  onSelectDistance?: () => void;
  onSelectArea?: () => void;
  onSelectRadius?: () => void;
  onSelectPoint?: () => void;
  projects: Array<{ id: string; title: string }>;
  annotations: Array<{ id: string; projectId: string | null; title: string; body?: string; imageUrl?: string; targetType: string; targetId: string; geometry?: any }>;
  selectedDrawingId: string | null;
  editingNote: Annotation | null;
  drawingAnnotations: Annotation[];
  setEditingNote: Dispatch<SetStateAction<Annotation>>;
  setShowAnnotationEditor: (open: boolean) => void;
  onSaveAnnotation: (data: any) => void;
  onOpenRatesCalculator?: () => void;
  onToggleSpatialBuilder?: () => void;
  showSpatialBuilder?: boolean;
  onToggleGisAgent?: () => void;
  showGisAgent?: boolean;
  onCaptureView?: () => void;
  onToggleExportDialog?: () => void;
  onToggleCollaborationPanel?: () => void;
  showCollaborationPanel?: boolean;
  showMarketChat?: boolean;
  onToggleMarketChat?: () => void;
  setIsSpreadsheetOpen?: (open: boolean) => void;
  setBookmarkDialogOpen?: (open: boolean) => void;
}

export const MapWorkspacePanels = React.memo<MapWorkspacePanelsProps>(({
  isExpanded,
  accordionOpen,
  setAccordionOpen,
  activeLayers,
  selectedLayerId,
  onSelectLayer,
  onToggleLayer,
  onReorderActiveLayers,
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
  showSuburbChoropleth,
  setShowSuburbChoropleth,
  suburbChoroplethLoading,
  suburbChoroplethError,
  importedLayersLoading,
  historicalYear,
  setHistoricalYear,
  layerOpacities,
  onOpacityChange,
  crimeCategory,
  setCrimeCategory,
  onToggleSpatialBuilder,
  showSpatialBuilder,
  onToggleGisAgent,
  showGisAgent,
  onCaptureView,
  onToggleExportDialog,
  onToggleCollaborationPanel,
  showCollaborationPanel,
  showMarketChat,
  onToggleMarketChat,
  showPriceHeatmap,
  onTogglePriceHeatmap,
  setIsOpenDataModalOpen,
  setIsSpreadsheetOpen,
  setBookmarkDialogOpen,
  setIsPanelExpanded,
  setFilterPanelOpen,
  setFilterAccordion,
  onZoomToFitFilters,
  drawMode,
  onSelectDistance,
  onSelectArea,
  onSelectRadius,
  onSelectPoint,
  projects,
  annotations,
  selectedDrawingId,
  editingNote,
  drawingAnnotations,
  setEditingNote,
  setShowAnnotationEditor,
  onSaveAnnotation,
  onOpenRatesCalculator,
}) => {
  const toggleAccordion = (key: keyof MapWorkspacePanelsProps["accordionOpen"]) => {
    setAccordionOpen(prev => ({ ...prev, [key]: !prev[key] }));
  };

  if (!isExpanded) {
    return (
      <div className="flex-1 flex flex-col items-center py-4 gap-4 bg-canvas border-r border-border-default">
        <DisclosureButton
          expanded={isExpanded}
          onClick={() => {
            setIsPanelExpanded(true);
            toggleAccordion("layers");
          }}
          className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl text-fg-secondary hover:text-primary-600 dark:hover:text-primary-400 hover:bg-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring flex items-center justify-center"
          title="Active Layers & Stylers"
          aria-label="Expand and show layers"
        >
          <Layers className="w-5 h-5" />
        </DisclosureButton>
        <DisclosureButton
          expanded={isExpanded}
          onClick={() => {
            setIsPanelExpanded(true);
            toggleAccordion("algoliaSearch");
          }}
          className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl text-fg-secondary hover:text-primary-600 dark:hover:text-primary-400 hover:bg-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring flex items-center justify-center"
          title="Algolia Parcel Search"
          aria-label="Expand and search parcels"
        >
          <MapIcon className="w-5 h-5" />
        </DisclosureButton>
        <button
          type="button"
          onClick={() => {
            setIsPanelExpanded(true);
          }}
          className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl text-fg-secondary hover:text-primary-600 dark:hover:text-primary-400 hover:bg-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring flex items-center justify-center"
          title="Municipal Valuation Filters"
          aria-label="Expand municipal filters"
        >
          <Building2 className="w-5 h-5" />
        </button>
      </div>
    );
  }

  return (
      <>
        {/* Universal GIS Lookup & Open Data Access */}
        <div className="p-3.5 border-b border-border-default bg-canvas/95 backdrop-blur-md shrink-0 z-[var(--z-tool-strip,30)] relative space-y-2">
          <div className="flex flex-col gap-2">
            <span className="text-[11px] font-medium tracking-normal text-fg-secondary font-mono whitespace-nowrap truncate">
              Universal GIS Lookup
            </span>
            <button
              type="button"
              onClick={() => setIsOpenDataModalOpen(true)}
              title="Open City of Cape Town & Western Cape Open Data Portal Explorer"
              aria-label="Open Data — Open Data Portal Explorer"
              className="w-full justify-center min-h-[44px] text-[11px] font-bold text-primary-700 dark:text-primary-300 hover:text-primary-800 dark:hover:text-primary-200 flex items-center gap-1.5 cursor-pointer bg-primary-500/10 dark:bg-primary-500/20 hover:bg-primary-500/20 dark:hover:bg-primary-500/25 px-2.5 py-1.5 rounded-xl border border-primary-500/30 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring whitespace-nowrap"
            >
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span>Open Data</span>
            </button>
          </div>
        </div>

        {/* Collapsible Layer Sections */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden divide-y divide-border-default bg-canvas/90 backdrop-blur-md text-sm [&_*]:text-sm">
          {/* Accordion 1: Active Layers & Stylers (includes Price Valuation Heatmap) */}
          <div className="border-b border-border-default">
            <button
              type="button"
              onClick={() => toggleAccordion("layers")}
              className="w-full flex items-center justify-between px-3 sm:px-4 py-3 min-h-[44px] hover:bg-muted transition-colors font-medium text-sm text-fg-primary tracking-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset cursor-pointer"
              aria-expanded={accordionOpen.layers}
            >
              <span className="flex items-center gap-2 min-w-0">
                <Layers className="w-4 h-4 text-primary-500 shrink-0" />
                <span className="min-w-0 leading-tight">
                  Active Layers & Stylers
                </span>
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono text-[11px] tabular-nums text-fg-secondary">
                  {activeLayers.length}
                </span>
                <ChevronDown
                  className={cn(
                    "w-4 h-4 text-fg-secondary transition-transform duration-250",
                    accordionOpen.layers && "rotate-180"
                  )}
                />
              </div>
            </button>
            {accordionOpen.layers && (
              <div className="p-3 bg-elevated/60 border-t border-border-default space-y-3">
                <button
                  type="button"
                  onClick={onTogglePriceHeatmap}
                  aria-pressed={showPriceHeatmap}
                  className={cn(
                    "w-full text-xs font-semibold px-3 py-2.5 min-h-[44px] rounded-xl border transition-colors flex items-center justify-between gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                    showPriceHeatmap
                      ? "border-state-warning-border text-state-warning bg-state-warning-bg shadow-xs ring-1 ring-state-warning/30"
                      : "bg-elevated text-fg-secondary border-border-default hover:bg-muted hover:text-fg-primary"
                  )}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Layers className="w-4 h-4 text-state-warning shrink-0" />
                    <span className="truncate">Price Valuation Heatmap</span>
                  </span>
                  <span
                    className={cn(
                      "font-mono text-[11px] tracking-normal shrink-0",
                      showPriceHeatmap
                        ? "text-state-warning"
                        : "text-fg-secondary"
                    )}
                  >
                    {showPriceHeatmap ? "On" : "Off"}
                  </span>
                </button>

                <Suspense fallback={null}>
                  <LayerPanel
                    activeLayers={activeLayers}
                    selectedLayerId={selectedLayerId}
                    onSelectLayer={onSelectLayer}
                    onToggleLayer={onToggleLayer}
                    onReorderActiveLayers={onReorderActiveLayers}
                    baseMap={baseMap}
                    setBaseMap={setBaseMap}
                    is3DMap={is3DMap}
                    setIs3DMap={setIs3DMap}
                    mapTheme={mapTheme}
                    setMapTheme={setMapTheme}
                    showHillshade={showHillshade}
                    setShowHillshade={setShowHillshade}
                    showProjectPulse={showProjectPulse}
                    setShowProjectPulse={setShowProjectPulse}
                    showSuburbChoropleth={showSuburbChoropleth}
                    setShowSuburbChoropleth={setShowSuburbChoropleth}
                    suburbChoroplethLoading={suburbChoroplethLoading}
                    suburbChoroplethError={suburbChoroplethError}
                    importedLayersLoading={importedLayersLoading}
                    historicalYear={historicalYear}
                    setHistoricalYear={setHistoricalYear}
                    layerOpacities={layerOpacities}
                    onOpacityChange={onOpacityChange}
                  />
                </Suspense>
              </div>
            )}
          </div>

          {/* Accordion 2: Interactive SAPS Crime Selectors (conditional) */}
          {activeLayers.includes("crime_heatmap") && (
            <div className="border-b border-border-default">
              <button
                type="button"
                onClick={() => toggleAccordion("crime")}
                className="w-full flex items-center justify-between px-3 sm:px-4 py-3 min-h-[44px] hover:bg-muted transition-colors font-medium text-sm text-fg-primary tracking-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset cursor-pointer"
                aria-expanded={accordionOpen.crime}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <ShieldAlert className="w-4 h-4 text-state-error shrink-0" />
                  <span className="min-w-0 truncate">SAPS Crime Category</span>
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-[11px] tracking-normal text-state-error">
                    {crimeCategory}
                  </span>
                  <ChevronDown
                    className={cn(
                      "w-4 h-4 text-fg-secondary transition-transform duration-250",
                      accordionOpen.crime && "rotate-180"
                    )}
                  />
                </div>
              </button>
              {accordionOpen.crime && (
                <div className="p-3 bg-elevated/60 border-t border-border-default flex flex-col gap-2">
                  <span className="text-[11px] font-semibold text-fg-secondary px-1">
                    Select stat profile:
                  </span>
                  <div className="grid grid-cols-1 gap-1.5">
                    <ToggleButton
                      variant="unstyled"
                      pressed={crimeCategory === "burglary"}
                      onClick={() => setCrimeCategory("burglary")}
                      className={cn(
                        "w-full text-left text-xs font-semibold px-3 py-2.5 min-h-[44px] rounded-xl border transition-colors flex items-center justify-between cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                        crimeCategory === "burglary"
                          ? "bg-state-error-bg text-state-error border-state-error-border ring-1 ring-state-error/30 shadow-xs"
                          : "bg-elevated text-fg-secondary border-border-default hover:bg-muted hover:text-fg-primary"
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-state-error" />
                        Residential Burglary
                      </span>
                      <span className="font-mono text-[11px] tracking-normal text-state-error tabular-nums">
                        High (hotspot)
                      </span>
                    </ToggleButton>
                    <ToggleButton
                      variant="unstyled"
                      pressed={crimeCategory === "contact"}
                      onClick={() => setCrimeCategory("contact")}
                      className={cn(
                        "w-full text-left text-xs font-semibold px-3 py-2.5 min-h-[44px] rounded-xl border transition-colors flex items-center justify-between cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                        crimeCategory === "contact"
                          ? "bg-state-warning-bg text-state-warning border-state-warning-border ring-1 ring-state-warning/30 shadow-xs"
                          : "bg-elevated text-fg-secondary border-border-default hover:bg-muted hover:text-fg-primary"
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-state-warning" />
                        Contact Crimes (SAPS)
                      </span>
                    </ToggleButton>
                    <ToggleButton
                      variant="unstyled"
                      pressed={crimeCategory === "theft"}
                      onClick={() => setCrimeCategory("theft")}
                      className={cn(
                        "w-full text-left text-xs font-semibold px-3 py-2.5 min-h-[44px] rounded-xl border transition-colors flex items-center justify-between cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                        crimeCategory === "theft"
                          ? "bg-state-success-bg text-state-success border-state-success-border ring-1 ring-state-success/30 shadow-xs"
                          : "bg-elevated text-fg-secondary border-border-default hover:bg-muted hover:text-fg-primary"
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-state-success" />
                        Common Theft (SAPS)
                      </span>
                    </ToggleButton>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </>
    );
  }
);

MapWorkspacePanels.displayName = "MapWorkspacePanels";
