/**
 * ============================================================
 * FILE: src/components/SearchAutocomplete.tsx
 * PURPOSE:
 *   Compact Algolia-powered property search input with a dropdown
 *   suggestion list, full keyboard navigation, and recent-search
 *   history for fast parcel lookup from the app header.
 *
 * RESPONSIBILITIES:
 *   - Runs a 300ms-debounced Algolia search against
 *     `properties_index` (overridable via VITE_ALGOLIA_INDEX_NAME),
 *     returning up to 5 hits.
 *   - Renders recent searches when the input is empty and a hit list
 *     otherwise, supporting Arrow/Enter/Escape keyboard navigation and
 *     outside-click dismissal.
 *   - Persists/removes/clears recent search terms via `useRecentSearches`.
 *   - Invokes `onSelect(hit)` when the user picks a suggestion.
 *
 * ARCHITECTURE ROLE:
 *   Used in header/navbar chrome as the lightweight search entry point,
 *   complementary to `SearchBox` and the heavier `AlgoliaSearchPanel`.
 *
 * KEY ELEMENTS:
 *   - `SearchAutocomplete` — React.FC<SearchAutocompleteProps> (named
 *     export); prop `onSelect?: (hit: any) => void`.
 *
 * DEPENDENCIES:
 *   - react (useEffect, useRef, useState)
 *   - lucide-react (Search, Loader2, Clock, X, Trash2)
 *   - `searchClient` from '../lib/algolia'
 *   - `useRecentSearches` from '../hooks/useRecentSearches'
 *   - `cn` from '@/lib/utils'
 *   - Env: VITE_ALGOLIA_INDEX_NAME
 *
 * DATA FLOW:
 *   Input:
 *     User query; recent-search terms from the localStorage-backed hook;
 *     Algolia hitset from `searchClient.search`.
 *   Output:
 *     Dropdown suggestions; `onSelect(hit)` callback; recent searches
 *     written back through the hook.
 *
 * CHANGE NOTES:
 *   - Enter with a highlighted hit selects it; Enter with text only
 *     saves the query into the recent-search list.
 *   - Hit results are capped via `hitsPerPage: 5`.
 *
 * AI AGENT NOTES:
 *   - Hit objects are untyped `any`; keep property access defensive
 *     (name, address.street/suburb/city, id, objectID).
 *   - File mixes `@/` and relative imports; preserve existing style.
 * ============================================================
 */

import React, { useState, useEffect, useRef } from 'react';
import { Search, Loader2, Clock, X, Trash2 } from 'lucide-react';
import { searchClient } from '../lib/algolia';
import { useRecentSearches } from '../hooks/useRecentSearches';
import { cn } from '@/lib/utils';

const ALGOLIA_INDEX_NAME = import.meta.env.VITE_ALGOLIA_INDEX_NAME || 'properties_index';

