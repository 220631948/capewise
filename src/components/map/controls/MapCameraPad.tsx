/**
 * ============================================================
 * FILE: src/components/map/controls/MapCameraPad.tsx
 * PURPOSE:
 *   Reusable collapsible single-pointer and keyboard camera navigation pad
 *   for 2D and 3D CapeWise map views. Provides directional panning,
 *   incremental bearing rotation, 3D pitch tilt, reset north, and a polite
 *   screen-reader status region without crowding the map canvas.
 *
 * RESPONSIBILITIES:
 *   - Render a glassmorphic camera navigation flyout panel (MapCameraPadPanel)
 *   - Render a self-contained trigger + flyout popover (MapCameraPad) for
 *     secondary map surfaces (MapCanvasInlineControls, DrawToolbar)
 *   - Enforce >=44x44 CSS pixel hit targets and visible focus-visible rings
 *   - Announce debounced camera outcomes via a polite role="status" region
 *     without moving keyboard focus
 *   - Restore keyboard focus to the trigger button when dismissed via Escape
 *     or the close button
 *
 * ARCHITECTURE ROLE:
 *   Shared map control primitive mounted inside UnifiedMapControlStack,
 *   MapCanvasInlineControls, and DrawToolbar so every map surface offers
 *   single-pointer alternatives to dragging and multipoint gestures.
 *
 * KEY ELEMENTS:
 *   - MapCameraPad (trigger + popover wrapper)
 *   - MapCameraPadPanel (flyout content panel)
 *   - CAMERA_PAN_STEP_PX, CAMERA_ROTATE_STEP_DEG, CAMERA_PITCH_STEP_DEG
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/lib/utils (cn)
 *   - @/components/map/mapRefBridge (normalizeBearing, clampPitch, CAMERA_MIN_PITCH, CAMERA_MAX_PITCH)
 *
 * DATA FLOW:
 *   Input: bearing, pitch, showPitchControls, onPanBy, onRotateBy, onPitchBy, onResetNorth
 *   Output: immediate camera movement callbacks + debounced polite status announcements
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Migrated flyout panel shadow from raw shadow-xl to semantic shadow-elevation-3.
 *   - 2026-12-28: Initial creation for single-pointer and keyboard camera navigation
 *     across primary and secondary map surfaces.
 *
 * AI AGENT NOTES:
 *   - Use CapeWise design tokens only (surface-*, primary-*, border-default, elevated,
 *     fg-primary, fg-secondary, muted, focus-ring). Never hardcode raw hex values.
 *   - Never debounce the camera movement callbacks themselves; only debounce the
 *     role="status" announcement text to avoid speech-queue flooding.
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
import {
  CAMERA_MAX_PITCH,
  CAMERA_MIN_PITCH,
  clampPitch,
  normalizeBearing,
} from '@/components/map/mapRefBridge';

export { CAMERA_MAX_PITCH, CAMERA_MIN_PITCH, clampPitch, normalizeBearing };

export const CAMERA_PAN_STEP_PX = 120;
export const CAMERA_ROTATE_STEP_DEG = 15;
export const CAMERA_PITCH_STEP_DEG = 10;
const STATUS_DEBOUNCE_MS = 150;

export interface MapCameraPadPanelProps {
  /** DOM id for aria-controls linkage */
  id?: string;
  /** Current map bearing in degrees */
  bearing?: number;
  /** Current map pitch in degrees */
  pitch?: number;
  /** Pan the map by a pixel offset [dx, dy] */
  onPanBy: (offset: [number, number]) => void;
  /** Rotate the map bearing by a delta in degrees */
  onRotateBy: (deltaDegrees: number) => void;
  /** Adjust 3D pitch by a delta in degrees (optional; hidden when omitted or showPitchControls is false) */
  onPitchBy?: (deltaDegrees: number) => void;
  /** Reset bearing and pitch to north/flat */
  onResetNorth: () => void;
  /** Close the camera pad popover */
  onClose?: () => void;
  /** Whether to show 3D pitch tilt controls (defaults to true when onPitchBy is provided) */
  showPitchControls?: boolean;
  /** Optional debounce delay override for polite status announcements (ms) */
  statusDebounceMs?: number;
  className?: string;
}

const PAD_BUTTON_CLASS = cn(
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-border-default/70 bg-elevated text-fg-secondary',
  'hover:bg-muted hover:text-fg-primary transition-colors cursor-pointer',
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'
);

