/**
 * ============================================================
 * FILE: src/components/map/rail/MapRightRail.tsx
 * PURPOSE:
 *   A unified tabbed right rail container for MapPage. Consolidates the
 *   GIS Agent and Market Chat panels into a single, cohesive floating panel.
 *
 * RESPONSIBILITIES:
 *   - Render a unified tabbed panel on the right side of the map canvas
 *   - Switch between GIS Agent and Market Chat views
 *   - Forward required props to the child agent panels
 *
 * ARCHITECTURE ROLE:
 *   Map overlay container. Consumed directly by MapPage.
 *
 * KEY ELEMENTS:
 *   - MapRightRail (default export)
 *   - RightRailTab (type)
 *
 * DEPENDENCIES:
 *   - UnifiedIntelligenceRail (lazy)
 *   - MarketChatPanel (lazy)
 *   - lucide-react (icons)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: tab state, visibility state, viewport stats for children
 *   Output: tab changes, close events
 *
 * CHANGE NOTES:
 *   - 2026-09-21: Initial creation (Task 3).
 *   - 2026-10-26: Dropped dark:bg-surface-950 override so panel flips cleanly with theme.
 *   - 2026-10-29: Honours capewise:hud:exclusive-expand from the Suitability Studio (closes the
 *     rail) so the bottom-right corner no longer stacks two open overlays; root carries
 *     data-overlay-id="map-right-rail" for deterministic QA selection (MapStatusHUD convention).
 *   - 2026-11-07: Refined Spatial Studio aesthetic: adaptive glassmorphism shell (bg-surface-50/95
 *     dark:bg-surface-900/95 backdrop-blur-md border border-surface-200/80 dark:border-surface-800 shadow-2xl),
 *     compact icon pill tabs (bg-primary-500/10 text-primary-600 dark:text-primary-400),
 *     min-44px touch targets on mobile drag handle, close button, and tab triggers with focus-ring.
 *   - 2026-11-08: Replaced both `<Suspense fallback={null}>` boundaries with a dimension-matched
 *     `RailPanelSkeleton` (role="status" + aria-busy) so a lazy panel load reports a Loading state
 *     and holds the rail height instead of collapsing and shifting content on resolve.
 *   - 2026-12-27: Migrated tab bar and panel containers to shared Radix Tabs (@/components/ui/Tabs)
 *     and moved the close button outside role="tablist" for WCAG 2.2 SC 4.1.2/2.1.1 compliance.
 *
 * AI AGENT NOTES:
 *   - Design tokens only (primary-*, surface-*).
 * ============================================================
 */

