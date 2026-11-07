/**
 * ============================================================
 * FILE: src/components/map/drawer/DrawerTabBar.tsx
 * PURPOSE:
 *   Horizontal scrollable tab bar for the RightDetailDrawer.
 *   Renders the 5 canonical category tabs: Overview, Planning & Rights,
 *   Valuation & Rates, Environment, and Deals & Notes.
 *
 * RESPONSIBILITIES:
 *   - Render 5 canonical category tabs with ARIA tablist/tab roles
 *   - Ensure full WCAG AA contrast compliance and min 44px touch targets
 *   - Render dynamic badges for notes, assembled parcels, or custom counts
 *   - Support smooth horizontal scrolling with overflow containment
 *
 * ARCHITECTURE ROLE:
 *   Presentational component rendered at the top of the drawer panel,
 *   below the sticky ParcelStatutoryBadgeBar. Controlled by parent.
 *
 * KEY ELEMENTS:
 *   - CANONICAL_DRAWER_TABS (default 5 tabs definition)
 *   - DrawerTabBar (exported React.FC)
 *   - DrawerTabBarProps interface
 *
 * DEPENDENCIES:
 *   - @/lib/utils (cn)
 *   - ./types (DrawerTab, CanonicalDrawerTab, RightDetailDrawerTab, normalizeDrawerTab)
 *
 * CHANGE NOTES:
 *   - 2026-11-07: Upgraded to 5 canonical categories ('overview', 'planning',
 *     'valuation', 'environment', 'deals') per v3 architecture. Added
 *     CANONICAL_DRAWER_TABS, WCAG AA min-44px targets, and multi-badge support.
 * ============================================================
 */

import React from 'react';
import { cn } from '@/lib/utils';
import type { DrawerTab, CanonicalDrawerTab, RightDetailDrawerTab } from './types';
import { normalizeDrawerTab } from './types';

export const CANONICAL_DRAWER_TABS: DrawerTab[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'planning', label: 'Planning & Rights' },
  { id: 'valuation', label: 'Valuation & Rates' },
  { id: 'environment', label: 'Environment' },
  { id: 'deals', label: 'Deals & Notes' },
];

export interface DrawerTabBarProps {
  tabs?: DrawerTab[];
  activeTab: CanonicalDrawerTab | RightDetailDrawerTab;
  onTabChange: (tab: RightDetailDrawerTab) => void;
  /** Number of annotations to show as badge on Deals/Notes tab */
  annotationCount?: number;
  /** Number of assembled parcels to show as badge on Deals tab */
  assembledParcelsCount?: number;
  className?: string;
}

export const DrawerTabBar: React.FC<DrawerTabBarProps> = ({
  tabs = CANONICAL_DRAWER_TABS,
  activeTab,
  onTabChange,
  annotationCount = 0,
  assembledParcelsCount = 0,
  className,
}) => {
  const normalizedActive = normalizeDrawerTab(activeTab);

  return (
    <div
      className={cn(
        "flex px-2 pt-2 gap-1 border-b border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 overflow-x-auto min-w-[0] scrollbar-thin scrollbar-thin-surface-200 scrollbar-thumb-surface-400 dark:scrollbar-thin-surface-800 dark:scrollbar-thumb-surface-600",
        className
      )}
      role="tablist"
      aria-label="Parcel detail categories"
    >
      {tabs.map((tab) => {
        const isSelected = normalizedActive === tab.id;
        const totalDealsBadge =
          tab.id === 'deals'
            ? (annotationCount > 0 ? annotationCount : 0) + (assembledParcelsCount > 0 ? assembledParcelsCount : 0)
            : undefined;
        const badgeValue = tab.badge ?? (tab.id === 'deals' ? (totalDealsBadge && totalDealsBadge > 0 ? totalDealsBadge : undefined) : undefined);

        return (
          <button
            key={tab.id}
            id={`tab-${tab.id}`}
            role="tab"
            aria-selected={isSelected}
            aria-controls={`panel-${tab.id}`}
            tabIndex={isSelected ? 0 : -1}
            onClick={() => onTabChange(tab.id)}
            className={cn(
              "px-3 py-2 min-h-[44px] min-w-[44px] text-xs font-semibold rounded-t-lg transition-all whitespace-nowrap inline-flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-0 cursor-pointer",
              isSelected
                ? "bg-surface-50 dark:bg-surface-900 text-primary-600 dark:text-primary-400 border border-b-0 border-surface-200 dark:border-surface-800 shadow-2xs relative top-[1px]"
                : "text-surface-700 dark:text-surface-300 hover:text-surface-900 dark:hover:text-surface-100 hover:bg-surface-100 dark:hover:bg-surface-800"
            )}
          >
            <span className="truncate max-w-[140px]">{tab.label}</span>
            {badgeValue !== undefined && (
              <span
                className="inline-flex items-center justify-center bg-primary-100 dark:bg-primary-950 text-primary-700 dark:text-primary-300 text-[10px] font-bold rounded-full h-4 min-w-4 px-1 border border-primary-200 dark:border-primary-800"
                aria-label={`${badgeValue} items`}
              >
                {badgeValue}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};
