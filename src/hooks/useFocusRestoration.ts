/**
 * ============================================================
 * FILE: src/hooks/useFocusRestoration.ts
 * PURPOSE:
 *   Shared keyboard focus capture and restoration hook for non-modal workspace
 *   drawers, floating panels, and mobile bottom sheets. Prevents focus from
 *   dropping to document.body on close or Escape dismissal (WCAG 2.2 SC 2.4.3).
 *
 * RESPONSIBILITIES:
 *   - Capture document.activeElement when a non-modal overlay opens
 *   - Optionally move focus into an overlay heading or initial control when safe
 *   - Restore focus synchronously on close before React unmounts the overlay
 *   - Fall back to configured selectors/getters or safe workspace landmarks when
 *     the original trigger is detached or hidden, with bounded rAF polling for
 *     remounting triggers
 *   - Coordinate with overlayRegistryStore so global Escape restores focus while
 *     direct overlay-to-overlay switches and modal dialogs are never disrupted
 *
 * ARCHITECTURE ROLE:
 *   Shared accessibility hook consumed by MapPage overlays (DrawerShell,
 *   OsintDrawer, MapRightRail, SpatialSuitabilityStudioDrawer,
 *   ValuationAppealStudioDrawer, CollaborationPanel), ComparableSalesPanel,
 *   and WorkspacePanelLayout.
 *
 * KEY ELEMENTS:
 *   - useFocusRestoration (exported custom React hook)
 *   - isElementFocusableAndVisible (exported DOM guard helper)
 *   - DEFAULT_WORKSPACE_FALLBACK_SELECTORS (exported fallback landmark list)
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useRef, RefObject)
 *   - @/store/overlayRegistryStore (useOverlayRegistry, ActiveMajorOverlayId)
 *
 * DATA FLOW:
 *   Input: isOpen flag, optional overlayId, containerRef, initialFocusRef/Selector,
 *          fallbackFocus selector(s)/getter
 *   Output: restoreFocus() callback and automated lifecycle focus management
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation to unify focus restoration across all six
 *     active map overlays, ComparableSalesPanel, and WorkspacePanelLayout.
 *
 * AI AGENT NOTES:
 *   - Never add positive tabIndex values; use tabIndex={-1} only on programmatic
 *     focus targets (headings or landmarks).
 *   - Always call focus({ preventScroll: true }) and verify document.contains(el)
 *     plus computed visibility before focusing.
 * ============================================================
 */

import { useCallback, useEffect, useRef, type RefObject } from 'react';
import {
  useOverlayRegistry,
  type ActiveMajorOverlayId,
} from '@/store/overlayRegistryStore';

const OPEN_MODAL_SELECTOR = '[role="dialog"][aria-modal="true"],[role="alertdialog"],[aria-modal="true"]';

export const DEFAULT_WORKSPACE_FALLBACK_SELECTORS: readonly string[] = [
  '#map-canvas canvas[tabindex]',
  '#map-canvas[tabindex]',
  '[data-testid="map-canvas"]',
  '#main-content',
  'main[tabindex]',
];

export type FocusFallbackSource =
  | string
  | readonly string[]
  | (() => HTMLElement | null);

export interface UseFocusRestorationOptions {
  /** Whether the non-modal drawer or panel is currently open. */
  isOpen: boolean;
  /** Optional canonical overlay ID to coordinate with overlayRegistryStore. */
  overlayId?: ActiveMajorOverlayId | null;
  /** Optional ref to the overlay root element so internal focus is not captured as trigger. */
  containerRef?: RefObject<HTMLElement | null>;
  /** Optional programmatic focus target inside the overlay (e.g., heading with tabIndex={-1}). */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Optional CSS selector for the initial focus target inside containerRef. */
  initialFocusSelector?: string;
  /**
   * Controls whether opening moves focus to initialFocusRef / initialFocusSelector:
   * - 'never': do not move focus on open
   * - 'when-unanchored': move focus only when document.activeElement is body/null/detached
   * - 'always': move focus on open (unless a modal dialog is open)
   */
  focusOnOpen?: 'never' | 'when-unanchored' | 'always';
  /** Fallback selector(s) or getter when the captured trigger is detached or hidden. */
  fallbackFocus?: FocusFallbackSource;
  /**
   * When true, resolve fallbackFocus before the stored trigger reference.
   * Useful for triggers that unmount while the overlay is open and remount fresh on close.
   */
  preferFallback?: boolean;
  /** Maximum animation frames to poll for a remounting fallback target (default: 6). */
  maxFallbackFrames?: number;
  /** Whether to automatically restore focus when isOpen transitions to false or unmounts (default: true). */
  restoreOnClose?: boolean;
}

