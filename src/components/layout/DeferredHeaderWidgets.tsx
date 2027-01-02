'use client';

/**
 * ============================================================
 * FILE: src/components/layout/DeferredHeaderWidgets.tsx
 * PURPOSE:
 *   Encapsulates lazy-loaded header widget boundaries (`OmniSearchPalette` and
 *   `WatchlistAlertsPopover`) with exact lightweight button fallbacks so
 *   `AppLayout` stays free of heavy search/Firebase static imports and keeps
 *   its non-null `<Suspense>` boundary scoped to the route `<Outlet />`.
 *
 * RESPONSIBILITIES:
 *   - Lazy-load `OmniSearchPalette` on click, hover/focus preload, `Cmd/Ctrl+K`,
 *     `omni:open` CustomEvent, or `location.state.initialSearchQuery`
 *   - Preserve the exact 44px touch-target search trigger DOM and `<kbd>⌘K</kbd>`
 *     indicator before and while the palette chunk loads
 *   - Lazy-load `WatchlistAlertsPopover` with a matching 44x44px bell button
 *     fallback for authenticated users
 *
 * ARCHITECTURE ROLE:
 *   Header widget slot components mounted inside `src/layouts/AppLayout.tsx`.
 *   Separates widget-level `<Suspense>` fallbacks from route-level `<Outlet />`
 *   loading states enforced by heading-hierarchy accessibility checks.
 *
 * KEY ELEMENTS:
 *   - DeferredOmniSearchSlot (exported functional component)
 *   - DeferredWatchlistAlertsBoundary (exported functional component)
 *
 * DEPENDENCIES:
 *   - react (Suspense, lazy, useEffect, useState)
 *   - lucide-react (Bell, Search)
 *   - @/lib/mapNavigationState (extractValidLngLat)
 *   - @/components/search/OmniSearchPalette (lazy + OmniSearchOpenDetail type)
 *   - @/types/domain (ParcelRecord)
 *
 * DATA FLOW:
 *   Input:  header state props (`isMapRoute`, `activeLayers`, `locationState`,
 *           `unreadCount`, layer toggle and parcel selection callbacks)
 *   Output: lightweight trigger buttons until activated, then lazy-mounted widgets
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from `src/layouts/AppLayout.tsx` so inline header
 *     widget `<Suspense>` boundaries do not conflict with route-level
 *     `validateSuspenseFallbacks` heading assertions on `AppLayout.tsx`.
 * ============================================================
 */

import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Bell, Search } from 'lucide-react';
import type { OmniSearchOpenDetail } from '@/components/search/OmniSearchPalette';
import { extractValidLngLat } from '@/lib/mapNavigationState';
import type { ParcelRecord } from '@/types/domain';

const OmniSearchPalette = lazy(() =>
  import('@/components/search/OmniSearchPalette').then((m) => ({
    default: m.OmniSearchPalette,
  })),
);

export interface DeferredOmniSearchSlotProps {
  isMapRoute: boolean;
  activeLayers: string[];
  locationState: unknown;
  onToggleLayer: (layerId: string) => void;
  onNavigateToParcel: (parcel: ParcelRecord) => void;
}

