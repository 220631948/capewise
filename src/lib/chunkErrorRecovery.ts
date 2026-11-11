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
const RECOVERY_BANNER_ID = 'cw-chunk-recovery-banner';

/**
 * Renders a visible manual recovery action once the automatic reload guard is
 * exhausted. Used so a later deployment that invalidates another chunk in the
 * same tab is not left silently stuck on an unresolved route.
 */
function showManualRecoveryBanner(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(RECOVERY_BANNER_ID)) return;

  const banner = document.createElement('div');
  banner.id = RECOVERY_BANNER_ID;
  banner.setAttribute('role', 'alert');
  banner.style.cssText = [
    'position:fixed', 'left:0', 'right:0', 'bottom:0', 'z-index:2147483647',
    'display:flex', 'align-items:center', 'justify-content:space-between',
    'gap:12px', 'padding:10px 16px',
    'background:#7f1d1d', 'color:#fff',
    'font:12px ui-sans-serif, system-ui, sans-serif',
  ].join(';');

  const text = document.createElement('span');
  text.textContent = 'A new version of CapeWise was deployed. Reload to continue.';

  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Reload';
  button.style.cssText = [
    'min-height:44px', 'padding:0 16px', 'border:1px solid rgba(255,255,255,0.4)',
    'border-radius:9999px', 'background:rgba(255,255,255,0.15)', 'color:#fff',
    'font:inherit', 'font-weight:700', 'cursor:pointer',
  ].join(';');
  button.addEventListener('click', () => window.location.reload());

  banner.append(text, button);
  document.body.appendChild(banner);
}

/**
 * Installs the single-reload recovery handler. Idempotent.
 */
export function installChunkErrorRecovery(): void {
  if (typeof window === 'undefined') return;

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
      return;
    }

    // Guard exhausted or storage unavailable: the guard stays persistent (no
    // blind reset), so expose a visible manual recovery path instead of
    // leaving the requested route silently unresolved.
    showManualRecoveryBanner();
  });
}
