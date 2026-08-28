/**
 * ============================================================
 * FILE: src/components/algolia/AlgoliaSearchPanel.tsx
 * PURPOSE:
 *   Full property search panel over the Algolia index with facet filters
 *   (municipality, zoning category, risk-score cap) and a callback that
 *   flies the map to the selected hit's coordinates.
 *
 * RESPONSIBILITIES:
 *   - Runs debounced Algolia searches (5 hits) against the index named
 *     by VITE_ALGOLIA_INDEX_NAME, requesting `facets` and applying
 *     `facetFilters` / `numericFilters`.
 *   - Renders facet UI: municipality select, zoning category, and a risk
 *     score slider bound to `riskScoreMax`.
 *   - Persists recent searches via `useRecentSearches(8)` and invokes
 *     `onLocate(lng, lat, hit)` when a hit is selected.
 *
 * ARCHITECTURE ROLE:
 *   Consumed in side panels/search drawers for map navigation to parcels;
 *   the faceted counterpart to SearchAutocomplete/SearchBox.
 *
 * KEY ELEMENTS:
 *   - `AlgoliaSearchPanel` — React.FC<AlgoliaSearchPanelProps> (named
 *     export); prop `onLocate: (lng: number, lat: number, hit?: any)
 *     => void`.
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Search, MapPin, Filter, Clock, X, Trash2)
 *   - `searchClient` from '../../lib/algolia'
 *   - `useRecentSearches` from '@/hooks/useRecentSearches'
 *   - Input/Button from '@/components/ui/...'; env VITE_ALGOLIA_INDEX_NAME
 *
 * DATA FLOW:
 *   Input:
 *     Query; facet state (municipality, zoning, riskScoreMax); Algolia
 *     hits + facets response.
 *   Output:
 *     `onLocate(lng, lat, hit)` on select; recent searches persisted.
 *
 * CHANGE NOTES:
 *   - Facets requested: `municipality`, `zoning_category`; numeric
 *     filter `risk_score <= riskScoreMax`.
 *   - Coordinates are read from `hit.lng`/`hit.lat` or `hit._geoloc`.
 *
 * AI AGENT NOTES:
 *   - `onLocate` expects EPSG:4326 `[lng, lat]` per the spatial invariants;
 *     never swap the argument order.
 * ============================================================
 */

import React, { useState, useEffect, useRef } from 'react';
import { searchClient } from '../../lib/algolia';
import { Input } from '../ui/Input';
import { Search, MapPin, Filter, Clock, X, Trash2 } from 'lucide-react';
import { useRecentSearches } from '../../hooks/useRecentSearches';

const ALGOLIA_INDEX_NAME = import.meta.env.VITE_ALGOLIA_INDEX_NAME || 'properties_index';

interface AlgoliaSearchPanelProps {
  onLocate: (lng: number, lat: number, hit?: any) => void;
}

