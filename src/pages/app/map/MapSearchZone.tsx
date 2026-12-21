/**
 * ============================================================
 * FILE: src/pages/app/map/MapSearchZone.tsx
 * PURPOSE:
 *   Domain orchestrator zone for the top-center Dynamic Morphing Strip on /app/map.
 *   In idle mode, displays the Unified Global Command Bar (address, Erf, cadastre ID,
 *   and AI spatial natural language queries). When any tool is activated (Draw,
 *   Buffer, Measure, Selection), morphs into that tool's action parameter strip
 *   with an exit ('X') button to return to search mode.
 *
 * RESPONSIBILITIES:
 *   - Host Dynamic Morphing Strip at top-center of map canvas
 *   - Render Unified Global Command Bar in idle mode
 *   - Render active tool parameter strip in active mode
 *   - Coordinate with OmniSearchPalette (Cmd+K)
 *   - Render SpatialCommandBar when AI query builder is active
 *   - Enforce isolation: isolate and semantic z-index (--z-tool-strip)
 *
 * ARCHITECTURE ROLE:
 *   One of 4 extracted zone orchestrators composing MapPage.tsx.
 *
 * KEY ELEMENTS:
 *   - MapSearchZone (exported functional component)
 *   - MapSearchZoneProps interface
 *
 * DEPENDENCIES:
 * *   - react, lucide-react (Search, X, PenTool, Ruler, Layers, Filter)
 *   - @/components/ai/SpatialCommandBar
 *   - @/store/overlayRegistryStore (useOverlayRegistry)
 *
 * DATA FLOW:
 *   Input: Search state, active tool, selection handlers
 *   Output: Search query execution, tool deactivation, mode transitions
 *
 * CHANGE NOTES:
 *    - 2026-11-29 (unslop pass 8/9): search icon no longer scales on group hover -
 *     it now steps to primary-600 via transition-colors (M7). Morphing strip and
 *     AI Query button transition named properties, not transition-all (L17).
 *     Active-tool label moved to sentence case, normal tracking and 11px (L11).
 *   - 2026-11-07: Workstream 2 refactor: Refined Spatial Studio aesthetic (adaptive glassmorphism, surface-50/85 dark:surface-900/85, surface tokens, 44px touch targets), replaced text-white with text-surface-50, and ensured clear vertical spacing without collision.
 *   - 2026-11-07: Safe-area insets, mobile max-width clamping, 44px minimum touch targets, and focus-visible rings for WCAG 2.2 AA compliance.
 *
 * AI AGENT NOTES:
 *   - Must avoid colliding with the north map orientation or top controls.
 *   - Do not allow secondary floating search boxes to mount concurrently.
 * ============================================================
 */

import React from 'react';
import { Search, X, PenTool, Ruler, Layers, Filter } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SpatialCommandBar } from '@/components/ai/SpatialCommandBar';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';

export interface MapSearchZoneProps {
  showSpatialBuilder: boolean;
  setShowSpatialBuilder: (show: boolean) => void;
  onSpatialFiltersApplied: (filters: any) => void;
  activeToolName?: string | null;
  children?: React.ReactNode; // Tool parameter strip injected when in tool mode
}

