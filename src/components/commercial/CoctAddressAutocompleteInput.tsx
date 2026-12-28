/**
 * ============================================================
 * FILE: src/components/commercial/CoctAddressAutocompleteInput.tsx
 * PURPOSE:
 *   Shared accessible street-address autocomplete input backed by
 *   GET /api/commercial/lookup/address (live City of Cape Town ArcGIS cadastre).
 *   Lets guest users search by Cape Town street address to auto-fill erfNumber
 *   and suburb without requiring authentication or third-party geocoders.
 *
 * RESPONSIBILITIES:
 *   - Debounce queries (default 300ms) and ignore inputs shorter than 3 characters
 *   - Abort in-flight requests via AbortController on new keystrokes or unmount
 *   - Provide WAI-ARIA combobox keyboard navigation (ArrowDown, ArrowUp, Enter, Escape)
 *   - Surface clear inline empty and 503/error states while preserving manual Erf entry
 *   - Use semantic design tokens from src/index.css only
 *
 * ARCHITECTURE ROLE:
 *   Shared guest lookup component consumed by CommercialSnapshotCheckoutModal
 *   and RatesCalculatorPanel.
 *
 * KEY ELEMENTS:
 *   - CoctAddressAutocompleteInput (exported React component)
 *   - CoctAddressSuggestion (exported suggestion interface)
 *   - CoctAddressAutocompleteInputProps
 *
 * DEPENDENCIES:
 *   - React (useState, useEffect, useRef, useId, useCallback)
 *   - lucide-react (MapPin, RefreshCw, Search, X, AlertCircle)
 *   - @/utils/apiConfig (resolveApiUrl)
 *
 * DATA FLOW:
 *   Input: user street-address query, optional suburbHint
 *   Output: onSelectMatch(CoctAddressSuggestion) callback
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created shared CoCT street-address autocomplete component for
 *     guest checkout and /rates lookup flows.
 * ============================================================
 */

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, MapPin, RefreshCw, Search, X } from 'lucide-react';
import { resolveApiUrl } from '@/utils/apiConfig';

export interface CoctAddressSuggestion {
  sg26Code: string;
  erfNumber: string;
  suburb: string;
  address: string;
  zoning?: string;
  extentM2?: number | null;
  coordinates?: [number, number] | null;
  source?: string;
}

export interface CoctAddressAutocompleteInputProps {
  id?: string;
  label?: string;
  placeholder?: string;
  helperText?: string;
  suburbHint?: string;
  variant?: 'default' | 'editorial';
  debounceMs?: number;
  onSelectMatch: (match: CoctAddressSuggestion) => void;
}

const MIN_QUERY_LENGTH = 3;

