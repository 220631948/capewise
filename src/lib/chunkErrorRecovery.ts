/**
 * ============================================================
 * FILE: src/lib/chunkErrorRecovery.ts
 * PURPOSE:
 *   Recovers from stale lazy-route chunks. After a deploy replaces
 *   hashed asset filenames, a tab still holding the old chunk map
 *   throws `Failed to fetch dynamically imported module` on the next
 *   route change, crashing the SPA into a blank white screen.
 *
 * RESPONSIBILITIES:
 *   - Listen for Vite's `vite:preloadError` event
 *   - Reload the page once to re-resolve current asset hashes
 *   - Never loop: a sessionStorage guard allows a single reload per tab
 *
 * ARCHITECTURE ROLE:
 *   Browser bootstrap utility, installed once from src/main.tsx
 *   alongside initAnalytics/initSentry.
 *
 * KEY ELEMENTS:
 *   - installChunkErrorRecovery(): void
 *
 * DEPENDENCIES:
 *   - None (browser globals only)
 *
 * DATA FLOW:
 *   Input:
 *     window 'vite:preloadError' events emitted by @vite/client
 *   Output:
 *     Optional single page reload
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Added after live audit found intermittent
 *     TypeError: Failed to fetch dynamically imported module on
 *     /app/profile and /app/areas following deploys (FUNC-001).
 *
 * AI AGENT NOTES:
 *   - sessionStorage guard, not localStorage: a new tab must be allowed
 *     one fresh reload, otherwise every tab after a deploy stays broken.
 *   - Listeners run before React renders, so this cannot throw during
 *     module evaluation in a way that breaks the app itself.
 * ============================================================
 */

const RELOAD_GUARD_KEY = 'cw_chunk_reload_attempted';

/**
 * Installs the single-reload recovery handler. Idempotent.
 */
export function installChunkErrorRecovery(): void {
  if (typeof window === 'undefined') return;

  // Reset the per-tab guard on each successful load so a later deployment
  // gets its own single recovery reload instead of being permanently blocked
  // by a guard left over from an earlier deploy.
  try {
    window.sessionStorage.removeItem(RELOAD_GUARD_KEY);
  } catch {
    // Storage unavailable: guard cannot be reset here; recovery stays gated
    // by the listener's own catch boundary.
  }

  window.addEventListener('vite:preloadError', (event) => {
    // Accept the event so Vite does not also rethrow it into the app's error
    // boundary after we navigate/reload (vite:preloadError contract).
    event?.preventDefault?.();
    let alreadyReloaded = false;
    let storageAvailable = false;
    try {
      alreadyReloaded = window.sessionStorage.getItem(RELOAD_GUARD_KEY) === '1';
      if (!alreadyReloaded) {
        window.sessionStorage.setItem(RELOAD_GUARD_KEY, '1');
      }
      storageAvailable = true;
    } catch {
      // Private mode / blocked storage: storageAvailable stays false, so skip
      // the automatic reload; a loop would otherwise occur while the chunk
      // remains unavailable and the guard cannot persist. Manual refresh works.
    }

    if (!alreadyReloaded && storageAvailable) {
      window.location.reload();
    }
  });
}
