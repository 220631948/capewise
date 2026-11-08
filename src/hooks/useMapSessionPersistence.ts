/**
 * ============================================================
 * FILE: src/hooks/useMapSessionPersistence.ts | PURPOSE: Persists and restores map session state (center, zoom, pitch, bearing, active layers, base map) to localStorage only on explicit user actions (e.g. layer toggle). Canonical layer ids only; legacy aliases migrated on read. Complements Firestore-based user preference sync. | LAST-VERIFIED: 2026-11-08 | CHANGE NOTES: Removed per-move debounced autosave; map state now writes only on explicit user action via saveMapViewState(), keeping a single localStorage slot ('capewise_map_session_state') as the temporary MapView State autosave.
 * ============================================================
 */
import { useCallback } from 'react';
import { resolveCanonicalId } from '@/registry/mapLayerRegistry';
import { clearAllLocalPreferences } from '@/utils/preferencesIndexedDB';

export interface MapSessionState {
  schemaVersion?: number;
  center: { lat: number; lng: number };
  zoom: number;
  pitch?: number;
  bearing?: number;
  activeLayers: string[];
  baseMap?: string;
}

/** Bumping this version invalidates all previously-stored sessions. */
const SCHEMA_VERSION = 1;

const STORAGE_KEY = 'capewise_map_session_state';

// Canonical layer ids per mapLayerRegistry (P2). Firestore
// userPreferences/{uid} remains the conflict winner over this snapshot:
// MapPage seeds from here, then useLayerPreferences overwrites on load.
const DEFAULT_SESSION_STATE: MapSessionState = {
  schemaVersion: SCHEMA_VERSION,
  center: { lat: -33.9249, lng: 18.4241 },
  zoom: 14,
  pitch: 0,
  bearing: 0,
  activeLayers: ['erf_boundaries', 'zoning_dms'],
  baseMap: 'hybrid'
};

export function migrateLegacyLayerId(id: string): string {
  return resolveCanonicalId(id);
}

/**
 * Reads persisted map session state from localStorage with graceful fallback.
 */
export function getSavedMapSessionState(): MapSessionState {
  if (typeof window === 'undefined') return DEFAULT_SESSION_STATE;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SESSION_STATE;
    const parsed = JSON.parse(raw);

    // Schema version guard: treat unknown or missing version as corrupt
    if (parsed?.schemaVersion !== SCHEMA_VERSION) return DEFAULT_SESSION_STATE;

    // Field validation
    if (
      parsed &&
      typeof parsed.center?.lat === 'number' &&
      typeof parsed.center?.lng === 'number' &&
      typeof parsed.zoom === 'number' &&
      Array.isArray(parsed.activeLayers)
    ) {
      return {
        schemaVersion: SCHEMA_VERSION,
        center: { lat: parsed.center.lat, lng: parsed.center.lng },
        zoom: parsed.zoom,
        pitch: typeof parsed.pitch === 'number' ? parsed.pitch : 0,
        bearing: typeof parsed.bearing === 'number' ? parsed.bearing : 0,
        activeLayers: Array.from(new Set((parsed.activeLayers as string[]).map(migrateLegacyLayerId))),
        baseMap: parsed.baseMap || 'hybrid'
      };
    }
  } catch (err) {
    console.warn('Failed to parse saved map session state from local storage:', err);
  }
  return DEFAULT_SESSION_STATE;
}

/**
 * Clears ALL local map state for the current device — called on logout
 * to prevent cross-user state bleed on shared devices (Decision A, 2026-09-28).
 * Clears: localStorage capewise_map_session_state, all capewise_layer_prefs_*
 * keys, and both IndexedDB stores (layer_preferences + sync_queue).
 */
export function clearAllMapLocalState(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(STORAGE_KEY);
    // Remove all UID-scoped layer preference caches
    const keysToRemove = Object.keys(localStorage)
      .filter(k => k.startsWith('capewise_layer_prefs_'));
    keysToRemove.forEach(k => localStorage.removeItem(k));
  } catch (err) {
    console.warn('clearAllMapLocalState localStorage failed:', err);
  }
  // Clear IndexedDB stores (best-effort async — not awaited on logout)
  clearAllLocalPreferences().catch(err =>
    console.warn('clearAllMapLocalState IDB failed:', err)
  );
}

/**
 * Custom hook to persist map center, zoom level, and enabled layers to localStorage
 * only on explicit user actions (e.g. layer toggle). Restored on map mount via
 * getSavedMapSessionState() so a user can return to the same map state without
 * bookmarking or saving a project.
 */
export function useMapSessionPersistence() {
  /**
   * Saves a single temporary map view state to localStorage (one slot, overwrites
   * previous). Called on explicit user actions such as toggling a map layer.
   */
  const saveMapViewState = useCallback((state: MapSessionState) => {
    if (typeof window === 'undefined') return;
    try {
      const sanitizedState = {
        ...state,
        schemaVersion: SCHEMA_VERSION,
        activeLayers: Array.from(new Set((state.activeLayers || []).map(migrateLegacyLayerId)))
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitizedState));
    } catch (err) {
      console.error('Failed to save map session state to localStorage:', err);
    }
  }, []);

  /**
   * Clears the temporary map session state — called on logout to prevent
   * cross-user state bleed on shared devices.
   */
  const clearSession = useCallback(() => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch (err) {
        console.error('Failed to clear map session state from localStorage:', err);
      }
    }
  }, []);

  return { clearSession, saveMapViewState };
}
