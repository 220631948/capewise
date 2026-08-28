/**
 * ============================================================
 * FILE: src/components/map/SearchBar.tsx
 * PURPOSE:
 *   The map's unified search command bar. It merges many data sources -
 *   erf (parcel) records, user drawings, annotations, Google Places
 *   autocomplete/details, OpenCage geocoding, and an "Ask AI"
 *   natural-language filter path - into a single keyboard-navigable
 *   dropdown and emits a discriminated union of the winning result to
 *   the parent map.
 *
 * RESPONSIBILITIES:
 *   - Debounce (300ms) the query and fan out to every source hook
 *   - Render recent searches (persisted via useRecentSearches under key
 *     'recentPropertySearches') when the query is short
 *   - Provide full keyboard navigation (Arrow/Enter/Escape) over the list
 *   - Voice search via the Web Speech API (en-ZA locale)
 *   - Resolve Google autocomplete suggestions to full place details
 *     through the /api/maps/places/:placeId proxy
 *   - Normalize OpenCage hits into google_place-shaped results for the
 *     parent mapper
 *   - Offer an "Ask AI" row that parses the query into SpatialQueryFilters
 *
 * ARCHITECTURE ROLE:
 *   Embedded in the map UI (MapContainer/CoreMapViewer family). The
 *   onSelect callback drives map fly-to / filter actions; getMapCenter
 *   feeds the current camera into erf suggestion ranking. Result shapes
 *   are declared locally as the SearchResult union.
 *
 * KEY ELEMENTS:
 *   - SearchBar (exported React.FC<SearchBarProps>)
 *   - SearchResult union (erf | drawing | annotation | google_place |
 *     google_suggestion | opencage | ai_filter)
 *   - SpeechRecognition Web Speech wrapper (module-level)
 *
 * DEPENDENCIES:
 *   - hooks: useErfSearch, useDrawings, useAnnotations, useGooglePlaces,
 *     useGeminiQuery, useRecentSearches
 *   - services: geocodingService (geocodeAddress, GeocodeResult),
 *     geminiService (SpatialQueryFilters type)
 *   - lib: utils (cn); components/ui/useToast
 *   - use-debounce; lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     searchTerm + getMapCenter(); >=2 chars triggers erf suggestions,
 *     OpenCage geocode and local drawing/annotation filters; >=3 chars
 *     additionally triggers Google Places autocomplete.
 *   Output:
 *     onSelect(result) with the chosen SearchResult; recent searches
 *     written to localStorage; voice transcripts set searchTerm.
 *
 * CHANGE NOTES:
 *   - Google suggestions are re-fetched into full place details and
 *     returned as google_place results; the session token rotates after
 *     each use.
 *   - OpenCage results are re-shaped to google_place so the parent map
 *     only has to handle one place shape.
 *   - The final "Ask AI" list index equals totalResults.length and is
 *     reachable from both mouse and keyboard.
 *   - Added useId-based dynamic id + aria-label to the combobox search input
 *     for WCAG accessible-name compliance (component renders twice on page).
 *
 * AI AGENT NOTES:
 *   - The /api/maps/places/:placeId proxy call is an unauthenticated
 *     fetch - keep server-side key handling in place.
 *   - SearchResult.data is loosely typed for google_suggestion / ai_filter.
 *   - Voice search requires a secure context (HTTPS) and Chrome/Edge.
 * ============================================================
 */
import React, { useState, useEffect, useRef, KeyboardEvent, useId } from 'react';
import { Search, Loader2, Clock, X, Home, Pencil, MessageSquare, Sparkles, Mic, MicOff, Compass, Trash2 } from 'lucide-react';
import { useErfSearch, ErfRecord } from '../../hooks/useErfSearch';
import { useDrawings, Drawing } from '../../hooks/useDrawings';
import { useAnnotations, Annotation } from '../../hooks/useAnnotations';
import { useGooglePlaces, GooglePlaceResult } from '../../hooks/useGooglePlaces';
import { useGeminiQuery } from '../../hooks/useGeminiQuery';
import { useRecentSearches } from '../../hooks/useRecentSearches';
import { SpatialQueryFilters } from '../../services/geminiService';
import { cn } from '../../lib/utils';
import { useDebounce } from 'use-debounce';
import { MapPin } from 'lucide-react';
import { useToast } from '../../components/ui/useToast';
import { geocodeAddress, GeocodeResult } from '../../services/geocodingService';

