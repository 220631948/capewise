/**
 * ============================================================
 * FILE: src/components/places/PlacesAutocompleteInput.tsx
 * PURPOSE:
 *   Autocomplete search input for Google Places. Debounces the
 *   user's query, fetches suggestions from the /api/maps/autocomplete
 *   proxy, and resolves a selected suggestion into a GooglePlaceResult
 *   via /api/maps/places/:id.
 *
 * RESPONSIBILITIES:
 *   - Debounce query input and fetch place predictions
 *   - Render a suggestion dropdown with outside-click dismissal
 *   - Resolve place details on selection and call onSelect
 *
 * ARCHITECTURE ROLE:
 *   Client-side search widget that talks to the maps API proxy
 *   endpoints; produces normalized GooglePlaceResult objects for
 *   consumers (map fly-to, property context, etc.).
 *
 * KEY ELEMENTS:
 *   - PlacesAutocompleteInput component (props: onSelect, className, placeholder, sessionToken)
 *   - fetchSuggestions: debounced /api/maps/autocomplete POST
 *   - handleSelect: /api/maps/places/:placeId lookup
 *
 * DEPENDENCIES:
 *   - @/hooks/useDebouncedValue
 *   - GooglePlaceResult type (../../hooks/useGooglePlaces)
 *   - lucide-react icons, cn utility
 *
 * DATA FLOW:
 *   Input:
 *     searchTerm, optional sessionToken
 *   Output:
 *     onSelect(GooglePlaceResult) with id, name, address, location, types
 *
 * CHANGE NOTES:
 *   - Suggestions fetched only when debounced query length >= 3
 *   - Uses app proxy endpoints, not direct Google APIs
 *   - Added aria-label on input for WCAG form field labeling compliance.
 *   - 2026-12-11: Replaced render-phase use-debounce with effect-driven useDebouncedValue.
 *   - 2026-09-21 (P0-2): formatSg26Code(erf) without address-as-allotment misuse.
 * ============================================================
 */
import React, { useState, useEffect, useRef } from 'react';
import { MapPin, Search, Loader2, X, Building } from 'lucide-react';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { cn } from '@/lib/utils';
import { GooglePlaceResult } from '@/hooks/useGooglePlaces';
import { formatSg26Code } from '@/types/domain';

interface PlacesAutocompleteInputProps {
  onSelect: (place: GooglePlaceResult) => void;
  className?: string;
  placeholder?: string;
  sessionToken?: string;
}

export const PlacesAutocompleteInput: React.FC<PlacesAutocompleteInputProps> = ({ 
  onSelect, 
  className, 
  placeholder = "Search for a place...",
  sessionToken
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearch = useDebouncedValue(searchTerm, 300);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    const fetchSuggestions = async () => {
      if (debouncedSearch.length < 3) {
        setSuggestions([]);
        return;
      }

      setIsLoading(true);
      try {
        const body: any = { input: debouncedSearch };
        if (sessionToken) body.sessionToken = sessionToken;
        
        const res = await fetch('/api/maps/autocomplete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        
        if (res.ok) {
          const data = await res.json();
          setSuggestions(data.suggestions || []);
          setIsOpen(true);
        }
      } catch (err) {
        console.error("Failed to fetch autocomplete suggestions", err);
      } finally {
        setIsLoading(false);
      }
    };

    fetchSuggestions();
  }, [debouncedSearch, sessionToken]);

  const handleSelect = async (suggestion: any) => {
    const placeId = suggestion.placePrediction.placeId;
    const text = suggestion.placePrediction.structuredFormat.mainText.text;
    
    setSearchTerm(text);
    setIsOpen(false);
    
    // Fetch place details
    try {
      const res = await fetch(`/api/maps/places/${placeId}`);
      if (res.ok) {
        const details = await res.json();
        onSelect({ 
          id: details.id,
          displayName: details.displayName?.text || '',
          formattedAddress: details.formattedAddress || '',
          location: { lat: details.location?.latitude, lng: details.location?.longitude },
          types: details.types || []
        });
      }
    } catch (err) {
      console.error("Failed to fetch place details", err);
    }
  };

  return (
    <div className={cn("relative w-full", className)} ref={containerRef}>
      <div className="relative group">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-surface-400" />
        <input
          type="text"
          value={searchTerm}
          onChange={(e) => {
            setSearchTerm(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onFocus={() => { if (searchTerm.length > 2) setIsOpen(true); }}
          placeholder={placeholder}
          aria-label={placeholder || "Search location"}
          className="w-full h-10 pl-9 pr-10 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-700 rounded-lg text-sm text-surface-900 dark:text-surface-50 placeholder:text-surface-400 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent transition-all shadow-sm"
        />
        {isLoading && (
          <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-primary-500 animate-spin" />
        )}
        {!isLoading && searchTerm && (
          <button 
            onClick={() => setSearchTerm('')}
            aria-label="Clear search"
            className="absolute right-3 top-1/2 -translate-y-1/2 text-surface-400 hover:text-surface-600 dark:hover:text-surface-300 focus:outline-none"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {isOpen && suggestions.length > 0 && (
        <div className="absolute top-full left-0 right-0 mt-1 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-700 rounded-lg shadow-lg z-50 max-h-60 overflow-y-auto overflow-x-hidden">
          <ul className="py-1">
            {suggestions.map((suggestion, idx) => {
              const mainText = suggestion.placePrediction?.structuredFormat?.mainText?.text || '';
              const secondaryText = suggestion.placePrediction?.structuredFormat?.secondaryText?.text || '';
              const erfMatch = mainText.match(/(?:erf|parcel)\s*#?\s*(\d+)/i) || mainText.match(/^(\d{4,8})$/);
              const erfNum = erfMatch ? erfMatch[1] : null;
              const sg26Code = erfNum ? formatSg26Code(erfNum) : null;
              const rawZoning = suggestion.zoning || suggestion.zoningCode;

              return (
                <li
                  key={idx}
                  onClick={() => handleSelect(suggestion)}
                  className="px-4 py-2.5 hover:bg-surface-100 dark:hover:bg-surface-800 cursor-pointer flex items-start gap-3 transition-colors border-b border-surface-100 dark:border-surface-800 last:border-b-0"
                  role="button"
                >
                  <div className="mt-0.5 shrink-0 bg-primary-50 p-1.5 rounded text-primary-600">
                     {erfNum ? <Building className="w-4 h-4" /> : <MapPin className="w-4 h-4" />}
                  </div>
                  <div className="flex flex-col min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-medium text-surface-900 dark:text-surface-50 truncate">
                        {mainText}
                      </span>
                      {rawZoning && (
                        <span
                          aria-label={`Zoning: ${rawZoning}`}
                          className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-surface-200 dark:bg-surface-700 text-surface-800 dark:text-surface-100 border border-surface-300 dark:border-surface-600 shrink-0"
                        >
                          {rawZoning}
                        </span>
                      )}
                      {sg26Code && (
                        <span
                          aria-label={`Surveyor-General Key: ${sg26Code}`}
                          className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface-200/80 dark:bg-surface-700/80 text-surface-700 dark:text-surface-200 border border-surface-300 dark:border-surface-600 shrink-0 truncate max-w-[140px]"
                          title={`Surveyor-General Key: ${sg26Code}`}
                        >
                          SG: {sg26Code.substring(0, 12)}…
                        </span>
                      )}
                    </div>
                    {secondaryText && (
                      <span className="text-xs text-surface-500 truncate mt-0.5">
                        {secondaryText}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
};
