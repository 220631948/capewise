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
 *   - 2027-01-01: Coordinated top-bar horizontal clearance with MapWorkbenchActions
 *     so AI Command, active tool strip (Exit Tool Mode), and Export never overlap at
 *     1280x800 or 1024x768; added Route icon for corridor active tool state.
 *   - 2026-12-27: Left-aligned [data-zone="map-search"] below sm to prevent mobile overlap with MapWorkbenchActions, scoped pointer-events to interactive children, and bounded mobile tool strip width.
 *   - 2026-12-26: Converted SpatialCommandBar to React.lazy() wrapped in a local Suspense boundary so geminiService is deferred off MapPage initial load.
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

import React, { Suspense, lazy } from "react";
import { X, PenTool, Ruler, Layers, Route, Sparkles } from "lucide-react";
const SpatialCommandBar = lazy(() =>
  import("@/components/ai/SpatialCommandBar").then((m) => ({ default: m.SpatialCommandBar }))
);
import { useOverlayRegistry } from "@/store/overlayRegistryStore";
import { useOptionalMapWorkspace } from "./MapWorkspaceContext";
import { cn } from "@/lib/utils";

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
  const setActivePrimaryTool = useOverlayRegistry(
    (s) => s.setActivePrimaryTool,
  );
  const isMobileSheetOpen = useOverlayRegistry((s) => s.isMobileSheetOpen);
  const workspace = useOptionalMapWorkspace();
  const rightOffset = workspace?.rightOffset ?? 0;

  const isToolActive = activePrimaryTool !== "none";

  if (isMobileSheetOpen) {
    return null;
  }

  return (
    <div
      data-zone="map-search"
      style={
        rightOffset > 0
          ? {
              paddingRight: `${rightOffset}px`,
            }
          : undefined
      }
      className={cn(
        "absolute top-[calc(env(safe-area-inset-top,0px)+0.375rem)] sm:top-[calc(env(safe-area-inset-top,0px)+0.75rem)] left-[var(--hud-side-inset,0.75rem)] right-[calc(var(--hud-side-inset,0.75rem)+9.75rem)] lg:right-[calc(var(--hud-side-inset,0.75rem)+13.75rem)] xl:right-[calc(var(--hud-side-inset,0.75rem)+20rem)] 2xl:right-[calc(var(--hud-side-inset,0.75rem)+24rem)] isolate z-[var(--z-tool-strip,30)] pointer-events-none flex flex-col items-start sm:items-center lg:items-end gap-2 px-0 transition-[padding-right] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]",
      )}
    >
      {/* Top Search & Command Strip: AI Command trigger + Active Tool Parameter Strip */}
      <div className="pointer-events-auto flex items-center gap-2 max-w-full">
        <button
          type="button"
          onClick={() => setShowSpatialBuilder(!showSpatialBuilder)}
          aria-pressed={showSpatialBuilder}
          aria-label="AI Command"
          title="AI Command — Natural language spatial query"
          className={cn(
            "inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold shadow-lg backdrop-blur-md transition-[background-color,color,border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring whitespace-nowrap",
            showSpatialBuilder
              ? "bg-primary-500/15 text-primary-700 dark:text-primary-300 border-primary-500/40 ring-1 ring-primary-500/30"
              : "bg-elevated/90 text-fg-primary border-border-control hover:bg-muted hover:text-primary-600 dark:hover:text-primary-400"
          )}
        >
          <Sparkles className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
          <span className={cn((rightOffset > 0 || isToolActive) && "hidden xl:inline")}>AI Command</span>
        </button>

        {isToolActive && (
          <div className="min-w-0 flex items-center gap-2 bg-elevated/85 backdrop-blur-md border border-border-default/70 shadow-xl rounded-xl p-1.5 transition-[top] duration-300 overflow-x-auto sm:overflow-visible scrollbar-none">
            <div className="flex items-center gap-2.5 px-2 py-0.5 motion-enter-pop">
              <div className="flex items-center gap-1.5 text-[11px] font-bold tracking-normal text-primary-600 dark:text-primary-400 whitespace-nowrap">
                {activePrimaryTool === "draw" && <PenTool className="w-4 h-4 shrink-0" />}
                {activePrimaryTool === "measure" && <Ruler className="w-4 h-4 shrink-0" />}
                {activePrimaryTool === "buffer" && <Layers className="w-4 h-4 shrink-0" />}
                {activePrimaryTool === "corridor" && <Route className="w-4 h-4 shrink-0" />}
                <span>{activePrimaryTool} Active</span>
              </div>

              {/* Injected Tool Actions (Draw controls, Buffer radius slider, etc.) */}
              {children}

              <div className="h-4 w-px bg-muted/70 shrink-0" />

              {/* Exit Tool Mode Button */}
              <button
                type="button"
                onClick={() => setActivePrimaryTool("none")}
                className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-xl p-2 text-fg-secondary hover:text-fg-primary hover:bg-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                aria-label="Exit Tool Mode"
                title="Exit Tool Mode (Escape)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Spatial Command Bar (AI Natural Language Queries) */}
      {showSpatialBuilder && (
        <div className="pointer-events-auto w-[calc(100vw-1.5rem)] sm:w-full max-w-2xl px-0 sm:px-2 motion-enter-down">
          <Suspense fallback={null}>
            <SpatialCommandBar
              onFiltersApplied={onSpatialFiltersApplied}
              onClose={() => setShowSpatialBuilder(false)}
              className="w-full shadow-2xl"
            />
          </Suspense>
        </div>
      )}
    </div>
  );
};
