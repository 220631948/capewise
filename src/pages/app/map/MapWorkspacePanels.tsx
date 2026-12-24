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

import React, { Suspense, lazy } from "react";
import {
  Building2,
  ChevronDown,
  Globe,
  Layers,
  Map as MapIcon,
  ShieldAlert,
} from "lucide-react";
import { cn } from "@/lib/utils";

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
}

export const MapWorkspacePanels = React.memo<MapWorkspacePanelsProps>(
  ({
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
    showPriceHeatmap,
    onTogglePriceHeatmap,
    setIsOpenDataModalOpen,
    setIsPanelExpanded,
  }) => {
    const toggleAccordion = (
      key: keyof MapWorkspacePanelsProps["accordionOpen"]
    ) => {
      setAccordionOpen((prev) => ({ ...prev, [key]: !prev[key] }));
    };

    if (!isExpanded) {
      return (
        <div className="flex-1 flex flex-col items-center py-4 gap-4 bg-surface-50 dark:bg-surface-900 border-r border-surface-200/70 dark:border-surface-700/60">
          <button
            type="button"
            onClick={() => {
              setIsPanelExpanded(true);
              toggleAccordion("layers");
            }}
            className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl text-surface-500 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring flex items-center justify-center"
            title="Active Layers & Stylers"
            aria-label="Expand and show layers"
          >
            <Layers className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPanelExpanded(true);
              toggleAccordion("algoliaSearch");
            }}
            className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl text-surface-500 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring flex items-center justify-center"
            title="Algolia Parcel Search"
            aria-label="Expand and search parcels"
          >
            <MapIcon className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setIsPanelExpanded(true);
            }}
            className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl text-surface-500 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring flex items-center justify-center"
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
        <div className="p-3.5 border-b border-surface-200/70 dark:border-surface-700/60 bg-surface-50/90 dark:bg-surface-900/90 backdrop-blur-md shrink-0 z-[var(--z-tool-strip,30)] relative space-y-2">
          <div className="flex flex-col gap-2">
            <span className="text-[11px] font-medium tracking-normal text-surface-500 dark:text-surface-400 font-mono whitespace-nowrap truncate">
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
        <div className="flex-1 overflow-y-auto overflow-x-hidden divide-y divide-surface-200/70 dark:divide-surface-700/60 bg-surface-50/85 dark:bg-surface-900/85 backdrop-blur-md text-sm [&_*]:text-sm">
          {/* Accordion 1: Active Layers & Stylers (includes Price Valuation Heatmap) */}
          <div className="border-b border-surface-200/60 dark:border-surface-800/60">
            <button
              type="button"
              onClick={() => toggleAccordion("layers")}
              className="w-full flex items-center justify-between px-3 sm:px-4 py-3 min-h-[44px] hover:bg-surface-100/70 dark:hover:bg-surface-800/70 transition-colors font-medium text-sm text-surface-900 dark:text-surface-100 tracking-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset cursor-pointer"
              aria-expanded={accordionOpen.layers}
            >
              <span className="flex items-center gap-2 min-w-0">
                <Layers className="w-4 h-4 text-primary-500 shrink-0" />
                <span className="min-w-0 leading-tight">
                  Active Layers & Stylers
                </span>
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono text-[11px] tabular-nums text-surface-500">
                  {activeLayers.length}
                </span>
                <ChevronDown
                  className={cn(
                    "w-4 h-4 text-surface-400 transition-transform duration-250",
                    accordionOpen.layers && "rotate-180"
                  )}
                />
              </div>
            </button>
            {accordionOpen.layers && (
              <div className="p-3 bg-surface-50/50 dark:bg-surface-900/50 border-t border-surface-200/60 dark:border-surface-800/60 space-y-3">
                <button
                  type="button"
                  onClick={onTogglePriceHeatmap}
                  aria-pressed={showPriceHeatmap}
                  className={cn(
                    "w-full text-xs font-semibold px-3 py-2.5 min-h-[44px] rounded-xl border transition-colors flex items-center justify-between gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                    showPriceHeatmap
                      ? "border-state-warning/50 text-state-warning bg-state-warning/10 shadow-xs ring-1 ring-state-warning/30"
                      : "bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-surface-100"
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
                        : "text-surface-500 dark:text-surface-400"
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
            <div className="border-b border-surface-200/60 dark:border-surface-800/60">
              <button
                type="button"
                onClick={() => toggleAccordion("crime")}
                className="w-full flex items-center justify-between px-3 sm:px-4 py-3 min-h-[44px] hover:bg-surface-100/70 dark:hover:bg-surface-800/70 transition-colors font-medium text-sm text-surface-900 dark:text-surface-100 tracking-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset cursor-pointer"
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
                      "w-4 h-4 text-surface-400 transition-transform duration-250",
                      accordionOpen.crime && "rotate-180"
                    )}
                  />
                </div>
              </button>
              {accordionOpen.crime && (
                <div className="p-3 bg-surface-50/50 dark:bg-surface-900/50 border-t border-surface-200/60 dark:border-surface-800/60 flex flex-col gap-2">
                  <span className="text-[11px] font-semibold text-surface-500 px-1">
                    Select stat profile:
                  </span>
                  <div className="grid grid-cols-1 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCrimeCategory("burglary")}
                      className={cn(
                        "w-full text-left text-xs font-semibold px-3 py-2.5 min-h-[44px] rounded-xl border transition-colors flex items-center justify-between cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                        crimeCategory === "burglary"
                          ? "bg-state-error/10 text-state-error border-state-error/40 ring-1 ring-state-error/30 shadow-xs"
                          : "bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-surface-100"
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-state-error" />
                        Residential Burglary
                      </span>
                      <span className="font-mono text-[11px] tracking-normal text-state-error tabular-nums">
                        High (hotspot)
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCrimeCategory("contact")}
                      className={cn(
                        "w-full text-left text-xs font-semibold px-3 py-2.5 min-h-[44px] rounded-xl border transition-colors flex items-center justify-between cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                        crimeCategory === "contact"
                          ? "bg-state-warning/10 text-state-warning border-state-warning/40 ring-1 ring-state-warning/30 shadow-xs"
                          : "bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-surface-100"
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-state-warning" />
                        Contact Crimes (SAPS)
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setCrimeCategory("theft")}
                      className={cn(
                        "w-full text-left text-xs font-semibold px-3 py-2.5 min-h-[44px] rounded-xl border transition-colors flex items-center justify-between cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                        crimeCategory === "theft"
                          ? "bg-state-success/10 text-state-success border-state-success/40 ring-1 ring-state-success/30 shadow-xs"
                          : "bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-surface-100"
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-state-success" />
                        Common Theft (SAPS)
                      </span>
                    </button>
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
