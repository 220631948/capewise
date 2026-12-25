/**
 * ============================================================
 * FILE: src/contexts/authRefreshController.ts
 * PURPOSE:
 *   Visibility-gated, cooldown-throttled, concurrency-safe controller and
 *   effective-claims equality helpers for Firebase Auth custom-claim refreshes.
 *
 * RESPONSIBILITIES:
 *   - Compare effective authorization fields (`role`, `tenantId`, `superadmin`,
 *     `isSuperAdmin`, and `sub` / `user_id`) to avoid redundant state updates
 *     and consumer re-renders when refreshed claims are unchanged
 *   - Gate background claim refreshes on tab visibility (`document.hidden` and
 *     `document.visibilityState`) so hidden tabs issue zero forced token calls
 *   - Enforce a 5-minute cooldown window and visible-only timer for active tabs
 *   - Deduplicate concurrent refresh triggers with an in-flight promise guard
 *   - Cleanly dispose `visibilitychange`, `focus`, and interval listeners
 *
 * ARCHITECTURE ROLE:
 *   Pure controller utility consumed by `AuthProvider` in
 *   `src/contexts/AuthContext.tsx` and verified by unit tests in
 *   `src/contexts/__tests__/AuthRefreshController.test.ts`.
 *
 * KEY ELEMENTS:
 *   - CLAIMS_REFRESH_COOLDOWN_MS, CLAIMS_REFRESH_INTERVAL_MS
 *   - areEffectiveAuthClaimsEqual
 *   - isDocumentVisible
 *   - createVisibilityGatedRefreshController
 *
 * DEPENDENCIES:
 *   - Browser DOM event interfaces (optional / injectable for unit testing)
 *
 * DATA FLOW:
 *   Input: visibility/focus/timer events and explicit refresh triggers
 *   Output: deduplicated, visibility- and cooldown-gated invocations of onRefresh
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to replace unconditional 30-second AuthContext polling
 *     with visibility-gated refreshes, a 5-minute cooldown, concurrency
 *     deduplication, and effective-claims equality comparison.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of Firebase/React imports so it can be unit-tested
 *     deterministically with fake clocks and mock DOM targets.
 * ============================================================
 */

export const CLAIMS_REFRESH_COOLDOWN_MS = 5 * 60 * 1000;
export const CLAIMS_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

export interface VisibilityDocumentLike {
  hidden?: boolean;
  visibilityState?: string;
  addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
}

export interface FocusWindowLike {
  addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
}

export interface MutableRefLike<T> {
  current: T;
}