export const MapCameraPadPanel: React.FC<MapCameraPadPanelProps> = ({
  id,
  bearing = 0,
  pitch = 0,
  onPanBy,
  onRotateBy,
  onPitchBy,
  onResetNorth,
  onClose,
  showPitchControls = true,
  statusDebounceMs = STATUS_DEBOUNCE_MS,
  className,
}) => {
  const normalizedBearing = normalizeBearing(bearing);
  const clampedPitch = clampPitch(pitch);
  const [announcement, setAnnouncement] = useState('');
  const announceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestBearingRef = useRef(normalizedBearing);
  const latestPitchRef = useRef(clampedPitch);

  useEffect(() => {
    latestBearingRef.current = normalizedBearing;
  }, [normalizedBearing]);

  useEffect(() => {
    latestPitchRef.current = clampedPitch;
  }, [clampedPitch]);

  useEffect(() => {
    return () => {
      if (announceTimerRef.current !== null) {
        clearTimeout(announceTimerRef.current);
      }
    };
  }, []);

  const queueAnnouncement = useCallback(
    (message: string) => {
      if (announceTimerRef.current !== null) {
        clearTimeout(announceTimerRef.current);
      }
      if (statusDebounceMs <= 0) {
        setAnnouncement(message);
        return;
      }
      announceTimerRef.current = setTimeout(() => {
        announceTimerRef.current = null;
        setAnnouncement(message);
      }, statusDebounceMs);
    },
    [statusDebounceMs]
  );

  const handlePan = useCallback(
    (direction: 'north' | 'south' | 'east' | 'west', offset: [number, number]) => {
      onPanBy(offset);
      queueAnnouncement(`Panned ${direction}`);
    },
    [onPanBy, queueAnnouncement]
  );

  const handleRotate = useCallback(
    (deltaDegrees: number) => {
      const nextBearing = normalizeBearing(latestBearingRef.current + deltaDegrees);
      latestBearingRef.current = nextBearing;
      onRotateBy(deltaDegrees);
      queueAnnouncement(`Bearing ${nextBearing} degrees`);
    },
    [onRotateBy, queueAnnouncement]
  );

  const handlePitch = useCallback(
    (deltaDegrees: number) => {
      if (!onPitchBy) return;
      const nextPitch = clampPitch(latestPitchRef.current + deltaDegrees);
      latestPitchRef.current = nextPitch;
      onPitchBy(deltaDegrees);
      queueAnnouncement(`Pitch ${nextPitch} degrees`);
    },
    [onPitchBy, queueAnnouncement]
  );

  const handleReset = useCallback(() => {
    latestBearingRef.current = 0;
    latestPitchRef.current = 0;
    onResetNorth();
    queueAnnouncement('Reset orientation to north, bearing 0 degrees, pitch 0 degrees');
  }, [onResetNorth, queueAnnouncement]);

  const canPitch = showPitchControls && typeof onPitchBy === 'function';

  return (
    <div
      id={id}
      data-overlay-id="camera-pad-flyout"
      role="region"
      aria-label="Camera navigation"
      className={cn(
        'w-60 rounded-xl border border-border-default/70 bg-elevated/90 p-3 shadow-elevation-3 backdrop-blur-md text-fg-primary',
        className
      )}
    >
      {/* Header & Live Telemetry Readout */}
      <div className="flex items-center justify-between gap-2 pb-2 mb-2.5 border-b border-border-default/70">
        <div className="flex flex-col min-w-0">
          <span className="flex items-center gap-1.5 text-[11px] font-bold tracking-normal text-fg-primary font-display">
            <Move className="w-3.5 h-3.5 text-primary-500 shrink-0" aria-hidden="true" />
            Camera navigation
          </span>
          <span className="mt-0.5 font-mono tabular-nums text-[11px] text-surface-500">
            Bearing {normalizedBearing}°{canPitch ? ` · Pitch ${clampedPitch}°` : ''}
          </span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close camera navigation"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center p-2 rounded-lg text-surface-500 hover:text-fg-primary hover:bg-muted cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Directional Pan Grid + Reset North Center */}
      <div className="mb-3">
        <span className="block text-[11px] font-bold tracking-normal text-surface-500 mb-1.5">
          Pan map
        </span>
        <div className="grid grid-cols-3 gap-1.5 place-items-center">
          <div aria-hidden="true" />
          <button
            type="button"
            onClick={() => handlePan('north', [0, -CAMERA_PAN_STEP_PX])}
            aria-label="Pan north"
            className={cn('min-h-[44px] min-w-[44px]', PAD_BUTTON_CLASS)}
          >
            <ArrowUp className="w-4 h-4" aria-hidden="true" />
          </button>
          <div aria-hidden="true" />

          <button
            type="button"
            onClick={() => handlePan('west', [-CAMERA_PAN_STEP_PX, 0])}
            aria-label="Pan west"
            className={cn('min-h-[44px] min-w-[44px]', PAD_BUTTON_CLASS)}
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={handleReset}
            aria-label="Reset north"
            className={cn(
              'min-h-[44px] min-w-[44px]',
              PAD_BUTTON_CLASS,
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
            onClick={() => handlePan('east', [CAMERA_PAN_STEP_PX, 0])}
            aria-label="Pan east"
            className={cn('min-h-[44px] min-w-[44px]', PAD_BUTTON_CLASS)}
          >
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>

          <div aria-hidden="true" />
          <button
            type="button"
            onClick={() => handlePan('south', [0, CAMERA_PAN_STEP_PX])}
            aria-label="Pan south"
            className={cn('min-h-[44px] min-w-[44px]', PAD_BUTTON_CLASS)}
          >
            <ArrowDown className="w-4 h-4" aria-hidden="true" />
          </button>
          <div aria-hidden="true" />
        </div>
      </div>

      {/* Rotate Bearing Row */}
      <div className={cn('pt-2 border-t border-border-default/70', canPitch && 'mb-2.5')}>
        <span className="block text-[11px] font-bold tracking-normal text-surface-500 mb-1.5">
          Rotate ({CAMERA_ROTATE_STEP_DEG}° steps)
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => handleRotate(-CAMERA_ROTATE_STEP_DEG)}
            aria-label="Rotate counterclockwise"
            className={cn('min-h-[44px] min-w-[44px]', PAD_BUTTON_CLASS, 'w-full gap-1.5 px-2 text-xs font-medium')}
          >
            <RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Left</span>
          </button>
          <button
            type="button"
            onClick={() => handleRotate(CAMERA_ROTATE_STEP_DEG)}
            aria-label="Rotate clockwise"
            className={cn('min-h-[44px] min-w-[44px]', PAD_BUTTON_CLASS, 'w-full gap-1.5 px-2 text-xs font-medium')}
          >
            <RotateCw className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Right</span>
          </button>
        </div>
      </div>

      {/* 3D Pitch / Tilt Row */}
      {canPitch && (
        <div className="pt-2 border-t border-border-default/70">
          <span className="block text-[11px] font-bold tracking-normal text-surface-500 mb-1.5">
            Tilt ({CAMERA_MIN_PITCH}°–{CAMERA_MAX_PITCH}°)
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => handlePitch(CAMERA_PITCH_STEP_DEG)}
              aria-label="Tilt up"
              className={cn('min-h-[44px] min-w-[44px]', PAD_BUTTON_CLASS, 'w-full gap-1.5 px-2 text-xs font-medium')}
            >
              <ChevronUp className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Tilt up</span>
            </button>
            <button
              type="button"
              onClick={() => handlePitch(-CAMERA_PITCH_STEP_DEG)}
              aria-label="Tilt down"
              className={cn('min-h-[44px] min-w-[44px]', PAD_BUTTON_CLASS, 'w-full gap-1.5 px-2 text-xs font-medium')}
            >
              <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Tilt down</span>
            </button>
          </div>
        </div>
      )}

      {/* Polite status live region for screen-reader feedback */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>
    </div>
  );
};

export interface MapCameraPadProps extends Omit<MapCameraPadPanelProps, 'id' | 'onClose'> {
  /** Controlled open state (optional; uncontrolled when omitted) */
  open?: boolean;
  /** Controlled open state change callback */
  onOpenChange?: (open: boolean) => void;
  /** Side of the trigger button where the popover opens */
  placement?: 'left' | 'right';
  /** Accessible name for the trigger button */
  triggerLabel?: string;
  /** Additional classes for the trigger button */
  triggerClassName?: string;
  /** Additional classes for the popover container */
  popoverClassName?: string;
  /** Additional classes for the root wrapper */
  wrapperClassName?: string;
}

export const MapCameraPad: React.FC<MapCameraPadProps> = ({
  open,
  onOpenChange,
  placement = 'left',
  triggerLabel = 'Camera navigation',
  triggerClassName,
  popoverClassName,
  wrapperClassName,
  ...panelProps
}) => {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isControlled = typeof open === 'boolean';
  const isOpen = isControlled ? open : uncontrolledOpen;
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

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

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeAndRestoreFocus();
      }
    };

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (rootRef.current && target && !rootRef.current.contains(target)) {
        setOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [isOpen, closeAndRestoreFocus, setOpen]);

  return (
    <div ref={rootRef} className={cn('relative inline-flex', wrapperClassName)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(!isOpen)}
        aria-expanded={isOpen}
        aria-controls={panelId}
        aria-label={triggerLabel}
        className={cn(
          'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-fg-secondary hover:bg-muted hover:text-fg-primary cursor-pointer transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
          isOpen && 'bg-primary-500/15 text-primary-600 dark:bg-primary-500/25 dark:text-primary-400',
          triggerClassName
        )}
      >
        <Move className="w-4 h-4" aria-hidden="true" />
      </button>

      {isOpen && (
        <div
          className={cn(
            'absolute bottom-0 z-drawer',
            placement === 'left' ? 'right-full mr-3' : 'left-full ml-3',
            popoverClassName
          )}
        >
          <MapCameraPadPanel
            id={panelId}
            onClose={closeAndRestoreFocus}
            {...panelProps}
          />
        </div>
      )}
    </div>
  );
};
