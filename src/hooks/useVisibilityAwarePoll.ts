/**
 * ============================================================
 * FILE: src/hooks/useVisibilityAwarePoll.ts
 * PURPOSE:
 *   Shared React hook providing sequential, single-flight, visibility-aware
 *   polling with per-attempt AbortController cancellation, bounded exponential
 *   backoff, attempt/elapsed-time caps, and coalesced manual rechecks.
 *
 * RESPONSIBILITIES:
 *   - Execute async poll callbacks sequentially via setTimeout after each
 *     attempt settles so at most one request is in flight at any time
 *   - Create and manage an AbortController per poll attempt and abort on stop,
 *     key change, disabled state, manual restart, or unmount
 *   - Pause scheduled timers while document.hidden is true and trigger an
 *     immediate check when visibilitychange reports a visible document
 *   - Apply bounded exponential backoff (capped at <= 8000ms) alongside
 *     configurable maxAttempts and maxElapsedMs limits
 *   - Expose recheckNow() to cancel pending timers and coalesce in-flight
 *     checks without overlapping background polls
 *
 * ARCHITECTURE ROLE:
 *   Shared polling primitive consumed by billing and checkout flows
 *   (useBillingEntitlementCore and CommercialSuccessPage) to prevent
 *   setInterval livelocks and hidden-tab background traffic.
 *
 * KEY ELEMENTS:
 *   - useVisibilityAwarePoll
 *   - isAbortError
 *   - computeBackoffDelayMs
 *   - PollDirective, PollStopReason
 *   - UseVisibilityAwarePollOptions, UseVisibilityAwarePollResult
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useRef, useState)
 *
 * DATA FLOW:
 *   Input: UseVisibilityAwarePollOptions (pollFn, baseDelayMs, maxDelayMs,
 *     backoffFactor, maxAttempts, maxElapsedMs, enabled, key, immediate,
 *     onTimeout, onError, onStop)
 *   Output: UseVisibilityAwarePollResult (start, stop, recheckNow,
 *     isPolling, isInFlight)
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to unify visibility-aware checkout polling across
 *     useBillingEntitlementCore and CommercialSuccessPage.
 *
 * AI AGENT NOTES:
 *   - Keep maxDelayMs clamped at <= HARD_MAX_POLL_DELAY_MS (8000ms) so
 *     webhook confirmations remain responsive.
 *   - Treat AbortError as intentional cancellation; never forward it to onError.
 * ============================================================
 */

import { useCallback, useEffect, useRef, useState } from 'react';

export const DEFAULT_POLL_MAX_DELAY_MS = 8000;
export const HARD_MAX_POLL_DELAY_MS = 8000;
export const DEFAULT_POLL_BACKOFF_FACTOR = 1.5;

export type PollDirective = 'continue' | 'stop';

export type PollStopReason =
  | 'completed'
  | 'timeout'
  | 'error'
  | 'stopped'
  | 'unmounted'
  | 'key_changed';

export interface PollAttemptContext {
  signal: AbortSignal;
  attempt: number;
  elapsedMs: number;
}

export interface PollTimeoutInfo {
  attempts: number;
  elapsedMs: number;
}

export interface UseVisibilityAwarePollOptions {
  pollFn: (context: PollAttemptContext) => Promise<PollDirective>;
  baseDelayMs: number;
  maxDelayMs?: number;
  backoffFactor?: number;
  maxAttempts?: number;
  maxElapsedMs?: number;
  enabled?: boolean;
  key?: string | number;
  immediate?: boolean;
  now?: () => number;
  onTimeout?: (info: PollTimeoutInfo) => void;
  onError?: (error: unknown) => void;
  onStop?: (reason: PollStopReason) => void;
}

export interface StartPollOptions {
  immediate?: boolean;
}

export interface RecheckNowOptions {
  resetLimits?: boolean;
}

export interface UseVisibilityAwarePollResult {
  start: (options?: StartPollOptions) => Promise<PollStopReason>;
  stop: () => void;
  recheckNow: (options?: RecheckNowOptions) => Promise<void>;
  isPolling: boolean;
  isInFlight: boolean;
}

