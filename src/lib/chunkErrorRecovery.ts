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
 *   - Listen for Vite's `vite:preloadError` event and `unhandledrejection`
 *     events whose reason matches a dynamic-import chunk failure
 *   - Reload the page once to re-resolve current asset hashes
 *   - Never loop: a sessionStorage guard allows a single reload per boot
 *   - Clear the sessionStorage guard after a post-boot settling window so
 *     long-lived tabs can auto-recover across subsequent deploys
 *
 * ARCHITECTURE ROLE:
 *   Browser bootstrap utility, installed once from src/main.tsx
 *   alongside initAnalytics/initSentry.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_GUARD_RESET_DELAY_MS
 *   - isChunkLoadError(error): boolean
 *   - hasAttemptedChunkReload(): boolean
 *   - installChunkErrorRecovery(options?): void
 *
 * DEPENDENCIES:
 *   - None (browser globals only)
 *
 * DATA FLOW:
 *   Input:
 *     window 'vite:preloadError' events emitted by @vite/client
 *     window 'unhandledrejection' events for dynamic import() failures
 *   Output:
 *     Optional single page reload and post-boot guard cleanup
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Added after live audit found intermittent
 *     TypeError: Failed to fetch dynamically imported module on
 *     /app/profile and /app/areas following deploys (FUNC-001).
 *   - 2026-12-28: Made installation idempotent per window, added
 *     post-boot guard reset after a settling window (canceled if a chunk
 *     error recurs during boot), and added unhandledrejection handling
 *     for dynamic imports outside Vite preload helpers.
 *
 * AI AGENT NOTES:
 *   - sessionStorage guard, not localStorage: a new tab must be allowed
 *     one fresh reload, otherwise every tab after a deploy stays broken.
 *   - Do not clear the guard synchronously at module load: error boundaries
 *     read hasAttemptedChunkReload() when a post-reload chunk error fails
 *     immediately during initial boot.
 *   - Listeners run before React renders, so this cannot throw during
 *     module evaluation in a way that breaks the app itself.
 * ============================================================
 */

const RELOAD_GUARD_KEY = 'cw_chunk_reload_attempted';

/**
 * Post-boot settling window before clearing the single-reload guard.
 * Long enough for immediate post-reload chunk errors to stay loop-guarded
 * and show post-refresh error boundary copy, short enough for long-lived tabs
 * to auto-recover on future deploys.
 */
export const DEFAULT_GUARD_RESET_DELAY_MS = 10_000;

export interface InstallChunkErrorRecoveryOptions {
  /** Override the post-boot guard clearing delay (ms). Primarily for tests. */
  resetDelayMs?: number;
}

type TimerHandle = ReturnType<typeof setTimeout>;

const installedWindows = new WeakSet<object>();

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

function unrefIfPossible(timer: TimerHandle): void {
  if (
    typeof timer === 'object' &&
    timer !== null &&
    'unref' in timer &&
    typeof timer.unref === 'function'
  ) {
    timer.unref();
  }
}

/**
 * Attempts a guarded single page reload on a stale-chunk error.
 * Returns true if a reload was initiated, false if suppressed (already
 * reloaded or sessionStorage unavailable).
 */
function attemptChunkReload(
  targetWindow: Window,
  cancelPendingGuardReset: () => void,
): boolean {
  cancelPendingGuardReset();

  let alreadyReloaded = false;
  let storageAvailable = false;
  try {
    alreadyReloaded = targetWindow.sessionStorage.getItem(RELOAD_GUARD_KEY) === '1';
    if (!alreadyReloaded) {
      targetWindow.sessionStorage.setItem(RELOAD_GUARD_KEY, '1');
    }
    storageAvailable = true;
  } catch {
    // Private mode / blocked storage: storageAvailable stays false, so skip
    // the automatic reload; a loop would otherwise occur while the chunk
    // remains unavailable and the guard cannot persist. Manual refresh works.
  }

  if (!alreadyReloaded && storageAvailable) {
    targetWindow.location.reload();
    return true;
  }

  return false;
}

/**
 * Installs the single-reload recovery handlers for Vite preload errors and
 * unhandled dynamic-import rejections, and schedules post-boot guard cleanup
 * after a healthy settling window. Idempotent per window.
 */
export function installChunkErrorRecovery(
  options?: InstallChunkErrorRecoveryOptions,
): void {
  if (typeof window === 'undefined') return;

  const targetWindow = window;
  if (installedWindows.has(targetWindow)) return;
  installedWindows.add(targetWindow);

  const rawDelay = options?.resetDelayMs;
  const resetDelayMs =
    typeof rawDelay === 'number' && Number.isFinite(rawDelay)
      ? Math.max(0, rawDelay)
      : DEFAULT_GUARD_RESET_DELAY_MS;

  let pendingResetTimer: TimerHandle | null = null;

  const cancelPendingGuardReset = (): void => {
    if (pendingResetTimer === null) return;
    if (typeof targetWindow.clearTimeout === 'function') {
      targetWindow.clearTimeout(pendingResetTimer as unknown as number);
    } else {
      clearTimeout(pendingResetTimer);
    }
    pendingResetTimer = null;
  };

  if (hasAttemptedChunkReload()) {
    const clearGuard = (): void => {
      pendingResetTimer = null;
      try {
        targetWindow.sessionStorage.removeItem(RELOAD_GUARD_KEY);
      } catch {
        // Ignore storage errors during cleanup.
      }
    };

    if (typeof targetWindow.setTimeout === 'function') {
      pendingResetTimer = targetWindow.setTimeout(clearGuard, resetDelayMs) as unknown as TimerHandle;
    } else {
      pendingResetTimer = setTimeout(clearGuard, resetDelayMs);
    }
    unrefIfPossible(pendingResetTimer);
  }

  targetWindow.addEventListener('vite:preloadError', (event?: Event) => {
    if (attemptChunkReload(targetWindow, cancelPendingGuardReset)) {
      event?.preventDefault?.();
    }
  });

  targetWindow.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    if (!isChunkLoadError(event?.reason)) return;
    if (attemptChunkReload(targetWindow, cancelPendingGuardReset)) {
      event?.preventDefault?.();
    }
  });
}
