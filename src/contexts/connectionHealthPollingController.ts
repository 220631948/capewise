/**
 * ============================================================
 * FILE: src/contexts/connectionHealthPollingController.ts
 * PURPOSE:
 *   Visibility-gated, cooldown-throttled health polling controller with
 *   tracked idle callback / fallback timeout handles for ConnectionHealthContext.
 *
 * RESPONSIBILITIES:
 *   - Gate automatic health probes on tab visibility (`document.hidden` and
 *     `document.visibilityState`) so hidden tabs issue zero background probes
 *   - Pause the 5-minute polling interval and cancel any pending
 *     `requestIdleCallback` or `setTimeout` handle when the tab hides
 *   - Track the most recent idle callback or fallback timeout handle in a
 *     mutable slot, cancelling any prior unexecuted handle before scheduling
 *     a new one and on cleanup
 *   - Resume the 5-minute interval when the tab becomes visible and schedule
 *     an idle-deferred refresh only when at least 5 minutes have elapsed since
 *     the last completed check (or when an `online` reconnect was deferred)
 *   - Gate automatic `window` `online` reconnect refreshes on tab visibility,
 *     deferring refresh until the tab becomes visible
 *
 * ARCHITECTURE ROLE:
 *   Pure, DOM-injectable controller consumed by `ConnectionHealthProvider` in
 *   `src/contexts/ConnectionHealthContext.tsx` and verified by unit tests in
 *   `src/contexts/__tests__/ConnectionHealthPollingController.test.ts`.
 *
 * KEY ELEMENTS:
 *   - HEALTH_POLL_INTERVAL_MS, HEALTH_POLL_COOLDOWN_MS
 *   - HEALTH_IDLE_TIMEOUT_MS, HEALTH_IDLE_FALLBACK_DELAY_MS
 *   - isDocumentVisible (re-exported from ./authRefreshController)
 *   - createHealthPollingController
 *
 * DEPENDENCIES:
 *   - ./authRefreshController (isDocumentVisible, VisibilityDocumentLike, MutableRefLike)
 *   - Browser DOM event/timer interfaces (optional / injectable for unit testing)
 *
 * DATA FLOW:
 *   Input: visibilitychange, online, interval, and idle/timeout callbacks
 *   Output: visibility- and cooldown-gated invocations of onCheck
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to replace unconditional 5-minute polling and
 *     untracked idle callback handles in ConnectionHealthContext.tsx.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of React and Firebase imports so it can be
 *     unit-tested deterministically with fake clocks and mock DOM targets.
 * ============================================================
 */

import {
  isDocumentVisible,
  type MutableRefLike,
  type VisibilityDocumentLike,
} from './authRefreshController';

export { isDocumentVisible, type MutableRefLike, type VisibilityDocumentLike };

export const HEALTH_POLL_INTERVAL_MS = 5 * 60 * 1000;
export const HEALTH_POLL_COOLDOWN_MS = 5 * 60 * 1000;
export const HEALTH_IDLE_TIMEOUT_MS = 8000;
export const HEALTH_IDLE_FALLBACK_DELAY_MS = 4000;

export type IdleCallbackFn = (
  callback: () => void,
  options?: { timeout?: number },
) => number;

export type CancelIdleCallbackFn = (id: number) => void;

export interface HealthPollingWindowLike {
  addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  requestIdleCallback?: IdleCallbackFn;
  cancelIdleCallback?: CancelIdleCallbackFn;
}

export interface HealthPollingControllerOptions {
  onCheck: () => Promise<void>;
  intervalMs?: number;
  cooldownMs?: number;
  idleTimeoutMs?: number;
  fallbackDelayMs?: number;
  now?: () => number;
  doc?: VisibilityDocumentLike | null;
  win?: HealthPollingWindowLike | null;
  lastCheckedAtRef?: MutableRefLike<number>;
  inFlightRef?: MutableRefLike<Promise<void> | null>;
  setIntervalFn?: (callback: () => void, ms: number) => ReturnType<typeof setInterval>;
  clearIntervalFn?: (id: ReturnType<typeof setInterval>) => void;
  setTimeoutFn?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (id: ReturnType<typeof setTimeout>) => void;
  requestIdleCallbackFn?: IdleCallbackFn | null;
  cancelIdleCallbackFn?: CancelIdleCallbackFn | null;
}