export function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError') {
    return true;
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return true;
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  ) {
    return true;
  }
  return false;
}

export function computeBackoffDelayMs(
  completedAttempts: number,
  baseDelayMs: number,
  maxDelayMs: number = DEFAULT_POLL_MAX_DELAY_MS,
  backoffFactor: number = DEFAULT_POLL_BACKOFF_FACTOR
): number {
  const safeBase = Math.max(0, baseDelayMs);
  const clampedMax = Math.max(safeBase, Math.min(maxDelayMs, HARD_MAX_POLL_DELAY_MS));
  const safeFactor = backoffFactor >= 1 ? backoffFactor : 1;
  const exponent = Math.max(0, completedAttempts - 1);
  const raw = Math.round(safeBase * Math.pow(safeFactor, exponent));
  return Math.min(clampedMax, raw);
}

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && Boolean(document.hidden);
}

type TimerHandle = ReturnType<typeof setTimeout> | number;

function scheduleTimer(callback: () => void, delayMs: number): TimerHandle {
  if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
    return window.setTimeout(callback, delayMs);
  }
  return globalThis.setTimeout(callback, delayMs);
}

function cancelTimer(handle: TimerHandle): void {
  if (typeof window !== 'undefined' && typeof window.clearTimeout === 'function') {
    window.clearTimeout(handle as number);
    return;
  }
  globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
}