export const CoctAddressAutocompleteInput: React.FC<CoctAddressAutocompleteInputProps> = ({
  id = 'coct-address-autocomplete',
  label = 'Search by Cape Town street address',
  placeholder = 'e.g. 12 Kloof Nek Road, Gardens',
  helperText = 'Type at least 3 characters to find a property and auto-fill the Erf number.',
  suburbHint,
  variant = 'default',
  debounceMs = 300,
  onSelectMatch,
}) => {
  const generatedId = useId();
  const listboxId = `${id || generatedId}-listbox`;
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CoctAddressSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);

  const lastSelectedTextRef = useRef<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const isEditorial = variant === 'editorial';

  const handleSelect = useCallback(
    (match: CoctAddressSuggestion) => {
      const displayLabel = match.address || `Erf ${match.erfNumber}, ${match.suburb}`;
      lastSelectedTextRef.current = displayLabel;
      setQuery(displayLabel);
      setResults([]);
      setIsOpen(false);
      setHasSearched(false);
      setErrorMessage(null);
      setActiveIndex(-1);
      onSelectMatch(match);
    },
    [onSelectMatch]
  );

  const handleClear = useCallback(() => {
    abortControllerRef.current?.abort();
    lastSelectedTextRef.current = null;
    setQuery('');
    setResults([]);
    setIsLoading(false);
    setIsOpen(false);
    setHasSearched(false);
    setErrorMessage(null);
    setActiveIndex(-1);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();

    if (lastSelectedTextRef.current !== null && trimmed === lastSelectedTextRef.current.trim()) {
      return;
    }

    if (trimmed.length < MIN_QUERY_LENGTH) {
      abortControllerRef.current?.abort();
      setResults([]);
      setIsLoading(false);
      setIsOpen(false);
      setHasSearched(false);
      setErrorMessage(null);
      setActiveIndex(-1);
      return;
    }

    if (typeof fetch !== 'function') {
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current?.abort();
    abortControllerRef.current = controller;

    const timer = setTimeout(() => {
      void (async () => {
        setIsLoading(true);
        setErrorMessage(null);

        try {
          const params = new URLSearchParams({ q: trimmed });
          const cleanedSuburb = (suburbHint || '').trim();
          if (cleanedSuburb && !trimmed.includes(',')) {
            params.set('suburb', cleanedSuburb);
          }

          const url = resolveApiUrl(`/api/commercial/lookup/address?${params.toString()}`);
          const response = await fetch(url, { signal: controller.signal });

          if (controller.signal.aborted) return;

          if (!response.ok) {
            setResults([]);
            setIsOpen(false);
            setHasSearched(true);
            setActiveIndex(-1);
            setErrorMessage(
              response.status === 503
                ? 'City of Cape Town address search is temporarily unavailable. Enter an Erf number manually below.'
                : 'Unable to search Cape Town addresses right now. Enter an Erf number manually below.'
            );
            return;
          }

          const payload = (await response.json()) as { results?: CoctAddressSuggestion[] };
          if (controller.signal.aborted) return;

          const items = Array.isArray(payload?.results) ? payload.results : [];
          setResults(items);
          setHasSearched(true);
          setIsOpen(items.length > 0);
          setActiveIndex(items.length > 0 ? 0 : -1);
        } catch (err: unknown) {
          if (controller.signal.aborted) return;
          const isAbort =
            err instanceof Error && (err.name === 'AbortError' || err.message === 'Aborted');
          if (isAbort) return;

          setResults([]);
          setIsOpen(false);
          setHasSearched(true);
          setActiveIndex(-1);
          setErrorMessage(
            'City of Cape Town address search is temporarily unavailable. Enter an Erf number manually below.'
          );
        } finally {
          if (!controller.signal.aborted) {
            setIsLoading(false);
          }
        }
      })();
    }, debounceMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, suburbHint, debounceMs]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen || results.length === 0) {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % results.length);
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
      return;
    }

    if (e.key === 'Enter' && activeIndex >= 0 && activeIndex < results.length) {
      e.preventDefault();
      handleSelect(results[activeIndex]);
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
      setActiveIndex(-1);
    }
  };

  const labelClass = isEditorial
    ? 'block text-xs font-semibold uppercase tracking-wider text-surface-300'
    : 'block text-xs font-medium text-fg-secondary';

  const inputClass = isEditorial
    ? 'w-full min-h-[44px] rounded-lg border border-border-control bg-surface-800 pl-9 pr-11 py-2 text-sm text-surface-50 placeholder:text-fg-placeholder placeholder:opacity-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]'
    : 'w-full min-h-[44px] rounded-lg border border-border-control bg-surface-100 pl-9 pr-11 py-2 text-sm text-surface-900 placeholder:text-fg-placeholder placeholder:opacity-100 transition-colors focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none';

  const listShellClass = isEditorial
    ? 'absolute z-20 mt-1 w-full max-h-64 overflow-y-auto rounded-lg border border-border-control bg-surface-900 shadow-lg divide-y divide-surface-800'
    : 'absolute z-20 mt-1 w-full max-h-64 overflow-y-auto rounded-lg border border-border-control bg-surface-50 shadow-lg divide-y divide-surface-200';

  const helperClass = isEditorial ? 'text-xs text-surface-300' : 'text-xs text-fg-secondary';

  const showNoMatches =
    !isLoading &&
    !errorMessage &&
    hasSearched &&
    results.length === 0 &&
    query.trim().length >= MIN_QUERY_LENGTH;

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>

      <div className="relative">
        <span
          className={`pointer-events-none absolute inset-y-0 left-3 flex items-center ${
            isEditorial ? 'text-surface-400' : 'text-fg-secondary'
          }`}
          aria-hidden="true"
        >
          {isLoading ? (
            <RefreshCw className="h-4 w-4 animate-spin" />
          ) : (
            <Search className="h-4 w-4" />
          )}
        </span>

        <input
          id={id}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-activedescendant={
            isOpen && activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined
          }
          value={query}
          onChange={(e) => {
            lastSelectedTextRef.current = null;
            setQuery(e.target.value);
          }}
          onFocus={() => {
            if (results.length > 0) {
              setIsOpen(true);
            }
          }}
          onBlur={() => {
            setIsOpen(false);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className={inputClass}
        />

        {query.length > 0 && (
          <button
            type="button"
            onClick={handleClear}
            aria-label="Clear address search"
            className={`absolute inset-y-0 right-0 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-r-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
              isEditorial
                ? 'text-surface-300 hover:text-surface-50'
                : 'text-fg-secondary hover:text-surface-900'
            }`}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}

        {isOpen && results.length > 0 && (
          <ul
            id={listboxId}
            role="listbox"
            aria-label="Matching City of Cape Town street addresses"
            className={listShellClass}
          >
            {results.map((match, idx) => {
              const isSelected = idx === activeIndex;
              const optionClass = isEditorial
                ? isSelected
                  ? 'bg-primary-500/20 text-surface-50'
                  : 'text-surface-100 hover:bg-surface-800'
                : isSelected
                  ? 'bg-primary-500/15 text-surface-900'
                  : 'text-surface-900 hover:bg-surface-100';

              return (
                <li
                  key={`${match.erfNumber}-${match.suburb}-${match.sg26Code || idx}`}
                  id={`${listboxId}-option-${idx}`}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelect(match);
                  }}
                  className={`flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-3 py-2 text-xs transition-colors ${optionClass}`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <MapPin
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isEditorial ? 'text-primary-400' : 'text-primary-600'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="truncate font-medium">{match.address}</span>
                  </span>
                  <span
                    className={`shrink-0 font-mono text-[11px] ${
                      isEditorial ? 'text-surface-300' : 'text-fg-secondary'
                    }`}
                  >
                    Erf {match.erfNumber}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {helperText && !errorMessage && !showNoMatches && (
        <p className={helperClass}>{helperText}</p>
      )}

      {showNoMatches && (
        <p role="status" className={helperClass}>
          No matching Cape Town street addresses found. You can enter an Erf number manually below.
        </p>
      )}

      {errorMessage && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-state-error/30 bg-state-error/10 px-3 py-2 text-xs text-state-error"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{errorMessage}</span>
        </p>
      )}
    </div>
  );
};
