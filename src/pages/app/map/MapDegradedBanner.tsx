/**
 * ============================================================
 * FILE: src/pages/app/map/MapDegradedBanner.tsx
 * PURPOSE:
 *   Recoverable inline banner displayed on /app/map when a critical
 *   map rendering, styling, or data-decoding error degrades the canvas.
 *
 * RESPONSIBILITIES:
 *   - Render an accessible role="alert" banner using CapeWise design tokens
 *   - Provide >=44px Reload map and Dismiss actions with visible focus rings
 *   - Keep user-facing copy plain and jargon-free
 *
 * ARCHITECTURE ROLE:
 *   Presentational alert component mounted inside MapPage's critical
 *   alerts stack.
 *
 * KEY ELEMENTS:
 *   - MapDegradedBanner
 *   - MapDegradedBannerProps
 *
 * DEPENDENCIES:
 *   - react, lucide-react (AlertTriangle, RefreshCw, X)
 *   - ./mapViewportErrorHandler (type MapDegradedState)
 *
 * DATA FLOW:
 *   Input:  degraded state (or null), onRetry, onDismiss callbacks.
 *   Output: null when healthy, otherwise recoverable degraded banner.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to surface critical MapLibre runtime failures
 *     with an in-place map reload action.
 * ============================================================
 */

import React from "react";
import { AlertTriangle, RefreshCw, X } from "lucide-react";
import type { MapDegradedState } from "./mapViewportErrorHandler";

export interface MapDegradedBannerProps {
  degraded: MapDegradedState | null;
  onRetry: () => void;
  onDismiss: () => void;
}

export const MapDegradedBanner: React.FC<MapDegradedBannerProps> = ({
  degraded,
  onRetry,
  onDismiss,
}) => {
  if (!degraded) return null;

  return (
    <div
      role="alert"
      aria-live="assertive"
      data-testid="map-degraded-banner"
      className="pointer-events-auto flex max-w-md items-center gap-3 rounded-xl border border-state-warning/40 bg-surface-50/95 px-3.5 py-2.5 text-xs shadow-lg backdrop-blur-md dark:bg-surface-100/95"
    >
      <AlertTriangle className="h-4 w-4 shrink-0 text-state-warning" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <span className="block font-semibold text-surface-900">Map display issue</span>
        <p className="leading-snug text-surface-700 break-words">{degraded.message}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border border-state-warning/40 bg-state-warning/10 px-3 py-2 text-xs font-semibold text-surface-900 hover:bg-state-warning/20 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Reload map</span>
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss map display notice"
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-surface-500 hover:bg-surface-200/60 hover:text-surface-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};

export default MapDegradedBanner;
