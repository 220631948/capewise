/**
 * ============================================================
 * FILE: src/components/map/GooglePlacesAutocomplete.tsx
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
 * FILE: src/components/map/GooglePlacesAutocomplete.tsx
 * PURPOSE:
 *   Address/place autocomplete input backed by the Google Places proxy. Users
 *   type a query and pick a suggestion to recenter the map on that place.
 *
 * RESPONSIBILITIES:
 *   - Fetch place predictions as the user types
 *   - Render a suggestion dropdown with loading/empty states
 *   - Emit the selected place to map navigation
 *
 * ARCHITECTURE ROLE:
 *   Place-based search input feeding the shared map search flow.
 *
 * KEY ELEMENTS:
 *   - GooglePlacesAutocomplete component
 *   - Predictions list state
 *   - onSelect callback
 *
 * DEPENDENCIES:
 *   - React
 *   - Google Places proxy API client
 *   - UI primitives (Input)
 *
 * DATA FLOW:
 *   Input:
 *     Free-text query.
 *   Output:
 *     Selected place (coords + label) via onSelect.
 *
 * CHANGE NOTES:
 *   - Debounce keystrokes to limit proxy calls.
 *
 * AI AGENT NOTES:
 *   - Keep dropdown keyboard-navigable (arrow keys + enter).
 * ============================================================
 */
import React, { useState, useEffect, useRef } from 'react';
import { Search, Loader2, MapPin } from 'lucide-react';
import { cn } from '@/lib/utils';

interface GooglePlacesAutocompleteProps {
    onSelect: (place: any) => void;
    className?: string;
    placeholder?: string;
}

export const GooglePlacesAutocomplete: React.FC<GooglePlacesAutocompleteProps> = ({ 
    onSelect, 
    className,
    placeholder = "Search addresses or places in Cape Town..." 
}) => {
    const [input, setInput] = useState('');
    const [suggestions, setSuggestions] = useState<any[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [isOpen, setIsOpen] = useState(false);
    const [sessionToken, setSessionToken] = useState('');
    const containerRef = useRef<HTMLDivElement>(null);
    const [highlightedIndex, setHighlightedIndex] = useState(-1);

    // Generate session token on mount
    useEffect(() => {
        setSessionToken(crypto.randomUUID());
    }, []);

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
        const fetchSuggestions = async () => {
            if (input.trim().length < 3) {
                setSuggestions([]);
                return;
            }

            setIsLoading(true);
            try {
                const response = await fetch('/api/maps/autocomplete', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ 
                        input, 
                        sessionToken,
                        // Context: Optimized for Cape Town
                        locationBias: {
                            circle: {
                                center: { latitude: -33.9249, longitude: 18.4241 },
                                radius: 50000.0
                            }
                        }
                    })
                });
                const data = await response.json();
                setSuggestions(data.suggestions || []);
            } catch (err) {
                console.error("Autocomplete fetch error", err);
            } finally {
                setIsLoading(false);
            }
        };

        const debounce = setTimeout(fetchSuggestions, 300);
        return () => clearTimeout(debounce);
    }, [input, sessionToken]);

    const handleSelect = async (suggestion: any) => {
        setInput(suggestion.placePrediction.text.text);
        setIsOpen(false);
        setSuggestions([]);
        
        // Fetch full details
        try {
            const res = await fetch(`/api/maps/places/${suggestion.placePrediction.placeId}`);
            if (res.ok) {
                const details = await res.json();
                onSelect(details);
                // Reset session token after a completed selection
                setSessionToken(crypto.randomUUID());
            }
        } catch (err) {
            console.error("Place details fetch error", err);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (!isOpen) return;
        if (e.key === 'ArrowDown') {
            setHighlightedIndex(prev => Math.min(prev + 1, suggestions.length - 1));
        } else if (e.key === 'ArrowUp') {
            setHighlightedIndex(prev => Math.max(prev - 1, 0));
        } else if (e.key === 'Enter' && highlightedIndex >= 0) {
            handleSelect(suggestions[highlightedIndex]);
        }
    };

    return (
        <div className={cn("relative", className)} ref={containerRef}>
            <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-surface-400" />
                <input
                    type="text"
                    value={input}
                    onKeyDown={handleKeyDown}
                    onChange={(e) => {
                        setInput(e.target.value);
                        setIsOpen(true);
                    }}
                    onFocus={() => setIsOpen(true)}
                    placeholder={placeholder}
                    className="w-full pl-9 pr-4 py-2.5 bg-surface-50 border border-surface-200 rounded-lg text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-primary-500 transition-all font-medium"
                />
                {isLoading && (
                    <div className="absolute right-3 top-1/2 -translate-y-1/2">
                        <Loader2 className="w-4 h-4 text-primary-500 animate-spin" />
                    </div>
                )}
            </div>

            {isOpen && suggestions.length > 0 && (
                <div className="absolute top-full mt-2 w-full bg-surface-50 border border-surface-200 rounded-xl shadow-xl overflow-hidden z-50 animate-in fade-in slide-in-from-top-2 duration-200">
                    <div className="p-2 border-b border-surface-100 bg-surface-50">
                        <span className="text-[10px] font-bold text-surface-400 uppercase tracking-widest pl-2">Google Maps Autocomplete</span>
                    </div>
                    {suggestions.map((s, index) => (
                        <button
                            key={s.placePrediction.placeId}
                            onClick={() => handleSelect(s)}
                            onMouseEnter={() => setHighlightedIndex(index)}
                            className={cn(
                                "w-full text-left p-3 flex items-start gap-3 transition-colors border-b last:border-0 border-surface-50",
                                index === highlightedIndex ? "bg-primary-50" : "hover:bg-surface-50"
                            )}
                        >
                            <div className="bg-surface-50 p-1.5 rounded border border-surface-200 text-primary-500 mt-0.5">
                                <MapPin className="w-3.5 h-3.5" />
                            </div>
                            <div className="flex-1 min-w-0">
                                <div className="text-sm font-semibold text-surface-900 truncate">
                                    {s.placePrediction.structuredFormat.mainText.text}
                                </div>
                                <div className="text-[11px] text-surface-500 truncate">
                                    {s.placePrediction.structuredFormat.secondaryText?.text}
                                </div>
                            </div>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
};