type SearchResult = 
  | { type: 'erf', data: ErfRecord }
  | { type: 'drawing', data: Drawing }
  | { type: 'annotation', data: Annotation }
  | { type: 'google_place', data: GooglePlaceResult }
  | { type: 'google_suggestion', data: any }
  | { type: 'opencage', data: GeocodeResult }
  | { type: 'ai_filter', data: SpatialQueryFilters };

interface SearchBarProps {
  onSelect: (result: SearchResult) => void;
  className?: string;
  getMapCenter?: () => { lat: number; lng: number } | undefined;
}

const RECENT_SEARCHES_KEY = 'recentPropertySearches';

// Web Speech API interfaces
const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

export const SearchBar: React.FC<SearchBarProps> = ({ onSelect, className, getMapCenter }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch] = useDebounce(searchTerm, 300);
  const [isOpen, setIsOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [isListening, setIsListening] = useState(false);

  const { recentSearches, saveRecentSearch, removeRecentSearch, clearAllRecentSearches } = useRecentSearches(8);

  const { toast } = useToast();

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any>(null);
  const searchInputId = useId();

  const handleVoiceSearch = () => {
    if (!SpeechRecognition) {
      toast({
        title: "Voice Search Unsupported",
        description: "Web Speech API recognition is not supported in this browser version. Please try using Google Chrome or Microsoft Edge.",
        variant: "warning"
      });
      return;
    }

    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch (e) {
        console.warn("Error stopping voice recognition:", e);
      }
      setIsListening(false);
      return;
    }

    try {
      const rec = new SpeechRecognition();
      rec.continuous = false;
      rec.lang = 'en-ZA'; // South Africa English accent for localized property lookup
      rec.interimResults = false;
      rec.maxAlternatives = 1;

      rec.onstart = () => {
        setIsListening(true);
      };

      rec.onresult = (event: any) => {
        const transcript = event.results[0][0]?.transcript;
        if (transcript) {
          setSearchTerm(transcript);
          setIsOpen(true);
        }
      };

      rec.onerror = (e: any) => {
        console.warn("Voice recognition error event:", e);
        try {
          rec.stop();
        } catch (err) {
          console.debug("Failed to stop voice recognition: ", err);
        }
        setIsListening(false);
      };

      rec.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = rec;
      rec.start();
    } catch (err) {
      console.warn("Exception during voice start:", err);
      setIsListening(false);
    }
  };

  const { results: erfResults, isSearching: isErfSearching, searchSuggestions, clearResults } = useErfSearch();
  const { drawings } = useDrawings();
  const { annotations } = useAnnotations();
  const { searchPlaces, results: googleResults, autocompletePlaces, isSearching: isGoogleSearching } = useGooglePlaces();
  const { parseQuery, loading: aiLoading } = useGeminiQuery();

  const [autocompleteSuggestions, setAutocompleteSuggestions] = useState<any[]>([]);
  const [sessionToken, setSessionToken] = useState('');
  const [openCageResults, setOpenCageResults] = useState<GeocodeResult[]>([]);
  const [isGeocoding, setIsGeocoding] = useState(false);

  useEffect(() => {
    setSessionToken(crypto.randomUUID());
  }, []);

  const isSearching = isErfSearching || isGoogleSearching || aiLoading || isGeocoding;

  useEffect(() => {
    const handleSearch = async () => {
        if (debouncedSearch.trim().length >= 2) {
          const center = getMapCenter?.();
          searchSuggestions(debouncedSearch, center);
          
          // Trigger OpenCage Geocoding search explicitly
          setIsGeocoding(true);
          try {
            const geoRes = await geocodeAddress(debouncedSearch);
            // Deduplicate coordinates or keep top ones
            setOpenCageResults(geoRes || []);
          } catch (err) {
            console.error("OpenCage geocoding service error:", err);
          } finally {
            setIsGeocoding(false);
          }
        } else {
          clearResults();
          setOpenCageResults([]);
          setSelectedIndex(-1);
        }
        
        if (debouncedSearch.trim().length >= 3) {
           // We use autocomplete for better "as-you-type" results
           const suggestions = await autocompletePlaces(debouncedSearch, sessionToken);
           setAutocompleteSuggestions(suggestions);
        } else {
           setAutocompleteSuggestions([]);
        }
    };
    handleSearch();
  }, [debouncedSearch, searchSuggestions, clearResults, autocompletePlaces, sessionToken, getMapCenter]);

  const filteredDrawings = debouncedSearch.length >= 2 
    ? drawings.filter(d => d.title.toLowerCase().includes(debouncedSearch.toLowerCase()))
    : [];

  const filteredAnnotations = debouncedSearch.length >= 2
    ? annotations.filter(a => 
        a.title.toLowerCase().includes(debouncedSearch.toLowerCase()) || 
        a.body.toLowerCase().includes(debouncedSearch.toLowerCase())
      )
    : [];

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const handleSelect = async (result: SearchResult) => {
    let displayTerm = '';
    
    if (result.type === 'google_suggestion') {
        const suggestion = result.data;
        displayTerm = suggestion.placePrediction.text.text;
        setSearchTerm(displayTerm);
        saveRecentSearch(displayTerm);
        setIsOpen(false);
        inputRef.current?.blur();
        
        // Fetch full details for the suggestion
        try {
            const res = await fetch(`/api/maps/places/${suggestion.placePrediction.placeId}`);
            if (res.ok) {
                const details = await res.json();
                onSelect({ 
                    type: 'google_place', 
                    data: {
                        id: details.id,
                        displayName: details.displayName?.text || '',
                        formattedAddress: details.formattedAddress || '',
                        location: { lat: details.location?.latitude, lng: details.location?.longitude },
                        types: details.types || []
                    } 
                });
                // Reset session token
                setSessionToken(crypto.randomUUID());
            }
        } catch (err) {
            console.error("Failed to fetch autocomplete details", err);
        }
        return;
    }

    if (result.type === 'opencage') {
        const item = result.data;
        displayTerm = item.formattedAddress || item.address;
        setSearchTerm(displayTerm);
        saveRecentSearch(displayTerm);
        setIsOpen(false);
        inputRef.current?.blur();
        
        // Return a normalized google_place object with high fidelity coordinates to satisfy parent mapping
        onSelect({
          type: 'google_place',
          data: {
            id: `opencage-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            displayName: item.formattedAddress || item.address,
            formattedAddress: item.formattedAddress || item.address,
            location: { lat: item.lat, lng: item.lng },
            types: ['opencage_address', 'street_address']
          }
        });
        return;
    }

    if (result.type === 'erf') {
      displayTerm = result.data.address || (result.data.erfNumber ? (result.data.erfNumber.toLowerCase().startsWith('erf') || result.data.erfNumber.toLowerCase().startsWith('postal') ? result.data.erfNumber : `Erf ${result.data.erfNumber}${result.data.allotmentArea ? `, ${result.data.allotmentArea}` : ''}`) : '');
    }
    if (result.type === 'drawing') displayTerm = result.data.title;
    if (result.type === 'annotation') displayTerm = result.data.title;
    if (result.type === 'google_place') displayTerm = result.data.displayName;
    if (result.type === 'ai_filter') displayTerm = searchTerm;

    setSearchTerm(displayTerm);
    saveRecentSearch(displayTerm);
    setIsOpen(false);
    inputRef.current?.blur();
    onSelect(result);
  };

  const handleRecentSelect = (term: string) => {
    setSearchTerm(term);
    setIsOpen(true);
    inputRef.current?.focus();
  };

  const handleAiSearch = async () => {
    if (!searchTerm.trim()) return;
    const filters = await parseQuery(searchTerm);
    if (filters) {
      handleSelect({ type: 'ai_filter', data: filters });
    }
  };

  const showRecent = isOpen && debouncedSearch.length < 2 && recentSearches.length > 0;
  const showResults = isOpen && debouncedSearch.length >= 2;
  
  const derivedErfResults = erfResults.slice(0, 5);
  const derivedDrawings = filteredDrawings.slice(0, 3);
  const derivedAnnotations = filteredAnnotations.slice(0, 3);
  const derivedOpenCage = openCageResults.slice(0, 3);

  const totalResults = [
    ...derivedErfResults.map(r => ({ type: 'erf' as const, data: r })),
    ...derivedOpenCage.map(o => ({ type: 'opencage' as const, data: o })),
    ...autocompleteSuggestions.map(s => ({ type: 'google_suggestion' as const, data: s })),
    ...googleResults.map(p => ({ type: 'google_place' as const, data: p })),
    ...derivedDrawings.map(d => ({ type: 'drawing' as const, data: d })),
    ...derivedAnnotations.map(a => ({ type: 'annotation' as const, data: a }))
  ];

  const maxIndex = showRecent ? recentSearches.length - 1 : totalResults.length; // +1 for AI search option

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
      if (showRecent && selectedIndex >= 0) {
        handleRecentSelect(recentSearches[selectedIndex]);
      } else if (showResults && selectedIndex === totalResults.length) {
        handleAiSearch();
      } else if (showResults && selectedIndex >= 0 && selectedIndex < totalResults.length) {
        handleSelect(totalResults[selectedIndex]);
      } else if (totalResults.length > 0) {
        handleSelect(totalResults[0]);
      } else {
        handleAiSearch();
      }
    }
  };

  return (
    <div className={cn("relative z-30 pointer-events-auto", className)} ref={containerRef}>
      <div className="flex items-center bg-surface-50 border border-surface-200 rounded-md shadow-sm px-3 py-2 w-full transition-shadow focus-within:ring-1 focus-within:ring-primary-500 focus-within:border-primary-500">
        <label htmlFor={searchInputId} className="sr-only">GIS property lookup search</label>
        <Search className="w-4 h-4 text-surface-400 mr-2 shrink-0" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls="search-dropdown"
          aria-label="GIS property lookup search"
          aria-activedescendant={selectedIndex >= 0 ? `item-${selectedIndex}` : ""}
          id={searchInputId}
          placeholder="Search properties, or type natural language..."
          className="w-full bg-transparent outline-none text-sm text-surface-900 placeholder:text-surface-400"
          value={searchTerm}
          onChange={(e) => {
            setSearchTerm(e.target.value);
            setIsOpen(true);
            setSelectedIndex(-1);
          }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
        />
        {(isSearching) && <Loader2 className="w-4 h-4 text-primary-500 animate-spin shrink-0 ml-2" />}
        <button
          type="button"
          onClick={handleVoiceSearch}
          className={cn(
            "ml-2 p-1 rounded-full transition-all shrink-0 cursor-pointer",
            isListening 
              ? "bg-rose-500 text-white animate-pulse" 
              : "text-surface-400 hover:text-surface-700 hover:bg-surface-100"
          )}
          title={isListening ? "Listening (en-ZA)... Click to stop" : "Voice property search (en-ZA)"}
          aria-label="Voice search properties"
        >
          {isListening ? <MicOff className="w-4 h-4 text-white" /> : <Mic className="w-4 h-4" />}
        </button>
        {searchTerm && (
           <button 
             onClick={() => { setSearchTerm(''); inputRef.current?.focus(); }}
             className="ml-2 text-surface-400 hover:text-surface-600 transition-colors rounded-full hover:bg-surface-100 p-0.5"
             aria-label="Clear search"
           >
             <X className="h-4 w-4" />
           </button>
        )}
      </div>

      {showRecent && (
        <div id="search-dropdown" role="listbox" className="absolute top-12 left-0 right-0 bg-surface-50 dark:bg-surface-900 shadow-xl border border-surface-200 dark:border-surface-800 z-50 rounded-md overflow-hidden">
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
        <div id="search-dropdown" role="listbox" className="absolute top-12 left-0 right-0 bg-surface-50 shadow-lg border border-surface-200 z-50 max-h-[28rem] overflow-y-auto">
          <div className="py-1">
            <ul className="divide-y divide-surface-100">
              {totalResults.map((result, idx) => (
                <li 
                  key={`${result.type}-${idx}`}
                  id={`item-${idx}`}
                  role="option"
                  aria-selected={selectedIndex === idx}
                  className={cn("px-4 py-2.5 cursor-pointer flex items-start gap-3 transition-all mx-0 border-l-2", selectedIndex === idx ? "bg-primary-50 border-primary-500" : "hover:bg-surface-50 border-transparent")}
                  onClick={() => handleSelect(result)}
                  onMouseEnter={() => setSelectedIndex(idx)}
                >
                  <div className={cn(
                    "mt-0.5 shrink-0 rounded p-1.5",
                    result.type === 'erf' ? "bg-primary-100 text-primary-600" :
                    result.type === 'drawing' ? "bg-purple-100 text-purple-600" :
                    result.type === 'opencage' ? "bg-emerald-100 text-emerald-600 border border-emerald-200" :
                    (result.type === 'google_place' || result.type === 'google_suggestion') ? "bg-red-100 text-red-600" :
                    "bg-amber-100 text-amber-600"
                  )}>
                    {result.type === 'erf' && <Home className="w-4 h-4" />}
                    {result.type === 'drawing' && <Pencil className="w-4 h-4" />}
                    {result.type === 'opencage' && <Compass className="w-4 h-4 animate-spin-slow" />}
                    {(result.type === 'google_place' || result.type === 'google_suggestion') && <MapPin className="w-4 h-4" />}
                    {result.type === 'annotation' && <MessageSquare className="w-4 h-4" />}
                  </div>
                  <div className="flex flex-col min-w-0 flex-1">
                    <span className="text-sm font-bold text-surface-900 truncate flex items-center justify-between gap-2">
                      <span className="truncate">
                        {result.type === 'erf' ? (result.data.address || result.data.erfNumber) : 
                         result.type === 'google_place' ? result.data.displayName :
                         result.type === 'google_suggestion' ? result.data.placePrediction.structuredFormat.mainText.text :
                         result.type === 'opencage' ? result.data.formattedAddress :
                         result.data.title}
                      </span>
                      {result.type === 'opencage' && (
                        <span className="shrink-0 text-[8px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 uppercase tracking-wider">
                          OpenCage API
                        </span>
                      )}
                    </span>
                    <span className="text-xs text-surface-500 truncate mt-0.5">
                      {result.type === 'erf' ? (result.data.allotmentArea || 'Property Parcel') : 
                       result.type === 'google_place' ? (result.data.formattedAddress) :
                       result.type === 'google_suggestion' ? (result.data.placePrediction.structuredFormat.secondaryText?.text) :
                       result.type === 'opencage' ? `Cape Town Landmark • Conf: ${result.data.confidence ?? 'high'}/10` :
                       result.type === 'drawing' ? `Drawing (${result.data.geometryType})` : 
                       `Note on ${result.data.targetType}`}
                    </span>
                  </div>
                </li>
              ))}
              <li 
                id={`item-${totalResults.length}`}
                role="option"
                aria-selected={selectedIndex === totalResults.length}
                className={cn("px-4 py-2.5 cursor-pointer flex items-center gap-3 transition-all mx-0 border-l-2", selectedIndex === totalResults.length ? "bg-primary-50 border-primary-500" : "hover:bg-surface-50 border-transparent")}
                onClick={() => handleAiSearch()}
                onMouseEnter={() => setSelectedIndex(totalResults.length)}
              >
                <div className="mt-0.5 shrink-0 rounded p-1.5 bg-primary-100 text-primary-600">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="text-sm font-bold text-primary-900 truncate">
                    Ask AI: "{searchTerm}"
                  </span>
                  <span className="text-xs text-primary-500 truncate mt-0.5">
                    Filter map using natural language
                  </span>
                </div>
              </li>
            </ul>
          </div>
        </div>
      )}
    </div>
  );
};

