/**
 * ============================================================
 * FILE: src/lib/mapLocalStateCleanup.ts
 * PURPOSE:
 *   Standalone local storage & IndexedDB cleanup helper for map session
 *   state. Extracted from `useMapSessionPersistence.ts` so `AuthContext`
 *   can clear local map state on logout without statically importing
 *   `mapLayerRegistry.ts` or `coctHeritageBoundaries.ts` into the public
 *   entry bundle.
 *
 * RESPONSIBILITIES:
 *   - Remove `capewise_map_session_state` and `capewise_layer_prefs_*`
 *     entries from `localStorage`
 *   - Trigger best-effort IndexedDB cleanup via `clearAllLocalPreferences`
 *
 * ARCHITECTURE ROLE:
 *   Zero-GIS-dependency storage cleanup utility shared by `AuthContext`
 *   and `useMapSessionPersistence`.
 *
 * DEPENDENCIES:
 *   - @/utils/preferencesIndexedDB (clearAllLocalPreferences)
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
export function clearAllMapLocalState(): void {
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
  // Clear IndexedDB stores (best-effort async — not awaited on logout)
  clearAllLocalPreferences().catch((err) =>
    console.warn('clearAllMapLocalState IDB failed:', err)
  );
}
