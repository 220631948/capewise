/**
 * ============================================================
 * FILE: src/utils/mapLocalStateCleanup.ts
 * PURPOSE:
 *   Standalone, lightweight cleanup helper for local map session and layer
 *   preference state. Extracted from src/hooks/useMapSessionPersistence.ts so
 *   AuthContext can clear local map storage on sign-out without pulling the
 *   GIS layer registry (mapLayerRegistry + coctHeritageBoundaries) into the
 *   public landing bundle.
 *
 * RESPONSIBILITIES:
 *   - Define and export STORAGE_KEY ('capewise_map_session_state')
 *   - Remove capewise_map_session_state and all capewise_layer_prefs_* keys
 *     from localStorage
 *   - Trigger best-effort async cleanup of IndexedDB layer preferences and
 *     sync queue stores via clearAllLocalPreferences()
 *
 * ARCHITECTURE ROLE:
 *   Shared storage cleanup utility consumed directly by AuthContext on logout
 *   and re-exported by src/hooks/useMapSessionPersistence.ts for backward
 *   compatibility.
 *
 * KEY ELEMENTS:
 *   - STORAGE_KEY
 *   - clearAllMapLocalState()
 *
 * DEPENDENCIES:
 *   - @/utils/preferencesIndexedDB (clearAllLocalPreferences)
 *
 * DATA FLOW:
 *   Input:  None (reads window.localStorage and IndexedDB)
 *   Output: Removes persisted map session and per-user layer preference state
 *
 * CHANGE NOTES:
 *   - Extracted from src/hooks/useMapSessionPersistence.ts to break the static
 *     AuthContext -> useMapSessionPersistence -> mapLayerRegistry ->
 *     coctHeritageBoundaries import chain on public routes.
 *   - Preserves exact localStorage key names ('capewise_map_session_state' and
 *     'capewise_layer_prefs_*') and non-blocking IndexedDB cleanup semantics.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of GIS/registry/map imports; only
 *     preferencesIndexedDB may be imported here.
 * ============================================================
 */
import { clearAllLocalPreferences } from '@/utils/preferencesIndexedDB';

export const STORAGE_KEY = 'capewise_map_session_state';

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
