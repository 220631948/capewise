/**
 * ============================================================
 * FILE: src/hooks/useMapSessionPersistence.ts
 * PURPOSE:
 *   Persists and restores map session state (center, zoom, pitch, bearing,
 *   active layers, base map) to localStorage with debounce and schema
 *   validation. Canonical layer ids only (erf_boundaries, zoning_dms);
 *   legacy aliases are migrated on read. Complements Firestore-based user
 *   preference sync, which wins on conflict (see conflict note below).
 *
 * RESPONSIBILITIES:
 *   - Debounce-save current map state to localStorage
 *   - Read + validate persisted state with graceful fallback to defaults
 *   - Migrate legacy layer aliases to canonical registry ids on read
 *   - Clear the persisted session
 *
 * ARCHITECTURE ROLE:
 *   Cross-session map-state persistence aligned with the CapeWise map-state
 *   contract, complementing Firestore-based user preference sync.
 *
 * KEY ELEMENTS:
 *   - MapSessionState interface
 *   - getSavedMapSessionState()
 *   - migrateLegacyLayerId(id)
 *   - useMapSessionPersistence(currentState) -> { clearSession }
 *
 * DEPENDENCIES:
 *   - react (useEffect, useCallback, useRef)
 *   - ./useDebouncedValue (useDebouncedValue)
 *   - @/registry/mapLayerRegistry (resolveCanonicalId)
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
 *   - Default viewport is City of Cape Town urban center (lat -33.9249, lng 18.4241, zoom 14)
 *   - Default layers are canonical ids erf_boundaries/zoning_dms (P2);
 *     legacy wcgp-cadastre-vector/wcgp-zoning(-raster) ids migrate on read
 *   - Conflict winner: Firestore userPreferences/{uid} (useLayerPreferences)
 *     wins over this localStorage snapshot. MapPage seeds useState from
 *     here, then overwrites with Firestore layerPrefs once profile/prefs
 *     load — local edits debounce back to both stores (2000ms guards).
 *   - Deduplicate activeLayers on read to eliminate React duplicate key errors
 *   - 2026-12-11: Replaced render-phase use-debounce with effect-driven useDebouncedValue to eliminate React 19 unmounted-fiber state update warnings.
 *   - Uses registry-backed resolveCanonicalId to canonicalize all layer aliases
 *     (including zonation_overlay -> zoning_overlay).
 *
 * AI AGENT NOTES:
 *   - localStorage guards for SSR/undefined-window environments.
 *   - Emit canonical ids only; map any new legacy alias in
 *     migrateLegacyLayerId before returning persisted state.
 *   - Do not change the conflict order here: Firestore userPreferences is
 *     the cross-device source of truth, localStorage is the offline seed.
 * ============================================================
 */
import { useEffect, useCallback, useRef } from 'react';
import { useDebouncedValue } from './useDebouncedValue';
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
  baseMap: 'hybrid',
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
        activeLayers: Array.from(
          new Set((parsed.activeLayers as string[]).map(migrateLegacyLayerId))
        ),
        baseMap: parsed.baseMap || 'hybrid',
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
    const keysToRemove = Object.keys(localStorage).filter((k) =>
      k.startsWith('capewise_layer_prefs_')
    );
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch (err) {
    console.warn('clearAllMapLocalState localStorage failed:', err);
  }
  // Clear IndexedDB stores (best-effort async — not awaited on logout)
  clearAllLocalPreferences().catch((err) => console.warn('clearAllMapLocalState IDB failed:', err));
}

export interface UseMapSessionPersistenceOptions {
  writeEnabled?: boolean;
}

/**
 * Custom hook to automatically persist and restore map center, zoom level, and enabled layers to localStorage.
 */
export function useMapSessionPersistence(
  currentState?: MapSessionState | null,
  options?: UseMapSessionPersistenceOptions
) {
  const writeEnabled = options?.writeEnabled ?? true;
  const debouncedState = useDebouncedValue(currentState, 1000);
  const isFirstRender = useRef(true);

  // Auto-save debounced state to LocalStorage
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }

    if (!writeEnabled) {
      return;
    }

    if (typeof window !== 'undefined' && debouncedState) {
      try {
        const sanitizedState = {
          ...debouncedState,
          schemaVersion: SCHEMA_VERSION,
          activeLayers: Array.from(
            new Set((debouncedState.activeLayers || []).map(migrateLegacyLayerId))
          ),
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitizedState));
      } catch (err) {
        console.error('Failed to save map session state to localStorage:', err);
      }
    }
  }, [debouncedState, writeEnabled]);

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
