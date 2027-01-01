/**
 * ============================================================
 * FILE: src/components/map/MapResilienceShell.tsx
 * PURPOSE:
 *   Shared resilience wrapper for all MapLibre GL canvases (`/app/map`,
 *   landing cinematic map, and overview mini-map). Encapsulates
 *   `useMapResilience`, exposes an imperative `MapResilienceHandle` via
 *   React 19 `ref` prop + `useImperativeHandle`, and renders surface-appropriate degraded fallback UI.
 *
 * RESPONSIBILITIES:
 *   - Own `useMapResilience` state, WebGL context-loss recovery, and
 *     per-surface Sentry error reporting for wrapped map canvases
 *   - Expose `attachCanvas`, `reportMapError`, `remountKey`, `snapshot`,
 *     `triggerRemount`, and `clearDegradedState` to children via render props
 *   - Expose imperative `MapResilienceHandle` (`triggerRemount`,
 *     `clearDegradedState`, `reportMapError`) for parent page controls
 *   - Render surface-specific fallback overlays (`'none'`, `'backdrop'`,
 *     `'compact'`) when the map enters a degraded or context-lost state
 *
 * ARCHITECTURE ROLE:
 *   Reusable resilience boundary consumed by `MapViewportModule.tsx`,
 *   `CinematicMapCanvas.tsx`, and `OverviewMiniMap.tsx`. Contains ZERO
 *   `maplibre-gl` imports so it preserves lazy chunk boundaries verified
 *   by `npm run qa:lazy-chunks`.
 *
 * KEY ELEMENTS:
 *   - MapResilienceFallbackMode ('none' | 'backdrop' | 'compact')
 *   - MapResilienceHandle (imperative controller ref)
 *   - MapResilienceRenderProps
 *   - MapResilienceShellProps
 *   - MapResilienceShell
 *
 * DEPENDENCIES:
 *   - react (forwardRef, useCallback, useImperativeHandle, useMemo)
 *   - lucide-react (AlertTriangle, RefreshCw)
 *   - @/hooks/useMapResilience
 *   - @/utils/maplibreErrorClassifier (type-only)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:  surface id, fallbackMode, lifecycle callbacks, render-prop children
 *   Output: resilience render props, imperative controller handle, fallback UI
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created shared MapResilienceShell with imperative handle
 *     and surface fallback modes ('none' | 'backdrop' | 'compact').
 * ============================================================
 */

import React, { useCallback, useImperativeHandle, useMemo } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import {
  useMapResilience,
  type MapResilienceSnapshot,
  type UseMapResilienceOptions,
} from '@/hooks/useMapResilience';
import type { MapLibreErrorReportResult } from '@/utils/maplibreErrorClassifier';
import { cn } from '@/lib/utils';

export type MapResilienceFallbackMode = 'none' | 'backdrop' | 'compact';

export interface MapResilienceHandle {
  /** Force a clean remount of the wrapped map canvas, cancel timers, and clear degraded state */
  triggerRemount: () => void;
  /** Clear degraded/context-lost state and cancel pending auto-remount timers without remounting */
  clearDegradedState: () => void;
  /** Classify a MapLibre runtime error through this surface's reporter and update degraded state */
  reportMapError: (eventOrError: unknown) => MapLibreErrorReportResult;
}

export interface MapResilienceRenderProps {
  attachCanvas: (nextCanvas: EventTarget | null) => void;
  reportMapError: (eventOrError: unknown) => MapLibreErrorReportResult;
  remountKey: number;
  snapshot: MapResilienceSnapshot;
  triggerRemount: () => void;
  clearDegradedState: () => void;
}

export interface MapResilienceShellProps
  extends Omit<UseMapResilienceOptions, 'canvas'> {
  /** Visual fallback treatment when the map canvas is degraded or context-lost */
  fallbackMode: MapResilienceFallbackMode;
  /** Imperative controller handle ref (React 19 ref-as-prop) */
  ref?: React.Ref<MapResilienceHandle>;
  /** Optional wrapper container className */
  className?: string;
  /** Optional aria-hidden attribute forwarded to the shell wrapper */
  'aria-hidden'?: boolean | 'true' | 'false';
  /** Optional callback fired when the compact retry button triggers a remount */
  onRetry?: () => void;
  /** Optional custom heading shown in compact fallback mode */
  compactTitle?: string;
  /** Optional custom retry button label shown in compact fallback mode */
  compactRetryLabel?: string;
  /** Render prop receiving resilience controls and snapshot */
  children: (props: MapResilienceRenderProps) => React.ReactNode;
}

export function MapResilienceShell({
  surface,
  fallbackMode,
  ref,
  className,
  'aria-hidden': ariaHidden,
  onContextLost,
  onContextRestored,
  onStateChange,
  onRetry,
  restoreTimeoutMs,
  reportException,
  dedupeWindowMs,
  rateWindowMs,
  maxReportsPerWindow,
  compactTitle,
  compactRetryLabel = 'Retry map',
  children,
}: MapResilienceShellProps) {
  const {
    status,
    isDegraded,
    isContextLost,
    lastError,
    remountKey,
    attachCanvas,
    reportMapError,
    triggerRemount,
    clearDegradedState,
  } = useMapResilience({
    surface,
    onContextLost,
    onContextRestored,
    onStateChange,
    restoreTimeoutMs,
    reportException,
    dedupeWindowMs,
    rateWindowMs,
    maxReportsPerWindow,
  });

  useImperativeHandle(
    ref,
    () => ({
      triggerRemount,
      clearDegradedState,
      reportMapError,
    }),
    [triggerRemount, clearDegradedState, reportMapError],
  );

  const snapshot = useMemo<MapResilienceSnapshot>(
    () => ({
      status,
      isDegraded,
      isContextLost,
      lastError,
      remountKey,
    }),
    [status, isDegraded, isContextLost, lastError, remountKey],
  );

  const handleCompactRetry = useCallback(() => {
    onRetry?.();
    triggerRemount();
  }, [onRetry, triggerRemount]);

  const resolvedCompactTitle =
    compactTitle ??
    (isContextLost ? 'Map graphics context paused' : 'Overview map unavailable');

  return (
    <div
      className={cn('relative', className)}
      aria-hidden={ariaHidden}
      data-map-surface={surface}
      data-map-resilience-status={status}
    >
      {children({
        attachCanvas,
        reportMapError,
        remountKey,
        snapshot,
        triggerRemount,
        clearDegradedState,
      })}

      {isDegraded && fallbackMode === 'backdrop' && (
        <div
          aria-hidden="true"
          data-testid="map-resilience-backdrop"
          className="pointer-events-none absolute inset-0 z-status bg-linear-to-b from-canvas via-elevated/95 to-canvas"
        />
      )}

      {isDegraded && fallbackMode === 'compact' && (
        <div
          role="status"
          aria-live="polite"
          data-testid="map-resilience-compact-fallback"
          className="absolute inset-0 z-[var(--z-status,20)] flex flex-col items-center justify-center gap-2 bg-muted p-3 text-center text-fg-secondary"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-state-warning" aria-hidden="true" />
          <p className="text-[11px] font-medium leading-tight">{resolvedCompactTitle}</p>
          <button
            type="button"
            data-testid="map-resilience-retry-button"
            onClick={handleCompactRetry}
            className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-border-control bg-elevated px-3 py-1 text-[11px] font-semibold text-fg-secondary transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>{compactRetryLabel}</span>
          </button>
        </div>
      )}
    </div>
  );
}

MapResilienceShell.displayName = 'MapResilienceShell';
export default MapResilienceShell;