export const MapSearchZone: React.FC<MapSearchZoneProps> = ({
  showSpatialBuilder,
  setShowSpatialBuilder,
  onSpatialFiltersApplied,
  children,
}) => {
  const activePrimaryTool = useOverlayRegistry((s) => s.activePrimaryTool);
  const setActivePrimaryTool = useOverlayRegistry((s) => s.setActivePrimaryTool);
  const isMobileSheetOpen = useOverlayRegistry((s) => s.isMobileSheetOpen);

  if (isMobileSheetOpen) {
    return null;
  }

  const isToolActive = activePrimaryTool !== 'none';

  return (
    <div
      data-zone="map-search"
      className="absolute top-[calc(env(safe-area-inset-top,0px)+0.375rem)] sm:top-[calc(env(safe-area-inset-top,0px)+0.75rem)] left-1/2 -translate-x-1/2 isolate z-[var(--z-tool-strip,30)] pointer-events-auto flex flex-col items-center gap-2 max-w-[calc(100vw-1rem)] w-[calc(100vw-1rem)] sm:max-w-2xl sm:w-auto px-2 sm:px-0"
    >
      {/* Dynamic Morphing Strip Container */}
      <div className="flex items-center gap-2 bg-surface-50/85 dark:bg-surface-900/85 backdrop-blur-md border border-surface-200/70 dark:border-surface-700/60 shadow-xl rounded-xl p-1.5 transition-[top] duration-300 w-full sm:w-auto overflow-x-auto sm:overflow-visible scrollbar-none">
        {!isToolActive ? (
          /* Mode A: Idle Global Command Bar */
          <div className="flex items-center gap-2 px-2 py-1">
            <button
              type="button"
              onClick={() =>
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }))
              }
              className="flex items-center gap-2.5 min-h-[44px] px-3 text-xs text-surface-500 dark:text-surface-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors cursor-pointer group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] rounded-xl"
              title="Search addresses, Erven, or prompt AI (⌘K)"
            >
              <Search
                className="w-4 h-4 text-primary-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors"
                aria-hidden="true"
              />
              <span className="font-medium hidden sm:inline truncate pr-4">
                Search Erf, address, or natural query
              </span>
              <span className="font-medium sm:hidden">Search GIS</span>
              <kbd
                aria-hidden="true"
                className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-surface-200/70 dark:border-surface-700/60 bg-surface-100 dark:bg-surface-800 text-[10px] font-mono tabular-nums text-surface-500"
              >
                ⌘K
              </kbd>
            </button>

            <div className="h-4 w-px bg-surface-200/70 dark:bg-surface-700/60" />

            {/* AI Spatial Query Trigger */}
            <button
              type="button"
              onClick={() => setShowSpatialBuilder(!showSpatialBuilder)}
              className={cn(
                'flex items-center gap-1.5 min-h-[44px] px-3 py-1 rounded-xl text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                showSpatialBuilder
                  ? 'bg-primary-600 text-surface-50 shadow-sm'
                  : 'text-surface-600 dark:text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800'
              )}
              aria-label={
                showSpatialBuilder
                  ? 'AI Query — Close spatial builder'
                  : 'AI Query — Toggle AI Spatial Filter'
              }
              title="AI Spatial Filter & Natural Query Builder"
            >
              {/* A plain filter glyph, not a sparkle: the button opens the spatial filter
                  builder, and a magic-wand icon promises something the tool does
                  not do. Same set, text-role colour. */}
              <Filter className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">AI Query</span>
            </button>
          </div>
        ) : (
          /* Mode B: Active Tool Parameter Strip */
          <div className="flex items-center gap-3 px-2 py-1 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center gap-2 text-[11px] font-bold tracking-normal text-primary-600 dark:text-primary-400">
              {activePrimaryTool === 'draw' && <PenTool className="w-4 h-4" />}
              {activePrimaryTool === 'measure' && <Ruler className="w-4 h-4" />}
              {activePrimaryTool === 'buffer' && <Layers className="w-4 h-4" />}
              <span>{activePrimaryTool} Active</span>
            </div>

            {/* Injected Tool Actions (Draw controls, Buffer radius slider, etc.) */}
            {children}

            <div className="h-4 w-px bg-surface-200/70 dark:bg-surface-700/60" />

            {/* Exit Tool Mode Button */}
            <button
              type="button"
              onClick={() => setActivePrimaryTool('none')}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl p-2 text-surface-400 hover:text-surface-700 dark:hover:text-surface-200 hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              aria-label="Exit Tool Mode"
              title="Exit Tool Mode (Escape)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Spatial Command Bar (AI Natural Language Queries) */}
      {showSpatialBuilder && (
        <div className="w-full max-w-2xl px-2 animate-in fade-in slide-in-from-top-2 duration-200">
          <SpatialCommandBar
            onFiltersApplied={onSpatialFiltersApplied}
            onClose={() => setShowSpatialBuilder(false)}
            className="w-full shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};
