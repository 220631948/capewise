/**
 * ============================================================
 * FILE: src/components/places/PlacesAutocompleteInput.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *   - use-debounce hook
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
 * ============================================================
 */
import React, { useState, useEffect, useRef } from 'react';
import { MapPin, Search, Loader2, X } from 'lucide-react';
import { useDebounce } from 'use-debounce';
import { cn } from '@/lib/utils';
import { GooglePlaceResult } from '@/hooks/useGooglePlaces';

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
  const [debouncedSearch] = useDebounce(searchTerm, 300);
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
          className="w-full h-10 pl-9 pr-10 bg-surface-50 border border-surface-200 rounded-lg text-sm text-surface-900 placeholder:text-surface-400 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent transition-all shadow-sm"
        />
        {isLoading && (
          <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-primary-500 animate-spin" />
        )}
        {!isLoading && searchTerm && (
          <button 
            onClick={() => setSearchTerm('')}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-surface-400 hover:text-surface-600 focus:outline-none"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {isOpen && suggestions.length > 0 && (
        <div className="absolute top-full left-0 right-0 mt-1 bg-surface-50 border border-surface-200 rounded-lg shadow-lg z-50 max-h-60 overflow-y-auto overflow-x-hidden">
          <ul className="py-1">
            {suggestions.map((suggestion, idx) => (
              <li 
                key={idx}
                onClick={() => handleSelect(suggestion)}
                className="px-4 py-2 hover:bg-surface-50 cursor-pointer flex items-start gap-3 transition-colors"
                role="button"
              >
                <div className="mt-0.5 shrink-0 bg-red-100 p-1.5 rounded text-red-600">
                   <MapPin className="w-4 h-4" />
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="text-sm font-medium text-surface-900 truncate">
                    {suggestion.placePrediction.structuredFormat.mainText.text}
                  </span>
                  <span className="text-xs text-surface-500 truncate mt-0.5">
                    {suggestion.placePrediction.structuredFormat.secondaryText?.text}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
