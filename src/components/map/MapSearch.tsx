/**
 * ============================================================
 * FILE: src/components/map/MapSearch.tsx
 * PURPOSE:
 *   Search component that resolves ERF (property) queries and recent searches to
 *   recenter the map on a property. Combines ERF search with a debounced
 *   query flow.
 *
 * RESPONSIBILITIES:
 *   - Search ERF/property identifiers
 *   - Track recent searches (capped list)
 *   - Recenter the map on the selected result
 *
 * ARCHITECTURE ROLE:
 *   Property-search entry point feeding the map viewport and selection state.
 *
 * KEY ELEMENTS:
 *   - MapSearch component
 *   - useErfSearch hook
 *   - useRecentSearches hook (recent search history)
 *   - use-debounce (input debouncing)
 *
 * DEPENDENCIES:
 *   - React
 *   - useErfSearch, useRecentSearches hooks
 *   - use-debounce
 *
 * DATA FLOW:
 *   Input:
 *     ERF query text.
 *   Output:
 *     Selected property result → map recenter.
 *
 * CHANGE NOTES:
 *   - Recent searches persist per user; capped to a fixed history size.
 *   - Queries debounced to avoid excess calls.
 *
 * AI AGENT NOTES:
 *   - Keep the result shape consistent with property search models.
 * ============================================================
 */
import React, { useState, useEffect, useRef, KeyboardEvent } from 'react';
import { Search, Loader2, MapPin, Clock, X, Trash2 } from 'lucide-react';
import { Input } from '@/components/ui/Input';
import { useErfSearch, ErfRecord } from '@/hooks/useErfSearch';
import { useRecentSearches } from '@/hooks/useRecentSearches';
import { cn } from '@/lib/utils';
import { useDebounce } from 'use-debounce';

interface MapSearchProps {
  onResultSelect: (erf: ErfRecord) => void;
}

