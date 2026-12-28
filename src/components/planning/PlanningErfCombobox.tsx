/**
 * ============================================================
 * FILE: src/components/planning/PlanningErfCombobox.tsx
 * PURPOSE:
 *   WCAG 2.2 AA accessible live Erf & address search combobox for the
 *   /app/planning workspace header. Backed by useErfSearch with 300ms
 *   debounce, AbortController cancellation, and EPSG:4326 coordinate
 *   validation (rejecting Null Island [0, 0] and out-of-range points).
 *
 * RESPONSIBILITIES:
 *   - Debounce search queries by 300ms and cancel stale lookups via AbortController
 *   - Filter out any suggestion lacking valid EPSG:4326 non-Null-Island coordinates
 *   - Support full keyboard navigation (ArrowDown, ArrowUp, Enter, Escape)
 *   - Provide 44px minimum touch targets, visible focus rings, and a polite live region
 *   - Display honest provenance badges (LIVE, OFFLINE, DEMO, GEOCODE) per suggestion
 *
 * ARCHITECTURE ROLE:
 *   Header parcel targeting control for PlanningPage (/app/planning).
 *
 * KEY ELEMENTS:
 *   - PlanningErfCombobox (exported React.FC)
 *   - isDemoFixtureParcel(parcel) helper
 *   - getParcelProvenanceLabel(parcel) helper
 *
 * DEPENDENCIES:
 *   - @/hooks/useErfSearch (useErfSearch)
 *   - @/types/domain (ParcelRecord, isValidLngLat)
 *   - lucide-react (Search, Loader2, X, MapPin)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: activeParcel, onSelectParcel callback
 *   Output: Invokes onSelectParcel with a validated ParcelRecord (EPSG:4326)
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation for live Erf search on /app/planning.
 *
 * AI AGENT NOTES:
 *   - Never allow Null Island [0, 0] or out-of-range coordinates into onSelectParcel.
 *   - Use semantic design tokens only (surface-*, primary-*, state-*, focus-ring).
 * ============================================================
 */

import React, { useState, useEffect, useRef, useId, useMemo } from 'react';
import { Search, Loader2, X, MapPin } from 'lucide-react';
import { useErfSearch } from '@/hooks/useErfSearch';
import { isValidLngLat, type ParcelRecord, type LngLatTuple } from '@/types/domain';
import { cn } from '@/lib/utils';

export interface PlanningErfComboboxProps {
  onSelectParcel: (parcel: ParcelRecord) => void;
  placeholder?: string;
  debounceMs?: number;
  className?: string;
}

export function isDemoFixtureParcel(parcel: { id?: string; status?: string } | null | undefined): boolean {
  if (!parcel) return false;
  if (parcel.status === 'demo') return true;
  if (typeof parcel.id === 'string' && (parcel.id.startsWith('wcgp-') || parcel.id.startsWith('MOCK-'))) {
    return true;
  }
  return false;
}

export function getParcelProvenanceLabel(parcel: { id?: string; status?: string; isOffline?: boolean } | null | undefined): {
  label: string;
  isDemo: boolean;
} {
  if (isDemoFixtureParcel(parcel)) {
    return { label: 'DEMO', isDemo: true };
  }
  if (parcel?.status === 'live') {
    return { label: 'LIVE CADASTRE', isDemo: false };
  }
  if (parcel?.status === 'statutory_verified' || parcel?.isOffline) {
    return { label: 'OFFLINE CADASTRE', isDemo: false };
  }
  if (parcel?.status === 'geocode') {
    return { label: 'ADDRESS MATCH', isDemo: false };
  }
  if (parcel?.status === 'municipal_area') {
    return { label: 'AREA INDEX', isDemo: false };
  }
  return { label: 'ADVISORY', isDemo: false };
}

export function hasValidParcelCoords(parcel: ParcelRecord): boolean {
  if (!parcel.center) return false;
  const tuple: LngLatTuple = [parcel.center.lng, parcel.center.lat];
  return isValidLngLat(tuple);
}