export interface HealthPollingController {
  start: () => () => void;
  triggerCheck: (options?: { force?: boolean }) => Promise<void>;
  hasPendingIdleCheck: () => boolean;
  isIntervalActive: () => boolean;
  isInFlight: () => boolean;
  getLastCheckedAt: () => number;
}

type PendingIdleHandle =
  | { kind: 'idle'; id: number }
  | { kind: 'timeout'; id: ReturnType<typeof setTimeout> };

/**
 * Creates a visibility-gated, cooldown-throttled health polling controller
 * that tracks and cancels every pending idle callback or fallback timeout
 * handle across ticks, visibility changes, and disposal.
 */
export function createHealthPollingController(
  options: HealthPollingControllerOptions,
): HealthPollingController {
  const {
    onCheck,
    intervalMs = HEALTH_POLL_INTERVAL_MS,
    cooldownMs = HEALTH_POLL_COOLDOWN_MS,
    idleTimeoutMs = HEALTH_IDLE_TIMEOUT_MS,
    fallbackDelayMs = HEALTH_IDLE_FALLBACK_DELAY_MS,
    now = () => Date.now(),
    lastCheckedAtRef = { current: 0 },
    inFlightRef = { current: null },
    setIntervalFn = (cb, ms) => setInterval(cb, ms),
    clearIntervalFn = (id) => clearInterval(id),
    setTimeoutFn = (cb, ms) => setTimeout(cb, ms),
    clearTimeoutFn = (id) => clearTimeout(id),
  } = options;

  const doc =
    options.doc !== undefined
      ? options.doc
      : typeof document !== 'undefined'
        ? document
        : null;

  const win =
    options.win !== undefined
      ? options.win
      : typeof window !== 'undefined'
        ? (window as unknown as HealthPollingWindowLike)
        : null;

  const resolveRequestIdleCallback = (): IdleCallbackFn | null => {
    if (options.requestIdleCallbackFn !== undefined) {
      return options.requestIdleCallbackFn;
    }
    if (win && typeof win.requestIdleCallback === 'function') {
      return (cb, opts) => win.requestIdleCallback!(cb, opts);
    }
    return null;
  };

  const resolveCancelIdleCallback = (): CancelIdleCallbackFn | null => {
    if (options.cancelIdleCallbackFn !== undefined) {
      return options.cancelIdleCallbackFn;
    }
    if (win && typeof win.cancelIdleCallback === 'function') {
      return (id) => win.cancelIdleCallback!(id);
    }
    return null;
  };

  let intervalId: ReturnType<typeof setInterval> | null = null;
  let pendingIdleHandle: PendingIdleHandle | null = null;
  let pendingOnlineRefresh = false;
  let disposed = false;

  const cancelPendingIdleCheck = () => {
    if (!pendingIdleHandle) return;
    const handle = pendingIdleHandle;
    pendingIdleHandle = null;
    if (handle.kind === 'idle') {
      const cancelIdle = resolveCancelIdleCallback();
      if (cancelIdle) {
        try {
          cancelIdle(handle.id);
        } catch {
          // Ignore browser-specific cancelIdleCallback errors on stale handles.
        }
      }
    } else {
      clearTimeoutFn(handle.id);
    }
  };

  const hasCooldownElapsed = (): boolean => {
    const lastCheckedAt = lastCheckedAtRef.current;
    return lastCheckedAt === 0 || now() - lastCheckedAt >= cooldownMs;
  };

  const triggerCheck = ({ force = false }: { force?: boolean } = {}): Promise<void> => {
    if (!force) {
      if (!isDocumentVisible(doc)) {
        return Promise.resolve();
      }
      if (!hasCooldownElapsed()) {
        return Promise.resolve();
      }
    } else {
      cancelPendingIdleCheck();
    }

    if (inFlightRef.current) {
      return inFlightRef.current;
    }

    pendingOnlineRefresh = false;

    const checkPromise = (async () => {
      try {
        await onCheck();
      } finally {
        lastCheckedAtRef.current = now();
        if (inFlightRef.current === checkPromise) {
          inFlightRef.current = null;
        }
      }
    })();

    inFlightRef.current = checkPromise;
    return checkPromise;
  };

  const scheduleIdleCheck = ({ bypassCooldown = false }: { bypassCooldown?: boolean } = {}) => {
    if (disposed || !isDocumentVisible(doc)) {
      return;
    }

    // Cancel any previously scheduled, unexecuted idle callback or timeout
    // before scheduling a new one so handles never leak across ticks.
    cancelPendingIdleCheck();

    const executeScheduledCheck = (expectedHandle: PendingIdleHandle) => {
      if (pendingIdleHandle === expectedHandle) {
        pendingIdleHandle = null;
      }
      if (disposed || !isDocumentVisible(doc)) {
        return;
      }
      void triggerCheck({ force: bypassCooldown });
    };

    const requestIdle = resolveRequestIdleCallback();
    if (requestIdle) {
      const handle: PendingIdleHandle = { kind: 'idle', id: 0 };
      handle.id = requestIdle(() => executeScheduledCheck(handle), {
        timeout: idleTimeoutMs,
      });
      pendingIdleHandle = handle;
    } else {
      const handle: PendingIdleHandle = {
        kind: 'timeout',
        id: setTimeoutFn(() => executeScheduledCheck(handle), fallbackDelayMs),
      };
      pendingIdleHandle = handle;
    }
  };

  const stopInterval = () => {
    if (intervalId !== null) {
      clearIntervalFn(intervalId);
      intervalId = null;
    }
  };

  const startInterval = () => {
    if (disposed || intervalId !== null || !isDocumentVisible(doc)) {
      return;
    }
    intervalId = setIntervalFn(() => {
      if (disposed || !isDocumentVisible(doc)) {
        return;
      }
      scheduleIdleCheck();
    }, intervalMs);
  };

  const handleVisibilityChange = () => {
    if (disposed) return;
    if (isDocumentVisible(doc)) {
      startInterval();
      if (pendingOnlineRefresh) {
        scheduleIdleCheck({ bypassCooldown: true });
      } else if (hasCooldownElapsed()) {
        scheduleIdleCheck();
      }
    } else {
      stopInterval();
      cancelPendingIdleCheck();
    }
  };

  const handleOnline = () => {
    if (disposed) return;
    if (isDocumentVisible(doc)) {
      pendingOnlineRefresh = false;
      void triggerCheck({ force: true });
    } else {
      pendingOnlineRefresh = true;
    }
  };

  const start = () => {
    disposed = false;
    doc?.addEventListener('visibilitychange', handleVisibilityChange);
    win?.addEventListener('online', handleOnline);

    if (isDocumentVisible(doc)) {
      startInterval();
      if (pendingOnlineRefresh) {
        scheduleIdleCheck({ bypassCooldown: true });
      } else if (hasCooldownElapsed()) {
        scheduleIdleCheck();
      }
    }

    return () => {
      disposed = true;
      pendingOnlineRefresh = false;
      stopInterval();
      cancelPendingIdleCheck();
      doc?.removeEventListener('visibilitychange', handleVisibilityChange);
      win?.removeEventListener('online', handleOnline);
    };
  };

  return {
    start,
    triggerCheck,
    hasPendingIdleCheck: () => pendingIdleHandle !== null,
    isIntervalActive: () => intervalId !== null,
    isInFlight: () => inFlightRef.current !== null,
    getLastCheckedAt: () => lastCheckedAtRef.current,
  };
}
