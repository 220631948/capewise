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
 * ============================================================
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Info, Scale, Coins, Trees, FileStack, Layers, MoreHorizontal } from 'lucide-react';
import { cn } from '@/lib/utils';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/DropdownMenu';
import { Button } from '@/components/ui/Button';
import type { DrawerTab, CanonicalDrawerTab, RightDetailDrawerTab } from './types';
import { normalizeDrawerTab } from './types';

export const CANONICAL_DRAWER_TABS: DrawerTab[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'planning', label: 'Planning & Rights' },
  { id: 'valuation', label: 'Valuation & Rates' },
  { id: 'environment', label: 'Environment' },
  { id: 'deals', label: 'Deals & Notes' },
];

const TAB_ICONS: Record<string, React.ElementType> = {
  overview: Info,
  planning: Scale,
  valuation: Coins,
  environment: Trees,
  deals: FileStack,
};

const OverflowIcon: React.ElementType = MoreHorizontal;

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

const MOBILE_VISIBLE_TABS = 2;

export const DrawerTabBar: React.FC<DrawerTabBarProps> = ({
  tabs = CANONICAL_DRAWER_TABS,
  activeTab,
  onTabChange,
  annotationCount = 0,
  assembledParcelsCount = 0,
  className,
}) => {
  const normalizedActive = normalizeDrawerTab(activeTab);
  const [overflowMenuOpen, setOverflowMenuOpen] = useState(false);
  const [windowWidth, setWindowWidth] = useState<number | null>(null);

  useEffect(() => {
    const handleResize = () => setWindowWidth(typeof window !== 'undefined' ? window.innerWidth : null);
    window.addEventListener('resize', handleResize);
    handleResize();
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const isMobile = typeof windowWidth === 'number' && windowWidth < 1024;
  const showOverflow = isMobile && tabs.length > MOBILE_VISIBLE_TABS;
  const visibleTabs = showOverflow ? tabs.slice(0, MOBILE_VISIBLE_TABS) : tabs;
  const overflowTabs = showOverflow ? tabs.slice(MOBILE_VISIBLE_TABS) : [];

  const renderTab = useCallback(
    (tab: DrawerTab) => {
      const isSelected = normalizedActive === tab.id;
      const totalDealsBadge =
        tab.id === 'deals'
          ? (annotationCount > 0 ? annotationCount : 0) + (assembledParcelsCount > 0 ? assembledParcelsCount : 0)
          : undefined;
      const badgeValue =
        tab.badge ?? (tab.id === 'deals' ? (totalDealsBadge && totalDealsBadge > 0 ? totalDealsBadge : undefined) : undefined);
      const IconComponent = TAB_ICONS[tab.id] || Layers;

      return (
        <button
          key={tab.id}
          type="button"
          id={`tab-${tab.id}`}
          role="tab"
          aria-selected={isSelected}
          aria-controls={`panel-${tab.id}`}
          tabIndex={isSelected ? 0 : -1}
          onClick={() => onTabChange(tab.id)}
          className={cn(
            "px-3 py-2 min-h-[44px] min-w-[44px] shrink-0 text-xs font-semibold rounded-lg transition-all whitespace-nowrap inline-flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer select-none",
            isSelected
              ? "bg-primary-500/10 text-primary-600 dark:text-primary-400 font-semibold border border-primary-500/20 shadow-2xs"
              : "text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100 hover:bg-surface-100/80 dark:hover:bg-surface-800/80 border border-transparent"
          )}
        >
          <IconComponent className={cn("h-3.5 w-3.5 shrink-0", isSelected ? "text-primary-600 dark:text-primary-400" : "text-surface-400 dark:text-surface-500")} />
          <span className="truncate max-w-[140px]" title={tab.label}>{tab.label}</span>
          {badgeValue !== undefined && (
            <span
              className="inline-flex items-center justify-center bg-primary-100 dark:bg-primary-950 text-primary-700 dark:text-primary-300 tabular-nums font-mono text-[11px] font-bold rounded-full h-4 min-w-4 px-1.5 border border-primary-200 dark:border-primary-800"
              aria-label={`${badgeValue} items`}
            >
              {badgeValue}
            </span>
          )}
        </button>
      );
    },
    [normalizedActive, annotationCount, assembledParcelsCount]
  );

  return (
    <div
      className={cn(
        "flex px-2 py-1.5 gap-1.5 border-b border-surface-200/80 dark:border-surface-800 bg-surface-50/95 dark:bg-surface-900/95 backdrop-blur-md overflow-x-auto min-w-0 scrollbar-none rounded-b-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring",
        className
      )}
      role="tablist"
      aria-label="Parcel detail categories"
      tabIndex={0}
    >
      {visibleTabs.map(renderTab)}
      {showOverflow && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setOverflowMenuOpen((prev) => !prev)}
              className="min-h-[44px] min-w-[44px] px-3 py-2 text-xs font-semibold rounded-lg transition-all whitespace-nowrap inline-flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer select-none text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100 hover:bg-surface-100/80 dark:hover:bg-surface-800/80 border border-transparent"
              aria-label="More tabs"
              aria-expanded={overflowMenuOpen}
            >
              <MoreHorizontal className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">More</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56 bg-surface-50 dark:bg-surface-900 border border-surface-200/80 dark:border-surface-800 shadow-xl p-1">
            {overflowTabs.map((tab) => (
              <DropdownMenuItem
                key={tab.id}
                onClick={() => {
                  onTabChange(tab.id);
                  setOverflowMenuOpen(false);
                }}
                className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-xs text-surface-800 dark:text-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <OverflowIcon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{tab.label}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
};
