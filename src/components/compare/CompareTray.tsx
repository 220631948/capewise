/**
 * ============================================================
 * FILE: src/components/compare/CompareTray.tsx
 * PURPOSE:
 *   Floating bottom tray that surfaces the current compare selection
 *   (up to MAX_COMPARE_ITEMS items), lets users quick-add another parcel
 *   or Cape Town suburb via an anchored search popover, preview items in
 *   the on-demand PropertyComparisonModal ("Quick Peek"), clear items, or
 *   navigate to the dedicated compare view.
 *
 * RESPONSIBILITIES:
 *   - Display compare items with per-type icons and remove/clear controls.
 *   - Render an interactive 44x44px quick-add open-slot trigger when
 *     compareItems.length < MAX_COMPARE_ITEMS that opens a compact
 *     CompareTargetSearch popover anchored above the tray.
 *   - Hide the quick-add trigger and close the popover once MAX_COMPARE_ITEMS
 *     is reached.
 *   - Offer a user-triggered "Quick Peek" button when 2+ items are shortlisted
 *     to open the controlled PropertyComparisonModal on demand.
 *   - Hide entirely when the compare list is empty or on the /app/compare route.
 *   - Navigate to /app/compare when "Compare Now" is clicked.
 *
 * ARCHITECTURE ROLE:
 *   Persistent compare-cart UI driven by CompareContext state, shown across
 *   map workspace screens.
 *
 * KEY ELEMENTS:
 *   - CompareTray (exported React.FC).
 *   - getIcon(): maps CompareItemType to lucide icons.
 *   - Anchored CompareTargetSearch quick-add popover.
 *   - Lazy-loaded PropertyComparisonModal controlled by Quick Peek state.
 *
 * DEPENDENCIES:
 *   - @/contexts/CompareContext (useCompareState, CompareItemType,
 *     MAX_COMPARE_ITEMS).
 *   - @/components/compare/CompareTargetSearch.
 *   - ./PropertyComparisonModal (lazy-loaded).
 *   - react-router (useNavigate, useLocation); lucide-react; ../ui/Button.
 *
 * DATA FLOW:
 *   Input:
 *     compareItems from context.
 *   Output:
 *     addToCompare/removeFromCompare/clearCompare context mutations; navigation.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added sidebarOffset ('expanded' | 'collapsed' | 'none') prop
 *     for responsive horizontal positioning when the desktop sidebar is hidden
 *     or collapsed, plus region landmark and data-testid attributes.
 *   - 2026-12-30: Marked CompareTray with data-fixed-bottom-bar="true" and wired
 *     trayRef to useScrollPaddingOffset targeting useAppScrollContainer() so
 *     AppLayout reserves bottom scroll-padding clearance (WCAG 2.2 SC 2.4.11).
 *   - 2026-12-28: Replaced static numbered open-slot placeholder with an
 *     interactive 44x44px quick-add button and compact CompareTargetSearch
 *     popover anchored above the tray.
 *   - 2026-12-28: Added secondary "Quick Peek" button (44px touch target, semantic inverse
 *     tokens) when 2+ items are shortlisted to open the controlled PropertyComparisonModal
 *     on demand without leaving the current workspace view.
 *   - Layout assumes a 280px left sidebar on md+ (bottom-left offset);
 *     mobile uses full-width left-4 stacking.
 *   - Tray capacity, the `n/4` counter and the open-slot trigger all read
 *     the context's exported MAX_COMPARE_ITEMS.
 *   - 2026-09-04 UI/UX: remove/clear actions are labeled 44px targets.
 *   - 2026-12-21: Migrated tray container, item chips, badges, icons, and actions to
 *     semantic inverse surface/foreground tokens (bg-inverse, text-fg-inverse,
 *     border-border-default) to eliminate white-on-white dark-mode inversion.
 *
 * AI AGENT NOTES:
 *   - Popover is anchored outside the overflow-x-auto chips strip so it is
 *     never clipped horizontally or vertically.
 * ============================================================
 */
