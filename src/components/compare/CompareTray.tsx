/**
 * ============================================================
 * FILE: src/components/compare/CompareTray.tsx
 * PURPOSE:
 *   Floating bottom tray that surfaces the current compare selection
 *   (up to MAX_COMPARE_ITEMS items) and lets users clear items or
 *   navigate to the dedicated compare view.
 *
 * RESPONSIBILITIES:
 *   - Display compare items with per-type icons and remove/clear controls.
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
 *
 * DEPENDENCIES:
 *   - @/contexts/CompareContext (useCompareState, CompareItemType,
 *     MAX_COMPARE_ITEMS).
 *   - react-router (useNavigate, useLocation); lucide-react; ../ui/Button.
 *
 * DATA FLOW:
 *   Input:
 *     compareItems from context.
 *   Output:
 *     removeFromCompare/clearCompare context mutations; navigation.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Converted the open slot placeholder into an accessible quick-add
 *     button that opens `OmniSearchPalette` in compare-selection mode via
 *     `openCompareSearchPalette`.
 *   - 2026-12-28: Added secondary "Quick Peek" button (44px touch target, semantic inverse
 *     tokens) when 2+ items are shortlisted to open the controlled PropertyComparisonModal
 *     on demand without leaving the current workspace view.
 *   - Layout assumes a 280px left sidebar on md+ (bottom-left offset);
 *     mobile uses full-width left-4 stacking.
 *   - Tray capacity, the `n/4` counter and the empty-slot placeholder all read
 *     the context's exported MAX_COMPARE_ITEMS. A literal `4` here is a second
 *     copy of the cap: it would keep showing `n/4` and stop offering the next
 *     slot the moment the context's guard changes.
 *   - 2026-09-04 UI/UX: remove/clear actions are labeled 44px targets.
 *   - 2026-12-21: Migrated tray container, item chips, badges, icons, and actions to
 *     semantic inverse surface/foreground tokens (bg-inverse, text-fg-inverse,
 *     border-border-default) to eliminate white-on-white dark-mode inversion.
 *
 * AI AGENT NOTES:
 *   - Pure UI layer; no data fetching.
 * ============================================================
 */
import React, { Suspense, lazy, useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router';
import { Layers, X, Component, Map, LayoutDashboard, Bookmark, ArrowRight, Activity, Plus, Eye } from 'lucide-react';
import { useCompareState, CompareItemType, MAX_COMPARE_ITEMS } from '@/contexts/CompareContext';
import { Button } from '@/components/ui/Button';
import { openCompareSearchPalette } from '@/utils/compareSearchTrigger';

const PropertyComparisonModal = lazy(() =>
  import('./PropertyComparisonModal').then((m) => ({ default: m.PropertyComparisonModal }))
);

export const CompareTray = () => {
  const { compareItems, removeFromCompare, clearCompare } = useCompareState();
  const [isQuickPeekOpen, setIsQuickPeekOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const isCompareRoute = location.pathname.startsWith('/app/compare');

  useEffect(() => {
    if (compareItems.length === 0 || isCompareRoute) {
      setIsQuickPeekOpen(false);
    }
  }, [compareItems.length, isCompareRoute]);

  if (compareItems.length === 0) return null;
  if (isCompareRoute) return null;

  const handleClear = () => {
    setIsQuickPeekOpen(false);
    clearCompare();
  };

  const handleCompareNow = () => {
    setIsQuickPeekOpen(false);
    navigate('/app/compare');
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

  return (
    <>
      <div className="fixed bottom-6 left-4 md:left-[280px] right-6 z-50 pointer-events-none flex justify-center px-4 sm:px-0">
        <div className="bg-inverse text-fg-inverse border border-border-default shadow-2xl rounded-2xl p-2 md:p-3 flex flex-col md:flex-row items-center gap-4 md:gap-6 pointer-events-auto max-w-full w-full md:w-auto motion-enter-up">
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
                <button onClick={() => removeFromCompare(item.id)} aria-label={`Remove ${item.title} from compare`} className="shrink-0 ml-auto p-1 text-fg-inverse/80 hover:text-fg-inverse rounded-md hover:bg-fg-inverse/20 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-inverse">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            {compareItems.length < MAX_COMPARE_ITEMS && (
              <button
                type="button"
                onClick={(e) => openCompareSearchPalette(e.currentTarget)}
                aria-label="Add parcel or suburb to compare"
                title="Add parcel or suburb to compare"
                className="flex items-center justify-center gap-1 shrink-0 min-w-[44px] min-h-[44px] px-2.5 border border-dashed border-fg-inverse/40 rounded-lg text-fg-inverse/85 hover:text-fg-inverse hover:bg-fg-inverse/15 hover:border-fg-inverse/60 transition-colors text-xs font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-inverse"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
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
                onClick={() => setIsQuickPeekOpen(true)}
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