export interface RestoreFocusOptions {
  /** Defer resolution to the next animation frame (e.g., when trigger remounts after state toggle). */
  deferToAnimationFrame?: boolean;
}

export interface UseFocusRestorationResult {
  /**
   * Synchronously restores focus to the captured trigger or fallback target.
   * Call this inside close button handlers BEFORE invoking parent onClose/setIsOpen(false)
   * so focus moves before React unmounts the focused element.
   */
  restoreFocus: (options?: RestoreFocusOptions) => boolean;
  /** Returns the currently captured trigger element, if any. */
  getTriggerElement: () => HTMLElement | null;
}

function hasOpenModal(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector(OPEN_MODAL_SELECTOR));
}

/**
 * Verifies that a DOM element is attached, enabled, not hidden/inert, and
 * not display:none or visibility:hidden before calling .focus().
 */
export function isElementFocusableAndVisible(el: HTMLElement | null): el is HTMLElement {
  if (!el || typeof document === 'undefined') return false;
  if (!document.contains(el)) return false;
  if (el === document.body || el === document.documentElement) return false;
  if (el.hasAttribute('disabled') || el.hasAttribute('hidden')) return false;
  if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;

  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
  }

  return true;
}

function resolveFallbackSource(source?: FocusFallbackSource): HTMLElement | null {
  if (!source || typeof document === 'undefined') return null;
  if (typeof source === 'function') {
    const candidate = source();
    return isElementFocusableAndVisible(candidate) ? candidate : null;
  }
  const selectors = typeof source === 'string' ? [source] : source;
  for (const selector of selectors) {
    if (!selector) continue;
    const candidate = document.querySelector<HTMLElement>(selector);
    if (isElementFocusableAndVisible(candidate)) {
      return candidate;
    }
  }
  return null;
}

function resolveWorkspaceLandmark(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  for (const selector of DEFAULT_WORKSPACE_FALLBACK_SELECTORS) {
    const candidate = document.querySelector<HTMLElement>(selector);
    if (isElementFocusableAndVisible(candidate)) {
      return candidate;
    }
  }
  return null;
}

function isSwitchingToAnotherMajorOverlay(overlayId: ActiveMajorOverlayId | null | undefined): boolean {
  if (!overlayId) return false;
  const active = useOverlayRegistry.getState().activeMajorOverlay;
  return active !== 'none' && active !== overlayId;
}

