/**
 * ============================================================
 * FILE: src/pages/app/map/MapWorkbenchActions.tsx
 * PURPOSE:
 *   Compact top-right workbench action bar on /app/map hosting the
 *   unified Export hub, the lightweight right-rail toggle for
 *   Agent Studio & Market Chat, and the secondary utilities menu
 *   (Spatial Meet and Rates Calculator FY2026/27).
 *
 * RESPONSIBILITIES:
 *   - Render a single top-level Export hub menu grouping Export Data,
 *     Capture View, and Parcel Table Export
 *   - Render a lightweight right-rail toggle opening MapRightRail
 *     (Agent Studio and Market Chat)
 *   - Render a compact secondary utilities menu for Spatial Meet and
 *     Rates Calculator (FY2026/27)
 *   - Respect rightOffset from MapWorkspaceContext so controls never
 *     collide with RightDetailDrawer
 *   - Enforce 44px minimum touch targets, semantic design tokens, and
 *     WCAG 2.2 AA focus rings
 *
 * ARCHITECTURE ROLE:
 *   Floating top-right workbench chrome composed into MapPage.tsx.
 *   Replaces the overloaded System & Intelligence accordion previously
 *   nested inside the Layers & Cadastre drawer.
 *
 * KEY ELEMENTS:
 *   - MapWorkbenchActions (memoized functional component)
 *   - MapWorkbenchActionsProps interface
 *
 * DEPENDENCIES:
 *   - React, lucide-react
 *   - @/components/ui/DropdownMenu
 *   - @/store/overlayRegistryStore (useOverlayRegistry)
 *   - ./MapWorkspaceContext (useOptionalMapWorkspace)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: Active overlay booleans and callbacks from MapPage
 *   Output: Triggers export flows, right-rail panels, and utility modals
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial creation as part of left-rail pruning and
 *     unified map export hub.
 *
 * AI AGENT NOTES:
 *   - Keep design tokens surface-*, primary-*, state-*, focus-ring only.
 *   - All interactive triggers and menu items must keep min-h-[44px].
 * ============================================================
 */

