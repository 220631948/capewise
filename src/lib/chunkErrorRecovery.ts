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

const CHUNK_ERROR_PATTERNS = [
  'failed to fetch dynamically imported module',
  'importing a module script failed',
  'chunkloaderror',
  'loading chunk',
  'loading css chunk',
];

/**
 * Returns true when an error indicates a failed dynamic import / stale Vite chunk.
 */
export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const text =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : String(error);
  const lower = text.toLowerCase();
  return CHUNK_ERROR_PATTERNS.some((pattern) => lower.includes(pattern));
}

/**
 * Returns true if this tab has already attempted the automatic single-reload guard.
 */
export function hasAttemptedChunkReload(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(RELOAD_GUARD_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Installs the single-reload recovery handler. Idempotent.
 */
export function installChunkErrorRecovery(): void {
  if (typeof window === 'undefined') return;

  window.addEventListener('vite:preloadError', () => {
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