export interface VisibilityGatedRefreshControllerOptions {
  onRefresh: () => Promise<void>;
  cooldownMs?: number;
  intervalMs?: number;
  now?: () => number;
  doc?: VisibilityDocumentLike | null;
  win?: FocusWindowLike | null;
  inFlightRef?: MutableRefLike<Promise<void> | null>;
  lastRefreshAtRef?: MutableRefLike<number>;
  setIntervalFn?: (callback: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (id: ReturnType<typeof setInterval>) => void;
}

export interface VisibilityGatedRefreshController {
  triggerRefresh: (options?: { force?: boolean }) => Promise<void>;
  start: () => () => void;
  isInFlight: () => boolean;
  getLastRefreshAt: () => number;
}

/**
 * Compares the effective authorization fields between two Firebase ID token
 * claim payloads. Ignores volatile JWT metadata (`iat`, `exp`, `auth_time`) so
 * unchanged role/tenant/identity claims do not trigger React state updates or
 * Zustand store notifications.
 */
export function areEffectiveAuthClaimsEqual(
  prev: Record<string, unknown> | null | undefined,
  next: Record<string, unknown> | null | undefined
): boolean {
  if (prev === next) return true;
  if (!prev || !next) return false;

  const prevSubject = prev.sub ?? prev.user_id ?? null;
  const nextSubject = next.sub ?? next.user_id ?? null;

  return (
    (prev.role ?? null) === (next.role ?? null) &&
    (prev.tenantId ?? null) === (next.tenantId ?? null) &&
    (prev.superadmin === true) === (next.superadmin === true) &&
    (prev.isSuperAdmin === true) === (next.isSuperAdmin === true) &&
    prevSubject === nextSubject
  );
}

/**
 * Returns true only when a browser document is present and actively visible.
 * Treats `document.hidden === true` or any non-`'visible'` `visibilityState`
 * as hidden so background tabs never issue forced token refresh requests.
 */
export function isDocumentVisible(
  doc: Pick<VisibilityDocumentLike, 'hidden' | 'visibilityState'> | null | undefined
): boolean {
  if (!doc) return false;
  if (doc.hidden === true) return false;
  if (typeof doc.visibilityState === 'string') {
    return doc.visibilityState === 'visible';
  }
  return true;
}

/**
 * Creates a visibility-gated, cooldown-throttled, concurrency-deduplicated
 * refresh controller for active authenticated sessions.
 */
export function createVisibilityGatedRefreshController(
  options: VisibilityGatedRefreshControllerOptions
): VisibilityGatedRefreshController {
  const {
    onRefresh,
    cooldownMs = CLAIMS_REFRESH_COOLDOWN_MS,
    intervalMs = CLAIMS_REFRESH_INTERVAL_MS,
    now = () => Date.now(),
    doc = typeof document !== 'undefined' ? document : null,
    win = typeof window !== 'undefined' ? window : null,
    inFlightRef = { current: null },
    lastRefreshAtRef = { current: 0 },
    setIntervalFn = (cb, ms) => setInterval(cb, ms),
    clearIntervalFn = (id) => clearInterval(id),
  } = options;

  let intervalId: ReturnType<typeof setInterval> | null = null;
  let disposed = false;

  const triggerRefresh = ({ force = false }: { force?: boolean } = {}): Promise<void> => {
    if (!force) {
      if (!isDocumentVisible(doc)) {
        return Promise.resolve();
      }
      const lastRefreshAt = lastRefreshAtRef.current;
      if (lastRefreshAt > 0 && now() - lastRefreshAt < cooldownMs) {
        return Promise.resolve();
      }
    }

    if (inFlightRef.current) {
      return inFlightRef.current;
    }

    let refreshPromise: Promise<void> | null = null;
    refreshPromise = (async () => {
      try {
        await onRefresh();
      } finally {
        lastRefreshAtRef.current = now();
        if (inFlightRef.current === refreshPromise) {
          inFlightRef.current = null;
        }
      }
    })();

    inFlightRef.current = refreshPromise;
    return refreshPromise;
  };

  const stopTimer = () => {
    if (intervalId !== null) {
      clearIntervalFn(intervalId);
      intervalId = null;
    }
  };

  const startTimer = () => {
    if (disposed || intervalId !== null || !isDocumentVisible(doc)) {
      return;
    }
    intervalId = setIntervalFn(() => {
      void triggerRefresh();
    }, intervalMs);
  };

  const handleVisibilityChange = () => {
    if (disposed) return;
    if (isDocumentVisible(doc)) {
      startTimer();
      void triggerRefresh();
    } else {
      stopTimer();
    }
  };

  const handleFocus = () => {
    if (disposed) return;
    if (isDocumentVisible(doc)) {
      startTimer();
      void triggerRefresh();
    }
  };

  const start = () => {
    disposed = false;
    doc?.addEventListener('visibilitychange', handleVisibilityChange);
    win?.addEventListener('focus', handleFocus);
    if (isDocumentVisible(doc)) {
      startTimer();
    }

    return () => {
      disposed = true;
      stopTimer();
      doc?.removeEventListener('visibilitychange', handleVisibilityChange);
      win?.removeEventListener('focus', handleFocus);
    };
  };

  return {
    triggerRefresh,
    start,
    isInFlight: () => inFlightRef.current !== null,
    getLastRefreshAt: () => lastRefreshAtRef.current,
  };
}