export const AlgoliaSearchPanel: React.FC<AlgoliaSearchPanelProps> = ({ onLocate }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [facets, setFacets] = useState<any>({});
  const [isSearching, setIsSearching] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const { recentSearches, saveRecentSearch, removeRecentSearch, clearAllRecentSearches } = useRecentSearches(8);

  // Facet state
  const [showFacets, setShowFacets] = useState(false);
  const [selectedMunicipality, setSelectedMunicipality] = useState('');
  const [riskScoreMax, setRiskScoreMax] = useState<number>(100);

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
    const doSearch = async () => {
      if (!query.trim()) {
        setResults([]);
        return;
      }
      setIsSearching(true);
      try {
        const { results: searchResults } = await searchClient.search({
          requests: [
            {
              indexName: ALGOLIA_INDEX_NAME,
              query,
              hitsPerPage: 5,
              facets: ['municipality', 'zoning_category'],
              facetFilters: selectedMunicipality ? [`municipality:${selectedMunicipality}`] : [],
              numericFilters: [`risk_score <= ${riskScoreMax}`]
            }
          ]
        });
        const firstResult = searchResults[0];
        setResults((firstResult && 'hits' in firstResult) ? firstResult.hits : []);
        setFacets((firstResult && 'facets' in firstResult) ? firstResult.facets : {});
      } catch (err) {
        console.error('Search error', err);
      } finally {
        setIsSearching(false);
      }
    };

    const debounce = setTimeout(doSearch, 300);
    return () => clearTimeout(debounce);
  }, [query, selectedMunicipality, riskScoreMax]);

  const handleSelectHit = (hit: any) => {
    const display = hit.address?.street || hit.name || query;
    saveRecentSearch(display);
    if (hit.lng && hit.lat) onLocate(hit.lng, hit.lat, hit);
    else if (hit._geoloc) onLocate(hit._geoloc.lng, hit._geoloc.lat, hit);
    setResults([]);
    setIsOpen(false);
    setQuery(display);
  };

  const handleRecentClick = (term: string) => {
    setQuery(term);
    saveRecentSearch(term);
    setIsOpen(true);
  };

  const showRecent = isOpen && !query.trim() && recentSearches.length > 0;

  return (
    <div className="bg-surface-50 dark:bg-surface-900 rounded-lg shadow-lg border border-surface-200 dark:border-surface-800 overflow-hidden text-sm w-full" ref={containerRef}>
      <div className="p-3 border-b border-surface-200 dark:border-surface-800 flex items-center gap-2">
        <Search className="w-4 h-4 text-surface-400" />
        <Input 
          className="border-0 shadow-none focus-visible:ring-0 p-0 h-auto bg-transparent dark:text-surface-100" 
          placeholder="Search by address or APN/Erf..."
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIsOpen(true);
          }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && query.trim()) {
              saveRecentSearch(query);
            }
          }}
        />
        <button 
          type="button"
          className="p-1 hover:bg-surface-100 dark:hover:bg-surface-800 rounded text-surface-500"
          onClick={() => setShowFacets(!showFacets)}
        >
          <Filter className="w-4 h-4" />
        </button>
      </div>

      {showFacets && (
        <div className="p-3 bg-surface-50 dark:bg-surface-950 border-b border-surface-200 dark:border-surface-800 grid grid-cols-2 gap-2">
           <div>
              <label className="text-xs font-medium text-surface-500 dark:text-surface-400">Municipality</label>
              <select 
                className="mt-1 block w-full rounded-md border-surface-300 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 shadow-sm focus:border-primary-500 focus:ring-primary-500 sm:text-sm text-surface-900 dark:text-surface-100"
                value={selectedMunicipality}
                onChange={e => setSelectedMunicipality(e.target.value)}
              >
                <option value="">All</option>
                <option value="Cape Town">Cape Town</option>
                <option value="Stellenbosch">Stellenbosch</option>
              </select>
           </div>
           <div>
              <label className="text-xs font-medium text-surface-500 dark:text-surface-400 flex justify-between">
                <span>Risk Score Max</span>
                <span>{riskScoreMax}</span>
              </label>
              <input 
                type="range" 
                aria-label="Risk Score Max"
                className="w-full mt-2" 
                min="0" 
                max="100" 
                value={riskScoreMax}
                onChange={(e) => setRiskScoreMax(parseInt(e.target.value, 10))}
              />
           </div>
        </div>
      )}

      {showRecent && (
        <div className="border-b border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-950">
          <div className="px-3 py-2 text-xs font-semibold text-surface-500 dark:text-surface-400 uppercase tracking-wider border-b border-surface-100 dark:border-surface-800 flex items-center justify-between">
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
          <ul className="divide-y divide-surface-100 dark:divide-surface-800 max-h-48 overflow-y-auto">
            {recentSearches.map((term, index) => (
              <li
                key={index}
                className="px-3 py-2 hover:bg-surface-100 dark:hover:bg-surface-800 cursor-pointer flex items-center justify-between text-xs text-surface-700 dark:text-surface-200 transition-colors"
                onClick={() => handleRecentClick(term)}
              >
                <div className="flex items-center gap-2 min-w-0 flex-1 pr-2">
                  <Clock className="w-3.5 h-3.5 text-surface-400 shrink-0" />
                  <span className="truncate">{term}</span>
                </div>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); removeRecentSearch(term); }}
                  className="text-surface-400 hover:text-red-500 p-0.5 rounded hover:bg-surface-200 dark:hover:bg-surface-700 transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {results.length > 0 ? (
        <ul className="max-h-64 overflow-y-auto divide-y divide-surface-100 dark:divide-surface-800">
          {results.map((hit: any) => (
            <li 
              key={hit.objectID || hit.id} 
              className="p-3 hover:bg-surface-50 dark:hover:bg-surface-800 cursor-pointer flex items-start gap-3 text-surface-900 dark:text-surface-100"
              onClick={() => handleSelectHit(hit)}
            >
              <MapPin className="w-4 h-4 text-primary-500 mt-0.5 min-w-4" />
              <div>
                <p className="font-medium text-surface-900 dark:text-surface-100">{hit.address?.street || hit.name || 'Unknown Address'}</p>
                <p className="text-xs text-surface-500 dark:text-surface-400">
                  {hit.address?.suburb || hit.address?.city || 'No City'} • {hit.propertyType || hit.zoning_category || 'No Zoning'}
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : query && !isSearching ? (
        <div className="p-4 text-center text-sm text-surface-500 dark:text-surface-400">
          No properties found matching your query.
        </div>
      ) : null}
      
      {isSearching && <div className="p-3 text-center text-xs text-surface-500 dark:text-surface-400">Searching...</div>}
    </div>
  );
};