import React from "react";
import {
  Bot,
  Calculator,
  Camera,
  ChevronDown,
  Download,
  FileSpreadsheet,
  MessageSquare,
  MoreHorizontal,
  Printer,
  Video,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import { useOverlayRegistry } from "@/store/overlayRegistryStore";
import { useOptionalMapWorkspace } from "./MapWorkspaceContext";
import { cn } from "@/lib/utils";

export interface MapWorkbenchActionsProps {
  onOpenExportData: () => void;
  onCaptureView: () => void;
  onOpenPrintMapSheet?: () => void;
  onOpenParcelTableExport: () => void;
  showGisAgent: boolean;
  onToggleGisAgent: () => void;
  showMarketChat: boolean;
  onToggleMarketChat: () => void;
  showCollaborationPanel: boolean;
  onToggleCollaborationPanel: () => void;
  onOpenRatesCalculator?: () => void;
}

export const MapWorkbenchActions = React.memo<MapWorkbenchActionsProps>(
  ({
    onOpenExportData,
    onCaptureView,
    onOpenPrintMapSheet,
    onOpenParcelTableExport,
    showGisAgent,
    onToggleGisAgent,
    showMarketChat,
    onToggleMarketChat,
    showCollaborationPanel,
    onToggleCollaborationPanel,
    onOpenRatesCalculator,
  }) => {
    const isMobileSheetOpen = useOverlayRegistry((s) => s.isMobileSheetOpen);
    const workspace = useOptionalMapWorkspace();
    const rightOffset = workspace?.rightOffset ?? 0;

    if (isMobileSheetOpen) {
      return null;
    }

    const isRightRailActive = showGisAgent || showMarketChat;

    return (
      <div
        data-zone="map-workbench-actions"
        style={{
          right: rightOffset
            ? `calc(var(--hud-side-inset, 0.75rem) + ${rightOffset}px)`
            : "var(--hud-side-inset, 0.75rem)",
        }}
        className="absolute top-[calc(env(safe-area-inset-top,0px)+0.375rem)] sm:top-[calc(env(safe-area-inset-top,0px)+0.75rem)] isolate z-[var(--z-tool-strip,30)] pointer-events-auto flex items-center gap-1.5 transition-[right] duration-300"
      >
        {/* 1. Unified Export Hub */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Export map data, image, or parcel table"
              title="Export"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-surface-200/70 dark:border-surface-700/60 bg-surface-50/90 dark:bg-surface-900/90 px-3 py-2 text-xs font-semibold text-surface-800 dark:text-surface-200 shadow-lg backdrop-blur-md hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-primary-600 dark:hover:text-primary-400 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <Download className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
              <span className="hidden lg:inline">Export</span>
              <ChevronDown className="w-3.5 h-3.5 opacity-70 hidden lg:inline" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-64 bg-surface-50 dark:bg-surface-900 border border-surface-200/80 dark:border-surface-800 shadow-xl"
          >
            <DropdownMenuLabel className="text-[11px] font-mono text-fg-secondary">
              Map &amp; Parcel Exports
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={onOpenExportData}
              className="cursor-pointer gap-2.5 min-h-[44px] px-3 py-2 text-surface-800 dark:text-surface-200"
            >
              <Download className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
              <div className="flex flex-col">
                <span className="text-xs font-semibold">Export Data</span>
                <span className="text-[11px] text-fg-secondary">
                  GeoJSON, KML, CSV, DXF (Lo19 / WGS84)
                </span>
              </div>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={onCaptureView}
              className="cursor-pointer gap-2.5 min-h-[44px] px-3 py-2 text-surface-800 dark:text-surface-200"
            >
              <Camera className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
              <div className="flex flex-col">
                <span className="text-xs font-semibold">Capture View</span>
                <span className="text-[11px] text-fg-secondary">
                  Download current map viewport (PNG)
                </span>
              </div>
            </DropdownMenuItem>
            {onOpenPrintMapSheet && (
              <DropdownMenuItem
                onClick={onOpenPrintMapSheet}
                className="cursor-pointer gap-2.5 min-h-[44px] px-3 py-2 text-surface-800 dark:text-surface-200"
              >
                <Printer className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
                <div className="flex flex-col">
                  <span className="text-xs font-semibold">Print Map Sheet</span>
                  <span className="text-[11px] text-fg-secondary">
                    A4 / A3 cartographic PDF with legend &amp; scale
                  </span>
                </div>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onClick={onOpenParcelTableExport}
              className="cursor-pointer gap-2.5 min-h-[44px] px-3 py-2 text-surface-800 dark:text-surface-200"
            >
              <FileSpreadsheet className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
              <div className="flex flex-col">
                <span className="text-xs font-semibold">Parcel Table Export</span>
                <span className="text-[11px] text-fg-secondary">
                  CSV, GeoJSON, DXF, PDF, JSON spreadsheet
                </span>
              </div>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* 2. Lightweight Right-Rail Toggle (Agent Studio & Market Chat) */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Open Agent Studio and Market Chat rail"
              aria-pressed={isRightRailActive}
              title="Agent Studio & Market Chat"
              className={cn(
                "inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold shadow-lg backdrop-blur-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                isRightRailActive
                  ? "bg-primary-500/15 text-primary-700 dark:text-primary-300 border-primary-500/40 ring-1 ring-primary-500/30"
                  : "bg-surface-50/90 dark:bg-surface-900/90 text-surface-800 dark:text-surface-200 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-primary-600 dark:hover:text-primary-400"
              )}
            >
              <Bot className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
              <span className="hidden lg:inline">
                {showMarketChat && !showGisAgent ? "Market Chat" : "Agent Studio"}
              </span>
              <ChevronDown className="w-3.5 h-3.5 opacity-70 hidden lg:inline" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-56 bg-surface-50 dark:bg-surface-900 border border-surface-200/80 dark:border-surface-800 shadow-xl"
          >
            <DropdownMenuLabel className="text-[11px] font-mono text-fg-secondary">
              Intelligence Rail
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={onToggleGisAgent}
              className={cn(
                "cursor-pointer gap-2.5 min-h-[44px] px-3 py-2",
                showGisAgent
                  ? "bg-primary-500/10 text-primary-700 dark:text-primary-300 font-semibold"
                  : "text-surface-800 dark:text-surface-200"
              )}
            >
              <Bot className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
              <span className="text-xs font-semibold">Agent Studio</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={onToggleMarketChat}
              className={cn(
                "cursor-pointer gap-2.5 min-h-[44px] px-3 py-2",
                showMarketChat
                  ? "bg-primary-500/10 text-primary-700 dark:text-primary-300 font-semibold"
                  : "text-surface-800 dark:text-surface-200"
              )}
            >
              <MessageSquare className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
              <span className="text-xs font-semibold">Market Chat</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* 3. Compact Secondary Utilities Menu */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Map utilities — Spatial Meet and Rates Calculator"
              title="Utilities"
              className={cn(
                "inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold shadow-lg backdrop-blur-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                showCollaborationPanel
                  ? "bg-primary-500/15 text-primary-700 dark:text-primary-300 border-primary-500/40 ring-1 ring-primary-500/30"
                  : "bg-surface-50/90 dark:bg-surface-900/90 text-surface-800 dark:text-surface-200 border-surface-200/70 dark:border-surface-700/60 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-primary-600 dark:hover:text-primary-400"
              )}
            >
              <MoreHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="hidden xl:inline">Utilities</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-60 bg-surface-50 dark:bg-surface-900 border border-surface-200/80 dark:border-surface-800 shadow-xl"
          >
            <DropdownMenuLabel className="text-[11px] font-mono text-fg-secondary">
              Workbench Utilities
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={onToggleCollaborationPanel}
              className={cn(
                "cursor-pointer gap-2.5 min-h-[44px] px-3 py-2",
                showCollaborationPanel
                  ? "bg-primary-500/10 text-primary-700 dark:text-primary-300 font-semibold"
                  : "text-surface-800 dark:text-surface-200"
              )}
            >
              <Video className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
              <span className="text-xs font-semibold">Spatial Meet</span>
            </DropdownMenuItem>
            {onOpenRatesCalculator && (
              <DropdownMenuItem
                onClick={onOpenRatesCalculator}
                className="cursor-pointer gap-2.5 min-h-[44px] px-3 py-2 text-surface-800 dark:text-surface-200"
              >
                <Calculator className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
                <span className="text-xs font-semibold">
                  Rates Calculator (FY2026/27)
                </span>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  }
);

MapWorkbenchActions.displayName = "MapWorkbenchActions";
