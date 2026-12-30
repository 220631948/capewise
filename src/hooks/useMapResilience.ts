/**
 * ============================================================
 * FILE: src/hooks/useMapResilience.ts
 * PURPOSE:
 *   Reusable React hook providing uniform WebGL context-loss recovery,
 *   degraded-state tracking, stalled-restore auto-remounting, manual
 *   remount triggers, and deduplicated critical error reporting across
 *   all MapLibre surfaces (`/app/map`, landing cinematic maps, mini-maps).
 *
 * RESPONSIBILITIES:
 *   - Attach and clean up `webglcontextlost` and `webglcontextrestored`
 *     listeners on a MapLibre canvas element
 *   - Call `event.preventDefault()` on `webglcontextlost` to allow browser recovery
 *   - Track `healthy` / `context-lost` / `degraded` state and last critical error
 *   - Auto-remount if WebGL context restoration stalls past `restoreTimeoutMs`
 *   - Expose `triggerRemount()`, `clearDegradedState()`, and `reportMapError()`
 *   - Forward critical errors and context-loss events to Sentry via
 *     `captureException` with deduplication and rate limiting
 *
 * ARCHITECTURE ROLE:
 *   Shared map resilience hook consumed directly by `MapPage.tsx`,
 *   `CinematicMapCanvas.tsx`, and `OverviewMiniMap.tsx`. Contains ZERO
 *   `maplibre-gl` imports so it never breaks the lazy chunk boundaries
 *   verified by `npm run qa:lazy-chunks`.
 *
 * KEY ELEMENTS:
 *   - MapResilienceStatus, MapResilienceError, MapResilienceSnapshot
 *   - UseMapResilienceOptions, UseMapResilienceResult
 *   - useMapResilience(options)
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useMemo, useRef, useState)
 *   - @/utils/maplibreErrorClassifier
 *
 * DATA FLOW:
 *   Input:  surface id, optional canvas EventTarget (prop or attachCanvas), callbacks
 *   Output: resilience status, remountKey, attachCanvas, reportMapError, triggerRemount
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Hoisted primary map ownership to MapPage.tsx and wired
 *     CinematicMapCanvas.tsx and OverviewMiniMap.tsx directly to this hook.
 *   - 2026-12-28: Extracted from landing-only WebGL listeners in
 *     CinematicMapCanvas.tsx into a shared hook for all map surfaces.
 * ============================================================
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { captureException } from '@/lib/sentry';
import {
  createMapLibreErrorReporter,
  type MapLibreErrorCategory,
  type MapLibreErrorReportResult,
} from '@/utils/maplibreErrorClassifier';

export type MapResilienceStatus = 'healthy' | 'context-lost' | 'degraded';

export interface MapResilienceError {
  category: MapLibreErrorCategory;
  message: string;
  timestamp: number;
}

export interface MapResilienceSnapshot {
  status: MapResilienceStatus;
  isDegraded: boolean;
  isContextLost: boolean;
  lastError: MapResilienceError | null;
  remountKey: number;
}

export interface UseMapResilienceOptions {
  /** Logical map surface identifier for telemetry tags (e.g. 'app-map', 'cinematic-map') */
  surface: string;
  /** Optional declarative canvas target; can also be attached imperatively via attachCanvas() */
  canvas?: EventTarget | null;
  /** Invoked after preventDefault() when WebGL context is lost */
  onContextLost?: (event: Event) => void;
  /** Invoked when WebGL context is restored */
  onContextRestored?: (event: Event) => void;
  /** Invoked whenever resilience state changes (useful for hoisting banner state to parent) */
  onStateChange?: (snapshot: MapResilienceSnapshot) => void;
  /** Auto-remount delay in ms if webglcontextrestored does not fire (default 8000; 0 disables) */
  restoreTimeoutMs?: number;
  /** Optional custom Sentry captureException override (primarily for unit tests) */
  reportException?: (error: unknown, context?: Record<string, unknown>) => unknown;
  /** Deduplication window in ms for Sentry reporting (default 60_000) */
  dedupeWindowMs?: number;
  /** Rate limit window in ms for Sentry reporting (default 60_000) */
  rateWindowMs?: number;
  /** Max Sentry reports per rate window (default 5) */
  maxReportsPerWindow?: number;
}

export interface UseMapResilienceResult extends MapResilienceSnapshot {
  /** Attach or detach the WebGL canvas element imperatively */
  attachCanvas: (nextCanvas: EventTarget | null) => void;
  /** Classify a MapLibre runtime error, report critical failures to Sentry, and update degraded state */
  reportMapError: (eventOrError: unknown) => MapLibreErrorReportResult;
  /** Force a clean remount of the map canvas and clear degraded state */
  triggerRemount: () => void;
  /** Clear degraded/context-lost state without remounting */
  clearDegradedState: () => void;
}

const DEFAULT_RESTORE_TIMEOUT_MS = 8_000;

