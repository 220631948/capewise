/**
 * ============================================================
 * FILE: src/components/map/WebGLRecoveryOverlay.tsx
 * PURPOSE:
 *   Non-destructive overlay rendered above the /app/map viewport while
 *   the browser graphics context is recovering, with a manual reload
 *   control if automatic recovery times out.
 *
 * RESPONSIBILITIES:
 *   - Render a polite status notice while automatic recovery is in progress
 *   - Render an assertive alert with a >=44px Reload map button on timeout
 *   - Adhere strictly to CapeWise design tokens and WCAG AA focus rules
 *
 * ARCHITECTURE ROLE:
 *   Presentational recovery overlay mounted inside MapViewportModule.tsx.
 *
 * KEY ELEMENTS:
 *   - WebGLRecoveryOverlay
 *   - WebGLRecoveryOverlayProps
 *
 * DEPENDENCIES:
 *   - react, lucide-react (AlertTriangle, RefreshCw)
 *   - ./webglContextRecovery (type WebGLRecoveryStatus)
 *
 * DATA FLOW:
 *   Input:  status ('ok' | 'lost' | 'timeout'), onRemount callback.
 *   Output: null when 'ok', otherwise accessible recovery overlay UI.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for non-destructive WebGL context-loss recovery
 *     and manual viewport remount on /app/map.
 * ============================================================
 */

import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import type { WebGLRecoveryStatus } from "./webglContextRecovery";

export interface WebGLRecoveryOverlayProps {
  status: WebGLRecoveryStatus;
  onRemount: () => void;
}

export const WebGLRecoveryOverlay: React.FC<WebGLRecoveryOverlayProps> = ({
  status,
  onRemount,
}) => {
  if (status === "ok") {
    return null;
  }

  const isTimedOut = status === "timeout";

  return (
    <div
      role={isTimedOut ? "alert" : "status"}
      aria-live={isTimedOut ? "assertive" : "polite"}
      data-testid="webgl-recovery-overlay"
      className="absolute inset-0 z-[var(--z-status,20)] flex items-center justify-center bg-surface-100/80 p-6 backdrop-blur-sm"
    >
      <div className="w-full max-w-sm rounded-2xl border border-surface-200 bg-surface-50 p-6 text-center shadow-lg space-y-4">
        {isTimedOut ? (
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-state-warning/30 bg-state-warning/10 text-state-warning">
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          </div>
        ) : (
          <div
            aria-hidden="true"
            className="mx-auto h-9 w-9 animate-spin rounded-full border-2 border-primary-500 border-t-transparent"
          />
        )}

        <div className="space-y-1.5">
          <h2 className="text-base font-display font-semibold text-surface-900">
            {isTimedOut ? "Map display paused" : "Restoring map display…"}
          </h2>
          <p className="text-sm text-surface-600 leading-relaxed">
            {isTimedOut
              ? "Automatic recovery took longer than expected. Reload the map to continue inspecting parcels and layers."
              : "Your browser display was briefly interrupted. Layers and map position will resume automatically."}
          </p>
        </div>

        {isTimedOut && (
          <button
            type="button"
            onClick={onRemount}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary-fill px-4 py-2 text-sm font-semibold text-fg-on-primary hover:bg-primary-fill-hover shadow-sm transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-50"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Reload map</span>
          </button>
        )}
      </div>
    </div>
  );
};

export default WebGLRecoveryOverlay;
