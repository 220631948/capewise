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
 *   - 2026-10-02 (workspace composition): this is the right DOCK container, so it now
 *     anchors to the published workspace safe area (--map-safe-top/right/bottom) instead
 *     of the hardcoded `top-16 … right-4 … bottom-6` offsets, and stacks at the semantic
 *     `z-overlay` level (was the invalid `z-50`). Because it is `position: absolute`
 *     inside the map-viewport panel, dock occupancy is already subtracted from its box —
 *     it never sits over the right detail drawer. It carries no overlay-registry id of
 *     its own (it is a dual container); the child surfaces it hosts report their own
 *     'gis-agent' / 'market-chat' lifecycle and Escape layers.
 *
 * AI AGENT NOTES:
 *   - Design tokens only (primary-*, surface-*).
 *   - Position from workspace safe-area vars only; never reintroduce per-rail pixel
 *     offsets or an arbitrary z-index here.
 * ============================================================
 */

import React, { lazy, Suspense } from 'react';
import { Bot, MessageSquare, X } from 'lucide-react';
import { cn } from '@/lib/utils';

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

export const MapRightRail: React.FC<MapRightRailProps> = ({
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
  const isVisible = showGisAgent || showMarketChat;
  if (!isVisible) return null;

  const showTabs = showGisAgent && showMarketChat;

  return (
    <div
      style={{
        top: 'var(--map-safe-top, 16px)',
        right: 'var(--map-safe-right, 16px)',
        bottom: 'var(--map-safe-bottom, 16px)',
      }}
      className={cn(
        'absolute z-overlay w-full md:w-80 flex flex-col pointer-events-auto',
        'bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-800',
        'md:rounded-2xl shadow-2xl overflow-hidden'
      )}
    >
      {/* Drag handle (mobile only) */}
      <div
        className="md:hidden w-full h-8 flex items-center justify-center shrink-0 border-b border-surface-200 dark:border-surface-800 cursor-pointer"
        onClick={onClose}
        role="button"
        aria-label="Close panel"
      >
        <div className="w-12 h-1.5 bg-surface-300 dark:bg-surface-700 rounded-full" />
      </div>

      {/* Tab bar — only shown when both panels toggled active */}
      {showTabs && (
        <div
          role="tablist"
          aria-label="Right panel tabs"
          className="flex shrink-0 border-b border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-950"
        >
          <button
            role="tab"
            aria-selected={activeTab === 'agent'}
            onClick={() => onTabChange('agent')}
            className={cn(
              'flex-1 flex items-center justify-center gap-1.5 min-h-[44px] text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
              activeTab === 'agent'
                ? 'text-primary-600 dark:text-primary-400 border-b-2 border-primary-500'
                : 'text-surface-500 dark:text-surface-400 hover:text-surface-700 dark:hover:text-surface-200'
            )}
          >
            <Bot className="w-3.5 h-3.5" />
            GIS Agent
          </button>
          <button
            role="tab"
            aria-selected={activeTab === 'chat'}
            onClick={() => onTabChange('chat')}
            className={cn(
              'flex-1 flex items-center justify-center gap-1.5 min-h-[44px] text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
              activeTab === 'chat'
                ? 'text-primary-600 dark:text-primary-400 border-b-2 border-primary-500'
                : 'text-surface-500 dark:text-surface-400 hover:text-surface-700 dark:hover:text-surface-200'
            )}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            Market Chat
          </button>
          <button
            onClick={onClose}
            aria-label="Close panel"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-surface-400 hover:text-surface-700 dark:hover:text-surface-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 pr-2"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Content area */}
      <div className="flex-1 relative overflow-hidden">
        {/* GIS Agent */}
        {showGisAgent && (!showTabs || activeTab === 'agent') && (
          <Suspense fallback={null}>
            <UnifiedIntelligenceRail
              isOpen={showGisAgent}
              onClose={onClose}
              initialQuery={initialQuery}
              viewportCenter={viewportCenter}
            />
          </Suspense>
        )}
        {/* Market Chat */}
        {showMarketChat && (!showTabs || activeTab === 'chat') && (
          <Suspense fallback={null}>
            <MarketChatPanel
              onClose={onClose}
              viewportStats={viewportStats}
              getVisibleFeatures={getVisibleFeatures}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
};
