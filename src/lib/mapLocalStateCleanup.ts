/**
 * ============================================================
 * FILE: src/lib/mapLocalStateCleanup.ts
 * PURPOSE:
 *   Standalone local storage and IndexedDB cleanup helper for map session
 *   state on logout. Extracted from useMapSessionPersistence.ts so
 *   AuthContext can purge local map state without pulling the GIS
 *   mapLayerRegistry into the public landing bundle.
 *
 * RESPONSIBILITIES:
 *   - Export MAP_SESSION_STORAGE_KEY shared with useMapSessionPersistence
 *   - Remove persisted map session and per-UID layer preference keys from localStorage
 *   - Trigger best-effort async cleanup of IndexedDB preference stores
 *
 * ARCHITECTURE ROLE:
 *   Lightweight leaf storage helper consumed by AuthContext (on logout)
 *   and re-exported by useMapSessionPersistence for backwards compatibility.
 *
 * KEY ELEMENTS:
 *   - MAP_SESSION_STORAGE_KEY
 *   - clearAllMapLocalState()
 *
 * DEPENDENCIES:
 *   - @/utils/preferencesIndexedDB (clearAllLocalPreferences)
 *
 * DATA FLOW:
 *   Input: none (browser localStorage + IndexedDB)
 *   Output: clears local map state keys and IndexedDB preference stores
 *
 * CHANGE NOTES:
 *   - Extracted from src/hooks/useMapSessionPersistence.ts to sever the
 *     static import chain from AuthContext -> mapLayerRegistry -> coctHeritageBoundaries.
 *
 * AI AGENT NOTES:
 *   - Never import src/registry/mapLayerRegistry.ts or any GIS module here.
 * ============================================================
 */
import { clearAllLocalPreferences } from '@/utils/preferencesIndexedDB';

export const MAP_SESSION_STORAGE_KEY = 'capewise_map_session_state';

/**
 * Clears ALL local map state for the current device — called on logout
 * to prevent cross-user state bleed on shared devices (Decision A, 2026-09-28).
 * Clears: localStorage capewise_map_session_state, all capewise_layer_prefs_*
 * keys, and both IndexedDB stores (layer_preferences + sync_queue).
 */
export async function clearAllMapLocalState(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(MAP_SESSION_STORAGE_KEY);
    // Remove all UID-scoped layer preference caches
    const keysToRemove = Object.keys(localStorage)
      .filter((k) => k.startsWith('capewise_layer_prefs_'));
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch (err) {
    console.warn('clearAllMapLocalState localStorage failed:', err);
  }
  // Clear IndexedDB stores (best-effort async — awaited on logout)
  try {
    await clearAllLocalPreferences();
  } catch (err) {
    console.warn('clearAllMapLocalState IDB failed:', err);
  }
}