import React, { lazy, Suspense } from 'react';
import { Bot, MessageSquare, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/Skeleton';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { useHudExclusiveExpandSubscription } from '@/store/overlayRegistryStore';

export type RightRailTab = 'agent' | 'chat';

export interface MapRightRailProps {
  /** Which tab is currently active */
  activeTab: RightRailTab;
  /** Change the active tab */
  onTabChange: (tab: RightRailTab) => void;
  /** Whether the GIS agent tab is open/visible */
  showGisAgent: boolean;
  /** Whether the market chat tab is open/visible */
  showMarketChat: boolean;
  /** Close handler — closes whichever tab is active */
  onClose: () => void;
  /** Initial query for GIS agent */
  initialQuery?: string;
  /** Viewport center [lng, lat] for agent context */
  viewportCenter?: [number, number];
  /** Active layer IDs for chat context */
  activeLayers: string[];
  /** Callback to get visible map features for chat context */
  getVisibleFeatures: () => Record<string, unknown>[];
  /** Current map viewport stats for chat */
  viewportStats: {
    center: [number | undefined, number | undefined];
    zoom: number | undefined;
    visibleBounds: number[][] | undefined;
    activeLayers: string[];
    message: string;
  };
}

const UnifiedIntelligenceRail = lazy(() =>
  import('@/components/agent/UnifiedIntelligenceRail').then(m => ({ default: m.UnifiedIntelligenceRail }))
);
const MarketChatPanel = lazy(() =>
  import('@/components/ai/MarketChatPanel').then(m => ({ default: m.MarketChatPanel }))
);

/**
 * Dimension-matched Loading fallback for the lazy rail panels.
 * A `null` fallback leaves an empty panel with zero announced status; this keeps
 * the rail height stable (no CLS) and gives assistive tech a role="status".
 */
const RailPanelSkeleton: React.FC = () => (
  <div className="h-full flex flex-col gap-3 p-4" aria-busy="true">
    <Skeleton className="h-4 w-2/3 shrink-0" />
    <Skeleton className="h-3 w-1/2 shrink-0" />
    <div className="flex-1 min-h-0 space-y-2.5">
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-5/6" />
    </div>
    <Skeleton className="h-11 w-full shrink-0" />
  </div>
);

export const MapRightRail = React.memo<MapRightRailProps>(({
  activeTab,
  onTabChange,
  showGisAgent,
  showMarketChat,
  onClose,
  initialQuery,
  viewportCenter,
  activeLayers,
  getVisibleFeatures,
  viewportStats,
}) => {
  // Bottom-right corner exclusivity: the SpatialSuitability Studio drawer (fixed bottom-6 right-6,
  // z-40) and this rail (z-50, w-80) physically overlap. When the studio requests exclusive expand,
  // close the rail via the centralized overlayRegistryStore exclusivity state.
  useHudExclusiveExpandSubscription((source) => {
    if (source === 'suitability-studio' && (showGisAgent || showMarketChat)) {
      onClose();
    }
  });

  const isVisible = showGisAgent || showMarketChat;
  if (!isVisible) return null;

  const showTabs = true;

  return (
    <div
      data-overlay-id="map-right-rail"
      className={cn(
        'absolute top-16 md:top-16 bottom-0 md:bottom-6 right-0 md:right-4 z-[var(--z-rail,30)]',
        'w-full md:w-80 flex flex-col',
        'bg-surface-50/95 dark:bg-surface-900/95 backdrop-blur-md border border-surface-200/80 dark:border-surface-800',
        'md:rounded-2xl shadow-2xl overflow-hidden pointer-events-auto'
      )}
    >
      {/* Drag handle (mobile only) */}
      <button
        type="button"
        className="md:hidden w-full min-h-[44px] flex items-center justify-center shrink-0 border-b border-surface-200/80 dark:border-surface-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
        onClick={onClose}
        aria-label="Close panel"
      >
        <span className="block w-12 h-1.5 bg-surface-300 dark:bg-surface-600 rounded-full" />
      </button>

      {showTabs ? (
        <Tabs
          value={activeTab}
          onValueChange={(value) => onTabChange(value as RightRailTab)}
          className="flex-1 flex flex-col min-h-0 overflow-hidden"
        >
          {/* Tab bar header — close button sits outside role="tablist" */}
          <div className="flex items-center shrink-0 p-1.5 gap-1 border-b border-surface-200/80 dark:border-surface-800 bg-surface-50/95 dark:bg-surface-900/95 backdrop-blur-md">
            <TabsList
              variant="drawer"
              aria-label="Right panel tabs"
              className="flex-1 border-b-0 bg-transparent p-0 gap-1"
            >
              <TabsTrigger
                value="agent"
                variant="drawer"
                className="flex-row gap-1.5 px-3"
              >
                <Bot className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>GIS Agent</span>
              </TabsTrigger>
              <TabsTrigger
                value="chat"
                variant="drawer"
                className="flex-row gap-1.5 px-3"
              >
                <MessageSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Market Chat</span>
              </TabsTrigger>
            </TabsList>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close panel"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center text-surface-400 hover:text-surface-900 dark:hover:text-surface-100 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {/* Content area */}
          <div className="flex-1 relative overflow-hidden">
            <TabsContent value="agent" className="mt-0 h-full">
              {showGisAgent && (
                <Suspense fallback={<RailPanelSkeleton />}>
                  <UnifiedIntelligenceRail
                    isOpen={showGisAgent}
                    onClose={onClose}
                    initialQuery={initialQuery}
                    viewportCenter={viewportCenter}
                  />
                </Suspense>
              )}
            </TabsContent>
            <TabsContent value="chat" className="mt-0 h-full">
              {showMarketChat && (
                <Suspense fallback={<RailPanelSkeleton />}>
                  <MarketChatPanel
                    onClose={onClose}
                    viewportStats={viewportStats}
                    getVisibleFeatures={getVisibleFeatures}
                  />
                </Suspense>
              )}
            </TabsContent>
          </div>
        </Tabs>
      ) : (
        <div className="flex-1 relative overflow-hidden">
          {showGisAgent && (
            <div className="h-full">
              <Suspense fallback={<RailPanelSkeleton />}>
                <UnifiedIntelligenceRail
                  isOpen={showGisAgent}
                  onClose={onClose}
                  initialQuery={initialQuery}
                  viewportCenter={viewportCenter}
                />
              </Suspense>
            </div>
          )}
          {showMarketChat && (
            <div className="h-full">
              <Suspense fallback={<RailPanelSkeleton />}>
                <MarketChatPanel
                  onClose={onClose}
                  viewportStats={viewportStats}
                  getVisibleFeatures={getVisibleFeatures}
                />
              </Suspense>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

MapRightRail.displayName = 'MapRightRail';