import React, { Suspense, lazy, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router';
import {
  Layers,
  X,
  Component,
  Map,
  LayoutDashboard,
  Bookmark,
  ArrowRight,
  Activity,
  Plus,
  Eye,
} from 'lucide-react';
import {
  useCompareState,
  CompareItemType,
  MAX_COMPARE_ITEMS,
} from '@/contexts/CompareContext';
import { useDestructiveAction } from '@/contexts/DestructiveActionContext';
import { Button } from '@/components/ui/Button';
import {
  CompareTargetSearch,
  type CompareTargetSearchTestOverrides,
} from '@/components/compare/CompareTargetSearch';
import { useListDeletionFocus } from '@/hooks/useListDeletionFocus';
import { useAppScrollContainer } from '@/hooks/useAppScrollContainer';
import {
  DEFAULT_SCROLL_PADDING_BUFFER_PX,
  useScrollPaddingOffset,
} from '@/hooks/useScrollPaddingOffset';

const PropertyComparisonModal = lazy(() =>
  import('./PropertyComparisonModal').then((m) => ({ default: m.PropertyComparisonModal }))
);

export type CompareTraySidebarOffset = 'expanded' | 'collapsed' | 'none';

export interface CompareTrayProps {
  /** Desktop sidebar state so the floating tray centers cleanly over main content. */
  sidebarOffset?: CompareTraySidebarOffset;
  /** Optional search provider overrides for deterministic unit tests. */
  _searchTestOverrides?: CompareTargetSearchTestOverrides;
}

const SIDEBAR_OFFSET_CLASSES: Record<CompareTraySidebarOffset, string> = {
  expanded: 'left-4 right-4 md:left-[260px] md:right-6',
  collapsed: 'left-4 right-4 md:left-[64px] md:right-6',
  none: 'left-4 right-4 md:left-6 md:right-6',
};

export const CompareTray: React.FC<CompareTrayProps> = ({
  sidebarOffset = 'expanded',
  _searchTestOverrides,
} = {}) => {
  const { compareItems, removeFromCompare, clearCompare, restoreCompareItems } = useCompareState();
  const { deferDelete } = useDestructiveAction();
  const [isQuickPeekOpen, setIsQuickPeekOpen] = useState(false);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const trayRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();
  const isCompareRoute = location.pathname.startsWith('/app/compare');
  const isTrayVisible = compareItems.length > 0 && !isCompareRoute;
  const appScrollContainerRef = useAppScrollContainer();

  // Reserve bottom scroll-padding clearance on AppLayout's scroll container
  // equal to the tray's rendered height + 24px (bottom-6 floating inset) + 16px focus-ring buffer.
  useScrollPaddingOffset({
    targetRef: appScrollContainerRef,
    bottom: {
      refs: trayRef,
      bufferPx: DEFAULT_SCROLL_PADDING_BUFFER_PX + 24,
    },
    enabled: isTrayVisible,
    deps: [isTrayVisible, compareItems.length],
  });

  const compareItemIds = useMemo(() => compareItems.map((item) => item.id), [compareItems]);
  const { registerItemRef, focusAfterDelete } = useListDeletionFocus({
    itemKeys: compareItemIds,
    resolveFallback: () => document.getElementById('main-content'),
  });

  // Auto-close popover when capacity is reached, tray empties, or entering /app/compare
  useEffect(() => {
    if (compareItems.length >= MAX_COMPARE_ITEMS || compareItems.length === 0 || isCompareRoute) {
      setIsQuickAddOpen(false);
    }
  }, [compareItems.length, isCompareRoute]);

  useEffect(() => {
    setIsQuickAddOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (compareItems.length === 0 || isCompareRoute) {
      setIsQuickPeekOpen(false);
    }
  }, [compareItems.length, isCompareRoute]);

  // Dismiss popover on outside click
  useEffect(() => {
    if (!isQuickAddOpen || typeof document === 'undefined') return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        trayRef.current &&
        event.target instanceof Node &&
        !trayRef.current.contains(event.target)
      ) {
        setIsQuickAddOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isQuickAddOpen]);

  if (compareItems.length === 0) return null;
  if (isCompareRoute) return null;

  const handleClear = () => {
    if (compareItems.length === 0) return;
    const snapshot = compareItems.map((item) => ({ ...item }));
    deferDelete({
      key: 'compare:clear-all',
      title: 'Compare list cleared',
      description: `Removed ${snapshot.length} comparison ${snapshot.length === 1 ? 'item' : 'items'}.`,
      undoAltText: 'Undo clearing comparison items',
      onOptimisticHide: () => {
        setIsQuickPeekOpen(false);
        setIsQuickAddOpen(false);
        clearCompare();
      },
      onFocusAfterHide: () => {
        const fallback = document.getElementById('main-content');
        fallback?.focus({ preventScroll: true });
      },
      onUndo: () => {
        restoreCompareItems(snapshot);
      },
      onCommit: () => {},
    });
  };

  const handleCompareNow = () => {
    setIsQuickPeekOpen(false);
    setIsQuickAddOpen(false);
    navigate('/app/compare');
  };

  const handleOpenQuickPeek = () => {
    setIsQuickAddOpen(false);
    setIsQuickPeekOpen(true);
  };

  const getIcon = (type: CompareItemType) => {
    switch (type) {
      case 'parcel': return <Component className="w-4 h-4 text-primary-400" />;
      case 'area': return <Map className="w-4 h-4 text-state-success" />;
      case 'saved-map': return <LayoutDashboard className="w-4 h-4 text-primary-300" />;
      case 'bookmark': return <Bookmark className="w-4 h-4 text-state-warning" />;
      default: return <Activity className="w-4 h-4 text-fg-inverse" />;
    }
  };

  const handleClosePopover = () => {
    setIsQuickAddOpen(false);
    triggerRef.current?.focus();
  };

  const hasOpenSlot = compareItems.length < MAX_COMPARE_ITEMS;

  return (
    <>
      <div
        data-fixed-bottom-bar="true"
        className={`fixed bottom-6 ${SIDEBAR_OFFSET_CLASSES[sidebarOffset]} z-50 pointer-events-none flex justify-center px-2 sm:px-0`}
      >
        <div
          ref={trayRef}
          role="region"
          aria-label="Comparison tray"
          data-testid="compare-tray"
          className="relative bg-inverse text-fg-inverse border border-border-default shadow-2xl rounded-2xl p-2 md:p-3 flex flex-col md:flex-row items-center gap-4 md:gap-6 pointer-events-auto max-w-full w-full md:w-auto motion-enter-up"
        >
          {isQuickAddOpen && hasOpenSlot && (
            <div
              id={popoverId}
              role="dialog"
              aria-label="Quick-add comparison target"
              className="absolute bottom-full left-0 right-0 md:left-auto md:right-0 mb-3 w-full md:w-[380px] rounded-2xl border border-border-default bg-elevated text-fg-primary shadow-2xl p-3 z-50"
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                  Quick-add to Compare
                </span>
                <button
                  type="button"
                  onClick={handleClosePopover}
                  aria-label="Close quick-add search"
                  className="min-h-[44px] min-w-[44px] -mr-1.5 -my-1.5 flex items-center justify-center rounded-lg text-fg-secondary hover:text-fg-primary hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              <CompareTargetSearch
                variant="popover"
                isOpen={isQuickAddOpen}
                focusOnOpen
                onClose={handleClosePopover}
                onItemAdded={() => {
                  if (compareItems.length + 1 >= MAX_COMPARE_ITEMS) {
                    setIsQuickAddOpen(false);
                  }
                }}
                _testOverrides={_searchTestOverrides}
              />
            </div>
          )}

          <div className="flex items-center gap-3 shrink-0 px-2 md:px-0 w-full md:w-auto justify-between md:justify-start">
            <div className="flex items-center gap-2 text-fg-inverse font-medium">
              <Layers className="w-5 h-5 text-fg-inverse/80" />
              <span className="hidden md:inline">Compare</span>
              <span className="text-fg-inverse text-xs md:text-sm bg-fg-inverse/15 border border-fg-inverse/20 px-2 py-0.5 rounded-full">{compareItems.length}/{MAX_COMPARE_ITEMS}</span>
            </div>
            <button onClick={handleClear} aria-label="Clear compare tray" className="text-fg-inverse/80 hover:text-fg-inverse hover:bg-fg-inverse/10 transition-colors p-1 md:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-inverse">
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto w-full md:w-auto pb-2 md:pb-0 hide-scrollbar pl-1">
            {compareItems.map(item => (
              <div key={item.id} className="flex items-center gap-3 bg-fg-inverse/10 rounded-lg pr-2 pl-3 py-1.5 shrink-0 max-w-[160px] md:max-w-[200px] border border-fg-inverse/20">
                <div className="shrink-0">{getIcon(item.type)}</div>
                <div className="flex flex-col min-w-0">
                  <span className="text-xs font-semibold text-fg-inverse truncate w-full" title={item.title}>{item.title}</span>
                </div>
                <button
                  ref={registerItemRef(item.id)}
                  type="button"
                  onClick={() => {
                    focusAfterDelete(item.id);
                    removeFromCompare(item.id);
                  }}
                  aria-label={`Remove ${item.title} from compare`}
                  className="shrink-0 ml-auto p-1 text-fg-inverse/80 hover:text-fg-inverse rounded-md hover:bg-fg-inverse/20 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-inverse"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            {hasOpenSlot && (
              <button
                ref={triggerRef}
                type="button"
                onClick={() => setIsQuickAddOpen((prev) => !prev)}
                aria-expanded={isQuickAddOpen}
                aria-controls={popoverId}
                aria-haspopup="dialog"
                aria-label={`Add comparison target (slot ${compareItems.length + 1} of ${MAX_COMPARE_ITEMS})`}
                className="flex items-center justify-center gap-1 shrink-0 min-w-[44px] min-h-[44px] px-2.5 border border-dashed border-fg-inverse/40 hover:border-fg-inverse/70 hover:bg-fg-inverse/15 rounded-lg text-fg-inverse text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-inverse"
              >
                <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{compareItems.length + 1}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0 w-full md:w-auto justify-between px-2 md:px-0">
            <button onClick={handleClear} aria-label="Clear compare tray" className="text-fg-inverse/80 hover:text-fg-inverse hover:bg-fg-inverse/10 transition-colors text-xs font-medium hidden md:flex min-h-[44px] items-center px-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-inverse">
              Clear
            </button>
            {compareItems.length >= 2 && (
              <Button
                type="button"
                variant="outline"
                onClick={handleOpenQuickPeek}
                className="bg-fg-inverse/10 hover:bg-fg-inverse/20 text-fg-inverse border border-fg-inverse/20 min-h-[44px] px-3.5 text-xs font-medium shrink-0 focus-visible:ring-offset-inverse"
              >
                <Eye className="w-4 h-4 mr-1.5" aria-hidden="true" />
                Quick Peek
              </Button>
            )}
            <Button
              type="button"
              onClick={handleCompareNow}
              className="bg-primary-400 hover:bg-primary-300 text-inverse border-0 shadow-lg flex-1 md:flex-initial min-h-[44px] focus-visible:ring-offset-inverse"
            >
              Compare Now <ArrowRight className="w-4 h-4 ml-2" aria-hidden="true" />
            </Button>
          </div>
        </div>
      </div>

      {isQuickPeekOpen && (
        <Suspense fallback={null}>
          <PropertyComparisonModal
            open={isQuickPeekOpen}
            onOpenChange={setIsQuickPeekOpen}
          />
        </Suspense>
      )}
    </>
  );
};
