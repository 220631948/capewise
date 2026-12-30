/**
 * ============================================================
 * FILE: src/hooks/usePausableDismiss.ts
 * PURPOSE:
 *   Shared React hook for accessible auto-dismissing local banners
 *   and contextual notifications. Implements WCAG 2.2 Level A
 *   SC 2.2.1 (Timing Adjustable) by tracking remaining duration,
 *   pausing on pointer hover, keyboard focus, and window blur,
 *   resuming on leave/blur/focus, supporting a "Keep open" turn-off
 *   control and `durationMs: Infinity`, and cleaning up timers on
 *   unmount or message replacement.
 *
 * RESPONSIBILITIES:
 *   - Schedule auto-dismissal timers for finite `durationMs` values
 *   - Track remaining milliseconds across pause/resume cycles
 *   - Pause on `onMouseEnter`, `onFocus`, `window` `blur`, and `keepOpen`
 *   - Resume on `onMouseLeave`, `onBlur` (leaving container), `window` `focus`
 *   - Reset remaining duration and `keepOpen` when `resetKey` or `durationMs` changes
 *   - Clean up pending timers and window listeners on unmount or manual `dismiss()`
 *
 * ARCHITECTURE ROLE:
 *   Shared timing primitive for locally docked contextual banners
 *   (MapPage, MapToolsZone, PermissionToggle, ImpersonationContext,
 *   TenantSettingsPage) alongside the global Radix Toaster.
 *
 * KEY ELEMENTS:
 *   - usePausableDismiss hook
 *   - UsePausableDismissOptions, UsePausableDismissResult types
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useMemo, useRef, useState)
 *
 * DATA FLOW:
 *   Input: { isOpen, durationMs, onDismiss, resetKey? }
 *   Output: { isPaused, keepOpen, toggleKeepOpen, setKeepOpen, dismiss,
 *             containerProps, onMouseEnter, onMouseLeave, onFocus, onBlur }
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation to replace unpausable setTimeout auto-dismissals
 *     across local contextual banners (WCAG 2.2 SC 2.2.1 techniques G4 & G198).
 * ============================================================
 */

import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type FocusEvent, type SetStateAction } from 'react';

export interface UsePausableDismissOptions {
  /** Whether the local banner is currently visible. */
  isOpen: boolean;
  /** Auto-dismiss timeout in milliseconds. Pass `Infinity` for persistent banners. */
  durationMs: number;
  /** Callback invoked when the timer expires or `dismiss()` is called manually. */
  onDismiss: () => void;
  /**
   * Optional identity key for the active message. Whenever this value changes
   * while `isOpen` is true, the remaining duration resets to `durationMs` and
   * `keepOpen` resets to `false`.
   */
  resetKey?: string | number | null;
}

export interface PausableDismissContainerProps {
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onFocus: () => void;
  onBlur: (event?: FocusEvent<HTMLElement>) => void;
}

export interface UsePausableDismissResult extends PausableDismissContainerProps {
  /** Whether auto-dismissal is currently paused by hover, focus, window blur, or `keepOpen`. */
  isPaused: boolean;
  /** Whether the user turned off auto-dismissal for the current banner. */
  keepOpen: boolean;
  /** Toggle `keepOpen` on/off. */
  toggleKeepOpen: () => void;
  /** Explicitly set `keepOpen`. */
  setKeepOpen: Dispatch<SetStateAction<boolean>>;
  /** Immediately clear any pending timer and invoke `onDismiss`. */
  dismiss: () => void;
  /** Convenience event handlers to spread onto the banner container element. */
  containerProps: PausableDismissContainerProps;
}

export function usePausableDismiss({
  isOpen,
  durationMs,
  onDismiss,
  resetKey,
}: UsePausableDismissOptions): UsePausableDismissResult {
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [isWindowBlurred, setIsWindowBlurred] = useState(false);
  const [keepOpen, setKeepOpen] = useState(false);

  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedAtRef = useRef<number | null>(null);
  const remainingMsRef = useRef<number>(durationMs);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // Reset countdown when the banner opens, closes, changes duration, or receives a new message identity.
  useEffect(() => {
    clearTimer();
    remainingMsRef.current = durationMs;
    startedAtRef.current = null;
    setKeepOpen(false);
    if (!isOpen) {
      setIsHovered(false);
      setIsFocused(false);
      setIsWindowBlurred(false);
    }
  }, [isOpen, durationMs, resetKey, clearTimer]);

  // Pause when the browser window loses focus and resume when it regains focus.
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') {
      return;
    }

    const handleWindowBlur = () => {
      setIsWindowBlurred(true);
    };
    const handleWindowFocus = () => {
      setIsWindowBlurred(false);
    };

    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);

    return () => {
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, [isOpen]);

  const isPaused = keepOpen || isHovered || isFocused || isWindowBlurred;

  // Schedule or pause the countdown timer, preserving remaining milliseconds across pauses.
  useEffect(() => {
    if (!isOpen || !Number.isFinite(durationMs) || isPaused) {
      clearTimer();
      startedAtRef.current = null;
      return;
    }

    const delay = Math.max(0, remainingMsRef.current);
    startedAtRef.current = Date.now();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      startedAtRef.current = null;
      remainingMsRef.current = 0;
      onDismissRef.current();
    }, delay);

    return () => {
      clearTimer();
      if (startedAtRef.current !== null) {
        const elapsed = Math.max(0, Date.now() - startedAtRef.current);
        remainingMsRef.current = Math.max(0, remainingMsRef.current - elapsed);
        startedAtRef.current = null;
      }
    };
  }, [isOpen, durationMs, resetKey, isPaused, clearTimer]);

  const onMouseEnter = useCallback(() => {
    setIsHovered(true);
  }, []);

  const onMouseLeave = useCallback(() => {
    setIsHovered(false);
  }, []);

  const onFocus = useCallback(() => {
    setIsFocused(true);
  }, []);

  const onBlur = useCallback((event?: FocusEvent<HTMLElement>) => {
    const nextTarget = event?.relatedTarget as Node | null | undefined;
    if (event?.currentTarget && nextTarget && event.currentTarget.contains(nextTarget)) {
      return;
    }
    setIsFocused(false);
  }, []);

  const toggleKeepOpen = useCallback(() => {
    setKeepOpen((prev) => !prev);
  }, []);

  const dismiss = useCallback(() => {
    clearTimer();
    startedAtRef.current = null;
    remainingMsRef.current = 0;
    onDismissRef.current();
  }, [clearTimer]);

  const containerProps = useMemo<PausableDismissContainerProps>(
    () => ({
      onMouseEnter,
      onMouseLeave,
      onFocus,
      onBlur,
    }),
    [onMouseEnter, onMouseLeave, onFocus, onBlur]
  );

  return {
    isPaused,
    keepOpen,
    toggleKeepOpen,
    setKeepOpen,
    dismiss,
    containerProps,
    onMouseEnter,
    onMouseLeave,
    onFocus,
    onBlur,
  };
}
