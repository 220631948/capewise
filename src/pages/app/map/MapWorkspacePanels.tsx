/**
 * ============================================================
 * FILE: src/pages/app/map/MapWorkspacePanels.tsx
 * PURPOSE:
 *   Extracts the inline left discovery-panel accordions out of
 *   MapPage.tsx so the page no longer owns ~480 lines of inline
 *   JSX. MapPage remains the single source of state; this component
 *   is a pure presentational orchestrator receiving props and
 *   callbacks. Zero GIS, camera, selection, buffer, or API behavior
 *   changes — only layout/organization.
 *
 * RESPONSIBILITIES:
 *   - Collapsed-state quick-action rail (layers, search, municipal filters)
 *   - Expanded-state header (Universal GIS Lookup + Open Data / Table View)
 *   - Five collapsible accordion sections: Layers, Filters, Crime,
 *     System & Intelligence, Drawing & Measurement
 *
 * ARCHITECTURE ROLE:
 *   Presentational left-panel shell composed into MapPage via
 *   WorkspacePanelLayout.leftPanelContent.
 *
 * KEY ELEMENTS:
 *   - MapWorkspacePanels (default export)
 *   - MapWorkspacePanelsProps interface
 *
 * DEPENDENCIES:
 *   - React, lucide-react, motion/react, @/components/ui/* primitives
 *   - @/components/map/LayerPanel, @/components/map/FilterPanel
 *
 * DATA FLOW:
 *   Input: props (activeLayers, accordionOpen, handlers, etc.)
 *   Output: JSX only; no map instance access, no event listeners
 *
 * CHANGE NOTES:
 *    - 2026-11-29 (unslop pass 8/9): Suspense fallback copy shortened, ellipsis
 *     dropped (C2). Layer-count pill and the CADASTRE / crime-category /
 *     AI-STUDIO / ON-OFF / drawMode / HIGH-HOTSPOT state pills are now quiet
 *     sentence-case mono text with no fill (L2, L3) - pinned test strings are
 *     untouched, only the badges around them changed. Open Data / Table View drop
 *     hover:scale-105 in favour of a hover:bg step with transition-colors (L5).
 *     The System & Intelligence tile grid now leads with a full-width AI Command
 *     row instead of seven identical h-11 tiles (L6). Every remaining
 *     transition-all converted to transition-colors (L17).
 *   - 2026-11-07: Applied Refined Spatial Studio aesthetic (adaptive glassmorphism, micro-labels, section titles), harmonized all 5 accordions with badge counters and chevron rotations, enhanced quick canvas tools with active state highlighting and 44px min targets, eliminated dark:bg-surface-100 inversions.
 *   - 2026-11-07: Added min-44px touch targets, aria-expanded, and focus-visible rings for WCAG 2.2 AA mobile accessibility.
 *   - 2026-11-07: Converted LayerPanel and FilterPanel to React.lazy() to resolve [INEFFECTIVE_DYNAMIC_IMPORT] warnings.
 *   - Created 2026-11-07 from MapPage.tsx inline accordion block
 *     (MapPage.tsx:4165-4706). State and callbacks remain in MapPage.
 * AI AGENT NOTES:
 *   - Keep design tokens surface-*, primary-*, state-* only; no raw hex.
 *   - Do not add map instance access, window listeners, or GIS logic here.
 *   - Preserve all onClick/aria/title attributes exactly as in MapPage.
 * ============================================================
 */

