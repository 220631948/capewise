/**
 * ============================================================
 * FILE: src/hooks/useGooglePlaces.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's hooks layer, contributing to overall system architecture.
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
 * FILE: src/hooks/useGooglePlaces.ts
 * PURPOSE:
 *   Wraps the Google Places backend proxy endpoints for text search, place
 *   details, and autocomplete, applying a Cape Town location bias.
 *   Normalizes raw API payloads into a compact GooglePlaceResult shape.
 *
 * RESPONSIBILITIES:
 *   - Search places by free-text query
 *   - Fetch place details by place id
 *   - Autocomplete suggestions with optional session token
 *   - Track results and isSearching state
 *
 * ARCHITECTURE ROLE:
 *   Client-side gateway to server-proxied Google Places API for POI lookup and
 *   address autocomplete.
 *
 * KEY ELEMENTS:
 *   - GooglePlaceResult interface
 *   - useGooglePlaces()
 *   - searchPlaces, getPlaceDetails, autocompletePlaces
 *
 * DEPENDENCIES:
 *   - react (useState, useCallback)
 *   - fetch to /api/maps/places, /api/maps/places/:id, /api/maps/autocomplete
 *
 * DATA FLOW:
 *   Input:
 *     query text / placeId / sessionToken
 *   Output:
 *     normalized GooglePlaceResult[] or raw details payload
 *
 * CHANGE NOTES:
 *   - Location bias circle centers on Cape Town (-33.9249, 18.4241), 50km radius
 *   - Queries shorter than 3 characters return empty results
 *
 * AI AGENT NOTES:
 *   - All Google API calls are proxied; no client-side API key is used.
 * ============================================================
 */
import { useState, useCallback } from 'react';

export interface GooglePlaceResult {
  id: string;
  displayName: string;
  formattedAddress: string;
  location: { lat: number; lng: number };
  types: string[];
}

export const useGooglePlaces = () => {
  const [results, setResults] = useState<GooglePlaceResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  const searchPlaces = useCallback(async (query: string) => {
    if (!query || query.length < 3) {
      setResults([]);
      return;
    }

    setIsSearching(true);
    try {
      const response = await fetch('/api/maps/places', {
         method: 'POST',
         headers: { 'Content-Type': 'application/json' },
         body: JSON.stringify({ 
             textQuery: query,
             // Optional: bias towards Cape Town coords
             locationBias: {
                 circle: {
                     center: { latitude: -33.9249, longitude: 18.4241 },
                     radius: 50000.0
                 }
             }
         })
      });
      const data = await response.json();

      if (data.places) {
        setResults(data.places.map((p: any) => ({
          id: p.id || p.name,
          displayName: p.displayName?.text || '',
          formattedAddress: p.formattedAddress || '',
          location: p.location ? { lat: p.location.latitude, lng: p.location.longitude } : { lat: 0, lng: 0 },
          types: p.primaryType ? [p.primaryType] : []
        })));
      } else {
        setResults([]);
      }
    } catch (error) {
      console.error('Google Places Search Error:', error);
      setResults([]);
    } finally {
      setIsSearching(false);
    }
  }, []);

  const getPlaceDetails = useCallback(async (placeId: string) => {
    try {
      const response = await fetch(`/api/maps/places/${placeId}`);
      if (!response.ok) throw new Error('Place details unavailable');
      const data = await response.json();
      return data;
    } catch (error) {
      console.error('Fetch Place Details Error:', error);
      return null;
    }
  }, []);

  const autocompletePlaces = useCallback(async (query: string, sessionToken?: string) => {
    if (!query || query.length < 3) return [];
    
    try {
      const response = await fetch('/api/maps/autocomplete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          input: query,
          sessionToken,
          locationBias: {
            circle: {
              center: { latitude: -33.9249, longitude: 18.4241 },
              radius: 50000.0
            }
          }
        })
      });
      const data = await response.json();
      return data.suggestions || [];
    } catch (error) {
      console.error('Google Autocomplete Error:', error);
      return [];
    }
  }, []);

  return { searchPlaces, getPlaceDetails, autocompletePlaces, results, isSearching };
};
