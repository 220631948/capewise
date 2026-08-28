/**
 * ============================================================
 * FILE: src/components/SearchBox.tsx
 * PURPOSE:
 *   Large, standalone Algolia property search box (default export)
 *   that presents recent searches and live suggestions with map-pin
 *   results, sized for prominent placement in map toolbars.
 *
 * RESPONSIBILITIES:
 *   - Performs debounced Algolia searches (5 hits) against the index
 *     named by VITE_ALGOLIA_INDEX_NAME (default `properties_index`).
 *   - Renders recent searches when idle and a hit list when typing,
 *     each hit labelled with a MapPin icon and primary-500 accents.
 *   - Surfaces a visible error state if the search request fails.
 *   - Persists recent searches via `useRecentSearches(8)` and bubbles
 *     the selected hit through `onSelect`.
 *
 * ARCHITECTURE ROLE:
 *   Default-export search component mounted in map/workspace headers;
 *   sibling of `SearchAutocomplete` (compact) and `AlgoliaSearchPanel`
 *   (faceted full panel).
 *
 * KEY ELEMENTS:
 *   - `SearchBox` — React.FC<SearchBoxProps> (default export);
 *     prop `onSelect?: (hit: any) => void`.
 *
 * DEPENDENCIES:
 *   - react (useEffect, useRef, useState)
 *   - lucide-react (Search, MapPin, Clock, X, Trash2, Loader2)
 *   - `searchClient` from '../lib/algolia'
 *   - `useRecentSearches` from '../hooks/useRecentSearches'
 *   - Env: VITE_ALGOLIA_INDEX_NAME
 *
 * DATA FLOW:
 *   Input:
 *     User query; recent-search history; Algolia hitset.
 *   Output:
 *     Suggestion dropdown; `onSelect(hit)`; recent searches persisted.
 *
 * CHANGE NOTES:
 *   - Uses `hitsPerPage: 5`; visually constrained with `max-w-lg`.
 *   - Styling relies on design-system `primary-500` tokens (see AGENTS.md
 *     section 9) rather than raw indigo/blue classes.
 *   - Added id + aria-label to banner search input for WCAG accessible-name compliance.
 *
 * AI AGENT NOTES:
 *   - Do not swap styling to raw hex or indigo tokens; keep primary-*.
 *   - Keep `onSelect` signature aligned with the other search surfaces.
 * ============================================================
 */

import React, { useState, useEffect, useRef } from 'react';
import { searchClient } from "../lib/algolia";
import { Search, MapPin, Loader2, Clock, X, Trash2 } from 'lucide-react';
import { useRecentSearches } from '../hooks/useRecentSearches';

const ALGOLIA_INDEX_NAME = import.meta.env.VITE_ALGOLIA_INDEX_NAME || 'properties_index';