import React, { Suspense, lazy, type Dispatch, type SetStateAction } from 'react';
import { type Annotation } from '@/hooks/useAnnotations';
import { type DrawMode } from '@/components/map/DrawToolbar';
import {
  Building2,
  Calculator,
  ChevronDown,
  FileSpreadsheet,
  Filter,
  Globe,
  Layers,
  Map as MapIcon,
  MapPin,
  Search,
  ShieldAlert,
  Video,
  Bot,
  Camera,
  Download,
  MessageSquare,
  Compass,
  PenTool,
  Box,
  Target,
  Ruler,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
const LayerPanel = lazy(() =>
  import('@/components/map/LayerPanel').then((m) => ({ default: m.LayerPanel }))
);
const FilterPanel = lazy(() =>
  import('@/components/map/FilterPanel').then((m) => ({ default: m.FilterPanel }))
);

export interface MapWorkspacePanelsProps {
  isExpanded: boolean;
  accordionOpen: {
    layers: boolean;
    algoliaSearch: boolean;
    filters: boolean;
    crime: boolean;
    system: boolean;
    drawing: boolean;
    controls: boolean;
  };
  setAccordionOpen: (
    next: (
      prev: MapWorkspacePanelsProps['accordionOpen']
    ) => MapWorkspacePanelsProps['accordionOpen']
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
  historicalYear: number | null;
  setHistoricalYear: (year: number | null) => void;
  layerOpacities: Record<string, number>;
  onOpacityChange: (layerId: string, opacity: number) => void;
  crimeCategory: 'burglary' | 'contact' | 'theft';
  setCrimeCategory: (cat: 'burglary' | 'contact' | 'theft') => void;
  onToggleSpatialBuilder: () => void;
  showSpatialBuilder: boolean;
  onToggleGisAgent: () => void;
  showGisAgent: boolean;
  onCaptureView: () => void;
  onToggleExportDialog: () => void;
  onToggleCollaborationPanel: () => void;
  showCollaborationPanel: boolean;
  showMarketChat: boolean;
  onToggleMarketChat: () => void;
  showPriceHeatmap: boolean;
  onTogglePriceHeatmap: () => void;
  setIsOpenDataModalOpen: (open: boolean) => void;
  setIsSpreadsheetOpen: (open: boolean) => void;
  setBookmarkDialogOpen: (open: boolean) => void;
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
  annotations: Array<{
    id: string;
    projectId: string | null;
    title: string;
    body?: string;
    imageUrl?: string;
    targetType: string;
    targetId: string;
    geometry?: any;
  }>;
  selectedDrawingId: string | null;
  editingNote: Annotation | null;
  drawingAnnotations: Annotation[];
  setEditingNote: Dispatch<SetStateAction<Annotation>>;
  setShowAnnotationEditor: (open: boolean) => void;
  onSaveAnnotation: (data: any) => void;
  onDeleteAnnotation: (id: string) => void;
  onOpenRatesCalculator?: () => void;
}

export const MapWorkspacePanels: React.FC<MapWorkspacePanelsProps> = ({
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
  onDeleteAnnotation,
  onOpenRatesCalculator,
}) => {
  const toggleAccordion = (key: keyof MapWorkspacePanelsProps['accordionOpen']) => {
    setAccordionOpen((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  if (!isExpanded) {
    return (
      <div className="flex-1 flex flex-col items-center py-4 gap-4 bg-surface-50 dark:bg-surface-900 border-r border-surface-200/70 dark:border-surface-700/60">
        <button
          onClick={() => {
            setIsPanelExpanded(true);
            toggleAccordion('layers');
          }}
          className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl text-surface-500 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring flex items-center justify-center"
          title="Active Layers & Stylers"
          aria-label="Expand and show layers"
        >
          <Layers className="w-5 h-5" />
        </button>
        <button
          onClick={() => {
            setIsPanelExpanded(true);
            toggleAccordion('algoliaSearch');
          }}
          className="min-h-[44px] min-w-[44px] p-2.5 rounded-xl text-surface-500 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring flex items-center justify-center"
          title="Algolia Parcel Search"
          aria-label="Expand and search parcels"
        >
          <MapIcon className="w-5 h-5" />
        </button>
        <button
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
      {/* Universal Search & Cadastre Data Workbench */}
      <div className="p-3.5 border-b border-surface-200/70 dark:border-surface-700/60 bg-surface-50/90 dark:bg-surface-900/90 backdrop-blur-md shrink-0 z-[var(--z-tool-strip,30)] relative space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium tracking-normal text-surface-500 dark:text-surface-400 font-mono">
            Universal GIS Lookup
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsOpenDataModalOpen(true)}
              title="Open City of Cape Town & Western Cape Open Data Portal Explorer"
              aria-label="Open Data — Open Data Portal Explorer"
              className="min-h-[44px] text-[11px] font-bold text-emerald-700 dark:text-emerald-300 hover:text-emerald-800 dark:hover:text-emerald-200 flex items-center gap-1.5 cursor-pointer bg-emerald-500/10 dark:bg-emerald-500/20 hover:bg-emerald-500/20 dark:hover:bg-emerald-500/25 px-2.5 py-1.5 rounded-xl border border-emerald-500/30 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Open Data</span>
            </button>
            <button
              type="button"
              onClick={() => setIsSpreadsheetOpen(true)}
              title="Open Cadastre Spreadsheet (Excel View)"
              aria-label="Table View — Open Cadastre Spreadsheet"
              className="min-h-[44px] text-[11px] font-bold text-primary-700 dark:text-primary-300 hover:text-primary-800 dark:hover:text-primary-200 flex items-center gap-1.5 cursor-pointer bg-primary-500/10 dark:bg-primary-500/20 hover:bg-primary-500/20 dark:hover:bg-primary-500/25 px-2.5 py-1.5 rounded-xl border border-primary-500/30 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Table View</span>
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={() =>
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }))
          }
          title="Search addresses, erven, layers (⌘K)"
          className="w-full flex items-center gap-3 px-3 min-h-[44px] py-2.5 bg-surface-100/80 dark:bg-surface-800/80 border border-surface-200/70 dark:border-surface-700/60 rounded-xl text-surface-600 dark:text-surface-400 hover:border-primary-400 transition-colors text-xs group shadow-2xs hover:shadow-xs cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          <span className="flex items-center gap-3 flex-1 min-w-0 text-left">
            <Search
              className="w-4 h-4 text-surface-400 group-hover:text-primary-500 transition-colors shrink-0"
              aria-hidden="true"
            />
            <span className="flex-1 text-left text-surface-600 dark:text-surface-300 font-medium truncate">
              Search addresses, erven, layers
            </span>
          </span>
          <kbd
            aria-hidden="true"
            className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded border border-surface-200/80 dark:border-surface-700/80 bg-surface-200/50 dark:bg-surface-800/50 text-[10px] font-mono font-medium text-surface-600 dark:text-surface-400 shadow-2xs pointer-events-none shrink-0 tabular-nums"
          >
            ⌘K
          </kbd>
        </button>
      </div>

      {/* Collapsible Accordion Components */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden divide-y divide-surface-200/70 dark:divide-surface-700/60 bg-surface-50/85 dark:bg-surface-900/85 backdrop-blur-md text-sm [&_*]:text-sm">
        {/* Accordion 1: Layers Content */}
        <div className="border-b border-surface-200/60 dark:border-surface-800/60">
          <button
            onClick={() => toggleAccordion('layers')}
            className="w-full flex items-center justify-between px-3 sm:px-4 py-3 min-h-[44px] hover:bg-surface-100/70 dark:hover:bg-surface-800/70 transition-colors font-medium text-sm text-surface-900 dark:text-surface-100 tracking-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset cursor-pointer"
            aria-expanded={accordionOpen.layers}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Layers className="w-4 h-4 text-primary-500 shrink-0" />
              <span className="min-w-0 leading-tight">Active Layers & Stylers</span>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono text-[11px] tabular-nums text-surface-500">
                {activeLayers.length}
              </span>
              <ChevronDown
                className={cn(
                  'w-4 h-4 text-surface-400 transition-transform duration-250',
                  accordionOpen.layers && 'rotate-180'
                )}
              />
            </div>
          </button>
          {accordionOpen.layers && (
            <div className="p-3 bg-surface-50/50 dark:bg-surface-900/50 border-t border-surface-200/60 dark:border-surface-800/60">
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
                  historicalYear={historicalYear}
                  setHistoricalYear={setHistoricalYear}
                  layerOpacities={layerOpacities}
                  onOpacityChange={onOpacityChange}
                />
              </Suspense>
            </div>
          )}
        </div>

        {/* Accordion 2: Advanced GIS Filters */}
        <div className="border-b border-surface-200/60 dark:border-surface-800/60">
          <button
            onClick={() => toggleAccordion('filters')}
            className="w-full flex items-center justify-between px-3 sm:px-4 py-3 min-h-[44px] hover:bg-surface-100/70 dark:hover:bg-surface-800/70 transition-colors font-medium text-sm text-surface-900 dark:text-surface-100 tracking-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset cursor-pointer"
            aria-expanded={accordionOpen.filters}
          >
            <span className="flex items-center gap-2 min-w-0">
              <Filter className="w-4 h-4 text-primary-500 shrink-0" />
              <span className="min-w-0 leading-tight">Advanced GIS Filters</span>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono text-[11px] tracking-normal text-surface-500">
                Cadastre
              </span>
              <ChevronDown
                className={cn(
                  'w-4 h-4 text-surface-400 transition-transform duration-250',
                  accordionOpen.filters && 'rotate-180'
                )}
              />
            </div>
          </button>
          {accordionOpen.filters && (
            <div className="p-3 bg-surface-50/50 dark:bg-surface-900/50 border-t border-surface-200/60 dark:border-surface-800/60">
              <Suspense
                fallback={<div className="p-4 text-xs text-surface-400">Loading filters</div>}
              >
                <FilterPanel
                  onClose={() => setFilterPanelOpen(false)}
                  onZoomToFit={onZoomToFitFilters}
                />
              </Suspense>
            </div>
          )}
        </div>

        {/* Accordion 3: Interactive SAPS Crime Selectors */}
        {activeLayers.includes('crime_heatmap') && (
          <div className="border-b border-surface-200/60 dark:border-surface-800/60">
            <button
              onClick={() => toggleAccordion('crime')}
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
                    'w-4 h-4 text-surface-400 transition-transform duration-250',
                    accordionOpen.crime && 'rotate-180'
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
                    onClick={() => setCrimeCategory('burglary')}
                    className={cn(
                      'w-full text-left text-xs font-semibold px-3 py-2.5 min-h-[44px] rounded-xl border transition-colors flex items-center justify-between cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                      crimeCategory === 'burglary'
                        ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/40 ring-1 ring-rose-500/30 shadow-xs'
                        : 'bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-surface-100'
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-rose-500" />
                      Residential Burglary
                    </span>
                    <span className="font-mono text-[11px] tracking-normal text-state-error tabular-nums">
                      High (hotspot)
                    </span>
                  </button>
                  <button
                    onClick={() => setCrimeCategory('contact')}
                    className={cn(
                      'w-full text-left text-xs font-semibold px-3 py-2.5 min-h-[44px] rounded-xl border transition-colors flex items-center justify-between cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                      crimeCategory === 'contact'
                        ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/40 ring-1 ring-amber-500/30 shadow-xs'
                        : 'bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-surface-100'
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-amber-500" />
                      Contact Crimes (SAPS)
                    </span>
                  </button>
                  <button
                    onClick={() => setCrimeCategory('theft')}
                    className={cn(
                      'w-full text-left text-xs font-semibold px-3 py-2.5 min-h-[44px] rounded-xl border transition-colors flex items-center justify-between cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                      crimeCategory === 'theft'
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/40 ring-1 ring-emerald-500/30 shadow-xs'
                        : 'bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-surface-100'
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                      Common Theft (SAPS)
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Accordion 4: System & Intelligence */}
        <div className="border-b border-surface-200/60 dark:border-surface-800/60">
          <button
            onClick={() => toggleAccordion('system')}
            className="w-full flex items-center justify-between px-3 sm:px-4 py-3 min-h-[44px] hover:bg-surface-100/70 dark:hover:bg-surface-800/70 transition-colors font-medium text-sm text-surface-900 dark:text-surface-100 tracking-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset cursor-pointer"
            aria-expanded={accordionOpen.system}
          >
            <span className="flex items-center gap-2 min-w-0">
              <span className="min-w-0 leading-tight">System & Intelligence</span>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono text-[11px] tracking-normal text-primary-600 dark:text-primary-400">
                AI studio
              </span>
              <ChevronDown
                className={cn(
                  'w-4 h-4 text-surface-400 transition-transform duration-250',
                  accordionOpen.system && 'rotate-180'
                )}
              />
            </div>
          </button>
          {accordionOpen.system && (
            <div className="p-3 bg-surface-50/50 dark:bg-surface-900/50 border-t border-surface-200/60 dark:border-surface-800/60 flex flex-col gap-2.5">
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onToggleSpatialBuilder}
                  className={cn(
                    'col-span-2 justify-start rounded-xl min-h-[44px] h-11 px-3.5 border shadow-xs flex items-center gap-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    showSpatialBuilder
                      ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-primary-500/40 ring-1 ring-primary-500/30'
                      : 'bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-primary-600 dark:hover:text-primary-400'
                  )}
                >
                  <span className="truncate">AI Command</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onToggleGisAgent}
                  className={cn(
                    'justify-start rounded-xl min-h-[44px] h-11 px-3.5 border shadow-xs flex items-center gap-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    showGisAgent
                      ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-primary-500/40 ring-1 ring-primary-500/30'
                      : 'bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-primary-600 dark:hover:text-primary-400'
                  )}
                >
                  <Bot className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                  <span className="truncate">Agent Studio</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onCaptureView}
                  className="justify-start rounded-xl min-h-[44px] h-11 px-3.5 bg-surface-50 dark:bg-surface-800/60 border-surface-200/70 dark:border-surface-700/60 text-surface-700 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-primary-600 dark:hover:text-primary-400 shadow-xs flex items-center gap-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <Camera className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                  <span className="truncate">Capture View</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onToggleExportDialog}
                  className="justify-start rounded-xl min-h-[44px] h-11 px-3.5 bg-surface-50 dark:bg-surface-800/60 border-surface-200/70 dark:border-surface-700/60 text-surface-700 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-emerald-600 dark:hover:text-emerald-400 shadow-xs flex items-center gap-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span className="truncate">Export Data</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onToggleCollaborationPanel}
                  className={cn(
                    'justify-start rounded-xl min-h-[44px] h-11 px-3.5 border shadow-xs flex items-center gap-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    showCollaborationPanel
                      ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/40 ring-1 ring-rose-500/30'
                      : 'bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-rose-600 dark:hover:text-rose-400'
                  )}
                >
                  <Video className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                  <span className="truncate">Spatial Meet</span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    onToggleMarketChat();
                  }}
                  className={cn(
                    'justify-start rounded-xl min-h-[44px] h-11 px-3.5 border shadow-xs flex items-center gap-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    showMarketChat
                      ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-primary-500/40 ring-1 ring-primary-500/30'
                      : 'bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-primary-600 dark:hover:text-primary-400'
                  )}
                >
                  <MessageSquare className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                  <span className="truncate">Market Chat</span>
                </Button>
                {onOpenRatesCalculator && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={onOpenRatesCalculator}
                    className="col-span-2 justify-start rounded-xl min-h-[44px] h-11 px-3.5 bg-surface-50 dark:bg-surface-800/60 border-surface-200/70 dark:border-surface-700/60 text-surface-700 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-primary-600 dark:hover:text-primary-400 shadow-xs flex items-center gap-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <Calculator className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                    <span className="truncate">Rates Calculator (FY2026/27)</span>
                  </Button>
                )}
              </div>

              <div className="h-px bg-surface-200/70 dark:bg-surface-700/60 mx-1 my-0.5" />

              <button
                type="button"
                onClick={onTogglePriceHeatmap}
                className={cn(
                  'w-full text-xs font-semibold px-3 py-2.5 min-h-[44px] rounded-xl border transition-colors flex items-center justify-between cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  showPriceHeatmap
                    ? 'border-amber-400/60 text-amber-800 dark:text-amber-300 bg-amber-500/10 shadow-xs ring-1 ring-amber-500/30'
                    : 'bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-surface-100'
                )}
              >
                <span className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>Price Valuation Heatmap</span>
                </span>
                <span
                  className={cn(
                    'font-mono text-[11px] tracking-normal',
                    showPriceHeatmap
                      ? 'text-amber-800 dark:text-amber-300'
                      : 'text-surface-500 dark:text-surface-400'
                  )}
                >
                  {showPriceHeatmap ? 'On' : 'Off'}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Accordion 5: Drawing & Measurement Tools */}
        <div className="border-b border-surface-200/60 dark:border-surface-800/60">
          <button
            onClick={() => toggleAccordion('drawing')}
            className="w-full flex items-center justify-between px-3 sm:px-4 py-3 min-h-[44px] hover:bg-surface-100/70 dark:hover:bg-surface-800/70 transition-colors font-medium text-sm text-surface-900 dark:text-surface-100 tracking-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-inset cursor-pointer"
            aria-expanded={accordionOpen.drawing}
          >
            <span className="flex items-center gap-2 min-w-0">
              <PenTool className="w-4 h-4 text-primary-500 shrink-0" />
              <span className="min-w-0 leading-tight">Drawing & Measurement</span>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              {drawMode ? (
                <span className="font-mono text-[11px] tracking-normal text-primary-600 dark:text-primary-400">
                  {drawMode}
                </span>
              ) : (
                <span className="font-mono text-[11px] tabular-nums text-surface-500">
                  {drawingAnnotations.length}
                </span>
              )}
              <ChevronDown
                className={cn(
                  'w-4 h-4 text-surface-400 transition-transform duration-250',
                  accordionOpen.drawing && 'rotate-180'
                )}
              />
            </div>
          </button>
          {accordionOpen.drawing && (
            <div className="p-3 bg-surface-50/50 dark:bg-surface-900/50 border-t border-surface-200/60 dark:border-surface-800/60 flex flex-col gap-3">
              <span className="text-[11px] font-semibold text-surface-500 px-1">
                Quick canvas tools:
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={onSelectDistance}
                  aria-pressed={drawMode === 'line'}
                  aria-label="Draw distance measurement line"
                  className={cn(
                    'flex items-center gap-2 px-3 py-2.5 min-h-[44px] min-w-[44px] rounded-xl text-xs font-semibold border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    drawMode === 'line'
                      ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-primary-500/40 ring-1 ring-primary-500/30 shadow-xs'
                      : 'bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-surface-100'
                  )}
                >
                  <Ruler className="w-4 h-4 text-primary-500 shrink-0" />
                  <span>Distance</span>
                </button>
                <button
                  type="button"
                  onClick={onSelectArea}
                  aria-pressed={drawMode === 'polygon'}
                  aria-label="Draw polygon area"
                  className={cn(
                    'flex items-center gap-2 px-3 py-2.5 min-h-[44px] min-w-[44px] rounded-xl text-xs font-semibold border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    drawMode === 'polygon'
                      ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border-primary-500/40 ring-1 ring-primary-500/30 shadow-xs'
                      : 'bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-surface-100'
                  )}
                >
                  <Box className="w-4 h-4 text-primary-500 shrink-0" />
                  <span>Area Poly</span>
                </button>
                <button
                  type="button"
                  onClick={onSelectRadius}
                  aria-pressed={drawMode === 'radius'}
                  aria-label="Draw radius buffer circle"
                  className={cn(
                    'flex items-center gap-2 px-3 py-2.5 min-h-[44px] min-w-[44px] rounded-xl text-xs font-semibold border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    drawMode === 'radius'
                      ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/40 ring-1 ring-amber-500/30 shadow-xs'
                      : 'bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-surface-100'
                  )}
                >
                  <Target className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>Radius</span>
                </button>
                <button
                  type="button"
                  onClick={onSelectPoint}
                  aria-pressed={drawMode === 'point'}
                  aria-label="Drop point note marker"
                  className={cn(
                    'flex items-center gap-2 px-3 py-2.5 min-h-[44px] min-w-[44px] rounded-xl text-xs font-semibold border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    drawMode === 'point'
                      ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/40 ring-1 ring-rose-500/30 shadow-xs'
                      : 'bg-surface-50 dark:bg-surface-800/60 text-surface-700 dark:text-surface-300 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-900 dark:hover:text-surface-100'
                  )}
                >
                  <MapPin className="w-4 h-4 text-rose-500 shrink-0" />
                  <span>Point Note</span>
                </button>
              </div>

              {/* Inline Style & Annotation Editors for Drawings */}
              {selectedDrawingId && editingNote && (
                <div className="flex flex-col gap-2.5 bg-surface-50/80 dark:bg-surface-800/80 border border-surface-200/70 dark:border-surface-700/60 rounded-xl p-3 shadow-inner">
                  {editingNote && (
                    <Suspense fallback={null}>
                      <button
                        type="button"
                        onClick={() => setShowAnnotationEditor(true)}
                        className="w-full text-left py-2 px-3 min-h-[44px] flex items-center text-xs font-medium text-surface-700 dark:text-surface-300 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-surface-100 dark:hover:bg-surface-700/60 rounded-xl transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <Compass className="w-3.5 h-3.5 mr-1.5" />
                        Edit Annotation
                      </button>
                    </Suspense>
                  )}
                </div>
              )}

              {/* Inline list of existing annotations for this drawing */}
              {selectedDrawingId && drawingAnnotations.length > 0 && (
                <div className="w-full max-h-[40vh] overflow-y-auto space-y-2 pb-2 scrollbar-hide border-t border-surface-200/60 dark:border-surface-800/60 pt-2.5">
                  <h4 className="text-[11px] font-semibold text-surface-500 px-1 py-0.5">
                    Linked notes ({drawingAnnotations.length})
                  </h4>
                  <Suspense fallback={null}>
                    {drawingAnnotations.map((anno) => (
                      <button
                        key={anno.id}
                        type="button"
                        onClick={() => {
                          setEditingNote(anno);
                          setShowAnnotationEditor(true);
                        }}
                        className="w-full text-left py-2 px-3 min-h-[44px] flex items-center rounded-xl text-xs text-surface-700 dark:text-surface-300 hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors cursor-pointer border border-transparent hover:border-surface-200/70 dark:border-surface-700/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        {anno.title || 'Untitled note'}
                      </button>
                    ))}
                  </Suspense>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
};
