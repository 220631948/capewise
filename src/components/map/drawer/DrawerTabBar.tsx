/**
 * ============================================================
 * FILE: src/components/map/drawer/DrawerTabBar.tsx
 * PURPOSE:
 *   Horizontal scrollable tab bar for the RightDetailDrawer.
 *   Renders the 6 canonical category tabs: Overview, Planning & Rights,
 *   Zoning Screen, Valuation & Rates, Environment, and Deals & Notes.
 *
 * RESPONSIBILITIES:
 *   - Render 6 canonical category tabs with ARIA tablist/tab roles
 *   - Ensure full WCAG AA contrast compliance and min 44px touch targets
 *   - Render dynamic badges for notes, assembled parcels, or custom counts
 *   - Support smooth horizontal scrolling with overflow containment
 *   - Below 1024px all tabs remain visible as compact icon + short-label pills;
 *     no overflow dropdown is used on any viewport.
 *
 * ARCHITECTURE ROLE:
 *   Presentational component rendered at the top of the drawer panel,
 *   below the sticky ParcelStatutoryBadgeBar. Controlled by parent.
 *
 * KEY ELEMENTS:
 *   - CANONICAL_DRAWER_TABS (default 6 tabs definition)
 *   - DrawerTabBar (exported React.FC)
 *   - DrawerTabBarProps interface
 *
 * DEPENDENCIES:
 *   - @/lib/utils (cn)
 *   - ./types (DrawerTab, CanonicalDrawerTab, RightDetailDrawerTab, normalizeDrawerTab)
 *   - lucide-react (Info, Scale, Coins, Trees, FileStack, Layers)
 *
 * CHANGE NOTES:
 *   - 2026-11-07: Refined Spatial Studio aesthetic: compact icon pills,
 *     clear active pill background (bg-primary-500/10 text-primary-600 dark:text-primary-400),
 *     min-44px touch targets, focus-visible ring, tabular-nums mono badges,
 *     and clean scroll containment for mobile viewports.
 *   - 2026-11-08: a11y/responsive: the tablist is now a keyboard-operable scroll
 *     region (tabIndex=0 + visible focus ring) so its overflow is reachable without
 *     a pointer (WCAG 2.1.1); tab labels truncate at 140px with the full text left on
 *     `title`; the overflow-count badge carries text-[11px] (10px was below the
 *     AA legibility floor for a non-essential label) and announces its value via
 *     `aria-label`, which it already did.
 *   - 2026-11-11: tabs now share drawer width via flex-1 min-w-0, with the icon
 *     stacked above a 10px short label; the Environment short label is "Enviro" so
 *     no tab truncates at 390px, and each tab carries the full label as aria-label.
 *     The MOBILE_VISIBLE_TABS overflow dropdown and the undefined
 *     `scrollbar-none` class were removed — all five tabs render at every viewport.
 *   - 2026-11-29 (unslop pass 8): L8 — the deals count badge (rounded-full pill with
 *     fill and border) is now a plain tabular-nums figure inside the tab label
 *     ("Deals 3"); the 6 canonical tab ids, labels and shorts are untouched, so the
 *     RightDetailDrawer unit test contract still holds. L17 — the tab button's
 *     `transition-all` is narrowed to `transition-colors` (only colours change).
 * ============================================================
 */

import React, { useCallback } from 'react';
import { Info, Scale, Coins, Trees, FileStack, Layers } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { DrawerTab, CanonicalDrawerTab, RightDetailDrawerTab } from './types';
import { normalizeDrawerTab } from './types';

export const CANONICAL_DRAWER_TABS: DrawerTab[] = [
  { id: 'overview', label: 'Overview', short: 'Overview' },
  { id: 'planning', label: 'Planning & Rights', short: 'Planning' },
  { id: 'zoning', label: 'Zoning Screen', short: 'Zoning' },
  { id: 'valuation', label: 'Valuation & Rates', short: 'Value' },
  { id: 'environment', label: 'Environment', short: 'Enviro' },
  { id: 'deals', label: 'Deals & Notes', short: 'Deals' },
];

const TAB_ICONS: Record<string, React.ElementType> = {
  overview: Info,
  planning: Scale,
  zoning: Layers,
  valuation: Coins,
  environment: Trees,
  deals: FileStack,
};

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

  const renderTab = useCallback(
    (tab: DrawerTab) => {
      const isSelected = normalizedActive === tab.id;
      const totalDealsBadge =
        tab.id === 'deals'
          ? (annotationCount > 0 ? annotationCount : 0) +
            (assembledParcelsCount > 0 ? assembledParcelsCount : 0)
          : undefined;
      const badgeValue =
        tab.badge ??
        (tab.id === 'deals'
          ? totalDealsBadge && totalDealsBadge > 0
            ? totalDealsBadge
            : undefined
          : undefined);
      const IconComponent = TAB_ICONS[tab.id] || Layers;

      return (
        <button
          key={tab.id}
          type="button"
          id={`tab-${tab.id}`}
          role="tab"
          aria-selected={isSelected}
          aria-controls={`panel-${tab.id}`}
          aria-label={tab.label}
          tabIndex={isSelected ? 0 : -1}
          onClick={() => onTabChange(tab.id)}
          className={cn(
            'flex-1 min-w-0 px-1 py-1.5 min-h-[44px] shrink-0 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap inline-flex flex-col items-center justify-center gap-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer select-none',
            isSelected
              ? 'bg-primary-500/10 text-primary-600 dark:text-primary-400 font-semibold border border-primary-500/20 shadow-2xs'
              : 'text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100 hover:bg-surface-100/80 dark:hover:bg-surface-800/80 border border-transparent'
          )}
        >
          <IconComponent
            className={cn(
              'h-4 w-4 shrink-0',
              isSelected
                ? 'text-primary-600 dark:text-primary-400'
                : 'text-surface-400 dark:text-surface-500'
            )}
          />
          <span className="flex items-center gap-1 min-w-0 max-w-full">
            <span className="truncate text-[11px] leading-none" title={tab.label}>
              {tab.short ?? tab.label}
            </span>
            {badgeValue !== undefined && (
              <span className="tabular-nums font-mono text-[11px] font-semibold text-primary-600 dark:text-primary-400">
                {badgeValue}
              </span>
            )}
          </span>
        </button>
      );
    },
    [normalizedActive, annotationCount, assembledParcelsCount, onTabChange]
  );

  return (
    <div
      className={cn(
        'flex px-2 py-1.5 gap-1.5 border-b border-surface-200/80 dark:border-surface-800 bg-surface-50/95 dark:bg-surface-900/95 backdrop-blur-md overflow-x-auto min-w-0 rounded-b-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring',
        className
      )}
      role="tablist"
      aria-label="Parcel detail categories"
      tabIndex={0}
    >
      {tabs.map(renderTab)}
    </div>
  );
};