export default function SearchBox({ onSelect }: { onSelect?: (hit: any) => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const { recentSearches, saveRecentSearch, removeRecentSearch, clearAllRecentSearches } = useRecentSearches(8);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    const search = async () => {
      if (!query.trim()) {
        setResults([]);
        return;
      }

      setIsSearching(true);
      setError(null);
      try {
        const { results: searchResults } = await searchClient.search({
          requests: [
            {
              indexName: ALGOLIA_INDEX_NAME,
              query,
              hitsPerPage: 5,
            }
          ]
        });
        const firstResult = searchResults[0];
        setResults((firstResult && 'hits' in firstResult) ? firstResult.hits : []);
      } catch (err) {
        console.error('Search error:', err);
        setError('Search failed. Please try again.');
        setResults([]);
      } finally {
        setIsSearching(false);
      }
    };

    const timeoutId = setTimeout(search, 300);
    return () => clearTimeout(timeoutId);
  }, [query]);

  const handleSelect = (hit: any) => {
    const display = hit.name || hit.address?.street || hit.erfNumber ? `Erf ${hit.erfNumber}` : query;
    saveRecentSearch(display || query);
    setQuery(display || query);
    setIsOpen(false);
    setResults([]);
    if (onSelect) onSelect(hit);
  };

  const handleRecentClick = (term: string) => {
    setQuery(term);
    saveRecentSearch(term);
    setIsOpen(true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && query.trim()) {
      saveRecentSearch(query);
      setIsOpen(true);
    }
  };

  const showRecent = isOpen && !query.trim() && recentSearches.length > 0;
  const showResults = isOpen && query.trim();

  return (
    <div className="relative w-full max-w-lg mx-auto" ref={containerRef}>
      <div className="relative flex items-center bg-surface-50 dark:bg-surface-950 rounded-xl shadow-lg border border-surface-200 dark:border-surface-800 focus-within:ring-2 focus-within:ring-primary-500/20 focus-within:border-primary-500 transition-all overflow-hidden">
        <label htmlFor="banner-property-search" className="sr-only">Search properties or Erf numbers</label>
        <Search className="absolute left-3 w-4 h-4 text-surface-400" />
        <input
          id="banner-property-search"
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder="Search properties or Erf numbers..."
          aria-label="Search properties or Erf numbers..."
          className="w-full bg-transparent border-0 py-3 pl-10 pr-10 outline-none text-sm text-surface-900 dark:text-surface-100 placeholder:text-surface-400"
        />
        {isSearching ? (
          <Loader2 className="absolute right-3 w-4 h-4 text-surface-400 animate-spin" />
        ) : query ? (
          <button
            type="button"
            onClick={() => { setQuery(''); setIsOpen(true); }}
            className="absolute right-3 text-surface-400 hover:text-surface-600 p-0.5 rounded-full hover:bg-surface-100 dark:hover:bg-surface-800 cursor-pointer"
            aria-label="Clear search input"
            title="Clear search input"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : null}
      </div>

      {showRecent && (
        <div className="absolute top-full left-0 right-0 mt-2 bg-surface-50 dark:bg-surface-900 rounded-xl shadow-xl border border-surface-200 dark:border-surface-800 overflow-hidden z-50 animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="px-3.5 py-2 text-xs font-semibold text-surface-500 dark:text-surface-400 uppercase tracking-wider bg-surface-50 dark:bg-surface-950 border-b border-surface-100 dark:border-surface-800 flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-primary-500" />
              Recent Searches
            </span>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); clearAllRecentSearches(); }}
              className="text-[11px] text-surface-400 hover:text-red-500 transition-colors flex items-center gap-1 font-normal cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              Clear All
            </button>
          </div>
          <ul className="divide-y divide-surface-100 dark:divide-surface-800 max-h-60 overflow-y-auto">
            {recentSearches.map((term, index) => (
              <li
                key={index}
                className="px-3.5 py-2.5 hover:bg-surface-50 dark:hover:bg-surface-800 cursor-pointer flex items-center justify-between transition-colors text-sm text-surface-800 dark:text-surface-200"
                onClick={() => handleRecentClick(term)}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1 pr-2">
                  <Clock className="w-4 h-4 text-surface-400 shrink-0" />
                  <span className="truncate">{term}</span>
                </div>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); removeRecentSearch(term); }}
                  className="text-surface-400 hover:text-red-500 p-1 rounded-md hover:bg-surface-200 dark:hover:bg-surface-700 transition-colors shrink-0 cursor-pointer"
                  title="Remove"
                  aria-label={`Remove ${term} from recent searches`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {showResults && (
        <div className="absolute top-full left-0 right-0 mt-2 bg-surface-50 dark:bg-surface-900 rounded-xl shadow-xl border border-surface-200 dark:border-surface-800 overflow-hidden z-50 animate-in fade-in slide-in-from-top-2 duration-200">
          {results.length > 0 ? (
            <ul className="divide-y divide-surface-100 dark:divide-surface-800 max-h-80 overflow-y-auto">
              {results.map((hit: any) => (
                <li 
                  key={hit.objectID}
                  className="p-3 hover:bg-surface-50 dark:hover:bg-surface-800 cursor-pointer flex items-start gap-3 transition-colors"
                  onClick={() => handleSelect(hit)}
                >
                  <MapPin className="w-4 h-4 text-primary-500 mt-1 shrink-0" />
                  <div>
                    <h4 className="font-medium text-surface-900 dark:text-surface-100">{hit.name || hit.address?.street || 'Unknown Property'}</h4>
                    <p className="text-xs text-surface-500 dark:text-surface-400">
                      {hit.suburb || hit.address?.suburb || hit.city || hit.address?.city} • {hit.propertyType}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          ) : !isSearching && !error ? (
            <div className="p-4 text-center text-sm text-surface-500 dark:text-surface-400">
              No properties found matching your query.
            </div>
          ) : error ? (
            <div className="p-4 text-center text-sm text-red-500">
              {error}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
