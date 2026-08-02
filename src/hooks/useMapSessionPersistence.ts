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