export const SearchAutocomplete = ({ onSelect }: { onSelect?: (hit: any) => void }) => {
   const [query, setQuery] = useState('');
   const [results, setResults] = useState<any[]>([]);
   const [isLoading, setIsLoading] = useState(false);
   const [isOpen, setIsOpen] = useState(false);
   const containerRef = useRef<HTMLDivElement>(null);

   const { recentSearches, saveRecentSearch, removeRecentSearch, clearAllRecentSearches } = useRecentSearches(8);
   const [highlightedIndex, setHighlightedIndex] = useState(-1);

   useEffect(() => {
      setHighlightedIndex(-1);
   }, [results]);

   useEffect(() => {
      const handleKeyDown = (e: KeyboardEvent) => {
         if (!isOpen) return;
         if (e.key === 'ArrowDown') {
            setHighlightedIndex(prev => Math.min(prev + 1, results.length - 1));
         } else if (e.key === 'ArrowUp') {
            setHighlightedIndex(prev => Math.max(prev - 1, 0));
         } else if (e.key === 'Enter' && highlightedIndex >= 0 && results[highlightedIndex]) {
            handleSelect(results[highlightedIndex]);
         } else if (e.key === 'Enter' && query.trim()) {
            saveRecentSearch(query);
         }
      };
      
      const handleClickOutside = (event: MouseEvent) => {
         if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
            setIsOpen(false);
         }
      };
      document.addEventListener('mousedown', handleClickOutside);
      window.addEventListener('keydown', handleKeyDown);
      return () => {
         document.removeEventListener('mousedown', handleClickOutside);
         window.removeEventListener('keydown', handleKeyDown);
      };
   }, [isOpen, results, highlightedIndex, query]);

   useEffect(() => {
      const fetchResults = async () => {
         if (query.trim().length < 2) {
            setResults([]);
            return;
         }
         setIsLoading(true);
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
            const hits = (firstResult && 'hits' in firstResult) ? firstResult.hits : [];
            setResults(hits);
         } catch (e) {
            console.error(e);
            setResults([]);
         } finally {
            setIsLoading(false);
         }
      };
      const debounce = setTimeout(fetchResults, 300);
      return () => clearTimeout(debounce);
   }, [query]);

   const handleSelect = (hit: any) => {
      const val = hit.name || hit.address?.street || hit.id || query;
      saveRecentSearch(val);
      setQuery(val);
      setIsOpen(false);
      if (onSelect) {
         onSelect(hit);
      }
   };

   const handleRecentSelect = (term: string) => {
      setQuery(term);
      saveRecentSearch(term);
      setIsOpen(true);
   };

   const showRecent = isOpen && !query.trim() && recentSearches.length > 0;
   const showResults = isOpen && query.trim().length >= 2 && results.length > 0;

   return (
      <div className="relative w-full max-w-md" ref={containerRef}>
         <div className="relative">
            <label htmlFor="header-property-search" className="sr-only">Search indexed properties with Algolia</label>
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-surface-400" />
            <input
               id="header-property-search"
               type="text"
               value={query}
               onChange={(e) => {
                  setQuery(e.target.value);
                  setIsOpen(true);
               }}
               onFocus={() => setIsOpen(true)}
               aria-label="Search indexed properties with Algolia"
               placeholder="Search indexed properties with Algolia..."
               className="w-full pl-9 pr-8 py-2 bg-surface-50 dark:bg-surface-950 border border-surface-200 dark:border-surface-800 rounded-md text-sm text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-colors"
            />
            {isLoading ? (
               <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-surface-400 animate-spin" />
            ) : query ? (
               <button
                  type="button"
                  onClick={() => { setQuery(''); setIsOpen(true); }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-surface-400 hover:text-surface-600 p-0.5 rounded-full"
               >
                  <X className="w-3.5 h-3.5" />
               </button>
            ) : null}
         </div>

         {showRecent && (
            <div className="absolute top-full mt-1 w-full bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-md shadow-lg overflow-hidden z-50 animate-in fade-in duration-150">
               <div className="px-3 py-2 text-xs font-semibold text-surface-500 dark:text-surface-400 uppercase tracking-wider bg-surface-50 dark:bg-surface-950 border-b border-surface-100 dark:border-surface-800 flex items-center justify-between">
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
                  {recentSearches.map((term, idx) => (
                     <li
                        key={idx}
                        onClick={() => handleRecentSelect(term)}
                        className="px-3 py-2 cursor-pointer flex items-center justify-between text-sm text-surface-700 dark:text-surface-200 hover:bg-surface-50 dark:hover:bg-surface-800 transition-colors"
                     >
                        <div className="flex items-center gap-2 min-w-0 flex-1 pr-2">
                           <Clock className="w-3.5 h-3.5 text-surface-400 shrink-0" />
                           <span className="truncate">{term}</span>
                        </div>
                        <button
                           type="button"
                           onClick={(e) => { e.stopPropagation(); removeRecentSearch(term); }}
                           className="text-surface-400 hover:text-red-500 p-1 rounded hover:bg-surface-200 dark:hover:bg-surface-700 transition-colors"
                        >
                           <X className="w-3.5 h-3.5" />
                        </button>
                     </li>
                  ))}
               </ul>
            </div>
         )}

         {showResults && (
            <div className="absolute top-full mt-1 w-full bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-md shadow-lg overflow-hidden z-50 animate-in fade-in duration-150">
               {results.map((hit, index) => (
                  <div 
                     key={hit.objectID} 
                     onClick={() => handleSelect(hit)}
                     onMouseEnter={() => setHighlightedIndex(index)}
                     className={cn(
                        "p-3 cursor-pointer border-b last:border-0 border-surface-100 dark:border-surface-800 transition-all",
                        index === highlightedIndex 
                           ? "bg-primary-500/10 dark:bg-primary-500/20 ring-2 ring-primary-500 z-10 relative text-primary-900 dark:text-primary-200" 
                           : "hover:bg-surface-50 dark:hover:bg-surface-800 text-surface-900 dark:text-surface-100"
                     )}
                  >
                     <div className="font-semibold text-sm">{hit.name || hit.address?.street || hit.id}</div>
                     <div className="text-xs text-surface-500 dark:text-surface-400 line-clamp-1">
                        {hit.address?.city} {hit.address?.suburb}
                     </div>
                  </div>
               ))}
            </div>
         )}

         {isOpen && query.trim().length >= 2 && results.length === 0 && !isLoading && (
            <div className="absolute top-full mt-1 w-full bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 rounded-md shadow-lg p-4 text-center text-sm text-surface-500 dark:text-surface-400 z-50">
               No properties found.
            </div>
         )}
      </div>
   );
};
