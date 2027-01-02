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
 *   - 2027-01-01: Passed `embedded` to UnifiedIntelligenceRail so MapRightRail remains the
 *     single owner of drawer positioning, z-index layering, tab switching, and close controls.
 *   - 2026-12-28: Wired shared useFocusRestoration hook covering both gis-agent
 *     and market-chat overlay IDs so closing via button or Escape returns focus
 *     synchronously without disrupting tab switches or overlay switches.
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
 *   - 2026-12-28: Migrated to shared NonModalDrawer (@radix-ui/react-dialog, modal={false},
 *     portal={false}, showOverlay={false}) with sr-only NonModalDrawerTitle for WCAG 2.2
 *     SC 2.4.3 focus restoration and SC 2.1.1 Escape dismissal.
 *
 * AI AGENT NOTES:
 *   - Design tokens only (primary-*, surface-*).
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useRef } from 'react';
import { Bot, MessageSquare, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/Skeleton';
import { NonModalDrawer, NonModalDrawerTitle } from '@/components/ui/Sheet';
import { useHudExclusiveExpandSubscription } from '@/store/overlayRegistryStore';
import { useFocusRestoration } from '@/hooks/useFocusRestoration';
import type { MarketChatFocusResult } from '@/components/ai/MarketChatPanel';
import type { CategoryCount, ValuationSummary } from '@/utils/marketChatViewport';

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
  /** Active drawn corridor centerline vertices [lng, lat][] */
  corridorCoordinates?: readonly (readonly [number, number])[] | null;
  /** Active corridor buffer half-width in meters */
  corridorHalfWidthMeters?: number;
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
    parcelCount?: number;
    valuationSummary?: ValuationSummary;
    topZoningCategories?: CategoryCount[];
    topSuburbs?: CategoryCount[];
    message?: string;
  };
  /** Optional map action callback to focus and select a cited parcel */
  onFocusParcel?: (parcelRef: { id: string; label?: string }) => MarketChatFocusResult;
  /** Optional map action callback to fly the map to a cited suburb */
  onFocusSuburb?: (suburbRef: { name: string; label?: string }) => MarketChatFocusResult;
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
  corridorCoordinates,
  corridorHalfWidthMeters,
  activeLayers,
  getVisibleFeatures,
  viewportStats,
  onFocusParcel,
  onFocusSuburb,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isVisible = showGisAgent || showMarketChat;
  const activeOverlayId =
    activeTab === 'chat' || (showMarketChat && !showGisAgent)
      ? ('market-chat' as const)
      : ('gis-agent' as const);

  const { restoreFocus } = useFocusRestoration({
    isOpen: isVisible,
    overlayId: activeOverlayId,
    containerRef,
    initialFocusSelector: '#right-rail-tab-agent, #right-rail-tab-chat',
    focusOnOpen: 'when-unanchored',
  });

  const handleClose = useCallback(() => {
    restoreFocus();
    onClose();
  }, [restoreFocus, onClose]);

  // Bottom-right corner exclusivity: the SpatialSuitability Studio drawer (fixed bottom-6 right-6,
  // z-40) and this rail (z-50, w-80) physically overlap. When the studio requests exclusive expand,
  // close the rail via the centralized overlayRegistryStore exclusivity state.
  useHudExclusiveExpandSubscription((source) => {
    if (source === 'suitability-studio' && (showGisAgent || showMarketChat)) {
      onClose();
    }
  });

  const showTabs = true;

  const TABS: RightRailTab[] = ['agent', 'chat'];
  const onTabKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const step = event.key === 'ArrowRight' ? 1 : -1;
    const next = TABS[(TABS.indexOf(activeTab) + step + TABS.length) % TABS.length];
    onTabChange(next);
    document.getElementById(`right-rail-tab-${next}`)?.focus();
  };

  return (
    <NonModalDrawer
      ref={containerRef}
      open={isVisible}
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
      portal={false}
      showOverlay={false}
      data-overlay-id="map-right-rail"
      className={cn(
        'absolute top-16 md:top-16 bottom-0 md:bottom-6 right-0 md:right-4 z-[var(--z-rail,30)]',
        'w-full md:w-80 flex flex-col',
        'bg-elevated/95 backdrop-blur-md border border-border-default/80',
        'md:rounded-2xl shadow-2xl overflow-hidden pointer-events-auto'
      )}
    >
      <NonModalDrawerTitle className="sr-only">
        {activeTab === 'chat' ? 'Market Chat' : 'GIS Agent'}
      </NonModalDrawerTitle>
      {/* Drag handle (mobile only) */}
      <button
        type="button"
        className="md:hidden w-full min-h-[44px] flex items-center justify-center shrink-0 border-b border-border-default/80 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
        onClick={handleClose}
        aria-label="Close panel"
      >
        <span className="block w-12 h-1.5 bg-surface-300 dark:bg-surface-600 rounded-full" />
      </button>

      {/* Tab bar — only shown when both panels toggled active */}
      {showTabs && (
        <div
          role="tablist"
          aria-label="Right panel tabs"
          className="flex shrink-0 p-1.5 gap-1 border-b border-border-default/80 bg-elevated/95 backdrop-blur-md"
        >
          <button
            role="tab"
            id="right-rail-tab-agent"
            aria-controls="right-rail-panel-agent"
            aria-selected={activeTab === 'agent'}
            tabIndex={activeTab === 'agent' ? 0 : -1}
            onKeyDown={onTabKeyDown}
            onClick={() => onTabChange('agent')}
            className={cn(
              'flex-1 flex items-center justify-center gap-1.5 min-h-[44px] px-3 text-xs font-semibold rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer select-none',
              activeTab === 'agent'
                ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border border-primary-500/20 shadow-2xs'
                : 'text-fg-secondary hover:text-fg-primary hover:bg-muted/80 border border-transparent'
            )}
          >
            <Bot className="w-3.5 h-3.5 shrink-0" />
            <span>GIS Agent</span>
          </button>
          <button
            role="tab"
            id="right-rail-tab-chat"
            aria-controls="right-rail-panel-chat"
            aria-selected={activeTab === 'chat'}
            tabIndex={activeTab === 'chat' ? 0 : -1}
            onKeyDown={onTabKeyDown}
            onClick={() => onTabChange('chat')}
            className={cn(
              'flex-1 flex items-center justify-center gap-1.5 min-h-[44px] px-3 text-xs font-semibold rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer select-none',
              activeTab === 'chat'
                ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border border-primary-500/20 shadow-2xs'
                : 'text-fg-secondary hover:text-fg-primary hover:bg-muted/80 border border-transparent'
            )}
          >
            <MessageSquare className="w-3.5 h-3.5 shrink-0" />
            <span>Market Chat</span>
          </button>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close panel"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-fg-secondary hover:text-fg-primary rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Content area */}
      <div className="flex-1 relative overflow-hidden">
        {/* GIS Agent */}
        {showGisAgent && (!showTabs || activeTab === 'agent') && (
          <div
            role={showTabs ? "tabpanel" : undefined}
            id={showTabs ? "right-rail-panel-agent" : undefined}
            aria-labelledby={showTabs ? 'right-rail-tab-agent' : undefined}
            className="h-full"
          >
            <Suspense fallback={<RailPanelSkeleton />}>
              <UnifiedIntelligenceRail
                isOpen={showGisAgent}
                onClose={handleClose}
                initialQuery={initialQuery}
                viewportCenter={viewportCenter}
                corridorCoordinates={corridorCoordinates}
                corridorHalfWidthMeters={corridorHalfWidthMeters}
                embedded
              />
            </Suspense>
          </div>
        )}
        {/* Market Chat */}
        {showMarketChat && (!showTabs || activeTab === 'chat') && (
          <div
            role={showTabs ? "tabpanel" : undefined}
            id={showTabs ? "right-rail-panel-chat" : undefined}
            aria-labelledby={showTabs ? 'right-rail-tab-chat' : undefined}
            className="h-full"
          >
            <Suspense fallback={<RailPanelSkeleton />}>
              <MarketChatPanel
                onClose={handleClose}
                viewportStats={viewportStats}
                getVisibleFeatures={getVisibleFeatures}
                onFocusParcel={onFocusParcel}
                onFocusSuburb={onFocusSuburb}
              />
            </Suspense>
          </div>
        )}
      </div>
    </NonModalDrawer>
  );
});

MapRightRail.displayName = 'MapRightRail';
