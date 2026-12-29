/**
 * ============================================================
 * FILE: src/components/map/webglContextRecovery.ts
 * PURPOSE:
 *   Attaches and cleans up WebGL context-loss and context-restore
 *   listeners on a MapLibre canvas element, coordinating MapRefBridge
 *   readiness, map repaint, and fallback recovery timeout.
 *
 * RESPONSIBILITIES:
 *   - Call event.preventDefault() on webglcontextlost to allow browser recovery
 *   - Pause MapRefBridge readiness via bridge.markNotReady() during context loss
 *   - Trigger map repaint and flush bridge readiness on webglcontextrestored
 *   - Fire a timeout callback if the browser does not restore WebGL in time
 *   - Remove both listeners and clear pending timers on cleanup
 *
 * ARCHITECTURE ROLE:
 *   Pure browser-event helper consumed by MapViewportModule.tsx. Free of CSS
 *   and MapLibre runtime imports so unit tests can exercise it directly.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_WEBGL_RECOVERY_TIMEOUT_MS
 *   - WebGLRecoveryStatus
 *   - attachWebGLContextRecovery()
 *
 * DEPENDENCIES:
 *   - ./mapRefBridge (type MapRefBridge)
 *
 * DATA FLOW:
 *   Input:  canvas EventTarget, map repaint/resize handle, MapRefBridge, callbacks.
 *   Output: cleanup function removing listeners and timers.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to bring /app/map WebGL context recovery to parity
 *     with the landing canvas while integrating MapRefBridge readiness pause.
 * ============================================================
 */

import type { MapRefBridge } from "./mapRefBridge";

export const DEFAULT_WEBGL_RECOVERY_TIMEOUT_MS = 8000;

export type WebGLRecoveryStatus = "ok" | "lost" | "timeout";

export interface RecoverableMapInstance {
  triggerRepaint?: () => void;
  resize?: () => void;
}

export interface AttachWebGLContextRecoveryOptions {
  canvas: Pick<EventTarget, "addEventListener" | "removeEventListener">;
  map?: RecoverableMapInstance | null;
  bridge: Pick<MapRefBridge, "markReady" | "markNotReady">;
  onContextLost?: () => void;
  onContextRestored?: () => void;
  onRecoveryTimeout?: () => void;
  timeoutMs?: number;
}

/**
 * Attaches `webglcontextlost` and `webglcontextrestored` listeners to a
 * MapLibre canvas element and returns an idempotent cleanup function.
 */
export function attachWebGLContextRecovery({
  canvas,
  map,
  bridge,
  onContextLost,
  onContextRestored,
  onRecoveryTimeout,
  timeoutMs = DEFAULT_WEBGL_RECOVERY_TIMEOUT_MS,
}: AttachWebGLContextRecoveryOptions): () => void {
  let recoveryTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const clearRecoveryTimer = () => {
    if (recoveryTimer !== null) {
      clearTimeout(recoveryTimer);
      recoveryTimer = null;
    }
  };

  const handleContextLost = (event: Event) => {
    event.preventDefault();
    if (disposed) return;

    bridge.markNotReady();
    onContextLost?.();

    clearRecoveryTimer();
    if (timeoutMs > 0 && onRecoveryTimeout) {
      recoveryTimer = setTimeout(() => {
        recoveryTimer = null;
        if (!disposed) {
          onRecoveryTimeout();
        }
      }, timeoutMs);
    }
  };

  const handleContextRestored = () => {
    if (disposed) return;

    clearRecoveryTimer();
    try {
      map?.resize?.();
      map?.triggerRepaint?.();
    } catch {
      // Map instance may still be settling; bridge flush still proceeds.
    }
    bridge.markReady();
    onContextRestored?.();
  };

  canvas.addEventListener("webglcontextlost", handleContextLost, false);
  canvas.addEventListener("webglcontextrestored", handleContextRestored, false);

  return () => {
    if (disposed) return;
    disposed = true;
    clearRecoveryTimer();
    canvas.removeEventListener("webglcontextlost", handleContextLost, false);
    canvas.removeEventListener("webglcontextrestored", handleContextRestored, false);
  };
}
