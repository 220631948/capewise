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
 *   - Layout assumes a 280px left sidebar on md+ (bottom-left offset);
 *     mobile uses full-width left-4 stacking.
 *   - Tray capacity, the `n/4` counter and the empty-slot placeholder all read
 *     the context's exported MAX_COMPARE_ITEMS. A literal `4` here is a second
 *     copy of the cap: it would keep showing `n/4` and stop offering the next
 *     slot the moment the context's guard changes.
 *   - 2026-09-04 UI/UX: remove/clear actions are labeled 44px targets.
 *
 * AI AGENT NOTES:
 *   - Pure UI layer; no data fetching.
 * ============================================================
 */
import React from 'react';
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
} from 'lucide-react';
import { useCompareState, CompareItemType, MAX_COMPARE_ITEMS } from '@/contexts/CompareContext';
import { Button } from '@/components/ui/Button';

export const CompareTray = () => {
  const { compareItems, removeFromCompare, clearCompare } = useCompareState();
  const navigate = useNavigate();
  const location = useLocation();

  if (compareItems.length === 0) return null;
  if (location.pathname.startsWith('/app/compare')) return null;

  const getIcon = (type: CompareItemType) => {
    switch (type) {
      case 'parcel':
        return <Component className="w-4 h-4 text-primary-500" />;
      case 'area':
        return <Map className="w-4 h-4 text-state-success" />;
      case 'saved-map':
        return <LayoutDashboard className="w-4 h-4 text-primary-500" />;
      case 'bookmark':
        return <Bookmark className="w-4 h-4 text-state-warning" />;
      default:
        return <Activity className="w-4 h-4" />;
    }
  };

  return (
    <div className="fixed bottom-6 left-4 md:left-[280px] right-6 z-50 pointer-events-none flex justify-center px-4 sm:px-0">
      <div className="bg-surface-900 border border-surface-800 shadow-2xl rounded-2xl p-2 md:p-3 flex flex-col md:flex-row items-center gap-4 md:gap-6 pointer-events-auto max-w-full w-full md:w-auto animate-in slide-in-from-bottom-5 fade-in duration-300">
        <div className="flex items-center gap-3 shrink-0 px-2 md:px-0 w-full md:w-auto justify-between md:justify-start">
          <div className="flex items-center gap-2 text-white font-medium">
            <Layers className="w-5 h-5 text-surface-400" />
            <span className="hidden md:inline">Compare</span>
            <span className="text-surface-400 text-xs md:text-sm bg-surface-800 px-2 py-0.5 rounded-full">
              {compareItems.length}/{MAX_COMPARE_ITEMS}
            </span>
          </div>
          <button
            onClick={clearCompare}
            aria-label="Clear compare tray"
            className="text-surface-400 hover:text-white transition-colors p-1 md:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto w-full md:w-auto pb-2 md:pb-0 hide-scrollbar pl-1">
          {compareItems.map((item) => (
            <div
              key={item.id}
              className="flex items-center gap-3 bg-surface-800 rounded-lg pr-2 pl-3 py-1.5 shrink-0 max-w-[160px] md:max-w-[200px] border border-surface-700/50"
            >
              <div className="shrink-0">{getIcon(item.type)}</div>
              <div className="flex flex-col min-w-0">
                <span
                  className="text-xs font-semibold text-white truncate w-full"
                  title={item.title}
                >
                  {item.title}
                </span>
              </div>
              <button
                onClick={() => removeFromCompare(item.id)}
                aria-label={`Remove ${item.title} from compare`}
                className="shrink-0 ml-auto p-1 text-surface-400 hover:text-state-error rounded-md hover:bg-surface-700 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
          {compareItems.length < MAX_COMPARE_ITEMS && (
            <div className="flex items-center justify-center shrink-0 w-10 h-10 border border-dashed border-surface-700 rounded-lg text-surface-500 text-xs font-medium">
              {compareItems.length + 1}
            </div>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0 w-full md:w-auto justify-between px-2 md:px-0">
          <button
            onClick={clearCompare}
            aria-label="Clear compare tray"
            className="text-surface-400 hover:text-white transition-colors text-xs font-medium hidden md:flex min-h-[44px] items-center px-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            Clear
          </button>
          <Button
            onClick={() => navigate('/app/compare')}
            className="bg-primary-600 hover:bg-primary-500 text-white border-0 shadow-lg w-full md:w-auto h-10"
          >
            Compare Now <ArrowRight className="w-4 h-4 ml-2" />
          </Button>
        </div>
      </div>
    </div>
  );
};
