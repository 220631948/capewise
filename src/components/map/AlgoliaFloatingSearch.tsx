import React, { useState, useEffect, useRef } from 'react';
import { searchClient } from '../../lib/algolia';
import { Search, MapPin, X, Loader2, ChevronRight, Hash, Compass } from 'lucide-react';

const ALGOLIA_INDEX_NAME = import.meta.env.VITE_ALGOLIA_INDEX_NAME || 'properties_index';

interface AlgoliaFloatingSearchProps {
  onSelectProperty: (property: {
    id: string;
    longitude: number;
    latitude: number;
    title: string;
    suburb?: string;
    zoning?: string;
    erfNo?: string;
    officialValue?: number;
    properties?: any;
  }) => void;
}

export const AlgoliaFloatingSearch: React.FC<AlgoliaFloatingSearchProps> = ({ onSelectProperty }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setResults([]);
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
              hitsPerPage: 6,
              facets: ['municipality', 'zoning_category'],
            }
          ]
        });
        const firstResult = searchResults[0];
        setResults((firstResult && 'hits' in firstResult) ? firstResult.hits : []);
      } catch (err) {
        console.error('Algolia Floating Search Error:', err);
      } finally {
        setIsSearching(false);
      }
    };

    const debounce = setTimeout(doSearch, 250);
    return () => clearTimeout(debounce);
  }, [query]);

  const handleItemSelect = (hit: any) => {
    const lng = hit.lng || hit._geoloc?.lng || (hit.location ? hit.location.lng : null);
    const lat = hit.lat || hit._geoloc?.lat || (hit.location ? hit.location.lat : null);

    if (lng === null || lat === null) {
      console.warn('Algolia hit has no coordinates associated', hit);
      return;
    }

    const title = hit.address?.street || hit.name || `Erf ${hit.erf_no || hit.objectID}`;
    const desc = hit.address?.suburb || 'Cape Town Suburb';

    // Construct common properties contract object
    onSelectProperty({
      id: hit.id || hit.objectID || `erf_${Date.now()}`,
      longitude: parseFloat(lng),
      latitude: parseFloat(lat),
      title,
      suburb: desc,
      zoning: hit.zoning_category || hit.properties?.ZONING,
      erfNo: hit.erf_no || hit.properties?.ERF_NO || '',
      officialValue: hit.valuationZar || hit.properties?.OFC_VAL || 0,
      properties: hit.properties || hit
    });

    setQuery('');
    setResults([]);
    setIsOpen(false);
  };

  return (
    <div
      ref={containerRef}
      id="algolia-floating-search-container"
      className="fixed top-20 right-4 z-30 flex flex-col items-end pointer-events-auto"
    >
      <div className="flex items-center gap-1.5 bg-white/95 dark:bg-zinc-950/95 border border-surface-250 dark:border-zinc-805 shadow-xl rounded-xl p-1.5 transition-all duration-300">
        {isOpen ? (
          <div className="flex items-center gap-2 w-64 md:w-80 px-2">
            <Search className="w-3.5 h-3.5 text-indigo-500 animate-pulse shrink-0" />
            <input
              type="text"
              placeholder="Query Address, Erf No, or Parcel ID..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="bg-transparent text-xs w-full text-surface-900 dark:text-white outline-none placeholder-surface-400 dark:placeholder-zinc-650"
              autoFocus
            />
            {query && (
              <button
                onClick={() => setQuery('')}
                className="text-surface-400 dark:text-zinc-500 hover:text-surface-900 dark:hover:text-[#ff3e3e]"
              >
                <X className="w-3 h-3" />
              </button>
            )}
            <button
              onClick={() => {
                setIsOpen(false);
                setQuery('');
                setResults([]);
              }}
              className="p-1 text-surface-440 font-mono text-[10px] uppercase hover:text-surface-900 dark:hover:text-white shrink-0 border border-surface-200 dark:border-zinc-800 rounded-md bg-surface-50 dark:bg-zinc-900"
            >
              Close
            </button>
          </div>
        ) : (
          <button
            id="expand-algolia-search-btn"
            onClick={() => setIsOpen(true)}
            className="flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-surface-700 dark:text-zinc-350 hover:text-indigo-600 dark:hover:text-[#42f59e] cursor-pointer"
          >
            <Compass className="w-4 h-4 text-indigo-505 dark:text-emerald-400 shrink-0" />
            <span>Algolia Property Register</span>
          </button>
        )}
      </div>

      {/* Results Dropdown */}
      {results.length > 0 && (
        <div className="mt-2 w-72 md:w-96 rounded-xl bg-white/95 dark:bg-zinc-950/95 border border-surface-250 dark:border-zinc-850 shadow-2xl overflow-hidden max-h-80 overflow-y-auto text-xs animate-slide-up">
          <div className="px-3 py-1.5 border-b border-surface-150 dark:border-zinc-900 bg-surface-50 dark:bg-zinc-900/40 text-[9px] font-mono text-surface-400 dark:text-zinc-500 uppercase tracking-wider flex justify-between">
            <span>Algolia Index matches</span>
            {isSearching && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
          </div>
          <ul className="divide-y divide-surface-150 dark:divide-zinc-900">
            {results.map((hit) => {
              const street = hit.address?.street || hit.name || 'Unknown Address';
              const suburb = hit.address?.suburb || hit.address?.city || 'Cape Town District';
              const erf = hit.erf_no || hit.properties?.ERF_NO || hit.id || 'N/A';
              const valNum = hit.valuationZar || hit.properties?.OFC_VAL || 0;
              const formattedVal = valNum > 0 ? `R${valNum.toLocaleString()}` : 'Value Registry Pending';

              return (
                <li
                  key={hit.objectID || hit.id}
                  onClick={() => handleItemSelect(hit)}
                  className="p-3 hover:bg-surface-50 dark:hover:bg-zinc-900/50 cursor-pointer flex items-start gap-2.5 transition-all text-xs text-surface-800 dark:text-zinc-300"
                >
                  <MapPin className="w-3.5 h-3.5 text-indigo-500 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0 space-y-0.5">
                    <p className="font-semibold text-surface-900 dark:text-white truncate">
                      {street}
                    </p>
                    <p className="text-[10px] text-surface-500 dark:text-zinc-500 truncate">
                      {suburb} • <span className="font-semibold">{formattedVal}</span>
                    </p>
                    <div className="flex items-center gap-1.5 pt-0.5">
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[8px] font-mono bg-indigo-50 dark:bg-zinc-900 text-indigo-700 dark:text-zinc-400 border border-indigo-100 dark:border-zinc-800">
                        <Hash className="w-2 h-2" />
                        Erf: {erf}
                      </span>
                      {hit.zoning_category && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[8px] font-mono bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-400 border border-emerald-100 dark:border-emerald-900">
                          {hit.zoning_category}
                        </span>
                      )}
                    </div>
                  </div>
                  <ChevronRight className="w-3 h-3 text-surface-300 shrink-0 self-center" />
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {query && results.length === 0 && !isSearching && (
        <div className="mt-2 w-72 rounded-xl bg-white/95 dark:bg-zinc-950/95 border border-surface-200 dark:border-zinc-850 shadow-2xl p-4 text-center text-surface-500 font-mono text-[10px]">
          No recorded matches for "{query}".
        </div>
      )}
    </div>
  );
};