export function useVisibilityAwarePoll({
  pollFn,
  baseDelayMs,
  maxDelayMs = DEFAULT_POLL_MAX_DELAY_MS,
  backoffFactor = DEFAULT_POLL_BACKOFF_FACTOR,
  maxAttempts,
  maxElapsedMs,
  enabled,
  key,
  immediate = true,
  now = Date.now,
  onTimeout,
  onError,
  onStop,
}: UseVisibilityAwarePollOptions): UseVisibilityAwarePollResult {
  const [isPolling, setIsPolling] = useState(false);
  const [isInFlight, setIsInFlight] = useState(false);

  const isMountedRef = useRef(true);
  const activeRef = useRef(false);
  const sessionSeqRef = useRef(0);
  const attemptsRef = useRef(0);
  const startedAtRef = useRef(0);
  const timerRef = useRef<TimerHandle | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const inFlightPromiseRef = useRef<Promise<void> | null>(null);
  const pausedByVisibilityRef = useRef(false);
  const sessionResolverRef = useRef<((reason: PollStopReason) => void) | null>(null);
  const prevKeyRef = useRef<string | number | undefined>(key);

  const callbacksRef = useRef({ pollFn, onTimeout, onError, onStop });
  callbacksRef.current = { pollFn, onTimeout, onError, onStop };

  const configRef = useRef({
    baseDelayMs,
    maxDelayMs,
    backoffFactor,
    maxAttempts,
    maxElapsedMs,
    immediate,
    now,
  });
  configRef.current = {
    baseDelayMs,
    maxDelayMs,
    backoffFactor,
    maxAttempts,
    maxElapsedMs,
    immediate,
    now,
  };

  const clearPendingTimer = useCallback(() => {
    if (timerRef.current !== null) {
      cancelTimer(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const finishSession = useCallback(
    (reason: PollStopReason, expectedSessionSeq?: number) => {
      if (expectedSessionSeq !== undefined && expectedSessionSeq !== sessionSeqRef.current) {
        return;
      }

      const wasActive = activeRef.current;
      const pendingResolve = sessionResolverRef.current;

      sessionSeqRef.current += 1;
      activeRef.current = false;
      pausedByVisibilityRef.current = false;
      clearPendingTimer();

      if (controllerRef.current) {
        controllerRef.current.abort();
        controllerRef.current = null;
      }
      inFlightPromiseRef.current = null;
      sessionResolverRef.current = null;

      if (isMountedRef.current) {
        setIsPolling(false);
        setIsInFlight(false);
      }

      if (pendingResolve) {
        pendingResolve(reason);
      }
      if (wasActive || pendingResolve) {
        callbacksRef.current.onStop?.(reason);
      }
    },
    [clearPendingTimer]
  );

  const runAttemptRef = useRef<(sessionSeq: number, bypassHidden?: boolean) => Promise<void>>(
    async () => {}
  );

  const scheduleNext = useCallback(
    (sessionSeq: number, delayMs: number) => {
      if (!activeRef.current || sessionSeq !== sessionSeqRef.current) return;
      clearPendingTimer();

      if (isDocumentHidden()) {
        pausedByVisibilityRef.current = true;
        return;
      }

      pausedByVisibilityRef.current = false;
      timerRef.current = scheduleTimer(() => {
        timerRef.current = null;
        if (!activeRef.current || sessionSeq !== sessionSeqRef.current) return;
        if (isDocumentHidden()) {
          pausedByVisibilityRef.current = true;
          return;
        }
        void runAttemptRef.current(sessionSeq, false);
      }, Math.max(0, delayMs));
    },
    [clearPendingTimer]
  );

  const runAttempt = useCallback(
    async (sessionSeq: number, bypassHidden = false): Promise<void> => {
      if (!activeRef.current || sessionSeq !== sessionSeqRef.current) return;

      if (!bypassHidden && isDocumentHidden()) {
        pausedByVisibilityRef.current = true;
        return;
      }

      if (inFlightPromiseRef.current) {
        return inFlightPromiseRef.current;
      }

      clearPendingTimer();
      pausedByVisibilityRef.current = false;

      const controller = new AbortController();
      controllerRef.current = controller;
      attemptsRef.current += 1;
      const attemptNumber = attemptsRef.current;
      const elapsedAtStart = Math.max(0, configRef.current.now() - startedAtRef.current);

      if (isMountedRef.current) {
        setIsInFlight(true);
      }

      const execution = (async () => {
        try {
          const directive = await callbacksRef.current.pollFn({
            signal: controller.signal,
            attempt: attemptNumber,
            elapsedMs: elapsedAtStart,
          });

          if (controllerRef.current === controller) {
            controllerRef.current = null;
          }
          if (inFlightPromiseRef.current === execution) {
            inFlightPromiseRef.current = null;
          }
          if (isMountedRef.current) {
            setIsInFlight(false);
          }

          if (!activeRef.current || sessionSeq !== sessionSeqRef.current || controller.signal.aborted) {
            return;
          }

          if (directive === 'stop') {
            finishSession('completed', sessionSeq);
            return;
          }

          const cfg = configRef.current;
          const elapsedAfter = Math.max(0, cfg.now() - startedAtRef.current);

          const reachedMaxAttempts =
            typeof cfg.maxAttempts === 'number' && attemptNumber >= cfg.maxAttempts;
          const reachedMaxElapsed =
            typeof cfg.maxElapsedMs === 'number' && elapsedAfter >= cfg.maxElapsedMs;

          if (reachedMaxAttempts || reachedMaxElapsed) {
            callbacksRef.current.onTimeout?.({
              attempts: attemptNumber,
              elapsedMs: elapsedAfter,
            });
            finishSession('timeout', sessionSeq);
            return;
          }

          const computedDelay = computeBackoffDelayMs(
            attemptNumber,
            cfg.baseDelayMs,
            cfg.maxDelayMs,
            cfg.backoffFactor
          );

          const nextDelay =
            typeof cfg.maxElapsedMs === 'number'
              ? Math.min(computedDelay, Math.max(0, cfg.maxElapsedMs - elapsedAfter))
              : computedDelay;

          scheduleNext(sessionSeq, nextDelay);
        } catch (err) {
          if (controllerRef.current === controller) {
            controllerRef.current = null;
          }
          if (inFlightPromiseRef.current === execution) {
            inFlightPromiseRef.current = null;
          }
          if (isMountedRef.current) {
            setIsInFlight(false);
          }

          if (
            !activeRef.current ||
            sessionSeq !== sessionSeqRef.current ||
            isAbortError(err, controller.signal)
          ) {
            return;
          }

          callbacksRef.current.onError?.(err);
          finishSession('error', sessionSeq);
        }
      })();

      inFlightPromiseRef.current = execution;
      return execution;
    },
    [clearPendingTimer, finishSession, scheduleNext]
  );

  runAttemptRef.current = runAttempt;

  const start = useCallback(
    (options?: StartPollOptions): Promise<PollStopReason> => {
      finishSession('stopped');

      const sessionSeq = sessionSeqRef.current;
      activeRef.current = true;
      attemptsRef.current = 0;
      startedAtRef.current = configRef.current.now();
      pausedByVisibilityRef.current = false;

      if (isMountedRef.current) {
        setIsPolling(true);
      }

      const promise = new Promise<PollStopReason>((resolve) => {
        sessionResolverRef.current = resolve;
      });

      const runImmediate = options?.immediate ?? configRef.current.immediate;

      if (isDocumentHidden()) {
        pausedByVisibilityRef.current = true;
      } else if (runImmediate) {
        void runAttempt(sessionSeq, false);
      } else {
        const initialDelay = computeBackoffDelayMs(
          1,
          configRef.current.baseDelayMs,
          configRef.current.maxDelayMs,
          configRef.current.backoffFactor
        );
        scheduleNext(sessionSeq, initialDelay);
      }

      return promise;
    },
    [finishSession, runAttempt, scheduleNext]
  );

  const stop = useCallback(() => {
    finishSession('stopped');
  }, [finishSession]);

  const recheckNow = useCallback(
    async (options?: RecheckNowOptions): Promise<void> => {
      if (inFlightPromiseRef.current) {
        return inFlightPromiseRef.current;
      }

      const shouldReset = options?.resetLimits ?? false;

      if (!activeRef.current) {
        const sessionSeq = sessionSeqRef.current;
        activeRef.current = true;
        attemptsRef.current = 0;
        startedAtRef.current = configRef.current.now();
        pausedByVisibilityRef.current = false;
        if (isMountedRef.current) {
          setIsPolling(true);
        }
        return runAttempt(sessionSeq, true);
      }

      clearPendingTimer();
      pausedByVisibilityRef.current = false;
      if (shouldReset) {
        attemptsRef.current = 0;
        startedAtRef.current = configRef.current.now();
      }
      return runAttempt(sessionSeqRef.current, true);
    },
    [clearPendingTimer, runAttempt]
  );

  // Pause scheduled timers when hidden and resume with an immediate check when visible.
  useEffect(() => {
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') {
      return;
    }

    const handleVisibilityChange = () => {
      if (!activeRef.current) return;

      if (document.hidden) {
        if (timerRef.current !== null) {
          clearPendingTimer();
        }
        pausedByVisibilityRef.current = true;
        return;
      }

      if (inFlightPromiseRef.current) {
        pausedByVisibilityRef.current = false;
        return;
      }

      if (pausedByVisibilityRef.current || timerRef.current !== null) {
        clearPendingTimer();
        pausedByVisibilityRef.current = false;
        void runAttemptRef.current(sessionSeqRef.current, false);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [clearPendingTimer]);

  // Unmount cleanup: abort active request, clear timers, settle pending promise.
  // Declared before the declarative enabled/key effect so unmount always settles
  // with 'unmounted' rather than 'stopped'.
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      finishSession('unmounted');
    };
  }, [finishSession]);

  // Declarative mode (when `enabled` is boolean) and key-change cancellation.
  useEffect(() => {
    const keyChanged = prevKeyRef.current !== key;
    prevKeyRef.current = key;

    if (enabled === undefined) {
      if (keyChanged && activeRef.current) {
        finishSession('key_changed');
      }
      return;
    }

    if (enabled) {
      if (keyChanged && activeRef.current) {
        finishSession('key_changed');
      }
      void start({ immediate: configRef.current.immediate });
      return () => {
        finishSession('stopped');
      };
    }

    if (activeRef.current) {
      finishSession(keyChanged ? 'key_changed' : 'stopped');
    }
  }, [enabled, key, finishSession, start]);

  return {
    start,
    stop,
    recheckNow,
    isPolling,
    isInFlight,
  };
}