export function DeferredOmniSearchSlot({
  isMapRoute,
  activeLayers,
  locationState,
  onToggleLayer,
  onNavigateToParcel,
}: DeferredOmniSearchSlotProps) {
  const [omniSearchState, setOmniSearchState] = useState<{
    loaded: boolean;
    defaultOpen: boolean;
    openDetail: OmniSearchOpenDetail | null;
  }>({
    loaded: false,
    defaultOpen: false,
    openDetail: null,
  });

  // Lazy-load OmniSearchPalette on global Cmd/Ctrl+K or `omni:open` CustomEvent
  // before the palette chunk has mounted so guests and idle routes never download
  // Algolia, Turf, or AI search dependencies eagerly.
  useEffect(() => {
    if (omniSearchState.loaded) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setOmniSearchState({ loaded: true, defaultOpen: true, openDetail: null });
      }
    };
    const handleOmniOpen = (e: Event) => {
      const detail = (e as CustomEvent<OmniSearchOpenDetail>).detail ?? null;
      setOmniSearchState({ loaded: true, defaultOpen: true, openDetail: detail });
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('omni:open', handleOmniOpen);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('omni:open', handleOmniOpen);
    };
  }, [omniSearchState.loaded]);

  // Mount OmniSearchPalette immediately if a route handoff carries initialSearchQuery
  useEffect(() => {
    if (omniSearchState.loaded) return;
    const rawState = locationState as Record<string, unknown> | null;
    if (typeof rawState?.initialSearchQuery === 'string' && rawState.initialSearchQuery.trim()) {
      setOmniSearchState({ loaded: true, defaultOpen: false, openDetail: null });
    }
  }, [locationState, omniSearchState.loaded]);

  const preloadOmniSearch = () => {
    void import('@/components/search/OmniSearchPalette');
  };

  const openOmniSearch = () => {
    setOmniSearchState({ loaded: true, defaultOpen: true, openDetail: null });
  };

  const searchTriggerFallback = (
    <div className="relative flex items-center min-h-[44px] h-auto min-w-0 w-auto sm:w-full max-w-md bg-surface-100/90 hover:bg-surface-200/80 border border-surface-200 rounded-xl p-0 sm:px-3 sm:py-1.5 transition-all duration-200 shadow-xs group">
      <button
        type="button"
        onClick={openOmniSearch}
        onFocus={preloadOmniSearch}
        onMouseEnter={preloadOmniSearch}
        aria-label="Search pages, address, erf, AI spatial query, layers"
        className="flex items-center justify-center sm:justify-start sm:flex-1 shrink-0 min-w-[44px] sm:min-w-0 min-h-[44px] h-auto text-left bg-transparent border-none p-0 cursor-pointer rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
      >
        <Search className="w-4 h-4 text-surface-500 group-hover:text-primary-500 transition-colors shrink-0 sm:mr-2" />
        <span className="hidden sm:inline text-xs text-surface-700 select-none whitespace-normal break-words leading-snug pr-2 flex-1 min-w-0 font-medium">
          Search pages, address, erf, AI spatial query, layers
        </span>
      </button>
      <div className="hidden sm:flex items-center gap-1.5 shrink-0 ml-2 pointer-events-none">
        <kbd aria-hidden="true" className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-mono font-bold text-surface-700 bg-surface-200/60 border border-surface-300/60 rounded shadow-2xs">
          <span>⌘</span>
          <span>K</span>
        </kbd>
      </div>
    </div>
  );

  if (!omniSearchState.loaded) {
    return searchTriggerFallback;
  }

  return (
    <Suspense fallback={searchTriggerFallback}>
      <OmniSearchPalette
        defaultOpen={omniSearchState.defaultOpen}
        initialOpenDetail={omniSearchState.openDetail}
        activeLayers={activeLayers}
        onToggleLayer={onToggleLayer}
        onSelectResult={(hit) => {
          if (isMapRoute) return;
          const validCoords = extractValidLngLat(
            hit.center ??
              (typeof hit.lng === 'number' && typeof hit.lat === 'number'
                ? [hit.lng, hit.lat]
                : hit.geometry?.coordinates),
          );
          if (validCoords) {
            const [lng, lat] = validCoords;
            const parcel: ParcelRecord = {
              ...hit,
              id: hit.objectID || hit.id,
              erfNumber: hit.erfNumber || hit.name || String(hit.objectID || hit.id || ''),
              allotmentArea: hit.allotmentArea || hit.suburb || 'Cape Town',
              center: { lng, lat },
            };
            onNavigateToParcel(parcel);
          }
        }}
      />
    </Suspense>
  );
}

export interface DeferredWatchlistAlertsBoundaryProps {
  children: React.ReactNode;
}

export function DeferredWatchlistAlertsBoundary({
  children,
}: DeferredWatchlistAlertsBoundaryProps) {
  return (
    <Suspense
      fallback={
        <button
          type="button"
          disabled
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-surface-600 p-2.5 rounded-lg border border-surface-200 bg-surface-50 relative shrink-0"
          title="Watchlist alerts"
          aria-label="Watchlist alerts"
        >
          <Bell className="h-4 w-4" aria-hidden="true" />
        </button>
      }
    >
      {children}
    </Suspense>
  );
}