export const MapSearch: React.FC<MapSearchProps> = ({ onResultSelect }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch] = useDebounce(searchTerm, 300);
  const [isOpen, setIsOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);

  const { recentSearches, saveRecentSearch, removeRecentSearch, clearAllRecentSearches } = useRecentSearches(8);
  const { results, isSearching, searchSuggestions, clearResults } = useErfSearch();
  const dropdownRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (debouncedSearch.trim().length >= 2) {
      searchSuggestions(debouncedSearch);
    } else {
      clearResults();
      setSelectedIndex(-1);
    }
  }, [debouncedSearch, searchSuggestions, clearResults]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelect = (result: ErfRecord) => {
    onResultSelect(result);
    const displayTerm = result.address || (result.erfNumber ? (result.erfNumber.toLowerCase().startsWith('erf') ? result.erfNumber : `Erf ${result.erfNumber}${result.allotmentArea ? `, ${result.allotmentArea}` : ''}`) : '');
    setSearchTerm(displayTerm);
    saveRecentSearch(displayTerm);
    setIsOpen(false);
    inputRef.current?.blur();
  };

  const handleRecentSelect = (term: string) => {
    setSearchTerm(term);
    setIsOpen(true);
    inputRef.current?.focus();
  };

  const derivedResults = results.slice(0, 8);
  const showRecent = isOpen && debouncedSearch.length < 2 && recentSearches.length > 0;
  const showResults = isOpen && debouncedSearch.length >= 2;

  const uniqueSuburbs = Array.from(new Set(results.map(r => r.allotmentArea).filter(Boolean)));
  const uniqueStreets = Array.from(new Set(results.map(r => {
    if (!r.address) return null;
    const parts = r.address.split(',')[0].trim().split(' ');
    if (parts.length > 1 && !isNaN(Number(parts[0]))) {
      return parts.slice(1).join(' ');
    }
    const street = r.address.split(',')[0].trim();
    // Use regex to remove numbers at start if still present
    return street.replace(/^\d+\s*/, '');
  }).filter(Boolean)));
  const uniquePropertyTypes = Array.from(new Set(results.map(r => r.zoning).filter(Boolean)));

  const suggestions: { type: string; text: string }[] = [
    ...uniqueSuburbs.map(s => ({ type: 'suburb', text: String(s) })),
    ...uniqueStreets.map(s => ({ type: 'street', text: String(s) })),
    ...uniquePropertyTypes.map(s => ({ type: 'type', text: String(s) })),
  ].slice(0, 5); // Max 5 category suggestions

  const listMode = showRecent ? 'recent' : (showResults ? 'results' : 'none');
  const maxIndex = listMode === 'recent' 
    ? recentSearches.length - 1 
    : suggestions.length + derivedResults.length - 1;

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setIsOpen(false);
      inputRef.current?.blur();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex(prev => (prev < maxIndex ? prev + 1 : prev));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex(prev => (prev > 0 ? prev - 1 : prev));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (listMode === 'recent' && selectedIndex >= 0) {
        handleRecentSelect(recentSearches[selectedIndex]);
      } else if (listMode === 'results' && selectedIndex >= 0) {
        if (selectedIndex < suggestions.length) {
          handleRecentSelect(suggestions[selectedIndex].text ?? '');
        } else {
          handleSelect(derivedResults[selectedIndex - suggestions.length]);
        }
      } else if (derivedResults.length > 0) {
        handleSelect(derivedResults[0]);
      }
    }
  };

  return (
    <div className="relative w-full pointer-events-auto" ref={dropdownRef}>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-surface-400" />
        <Input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls="search-dropdown"
          aria-activedescendant={selectedIndex >= 0 ? `item-${selectedIndex}` : undefined}
          placeholder="Search property types, street names, suburbs..."
          value={searchTerm}
          onChange={(e) => {
            setSearchTerm(e.target.value);
            setIsOpen(true);
            setSelectedIndex(-1);
          }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
          className="w-full pl-9 pr-10 bg-surface-50 shadow-sm border border-surface-200 focus-visible:ring-1 focus-visible:ring-primary-500 focus-visible:border-primary-500 rounded-md h-10"
        />
        {isSearching && (
          <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-surface-400" />
        )}
        {searchTerm && (
           <button 
             onClick={() => { setSearchTerm(''); inputRef.current?.focus(); }}
             className="absolute right-3 top-1/2 -translate-y-1/2 text-surface-400 hover:text-surface-600 rounded-full hover:bg-surface-100 p-0.5 transition-colors"
             aria-label="Clear search"
           >
             <X className="h-4 w-4" />
           </button>
        )}
      </div>

      {showRecent && (
        <div id="search-dropdown" role="listbox" className="absolute top-11 left-0 right-0 bg-surface-50 dark:bg-surface-900 shadow-xl border border-surface-200 dark:border-surface-800 z-50 rounded-md overflow-hidden">
           <div className="px-3 py-2 text-xs font-semibold text-surface-500 dark:text-surface-400 uppercase tracking-wider bg-surface-50 dark:bg-surface-950 border-b border-surface-100 dark:border-surface-800 flex items-center justify-between">
             <span className="flex items-center gap-1.5">
               <Clock className="w-3.5 h-3.5 text-primary-500" />
               Recent Searches
             </span>
             {recentSearches.length > 0 && (
               <button
                 type="button"
                 onClick={(e) => { e.stopPropagation(); clearAllRecentSearches(); }}
                 className="text-[11px] text-surface-400 hover:text-red-500 transition-colors flex items-center gap-1 font-normal cursor-pointer"
               >
                 <Trash2 className="w-3 h-3" />
                 Clear All
               </button>
             )}
           </div>
           <ul className="divide-y divide-surface-100 dark:divide-surface-800 py-1 max-h-60 overflow-y-auto">
             {recentSearches.map((term, idx) => (
               <li 
                 key={idx} 
                 id={`item-${idx}`}
                 role="option"
                 aria-selected={selectedIndex === idx}
                 className={cn("px-3 py-2.5 flex items-center justify-between cursor-pointer transition-colors", selectedIndex === idx ? "bg-primary-50 dark:bg-primary-950/40 text-primary-900 dark:text-primary-100" : "hover:bg-surface-50 dark:hover:bg-surface-800 text-surface-700 dark:text-surface-200")}
                 onClick={() => handleRecentSelect(term)}
                 onMouseEnter={() => setSelectedIndex(idx)}
               >
                 <div className="flex items-center gap-2 text-sm font-medium min-w-0 flex-1 pr-2">
                   <Clock className="w-4 h-4 text-surface-400 shrink-0" />
                   <span className="truncate">{term}</span>
                 </div>
                 <button 
                   type="button"
                   onClick={(e) => { e.stopPropagation(); removeRecentSearch(term); }} 
                   className="text-surface-400 hover:text-red-500 p-1 rounded-md hover:bg-surface-100 dark:hover:bg-surface-700 transition-colors shrink-0"
                   title="Remove item"
                 >
                   <X className="w-3.5 h-3.5" />
                 </button>
               </li>
             ))}
           </ul>
        </div>
      )}

      {showResults && (
        <div id="search-dropdown" role="listbox" className="absolute top-11 left-0 right-0 bg-surface-50 shadow-lg border border-surface-200 z-50 max-h-[28rem] overflow-y-auto">
          {isSearching && results.length === 0 ? (
            <div className="p-4 flex flex-col gap-3">
              {[1,2,3].map(i => (
                 <div key={i} className="flex items-center gap-3 animate-pulse">
                    <div className="w-8 h-8 rounded-full bg-surface-200" />
                    <div className="flex-1 space-y-2">
                       <div className="h-3 w-1/2 bg-surface-200 rounded" />
                       <div className="h-2 w-1/3 bg-surface-200 rounded" />
                    </div>
                 </div>
              ))}
            </div>
          ) : derivedResults.length > 0 || suggestions.length > 0 ? (
            <div className="py-1">
              {suggestions.length > 0 && (
                <div className="px-3 py-2 text-xs font-semibold text-surface-500 uppercase tracking-widest bg-surface-50 border-b border-surface-100">
                  Suggestions
                </div>
              )}
              <ul className="divide-y divide-surface-100">
                {suggestions.map((suggestion, idx) => (
                  <li 
                    key={`sug-${idx}`} 
                    id={`item-${idx}`}
                    role="option"
                    aria-selected={selectedIndex === idx}
                    className={cn("px-4 py-2 cursor-pointer flex items-center gap-3 transition-colors", selectedIndex === idx ? "bg-primary-50" : "hover:bg-surface-50")}
                    onClick={() => handleRecentSelect(suggestion.text!)}
                    onMouseEnter={() => setSelectedIndex(idx)}
                  >
                    <Search className="w-4 h-4 text-surface-400 shrink-0" />
                    <span className="text-sm text-surface-900 font-medium">{suggestion.text}</span>
                    <span className="text-xs text-surface-400 ml-auto capitalize">{suggestion.type}</span>
                  </li>
                ))}
              </ul>
              
              {derivedResults.length > 0 && (
                <div className="px-3 py-2 text-xs font-semibold text-surface-500 uppercase tracking-widest bg-surface-50 border-y border-surface-100">
                  Properties
                </div>
              )}
              <ul className="divide-y divide-surface-100">
                {derivedResults.map((result, idx) => {
                  const globalIdx = suggestions.length + idx;
                  return (
                  <li 
                    key={result.id} 
                    id={`item-${globalIdx}`}
                    role="option"
                    aria-selected={selectedIndex === globalIdx}
                    className={cn("p-3 flex items-start gap-3 cursor-pointer transition-colors border-l-2", selectedIndex === globalIdx ? "bg-primary-50 border-primary-500" : "hover:bg-surface-50 border-transparent")}
                    onClick={() => handleSelect(result)}
                    onMouseEnter={() => setSelectedIndex(globalIdx)}
                  >
                    <div className="flex items-start gap-3">
                      <div className="bg-primary-50 p-1.5 rounded mt-0.5 shrink-0">
                        <MapPin className="h-4 w-4 text-primary-600" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-surface-900">{result.address || result.erfNumber}</p>
                        <p className="text-xs text-surface-500 mt-0.5 line-clamp-1">
                          {result.allotmentArea && `Location: ${result.allotmentArea}`}
                          {result.zoning && ` • Zoning: ${result.zoning}`}
                        </p>
                      </div>
                    </div>
                  </li>
                )})}
              </ul>
            </div>
          ) : (
            <div className="p-6 text-sm text-center text-surface-500 flex flex-col items-center gap-2">
              <Search className="w-6 h-6 text-surface-300" />
              No properties matched your search.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
