/**
 * ============================================================
 * FILE: src/hooks/useMapSessionPersistence.ts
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
 * FILE: src/hooks/useMapSessionPersistence.ts
 * PURPOSE:
 *   Persists and restores map session state (center, zoom, pitch, bearing,
 *   active layers, base map) to localStorage with debounce and schema
 *   validation.
 *   Provides a helper to read saved state and a way to clear it.
 *
 * RESPONSIBILITIES:
 *   - Debounce-save current map state to localStorage
 *   - Read + validate persisted state with graceful fallback to defaults
 *   - Clear the persisted session
 *
 * ARCHITECTURE ROLE:
 *   Cross-session map-state persistence aligned with the CapeWise map-state
 *   contract, complementing Firestore-based user preference sync.
 *
 * KEY ELEMENTS:
 *   - MapSessionState interface
 *   - getSavedMapSessionState()
 *   - useMapSessionPersistence(currentState) -> { clearSession }
 *
 * DEPENDENCIES:
 *   - react (useEffect, useCallback, useRef)
 *   - use-debounce (useDebounce)
 *
 * DATA FLOW:
 *   Input:
 *     currentState: MapSessionState from the map
 *   Output:
 *     localStorage writes under 'capewise_map_session_state'; clearSession
 *
 * CHANGE NOTES:
 *   - Storage key: 'capewise_map_session_state'
 *   - Skips the first render so restored state is not immediately overwritten
 *   - Default viewport is a South African national view (lat -33.5, lng 19, zoom 6)
 *
 * AI AGENT NOTES:
 *   - localStorage guards for SSR/undefined-window environments.
 * ============================================================
 */
import { useEffect, useCallback, useRef } from 'react';
import { useDebounce } from 'use-debounce';

export interface MapSessionState {
  center: { lat: number; lng: number };
  zoom: number;
  pitch?: number;
  bearing?: number;
  activeLayers: string[];
  baseMap?: string;
}

const STORAGE_KEY = 'capewise_map_session_state';

const DEFAULT_SESSION_STATE: MapSessionState = {
  center: { lat: -33.5, lng: 19.0 },
  zoom: 6,
  pitch: 0,
  bearing: 0,
  activeLayers: ['wcgp-cadastre-vector', 'wcgp-zoning'],
  baseMap: 'hybrid'
};

/**
 * Reads persisted map session state from localStorage with graceful fallback.
 */
export function getSavedMapSessionState(): MapSessionState {
  if (typeof window === 'undefined') return DEFAULT_SESSION_STATE;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SESSION_STATE;
    const parsed = JSON.parse(raw);
    
    // Validation
    if (
      parsed &&
      typeof parsed.center?.lat === 'number' &&
      typeof parsed.center?.lng === 'number' &&
      typeof parsed.zoom === 'number' &&
      Array.isArray(parsed.activeLayers)
    ) {
      return {
        center: { lat: parsed.center.lat, lng: parsed.center.lng },
        zoom: parsed.zoom,
        pitch: typeof parsed.pitch === 'number' ? parsed.pitch : 0,
        bearing: typeof parsed.bearing === 'number' ? parsed.bearing : 0,
        activeLayers: parsed.activeLayers,
        baseMap: parsed.baseMap || 'hybrid'
      };
    }
  } catch (err) {
    console.warn('Failed to parse saved map session state from local storage:', err);
  }
  return DEFAULT_SESSION_STATE;
}

/**
 * Custom hook to automatically persist and restore map center, zoom level, and enabled layers to localStorage.
 */
export function useMapSessionPersistence(currentState: MapSessionState) {
  const [debouncedState] = useDebounce(currentState, 1000);
  const isFirstRender = useRef(true);

  // Auto-save debounced state to LocalStorage
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }

    if (typeof window !== 'undefined' && debouncedState) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(debouncedState));
      } catch (err) {
        console.error('Failed to save map session state to localStorage:', err);
      }
    }
  }, [debouncedState]);

  // Clear or reset local storage session
  const clearSession = useCallback(() => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch (err) {
        console.error('Failed to clear map session state from localStorage:', err);
      }
    }
  }, []);

  return { clearSession };
}
