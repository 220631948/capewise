/**
 * ============================================================
 * FILE: src/components/map/controls/MapCameraPad.tsx
 * PURPOSE:
 *   Reusable collapsible single-pointer camera navigation popover for 2D and
 *   3D CapeWise map views. Provides accessible directional panning, bearing
 *   rotation, 3D pitch tilt, and reset-north controls without requiring
 *   dragging or multipoint gestures.
 *
 * RESPONSIBILITIES:
 *   - Expose single-pointer 44x44px buttons for pan (N/S/E/W), rotate (±15°),
 *     tilt (±10°, clamped 0°–60°), and reset north
 *   - Support controlled (mutual-exclusion) and uncontrolled popover state
 *   - Close on Escape and restore focus to the trigger button
 *   - Announce debounced camera updates via a polite role="status" live region
 *     without stealing keyboard focus
 *
 * ARCHITECTURE ROLE:
 *   Shared map control mounted inside UnifiedMapControlStack,
 *   MapCanvasInlineControls, and DrawToolbar so every map surface offers
 *   consistent single-pointer camera navigation.
 *
 * KEY ELEMENTS:
 *   - MapCameraPad (exported functional component)
 *   - MapCameraPadProps (interface contract)
 *   - normalizeBearing, clampPitch (pure camera math helpers)
 *   - CAMERA_PAN_STEP_PX, CAMERA_ROTATE_STEP_DEG, CAMERA_PITCH_STEP_DEG
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: current bearing/pitch, callbacks (onPanBy, onRotateBy, onPitchBy,
 *     onResetNorth), optional controlled open/onOpenChange.
 *   Output: camera movement intents + polite live-region announcements.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for WCAG 2.2 SC 2.5.1, SC 2.5.7,
 *     SC 2.5.8, and SC 4.1.3 compliance across CapeWise map surfaces.
 *
 * AI AGENT NOTES:
 *   - Keep every interactive target >= 44x44 CSS px (min-h-[44px] min-w-[44px]).
 *   - Use only CapeWise surface-*, primary-*, border-default, fg-*, focus-ring tokens.
 *   - Never move focus into the role="status" live region.
 * ============================================================
 */

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Compass,
  Move,
  RotateCcw,
  RotateCw,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export const CAMERA_PAN_STEP_PX = 120;
export const CAMERA_ROTATE_STEP_DEG = 15;
export const CAMERA_PITCH_STEP_DEG = 10;
export const CAMERA_MIN_PITCH_DEG = 0;
export const CAMERA_MAX_PITCH_DEG = 60;
const STATUS_DEBOUNCE_MS = 120;

/** Normalize any bearing angle into the 0..359 degree range. */
export function normalizeBearing(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  return ((Math.round(degrees) % 360) + 360) % 360;
}

/** Clamp a pitch angle between 0 and 60 degrees. */
export function clampPitch(degrees: number): number {
  if (!Number.isFinite(degrees)) return CAMERA_MIN_PITCH_DEG;
  return Math.max(CAMERA_MIN_PITCH_DEG, Math.min(CAMERA_MAX_PITCH_DEG, Math.round(degrees)));
}

export interface MapCameraPadProps {
  /** Pan the map by [dx, dy] screen pixels (negative y pans north, positive y pans south). */
  onPanBy: (offset: [number, number]) => void;
  /** Rotate bearing incrementally by delta degrees (positive = clockwise). */
  onRotateBy: (deltaDegrees: number) => void;
  /** Adjust 3D pitch incrementally by delta degrees (clamped 0..60). */
  onPitchBy?: (deltaDegrees: number) => void;
  /** Reset bearing and pitch to north-up flat view. */
  onResetNorth: () => void;
  /** Current map bearing in degrees. */
  bearing?: number;
  /** Current map pitch in degrees. */
  pitch?: number;
  /** Whether 3D pitch controls are available (set false when WebGL2 is unavailable). */
  allowPitch?: boolean;
  /** Controlled open state (omit for uncontrolled mode). */
  open?: boolean;
  /** Callback when open state changes. */
  onOpenChange?: (open: boolean) => void;
  /** Which side of the trigger the flyout opens toward. */
  popoverSide?: 'left' | 'right';
  /** Vertical alignment of the flyout relative to the trigger. */
  popoverAlign?: 'top' | 'center' | 'bottom';
  /** Custom pan step in screen pixels (defaults to 120). */
  panStepPx?: number;
  /** Optional className for the trigger button. */
  triggerClassName?: string;
  /** Optional className for the outer wrapper. */
  className?: string;
}