export const PlanningErfCombobox: React.FC<PlanningErfComboboxProps> = ({
  onSelectParcel,
  placeholder = 'Search Cape Town Erf or address…',
  debounceMs = 300,
  className,
}) => {
  const { results, isSearching, error, authNotice, searchSuggestions, clearResults, fetchErfDetails } = useErfSearch();
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [isResolvingSelection, setIsResolvingSelection] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const inputId = useId();
  const listboxId = useId();

  // Filter suggestions strictly through EPSG:4326 & Null-Island guard
  const validSuggestions = useMemo(
    () => results.filter(hasValidParcelCoords),
    [results]
  );

  // 300ms debounced search with AbortController cancellation
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      clearResults();
      setActiveIndex(-1);
      return;
    }

    const timer = window.setTimeout(() => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      void searchSuggestions(trimmed, undefined, { signal: controller.signal });
    }, debounceMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [query, debounceMs, searchSuggestions, clearResults]);

  // Abort in-flight requests on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Close popover on outside click
  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  const handleSelect = async (parcel: ParcelRecord) => {
    if (!hasValidParcelCoords(parcel)) return;
    setIsOpen(false);
    setActiveIndex(-1);
    setIsResolvingSelection(true);
    try {
      const detailed = await fetchErfDetails(parcel.id).catch(() => null);
      const chosen = detailed && hasValidParcelCoords(detailed) ? detailed : parcel;
      setQuery(
        chosen.erfNumber && chosen.erfNumber !== 'Address Match'
          ? `Erf ${chosen.erfNumber}${chosen.suburb ? `, ${chosen.suburb}` : ''}`
          : chosen.address || chosen.allotmentArea || chosen.erfNumber
      );
      onSelectParcel(chosen);
    } finally {
      setIsResolvingSelection(false);
    }
  };

  const handleClear = () => {
    abortControllerRef.current?.abort();
    setQuery('');
    clearResults();
    setActiveIndex(-1);
    setIsOpen(false);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen && query.trim().length >= 2) {
        setIsOpen(true);
      }
      if (validSuggestions.length > 0) {
        setActiveIndex((prev) => (prev + 1) % validSuggestions.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (validSuggestions.length > 0) {
        setActiveIndex((prev) => (prev <= 0 ? validSuggestions.length - 1 : prev - 1));
      }
    } else if (e.key === 'Enter') {
      if (isOpen && activeIndex >= 0 && activeIndex < validSuggestions.length) {
        e.preventDefault();
        void handleSelect(validSuggestions[activeIndex]);
      } else if (isOpen && validSuggestions.length > 0) {
        e.preventDefault();
        void handleSelect(validSuggestions[0]);
      }
    } else if (e.key === 'Escape') {
      if (isOpen) {
        e.preventDefault();
        setIsOpen(false);
        setActiveIndex(-1);
      }
    }
  };

  const activeOptionId =
    isOpen && activeIndex >= 0 && activeIndex < validSuggestions.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  const statusAnnouncement = useMemo(() => {
    if (isResolvingSelection) return 'Loading selected parcel details.';
    if (isSearching) return 'Searching Cape Town parcels and addresses.';
    if (error) return `Search error: ${error}`;
    if (query.trim().length >= 2) {
      if (validSuggestions.length === 0) return `No matching Cape Town parcels found for ${query.trim()}.`;
      return `${validSuggestions.length} parcel ${validSuggestions.length === 1 ? 'result' : 'results'} available. Use arrow keys to navigate and Enter to select.`;
    }
    return '';
  }, [isResolvingSelection, isSearching, error, query, validSuggestions.length]);

  return (
    <div ref={containerRef} className={cn('relative w-full sm:w-72', className)}>
      <label htmlFor={inputId} className="sr-only">
        Search Cape Town Erf number or street address
      </label>
      <div className="relative flex items-center">
        <Search
          className="w-4 h-4 text-surface-400 absolute left-3 pointer-events-none"
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          aria-label="Search Cape Town Erf or street address"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIsOpen(e.target.value.trim().length >= 2);
            setActiveIndex(-1);
          }}
          onFocus={() => {
            if (query.trim().length >= 2) setIsOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          autoComplete="off"
          className="w-full min-h-[44px] pl-9 pr-10 py-2 rounded-lg border border-border-control bg-elevated text-xs font-medium text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        />
        {(isSearching || isResolvingSelection) ? (
          <Loader2
            className="w-4 h-4 text-primary-500 animate-spin absolute right-3 pointer-events-none"
            aria-hidden="true"
          />
        ) : query.length > 0 ? (
          <button
            type="button"
            onClick={handleClear}
            aria-label="Clear Erf search"
            className="absolute right-0.5 min-w-[44px] min-h-[44px] flex items-center justify-center text-surface-400 hover:text-fg-primary rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* Polite status live region for screen readers */}
      <div role="status" aria-live="polite" className="sr-only">
        {statusAnnouncement}
      </div>

      {isOpen && query.trim().length >= 2 && (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Cape Town Erf and address suggestions"
          className="absolute z-tool-strip mt-1.5 w-full min-w-[300px] max-h-80 overflow-y-auto rounded-xl border border-border-default bg-elevated shadow-lg py-1"
        >
          {error && (
            <div role="alert" className="px-3 py-2 text-xs text-state-error">
              {error}
            </div>
          )}

          {authNotice && (
            <div className="px-3 py-1.5 text-[11px] text-surface-500 border-b border-border-default">
              {authNotice}
            </div>
          )}

          {!isSearching && validSuggestions.length === 0 && !error && (
            <div className="px-3 py-3 text-xs text-surface-500">
              No Cape Town parcels or addresses matched “{query.trim()}”.
            </div>
          )}

          {validSuggestions.map((item, idx) => {
            const isHighlighted = idx === activeIndex;
            const prov = getParcelProvenanceLabel(item);
            const suburbLabel = item.suburb || item.allotmentArea || 'Cape Town';
            return (
              <button
                key={item.id}
                id={`${listboxId}-opt-${idx}`}
                type="button"
                role="option"
                aria-selected={isHighlighted}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => void handleSelect(item)}
                className={cn(
                  'w-full text-left px-3 py-2.5 min-h-[44px] flex items-start justify-between gap-2 text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  isHighlighted ? 'bg-primary-500/10 text-fg-primary' : 'hover:bg-muted/70 text-fg-primary'
                )}
              >
                <div className="flex items-start gap-2 min-w-0">
                  <MapPin className="w-3.5 h-3.5 mt-0.5 text-primary-500 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="font-semibold truncate">
                      {item.erfNumber && item.erfNumber !== 'Address Match'
                        ? `Erf ${item.erfNumber}`
                        : item.address || item.allotmentArea}
                    </div>
                    <div className="text-[11px] text-surface-500 truncate">
                      {item.address ? `${item.address} · ${suburbLabel}` : suburbLabel}
                    </div>
                  </div>
                </div>
                <span
                  className={cn(
                    'text-[10px] font-bold font-mono px-1.5 py-0.5 rounded shrink-0 uppercase',
                    prov.isDemo
                      ? 'bg-state-warning/15 text-state-warning border border-state-warning/30'
                      : 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border border-primary-500/20'
                  )}
                >
                  {prov.label}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default PlanningErfCombobox;
