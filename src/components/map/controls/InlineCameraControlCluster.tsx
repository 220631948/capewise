/**
 * ============================================================
 * FILE: src/components/map/controls/InlineCameraControlCluster.tsx
 * PURPOSE:
 *   Shared, always-visible single-pointer camera control cluster providing
 *   4-way directional panning, incremental bearing rotation, 3D tilt buttons,
 *   a single-point-activatable 3D pitch step bar, roving-tabindex keyboard
 *   navigation, and a polite status live region.
 *
 * RESPONSIBILITIES:
 *   - Provide single-pointer alternatives to drag-pan, right-click/Ctrl-drag
 *     rotate, and two-finger touch rotate/pitch (WCAG 2.2 SC 2.5.1, SC 2.5.7)
 *   - Enforce >= 24x24 CSS px target sizes on mobile and >= 36x36 CSS px on
 *     desktop with non-overlapping hit areas (WCAG 2.2 SC 2.5.8)
 *   - Provide a single-point pitch step bar when 3D mode is active (G216)
 *   - Group controls in a roving-tabindex role="toolbar" (1 tab stop)
 *   - Announce camera updates via a polite role="status" live region (SC 4.1.3)
 *   - Respect prefers-reduced-motion and hide pitch controls when WebGL2 is
 *     unavailable
 *
 * ARCHITECTURE ROLE:
 *   Shared inline camera navigation cluster embedded in UnifiedMapControlStack,
 *   MapCanvasInlineControls, and DrawToolbar.
 *
 * KEY ELEMENTS:
 *   - InlineCameraControlCluster (exported functional component)
 *   - InlineCameraControlClusterProps (interface contract)
 *   - PanDirection union type and step constants
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/lib/utils (cn)
 *   - @/utils/webgl (isWebGL2Available)
 *
 * DATA FLOW:
 *   Input: mapRef, bearing, pitch, is3D, isMotionReduced, showPitch, compact,
 *          and optional onPan / onRotate / onSetPitch callbacks.
 *   Output: Camera panBy/easeTo commands and polite live-region announcements.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for WCAG 2.2 SC 2.5.1, SC 2.5.7,
 *     SC 2.5.8, and SC 4.1.3 single-pointer map camera navigation.
 *
 * AI AGENT NOTES:
 *   - Use CapeWise surface/border/primary/focus-ring tokens only; no raw hex.
 *   - Keep every interactive button >= 24x24 CSS px.
 *   - Never focus the role="status" live region.
 * ============================================================
 */

import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronsDown,
  ChevronsUp,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { isWebGL2Available } from '@/utils/webgl';

export type PanDirection = 'north' | 'south' | 'east' | 'west';

export const CAMERA_PAN_STEP_PX = 120;
export const CAMERA_ROTATE_STEP_DEG = 15;
export const CAMERA_PITCH_STEP_DEG = 10;
export const CAMERA_MAX_PITCH = 60;
export const PITCH_PRESET_STEPS = [0, 20, 40, 60] as const;

export const PAN_OFFSETS: Record<PanDirection, [number, number]> = {
  north: [0, -CAMERA_PAN_STEP_PX],
  south: [0, CAMERA_PAN_STEP_PX],
  west: [-CAMERA_PAN_STEP_PX, 0],
  east: [CAMERA_PAN_STEP_PX, 0],
};

interface CameraMapLike {
  getMap?: () => CameraMapLike | null;
  panBy?: (offset: [number, number], options?: Record<string, unknown>) => void;
  easeTo?: (options: Record<string, unknown>) => void;
  getBearing?: () => number;
  getPitch?: () => number;
}

export interface InlineCameraControlClusterProps {
  /** Optional MapRef or MapRefBridge used when callbacks are omitted */
  mapRef?: React.RefObject<unknown | null> | { current: unknown | null };
  /** Current map bearing in degrees */
  bearing?: number;
  /** Current map pitch in degrees (0-60) */
  pitch?: number;
  /** Whether 3D mode is active (reveals single-point pitch step bar) */
  is3D?: boolean;
  /** Pan callback; falls back to mapRef.panBy when omitted */
  onPan?: (direction: PanDirection) => void;
  /** Rotate callback (delta in degrees); falls back to mapRef.easeTo when omitted */
  onRotate?: (deltaDegrees: number) => void;
  /** Pitch callback (absolute pitch 0-60); falls back to mapRef.easeTo when omitted */
  onSetPitch?: (nextPitch: number) => void;
  /** Whether reduced motion is enabled (sets animation duration to 0) */
  isMotionReduced?: boolean;
  /** Override pitch button visibility (defaults to WebGL2 availability in browsers) */
  showPitch?: boolean;
  /** Compact 28px sizing for narrow secondary toolbars */
  compact?: boolean;
  className?: string;
}

