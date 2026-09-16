/**
 * ============================================================
 * FILE: src/components/map/drawer/DrawerTabBar.tsx
 * PURPOSE:
 *   Horizontal scrollable tab bar for the RightDetailDrawer.
 *   Extracted from the monolithic RightDetailDrawerContent to enable
 *   reuse and independent styling iteration.
 *
 * RESPONSIBILITIES:
 *   - Render horizontal tab strip with ARIA tablist/tab roles
 *   - Handle active tab highlighting with design token colors
 *   - Show annotation count badge on the Notes tab
 *   - Support horizontal scroll overflow for many tabs
 *
 * ARCHITECTURE ROLE:
 *   Presentational component rendered at the top of the drawer panel,
 *   above the scrollable tab content area. Controlled by parent via
 *   activeTab/onTabChange props.
 *
 * KEY ELEMENTS:
 *   - DrawerTabBar (exported React.FC)
 *   - DrawerTabBarProps interface
 *
 * DEPENDENCIES:
 *   - @/lib/utils (cn)
 *   - ./types (DrawerTab, RightDetailDrawerTab)
 *
 * DATA FLOW:
 *   Input: tabs array, activeTab, onTabChange, annotationCount
 *   Output: Tab change events via onTabChange callback
 *
 * CHANGE NOTES:
 *   - 2026-09-16: Extracted from RightDetailDrawer.tsx lines 686-709
 *     during Phase 3 decomposition. Identical styling and ARIA attributes.
 *
 * AI AGENT NOTES:
 *   - Min-height 44px on each tab button for WCAG 2.5.5
 *   - focus-visible:ring-2 with focus-ring token
 *   - surface and primary token scales only
 * ============================================================
 */

import React from 'react';
import { cn } from '@/lib/utils';
import type { DrawerTab, RightDetailDrawerTab } from './types';

export interface DrawerTabBarProps {
  tabs: DrawerTab[];
  activeTab: RightDetailDrawerTab;
  onTabChange: (tab: RightDetailDrawerTab) => void;
  /** Number of annotations to show as badge on Notes tab */
  annotationCount?: number;
  className?: string;
}

export const DrawerTabBar: React.FC<DrawerTabBarProps> = ({
  tabs,
  activeTab,
  onTabChange,
  annotationCount = 0,
  className,
}) => {
  return (
    <div
      className={cn(
        "flex px-2 pt-2 gap-1 border-b border-surface-200 dark:border-surface-800 shrink-0 bg-surface-50 dark:bg-surface-900 overflow-x-auto scrollbar-hide",
        className
      )}
      role="tablist"
      aria-label="Parcel detail tabs"
    >
      {tabs.map(tab => (
        <button
          key={tab.id}
          role="tab"
          aria-selected={activeTab === tab.id}
          aria-controls={`panel-${tab.id}`}
          onClick={() => onTabChange(tab.id)}
          className={cn(
            "px-3 py-2 min-h-[44px] text-xs font-semibold rounded-t-md transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-0",
            activeTab === tab.id
              ? "bg-surface-50 dark:bg-surface-900 text-primary-600 border border-b-0 border-surface-200 dark:border-surface-800 relative top-[1px]"
              : "text-surface-600 dark:text-surface-300 hover:text-surface-900 dark:hover:text-surface-100 hover:bg-surface-100 dark:hover:bg-surface-800"
          )}
        >
          {tab.label}
          {tab.id === 'notes' && annotationCount > 0 && (
            <span
              className="ml-1.5 inline-flex items-center justify-center bg-primary-100 dark:bg-primary-900 text-primary-700 dark:text-primary-300 text-[9px] rounded-full h-4 w-4"
              aria-label={`${annotationCount} notes`}
            >
              {annotationCount}
            </span>
          )}
        </button>
      ))}
    </div>
  );
};