export function useMapResilience(options: UseMapResilienceOptions): UseMapResilienceResult {
  const {
    surface,
    canvas: propCanvas = null,
    onContextLost,
    onContextRestored,
    onStateChange,
    restoreTimeoutMs = DEFAULT_RESTORE_TIMEOUT_MS,
    reportException,
    dedupeWindowMs,
    rateWindowMs,
    maxReportsPerWindow,
  } = options;

  const [attachedCanvas, setAttachedCanvas] = useState<EventTarget | null>(null);
  const [status, setStatus] = useState<MapResilienceStatus>('healthy');
  const [lastError, setLastError] = useState<MapResilienceError | null>(null);
  const [remountKey, setRemountKey] = useState<number>(0);

  const onContextLostRef = useRef(onContextLost);
  const onContextRestoredRef = useRef(onContextRestored);
  const onStateChangeRef = useRef(onStateChange);
  const reportExceptionRef = useRef(reportException);
  const restoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    onContextLostRef.current = onContextLost;
  }, [onContextLost]);

  useEffect(() => {
    onContextRestoredRef.current = onContextRestored;
  }, [onContextRestored]);

  useEffect(() => {
    onStateChangeRef.current = onStateChange;
  }, [onStateChange]);

  useEffect(() => {
    reportExceptionRef.current = reportException;
  }, [reportException]);

  const reporter = useMemo(
    () =>
      createMapLibreErrorReporter({
        capture: (error, context) => (reportExceptionRef.current ?? captureException)(error, context),
        dedupeWindowMs,
        rateWindowMs,
        maxReportsPerWindow,
      }),
    [dedupeWindowMs, rateWindowMs, maxReportsPerWindow],
  );

  const clearRestoreTimer = useCallback(() => {
    if (restoreTimerRef.current !== null) {
      clearTimeout(restoreTimerRef.current);
      restoreTimerRef.current = null;
    }
  }, []);

  const attachCanvas = useCallback((nextCanvas: EventTarget | null) => {
    setAttachedCanvas((prev) => (prev === nextCanvas ? prev : nextCanvas));
  }, []);

  const triggerRemount = useCallback(() => {
    clearRestoreTimer();
    setStatus('healthy');
    setLastError(null);
    setRemountKey((prev) => prev + 1);
  }, [clearRestoreTimer]);

  const clearDegradedState = useCallback(() => {
    clearRestoreTimer();
    setStatus('healthy');
    setLastError(null);
  }, [clearRestoreTimer]);

  const reportMapError = useCallback(
    (eventOrError: unknown): MapLibreErrorReportResult => {
      const result = reporter.report(surface, eventOrError);
      if (result.classification.critical) {
        setStatus((prev) => (prev === 'context-lost' ? prev : 'degraded'));
        setLastError({
          category: result.classification.category,
          message: result.classification.message,
          timestamp: Date.now(),
        });
      }
      return result;
    },
    [reporter, surface],
  );

  const activeCanvas = propCanvas ?? attachedCanvas;

  useEffect(() => {
    if (!activeCanvas || typeof activeCanvas.addEventListener !== 'function') {
      return undefined;
    }

    const handleContextLost = (event: Event) => {
      if (typeof event?.preventDefault === 'function') {
        event.preventDefault();
      }
      console.warn(`[useMapResilience:${surface}] WebGL context lost. Suspending rendering.`);
      setStatus('context-lost');
      setLastError({
        category: 'webgl',
        message: 'WebGL rendering context lost',
        timestamp: Date.now(),
      });
      reporter.report(surface, new Error(`WebGL context lost on ${surface}`));
      onContextLostRef.current?.(event);

      clearRestoreTimer();
      if (restoreTimeoutMs > 0) {
        restoreTimerRef.current = setTimeout(() => {
          restoreTimerRef.current = null;
          console.warn(
            `[useMapResilience:${surface}] WebGL context restore stalled after ${restoreTimeoutMs}ms. Remounting canvas.`,
          );
          setStatus('healthy');
          setLastError(null);
          setRemountKey((prev) => prev + 1);
        }, restoreTimeoutMs);
      }
    };

    const handleContextRestored = (event: Event) => {
      clearRestoreTimer();
      console.info(`[useMapResilience:${surface}] WebGL context restored.`);
      setStatus('healthy');
      setLastError(null);
      onContextRestoredRef.current?.(event);
    };

    activeCanvas.addEventListener('webglcontextlost', handleContextLost, false);
    activeCanvas.addEventListener('webglcontextrestored', handleContextRestored, false);

    return () => {
      clearRestoreTimer();
      activeCanvas.removeEventListener('webglcontextlost', handleContextLost, false);
      activeCanvas.removeEventListener('webglcontextrestored', handleContextRestored, false);
    };
  }, [activeCanvas, clearRestoreTimer, reporter, restoreTimeoutMs, surface]);

  const isContextLost = status === 'context-lost';
  const isDegraded = status !== 'healthy';

  useEffect(() => {
    onStateChangeRef.current?.({
      status,
      isDegraded,
      isContextLost,
      lastError,
      remountKey,
    });
  }, [status, isDegraded, isContextLost, lastError, remountKey]);

  return {
    status,
    isDegraded,
    isContextLost,
    lastError,
    remountKey,
    attachCanvas,
    reportMapError,
    triggerRemount,
    clearDegradedState,
  };
}