function normalizeBearing(degrees: number): number {
  return Math.round(((degrees % 360) + 360) % 360) % 360;
}

function clampPitch(degrees: number): number {
  return Math.max(0, Math.min(CAMERA_MAX_PITCH, Math.round(degrees)));
}

function resolveReducedMotion(propValue?: boolean): boolean {
  if (typeof propValue === 'boolean') return propValue;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  }
  return false;
}

function resolveDefaultShowPitch(): boolean {
  if (typeof window === 'undefined') return true;
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
    return true;
  }
  return isWebGL2Available();
}

function unwrapMap(mapRef?: InlineCameraControlClusterProps['mapRef']): CameraMapLike | null {
  const raw = mapRef?.current as CameraMapLike | null | undefined;
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.panBy === 'function' || typeof raw.easeTo === 'function') {
    return raw;
  }
  const inner = typeof raw.getMap === 'function' ? raw.getMap() : null;
  return inner && typeof inner === 'object' ? inner : null;
}

export const InlineCameraControlCluster: React.FC<InlineCameraControlClusterProps> = ({
  mapRef,
  bearing = 0,
  pitch = 0,
  is3D = false,
  onPan,
  onRotate,
  onSetPitch,
  isMotionReduced,
  showPitch,
  compact = false,
  className,
}) => {
  const pitchEnabled = useMemo(
    () => (typeof showPitch === 'boolean' ? showPitch : resolveDefaultShowPitch()),
    [showPitch]
  );
  const showPitchBar = pitchEnabled && (is3D || pitch > 0);

  const [activeIndex, setActiveIndex] = useState(0);
  const [announcement, setAnnouncement] = useState<{ text: string; toggle: boolean }>({
    text: '',
    toggle: false,
  });
  const toolbarRef = useRef<HTMLDivElement>(null);

  const announce = useCallback((message: string) => {
    setAnnouncement((prev) => ({
      text: message,
      toggle: prev.text === message ? !prev.toggle : false,
    }));
  }, []);

  const readCurrentBearing = useCallback((): number => {
    const map = unwrapMap(mapRef);
    if (map && typeof map.getBearing === 'function') {
      const value = map.getBearing();
      if (typeof value === 'number' && Number.isFinite(value)) return value;
    }
    return bearing;
  }, [mapRef, bearing]);

  const readCurrentPitch = useCallback((): number => {
    const map = unwrapMap(mapRef);
    if (map && typeof map.getPitch === 'function') {
      const value = map.getPitch();
      if (typeof value === 'number' && Number.isFinite(value)) return value;
    }
    return pitch;
  }, [mapRef, pitch]);

  const handlePan = useCallback(
    (direction: PanDirection) => {
      const duration = resolveReducedMotion(isMotionReduced) ? 0 : 250;
      if (onPan) {
        onPan(direction);
      } else {
        const map = unwrapMap(mapRef);
        map?.panBy?.(PAN_OFFSETS[direction], { duration });
      }
      announce(`Panned map ${direction}`);
    },
    [announce, isMotionReduced, mapRef, onPan]
  );

  const handleRotate = useCallback(
    (deltaDegrees: number) => {
      const currentBearing = readCurrentBearing();
      const rawNext = currentBearing + deltaDegrees;
      const roundedNext = normalizeBearing(rawNext);
      const duration = resolveReducedMotion(isMotionReduced) ? 0 : 250;
      if (onRotate) {
        onRotate(deltaDegrees);
      } else {
        const map = unwrapMap(mapRef);
        map?.easeTo?.({ bearing: rawNext, duration, essential: true });
      }
      const directionLabel = deltaDegrees < 0 ? 'left' : 'right';
      announce(`Rotated map ${directionLabel}, bearing ${roundedNext} degrees`);
    },
    [announce, isMotionReduced, mapRef, onRotate, readCurrentBearing]
  );

  const handleTiltDelta = useCallback(
    (deltaDegrees: number) => {
      const currentPitch = readCurrentPitch();
      const nextPitch = clampPitch(currentPitch + deltaDegrees);
      const duration = resolveReducedMotion(isMotionReduced) ? 0 : 250;
      if (onSetPitch) {
        onSetPitch(nextPitch);
      } else {
        const map = unwrapMap(mapRef);
        map?.easeTo?.({ pitch: nextPitch, duration, essential: true });
      }
      const directionLabel = deltaDegrees > 0 ? 'up' : 'down';
      announce(`Tilted map ${directionLabel}, pitch ${nextPitch} degrees`);
    },
    [announce, isMotionReduced, mapRef, onSetPitch, readCurrentPitch]
  );

  const handleSelectPitchStep = useCallback(
    (targetPitch: number) => {
      const clamped = clampPitch(targetPitch);
      const duration = resolveReducedMotion(isMotionReduced) ? 0 : 250;
      if (onSetPitch) {
        onSetPitch(clamped);
      } else {
        const map = unwrapMap(mapRef);
        map?.easeTo?.({ pitch: clamped, duration, essential: true });
      }
      announce(`Set map pitch to ${clamped} degrees`);
    },
    [announce, isMotionReduced, mapRef, onSetPitch]
  );

  const handleToolbarKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    const container = toolbarRef.current;
    if (!container) return;
    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
    );
    if (buttons.length === 0) return;

    const currentIdx = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (currentIdx === -1) return;

    let nextIdx: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIdx = (currentIdx + 1) % buttons.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIdx = (currentIdx - 1 + buttons.length) % buttons.length;
    } else if (event.key === 'Home') {
      nextIdx = 0;
    } else if (event.key === 'End') {
      nextIdx = buttons.length - 1;
    }

    if (nextIdx !== null) {
      event.preventDefault();
      setActiveIndex(nextIdx);
      buttons[nextIdx].focus();
    }
  }, []);

  const buttonSizeClass = compact
    ? 'min-h-[28px] min-w-[28px] h-7 w-7'
    : 'min-h-[28px] min-w-[28px] h-7 w-7 sm:min-h-[36px] sm:min-w-[36px] sm:h-9 sm:w-9';

  const baseButtonClass = cn(
    buttonSizeClass,
    'inline-flex items-center justify-center rounded-lg border border-border-default/70 bg-elevated text-fg-secondary',
    'hover:bg-muted hover:text-fg-primary transition-colors cursor-pointer',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'
  );

  const iconClass = compact ? 'h-3.5 w-3.5' : 'h-3.5 w-3.5 sm:h-4 sm:w-4';

  // Track sequential button indices for roving tabindex
  let idx = 0;
  const tabIndexFor = (buttonIdx: number) => (activeIndex === buttonIdx ? 0 : -1);
  const onFocusFor = (buttonIdx: number) => () => setActiveIndex(buttonIdx);

  const rotateLeftIdx = idx++;
  const panNorthIdx = idx++;
  const rotateRightIdx = idx++;
  const panWestIdx = idx++;
  const panEastIdx = idx++;
  const tiltDownIdx = pitchEnabled ? idx++ : -1;
  const panSouthIdx = idx++;
  const tiltUpIdx = pitchEnabled ? idx++ : -1;
  const pitchStepBaseIdx = idx;

  const roundedPitch = clampPitch(pitch);
  const nearestPreset = PITCH_PRESET_STEPS.reduce((best, step) =>
    Math.abs(step - roundedPitch) < Math.abs(best - roundedPitch) ? step : best
  );

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="Map camera navigation"
      data-overlay-id="inline-camera-controls"
      onKeyDown={handleToolbarKeyDown}
      className={cn(
        'relative z-controls flex flex-col items-center gap-1 rounded-xl border border-border-default/70 bg-elevated/85 p-1.5 shadow-xl backdrop-blur-md',
        className
      )}
    >
      {/* 3x3 single-pointer pan, rotate, and tilt pad */}
      <div className="grid grid-cols-3 gap-1">
        {/* Row 1: Rotate Left | Pan North | Rotate Right */}
        <button
          type="button"
          tabIndex={tabIndexFor(rotateLeftIdx)}
          onFocus={onFocusFor(rotateLeftIdx)}
          onClick={() => handleRotate(-CAMERA_ROTATE_STEP_DEG)}
          aria-label="Rotate map left"
          title="Rotate map left (15°)"
          className={cn('min-h-7 min-w-7', baseButtonClass)}
        >
          <RotateCcw className={iconClass} aria-hidden="true" />
        </button>

        <button
          type="button"
          tabIndex={tabIndexFor(panNorthIdx)}
          onFocus={onFocusFor(panNorthIdx)}
          onClick={() => handlePan('north')}
          aria-label="Pan map north"
          title="Pan map north"
          className={cn('min-h-7 min-w-7', baseButtonClass)}
        >
          <ArrowUp className={iconClass} aria-hidden="true" />
        </button>

        <button
          type="button"
          tabIndex={tabIndexFor(rotateRightIdx)}
          onFocus={onFocusFor(rotateRightIdx)}
          onClick={() => handleRotate(CAMERA_ROTATE_STEP_DEG)}
          aria-label="Rotate map right"
          title="Rotate map right (15°)"
          className={cn('min-h-7 min-w-7', baseButtonClass)}
        >
          <RotateCw className={iconClass} aria-hidden="true" />
        </button>

        {/* Row 2: Pan West | Center Telemetry | Pan East */}
        <button
          type="button"
          tabIndex={tabIndexFor(panWestIdx)}
          onFocus={onFocusFor(panWestIdx)}
          onClick={() => handlePan('west')}
          aria-label="Pan map west"
          title="Pan map west"
          className={cn('min-h-7 min-w-7', baseButtonClass)}
        >
          <ArrowLeft className={iconClass} aria-hidden="true" />
        </button>

        <div
          aria-hidden="true"
          className={cn(
            buttonSizeClass,
            'inline-flex items-center justify-center rounded-lg text-[10px] font-mono tabular-nums font-semibold text-fg-secondary select-none'
          )}
        >
          {pitchEnabled && roundedPitch > 0 ? `${roundedPitch}°` : `${normalizeBearing(bearing)}°`}
        </div>

        <button
          type="button"
          tabIndex={tabIndexFor(panEastIdx)}
          onFocus={onFocusFor(panEastIdx)}
          onClick={() => handlePan('east')}
          aria-label="Pan map east"
          title="Pan map east"
          className={cn('min-h-7 min-w-7', baseButtonClass)}
        >
          <ArrowRight className={iconClass} aria-hidden="true" />
        </button>

        {/* Row 3: Tilt Down | Pan South | Tilt Up */}
        {pitchEnabled ? (
          <button
            type="button"
            tabIndex={tabIndexFor(tiltDownIdx)}
            onFocus={onFocusFor(tiltDownIdx)}
            onClick={() => handleTiltDelta(-CAMERA_PITCH_STEP_DEG)}
            aria-label="Tilt map down"
            title="Tilt map down (decrease pitch)"
            className={cn('min-h-7 min-w-7', baseButtonClass)}
          >
            <ChevronsDown className={iconClass} aria-hidden="true" />
          </button>
        ) : (
          <span aria-hidden="true" />
        )}

        <button
          type="button"
          tabIndex={tabIndexFor(panSouthIdx)}
          onFocus={onFocusFor(panSouthIdx)}
          onClick={() => handlePan('south')}
          aria-label="Pan map south"
          title="Pan map south"
          className={cn('min-h-7 min-w-7', baseButtonClass)}
        >
          <ArrowDown className={iconClass} aria-hidden="true" />
        </button>

        {pitchEnabled ? (
          <button
            type="button"
            tabIndex={tabIndexFor(tiltUpIdx)}
            onFocus={onFocusFor(tiltUpIdx)}
            onClick={() => handleTiltDelta(CAMERA_PITCH_STEP_DEG)}
            aria-label="Tilt map up"
            title="Tilt map up (increase pitch)"
            className={cn('min-h-7 min-w-7', baseButtonClass)}
          >
            <ChevronsUp className={iconClass} aria-hidden="true" />
          </button>
        ) : (
          <span aria-hidden="true" />
        )}
      </div>

      {/* Single-point-activatable 3D pitch step bar (WCAG 2.2 Technique G216) */}
      {showPitchBar && (
        <div
          role="group"
          aria-label="3D pitch presets"
          className="flex w-full items-center justify-between gap-1 border-t border-border-default/70 pt-1"
        >
          {PITCH_PRESET_STEPS.map((step, stepOffset) => {
            const buttonIdx = pitchStepBaseIdx + stepOffset;
            const isSelected = nearestPreset === step;
            return (
              <button
                key={step}
                type="button"
                tabIndex={tabIndexFor(buttonIdx)}
                onFocus={onFocusFor(buttonIdx)}
                onClick={() => handleSelectPitchStep(step)}
                aria-pressed={isSelected}
                aria-label={`Set pitch to ${step} degrees`}
                title={`Set 3D pitch to ${step}°`}
                className={cn(
                  'min-h-[24px] min-w-[24px] flex-1 inline-flex items-center justify-center rounded-md border px-1 text-[10px] font-mono tabular-nums font-semibold transition-colors cursor-pointer',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  isSelected
                    ? 'border-primary-500 bg-primary-500/15 text-primary-700 dark:text-primary-300'
                    : 'border-border-default/70 bg-elevated text-fg-secondary hover:bg-muted hover:text-fg-primary'
                )}
              >
                {step}°
              </button>
            );
          })}
        </div>
      )}

      {/* Polite status live region (WCAG 2.2 SC 4.1.3 / Technique ARIA22) */}
      <span
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {announcement.text ? (announcement.toggle ? `${announcement.text}\u00A0` : announcement.text) : ''}
      </span>
    </div>
  );
};
