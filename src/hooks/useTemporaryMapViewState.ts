/**
 * ============================================================
 * FILE: src/hooks/useTemporaryMapViewState.ts | PURPOSE: Single-slot temporary map view state persisted to localStorage (not Firestore). Restores the last map viewport (center, zoom, pitch, bearing, mapType, 3D) so a user can return to the same map state on the next visit without bookmarking or saving a project. Writes only on explicit user actions (layer toggle), never on pan/zoom. | LAST-VERIFIED: 2026-11-08 | CHANGE NOTES: Created to replace per-visit Firestore autosave (useAutoSaveProjectMap) with a single localStorage slot per AGENTS.md §7 design tokens and the 10-core-UI-state contract.
 * ============================================================
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export interface TempMapViewState {
  longitude: number;
  latitude: number;
  zoom: number;
  pitch?: number;
  bearing?: number;
  mapType?: string;
  is3D?: boolean;
}

const TEMP_MAP_STATE_KEY = 'capewise_temp_mapview_state';

/**
 * Hook that persists a single temporary map view state to localStorage.
 * Intended for layer-toggle / explicit user actions only — NOT for pan/zoom
 * autosave. Restored on map mount when no saved map / session state is present.
 */
export function useTemporaryMapViewState() {
  const [tempState, setTempState] = useState<TempMapViewState | null>(null);
  const isInitializedRef = useRef(false);

  // Load the persisted temp state once on mount.
  useEffect(() => {
    if (isInitializedRef.current) return;
    try {
      const raw = localStorage.getItem(TEMP_MAP_STATE_KEY);
      if (raw) {
        setTempState(JSON.parse(raw));
      }
    } catch {
      // localStorage unavailable or malformed — treat as no temp state.
    }
    isInitializedRef.current = true;
  }, []);

  const saveTempMapViewState = useCallback((state: TempMapViewState) => {
    try {
      localStorage.setItem(TEMP_MAP_STATE_KEY, JSON.stringify(state));
      setTempState(state);
    } catch {
      // localStorage unavailable — silently skip.
    }
  }, []);

  const clearTempMapViewState = useCallback(() => {
    try {
      localStorage.removeItem(TEMP_MAP_STATE_KEY);
      setTempState(null);
    } catch {
      // silently skip.
    }
  }, []);

  return { tempState, saveTempMapViewState, clearTempMapViewState };
}