export const MapCameraPad: React.FC<MapCameraPadProps> = ({
  onPanBy,
  onRotateBy,
  onPitchBy,
  onResetNorth,
  bearing = 0,
  pitch = 0,
  allowPitch = true,
  open: controlledOpen,
  onOpenChange,
  popoverSide = 'left',
  popoverAlign = 'bottom',
  panStepPx = CAMERA_PAN_STEP_PX,
  triggerClassName,
  className,
}) => {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : uncontrolledOpen;

  const [statusMessage, setStatusMessage] = useState('');
  const statusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();

  const normalizedBearing = normalizeBearing(bearing);
  const clampedPitch = clampPitch(pitch);
  const showPitchControls = allowPitch && typeof onPitchBy === 'function';

  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(next);
      }
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange]
  );

  const closeAndRestoreFocus = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, [setOpen]);

  const announce = useCallback((message: string) => {
    if (statusTimerRef.current !== null) {
      clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = setTimeout(() => {
      statusTimerRef.current = null;
      setStatusMessage(message);
    }, STATUS_DEBOUNCE_MS);
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) {
        clearTimeout(statusTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeAndRestoreFocus();
      }
    };

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target;
      if (
        containerRef.current &&
        target instanceof Node &&
        !containerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleMouseDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, [isOpen, closeAndRestoreFocus, setOpen]);

  const handlePan = (direction: 'north' | 'south' | 'east' | 'west') => {
    const offsets: Record<typeof direction, [number, number]> = {
      north: [0, -panStepPx],
      south: [0, panStepPx],
      west: [-panStepPx, 0],
      east: [panStepPx, 0],
    };
    onPanBy(offsets[direction]);
    announce(`Panned ${direction}`);
  };

  const handleRotate = (deltaDegrees: number) => {
    const nextBearing = normalizeBearing(normalizedBearing + deltaDegrees);
    onRotateBy(deltaDegrees);
    announce(`Bearing ${nextBearing} degrees`);
  };

  const handlePitch = (deltaDegrees: number) => {
    if (!onPitchBy) return;
    const nextPitch = clampPitch(clampedPitch + deltaDegrees);
    onPitchBy(deltaDegrees);
    announce(`Pitch ${nextPitch} degrees`);
  };

  const handleReset = () => {
    onResetNorth();
    announce('Reset north, bearing 0 degrees, pitch 0 degrees');
  };

  const buttonBaseClass =
    'flex items-center justify-center rounded-lg border border-border-default/70 bg-elevated text-fg-secondary hover:bg-muted hover:text-fg-primary cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-40 disabled:cursor-not-allowed';

  return (
    <div ref={containerRef} className={cn('relative', className)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(!isOpen)}
        aria-expanded={isOpen}
        aria-controls={popoverId}
        aria-label="Camera navigation"
        className={cn(
          'flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-fg-secondary hover:bg-muted hover:text-fg-primary cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
          isOpen && 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400',
          triggerClassName
        )}
      >
        <Move className="w-4 h-4" aria-hidden="true" />
      </button>

      {isOpen && (
        <div
          id={popoverId}
          role="region"
          aria-label="Camera navigation controls"
          data-overlay-id="camera-pad-flyout"
          className={cn(
            'absolute z-drawer w-56 rounded-xl border border-border-default/70 bg-elevated/90 p-3 shadow-xl backdrop-blur-md',
            popoverAlign === 'bottom'
              ? 'bottom-0'
              : popoverAlign === 'center'
                ? 'top-1/2 -translate-y-1/2'
                : 'top-0',
            popoverSide === 'left' ? 'right-full mr-3' : 'left-full ml-3'
          )}
        >
          {/* Header */}
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-border-default/70">
            <span className="flex items-center gap-1.5 text-[11px] font-bold tracking-normal text-fg-primary font-display">
              <Move className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
              Camera controls
            </span>
            <button
              type="button"
              onClick={closeAndRestoreFocus}
              aria-label="Close camera controls"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 rounded-lg text-surface-500 hover:bg-muted hover:text-fg-primary cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {/* Directional Pan Pad */}
          <div className="mb-3">
            <span className="text-[11px] font-semibold tracking-normal text-surface-500 block mb-1.5">
              Pan map
            </span>
            <div className="grid grid-cols-3 gap-1.5 place-items-center">
              <div aria-hidden="true" />
              <button
                type="button"
                onClick={() => handlePan('north')}
                aria-label="Pan north"
                className={cn('min-h-[44px] min-w-[44px]', buttonBaseClass)}
              >
                <ArrowUp className="w-4 h-4" aria-hidden="true" />
              </button>
              <div aria-hidden="true" />

              <button
                type="button"
                onClick={() => handlePan('west')}
                aria-label="Pan west"
                className={cn('min-h-[44px] min-w-[44px]', buttonBaseClass)}
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={handleReset}
                aria-label="Reset north"
                className={cn(
                  'min-h-[44px] min-w-[44px]',
                  buttonBaseClass,
                  (normalizedBearing !== 0 || clampedPitch !== 0) &&
                    'border-primary-500/50 bg-primary-500/10 text-primary-600 dark:text-primary-400'
                )}
              >
                <Compass
                  className="w-4 h-4 transition-transform duration-200"
                  style={{ transform: `rotate(${-normalizedBearing}deg)` }}
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                onClick={() => handlePan('east')}
                aria-label="Pan east"
                className={cn('min-h-[44px] min-w-[44px]', buttonBaseClass)}
              >
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>

              <div aria-hidden="true" />
              <button
                type="button"
                onClick={() => handlePan('south')}
                aria-label="Pan south"
                className={cn('min-h-[44px] min-w-[44px]', buttonBaseClass)}
              >
                <ArrowDown className="w-4 h-4" aria-hidden="true" />
              </button>
              <div aria-hidden="true" />
            </div>
          </div>

          {/* Bearing Rotation */}
          <div className="pt-2 border-t border-border-default/70 mb-2">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-semibold tracking-normal text-surface-500">
                Rotate
              </span>
              <span className="text-[11px] font-mono tabular-nums font-semibold text-fg-primary">
                {normalizedBearing}°
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => handleRotate(-CAMERA_ROTATE_STEP_DEG)}
                aria-label={`Rotate counterclockwise (-${CAMERA_ROTATE_STEP_DEG}°)`}
                className={cn('min-h-[44px] min-w-[44px] w-full gap-1 text-xs font-medium', buttonBaseClass)}
              >
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
                <span className="font-mono tabular-nums">-{CAMERA_ROTATE_STEP_DEG}°</span>
              </button>
              <button
                type="button"
                onClick={() => handleRotate(CAMERA_ROTATE_STEP_DEG)}
                aria-label={`Rotate clockwise (+${CAMERA_ROTATE_STEP_DEG}°)`}
                className={cn('min-h-[44px] min-w-[44px] w-full gap-1 text-xs font-medium', buttonBaseClass)}
              >
                <RotateCw className="w-4 h-4" aria-hidden="true" />
                <span className="font-mono tabular-nums">+{CAMERA_ROTATE_STEP_DEG}°</span>
              </button>
            </div>
          </div>

          {/* 3D Pitch Tilt */}
          {showPitchControls && (
            <div className="pt-2 border-t border-border-default/70">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-semibold tracking-normal text-surface-500">
                  Tilt (3D pitch)
                </span>
                <span className="text-[11px] font-mono tabular-nums font-semibold text-fg-primary">
                  {clampedPitch}°
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => handlePitch(-CAMERA_PITCH_STEP_DEG)}
                  disabled={clampedPitch <= CAMERA_MIN_PITCH_DEG}
                  aria-label={`Tilt down (-${CAMERA_PITCH_STEP_DEG}°)`}
                  className={cn('min-h-[44px] min-w-[44px] w-full gap-1 text-xs font-medium', buttonBaseClass)}
                >
                  <ChevronDown className="w-4 h-4" aria-hidden="true" />
                  <span className="font-mono tabular-nums">-{CAMERA_PITCH_STEP_DEG}°</span>
                </button>
                <button
                  type="button"
                  onClick={() => handlePitch(CAMERA_PITCH_STEP_DEG)}
                  disabled={clampedPitch >= CAMERA_MAX_PITCH_DEG}
                  aria-label={`Tilt up (+${CAMERA_PITCH_STEP_DEG}°)`}
                  className={cn('min-h-[44px] min-w-[44px] w-full gap-1 text-xs font-medium', buttonBaseClass)}
                >
                  <ChevronUp className="w-4 h-4" aria-hidden="true" />
                  <span className="font-mono tabular-nums">+{CAMERA_PITCH_STEP_DEG}°</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Polite status region for assistive technologies (WCAG 2.2 SC 4.1.3 / ARIA22) */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {statusMessage}
      </div>
    </div>
  );
};