export function useFocusRestoration({
  isOpen,
  overlayId = null,
  containerRef,
  initialFocusRef,
  initialFocusSelector,
  focusOnOpen = 'never',
  fallbackFocus,
  preferFallback = false,
  maxFallbackFrames = 6,
  restoreOnClose = true,
}: UseFocusRestorationOptions): UseFocusRestorationResult {
  const triggerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef<boolean>(false);
  const restoredForCycleRef = useRef<boolean>(false);
  const rafIdRef = useRef<number | null>(null);
  const overlayIdRef = useRef<ActiveMajorOverlayId | null>(overlayId);
  const fallbackFocusRef = useRef<FocusFallbackSource | undefined>(fallbackFocus);
  const preferFallbackRef = useRef<boolean>(preferFallback);
  const maxFallbackFramesRef = useRef<number>(maxFallbackFrames);
  const containerRefLatest = useRef<RefObject<HTMLElement | null> | undefined>(containerRef);

  overlayIdRef.current = overlayId;
  fallbackFocusRef.current = fallbackFocus;
  preferFallbackRef.current = preferFallback;
  maxFallbackFramesRef.current = maxFallbackFrames;
  containerRefLatest.current = containerRef;

  const cancelPendingFrame = useCallback(() => {
    if (rafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafIdRef.current);
    }
    rafIdRef.current = null;
  }, []);

  const resolveCandidate = useCallback((): HTMLElement | null => {
    const stored = triggerRef.current;
    const liveStored = isElementFocusableAndVisible(stored) ? stored : null;
    const liveFallback = resolveFallbackSource(fallbackFocusRef.current);

    if (preferFallbackRef.current) {
      return liveFallback ?? liveStored ?? resolveWorkspaceLandmark();
    }
    return liveStored ?? liveFallback ?? resolveWorkspaceLandmark();
  }, []);

  const restoreFocus = useCallback(
    (options?: RestoreFocusOptions): boolean => {
      cancelPendingFrame();

      if (typeof document === 'undefined') return false;
      if (hasOpenModal()) return false;
      if (isSwitchingToAnotherMajorOverlay(overlayIdRef.current)) return false;

      restoredForCycleRef.current = true;
      const currentOverlayId = overlayIdRef.current;
      if (currentOverlayId) {
        useOverlayRegistry.getState().clearOverlayReturnFocus(currentOverlayId);
      }

      const attemptFocus = (): boolean => {
        if (hasOpenModal() || isSwitchingToAnotherMajorOverlay(overlayIdRef.current)) {
          return false;
        }
        const target = resolveCandidate();
        if (!target) return false;
        target.focus({ preventScroll: true });
        return document.activeElement === target;
      };

      const schedulePolling = (attempt: number) => {
        if (typeof requestAnimationFrame !== 'function') return;
        rafIdRef.current = requestAnimationFrame(() => {
          rafIdRef.current = null;
          if (attemptFocus()) return;
          if (attempt < maxFallbackFramesRef.current) {
            schedulePolling(attempt + 1);
          }
        });
      };

      if (options?.deferToAnimationFrame) {
        schedulePolling(0);
        return false;
      }

      if (attemptFocus()) {
        return true;
      }

      // If no live target is immediately available (e.g., remounting trigger), poll briefly.
      if (fallbackFocusRef.current && maxFallbackFramesRef.current > 0) {
        schedulePolling(0);
      }
      return false;
    },
    [cancelPendingFrame, resolveCandidate]
  );

  // Capture trigger and apply optional initial focus when transitioning into open state.
  useEffect(() => {
    if (!isOpen) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        if (restoreOnClose && !restoredForCycleRef.current) {
          restoreFocus();
        }
      }
      return;
    }

    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      restoredForCycleRef.current = false;
      cancelPendingFrame();

      if (typeof document !== 'undefined') {
        const active = document.activeElement;
        const container = containerRefLatest.current?.current ?? null;
        const isInsideContainer = Boolean(container && active instanceof Node && container.contains(active));

        if (
          active instanceof HTMLElement &&
          active !== document.body &&
          active !== document.documentElement &&
          !isInsideContainer
        ) {
          triggerRef.current = active;
        } else if (overlayIdRef.current) {
          const storeTrigger = useOverlayRegistry.getState().activeOverlayTriggerElement;
          triggerRef.current =
            storeTrigger && (!container || !container.contains(storeTrigger))
              ? storeTrigger
              : null;
        } else {
          triggerRef.current = null;
        }

        // Move initial focus inside overlay if requested and no modal dialog is open.
        if (focusOnOpen !== 'never' && !hasOpenModal()) {
          const isUnanchored =
            !active ||
            active === document.body ||
            active === document.documentElement ||
            !document.contains(active);

          if (focusOnOpen === 'always' || isUnanchored) {
            const initialTarget =
              initialFocusRef?.current ??
              (initialFocusSelector && container
                ? container.querySelector<HTMLElement>(initialFocusSelector)
                : null);

            if (initialTarget && document.contains(initialTarget)) {
              initialTarget.focus({ preventScroll: true });
            }
          }
        }
      }
    }
  }, [
    isOpen,
    focusOnOpen,
    initialFocusRef,
    initialFocusSelector,
    restoreOnClose,
    restoreFocus,
    cancelPendingFrame,
  ]);

  // Register/re-register with overlayRegistryStore while open (supports tab switches within MapRightRail).
  useEffect(() => {
    if (!isOpen || !overlayId) return;
    useOverlayRegistry.getState().registerOverlayReturnFocus(overlayId, () => restoreFocus());
    return () => {
      useOverlayRegistry.getState().clearOverlayReturnFocus(overlayId);
    };
  }, [isOpen, overlayId, restoreFocus]);

  // Restore focus on unmount if the overlay unmounted while open without an explicit close restore.
  useEffect(() => {
    return () => {
      cancelPendingFrame();
      if (wasOpenRef.current && restoreOnClose && !restoredForCycleRef.current) {
        restoreFocus();
      }
    };
  }, [cancelPendingFrame, restoreFocus, restoreOnClose]);

  const getTriggerElement = useCallback(() => triggerRef.current, []);

  return {
    restoreFocus,
    getTriggerElement,
  };
}
