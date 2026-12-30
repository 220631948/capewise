/**
 * ============================================================
 * FILE: src/hooks/useListDeletionFocus.ts
 * PURPOSE:
 *   Deterministic keyboard and screen-reader focus management when an item is
 *   removed from a list, table, card grid, drawer, or chip tray. Prevents
 *   document.activeElement from dropping to document.body when the focused
 *   delete trigger unmounts (WCAG 2.2 SC 2.4.3 Focus Order, Technique G59).
 *
 * RESPONSIBILITIES:
 *   - Track per-item focus targets by stable item key via cached callback refs
 *   - Resolve the post-deletion focus target in strict order:
 *     next sibling -> previous sibling -> explicit fallbackRef / resolveFallback
 *   - Schedule post-commit focus transfer via requestAnimationFrame and cancel
 *     pending frames on re-schedule or unmount (React StrictMode safe)
 *   - Respect open modal focus traps unless the resolved target resides inside
 *     the topmost open modal (e.g. lists rendered within a dialog)
 *   - Support both immediate/deferred deletions (focusAfterDelete) and
 *     ConfirmDialog-guarded deletions (prepareDeleteFocus + onDialogCloseAutoFocus)
 *
 * ARCHITECTURE ROLE:
 *   Shared accessibility hook consumed by workspace pages, map rails/drawers,
 *   comparison surfaces, and admin tables. Mirrors the MODAL_SELECTOR and
 *   preventScroll: true conventions established in src/hooks/useRouteFocusReset.ts.
 *
 * KEY ELEMENTS:
 *   - useListDeletionFocus
 *   - UseListDeletionFocusOptions
 *   - UseListDeletionFocusResult
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useRef, type RefObject)
 *
 * DATA FLOW:
 *   Input:  Ordered visible itemKeys, optional fallbackRef, optional resolveFallback
 *   Output: registerItemRef, focusAfterDelete, prepareDeleteFocus, onDialogCloseAutoFocus
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created shared list deletion focus hook integrated with
 *     DestructiveActionContext, ConfirmDialog, and direct removal flows.
 *
 * AI AGENT NOTES:
 *   - Never assign positive tabIndex values; use tabIndex={-1} only on
 *     programmatic fallback headings or containers.
 *   - Always pass the currently visible/filtered item key order so next/previous
 *     sibling resolution matches the visual and DOM reading order.
 * ============================================================
 */

import { useCallback, useEffect, useRef, type RefObject } from 'react';

/** Selector for an overlay that must keep focus while it is open. */
const MODAL_SELECTOR = '[role="dialog"],[role="alertdialog"],[aria-modal="true"]';

export interface UseListDeletionFocusOptions {
  /** Ordered keys of the currently visible items in DOM reading order. */
  itemKeys: readonly string[];
  /** Explicit fallback target (empty-state CTA, heading, or container with tabIndex={-1}). */
  fallbackRef?: RefObject<HTMLElement | null>;
  /** Optional lazy fallback resolver (e.g. #main-content when an entire tray unmounts). */
  resolveFallback?: () => HTMLElement | null;
}

export interface UseListDeletionFocusResult<T extends HTMLElement = HTMLElement> {
  /** Returns a stable callback ref for registering an item's focusable control. */
  registerItemRef: (key: string) => (el: T | null) => void;
  /** Snapshots sibling candidates and schedules post-commit focus transfer via rAF. */
  focusAfterDelete: (deletedKey: string) => void;
  /** Snapshots sibling candidates for a ConfirmDialog-guarded deletion without focusing yet. */
  prepareDeleteFocus: (deletedKey: string) => void;
  /**
   * Handler suitable for ConfirmDialog's onCloseAutoFocus.
   * When prepareDeleteFocus was called, prevents Radix default focus restoration
   * and schedules focus transfer to the resolved sibling or fallback.
   * When no deletion occurred (Cancel or error), leaves event.defaultPrevented false
   * so ConfirmDialog restores focus to openerRef.current.
   */
  onDialogCloseAutoFocus: (event: Event) => void;
}

interface PendingFocusPlan {
  afterKeys: string[];
  beforeKeys: string[];
}

function isBlockedByExternalModal(target: HTMLElement): boolean {
  if (typeof document === 'undefined') return true;
  const openModals = document.querySelectorAll(MODAL_SELECTOR);
  if (openModals.length === 0) return false;
  const topmostModal = openModals[openModals.length - 1];
  return !topmostModal.contains(target);
}

export function useListDeletionFocus<T extends HTMLElement = HTMLElement>({
  itemKeys,
  fallbackRef,
  resolveFallback,
}: UseListDeletionFocusOptions): UseListDeletionFocusResult<T> {
  const itemKeysRef = useRef<readonly string[]>(itemKeys);
  itemKeysRef.current = itemKeys;

  const fallbackRefRef = useRef(fallbackRef);
  fallbackRefRef.current = fallbackRef;

  const resolveFallbackRef = useRef(resolveFallback);
  resolveFallbackRef.current = resolveFallback;

  const itemElementsRef = useRef<Map<string, T>>(new Map());
  const callbackCacheRef = useRef<Map<string, (el: T | null) => void>>(new Map());
  const pendingPlanRef = useRef<PendingFocusPlan | null>(null);
  const rafIdRef = useRef<number | null>(null);

  const cancelPendingFrame = useCallback(() => {
    if (rafIdRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelPendingFrame();
    };
  }, [cancelPendingFrame]);

  const registerItemRef = useCallback((key: string) => {
    let cb = callbackCacheRef.current.get(key);
    if (!cb) {
      cb = (el: T | null) => {
        if (el) {
          itemElementsRef.current.set(key, el);
        } else {
          itemElementsRef.current.delete(key);
        }
      };
      callbackCacheRef.current.set(key, cb);
    }
    return cb;
  }, []);

  const buildPlan = useCallback((deletedKey: string): PendingFocusPlan => {
    const keys = itemKeysRef.current;
    const idx = keys.indexOf(deletedKey);
    if (idx === -1) {
      return {
        afterKeys: keys.filter((k) => k !== deletedKey),
        beforeKeys: [],
      };
    }
    const afterKeys = keys.slice(idx + 1);
    const beforeKeys = keys.slice(0, idx).reverse();
    return { afterKeys, beforeKeys };
  }, []);

  const resolveTargetFromPlan = useCallback((plan: PendingFocusPlan): HTMLElement | null => {
    for (const key of plan.afterKeys) {
      const el = itemElementsRef.current.get(key);
      if (el?.isConnected) return el;
    }
    for (const key of plan.beforeKeys) {
      const el = itemElementsRef.current.get(key);
      if (el?.isConnected) return el;
    }
    const explicitFallback = fallbackRefRef.current?.current;
    if (explicitFallback?.isConnected) return explicitFallback;
    const resolvedFallback = resolveFallbackRef.current?.();
    if (resolvedFallback?.isConnected) return resolvedFallback;
    return null;
  }, []);

  const scheduleFocusFromPlan = useCallback(
    (plan: PendingFocusPlan) => {
      cancelPendingFrame();
      const run = () => {
        rafIdRef.current = null;
        const target = resolveTargetFromPlan(plan);
        if (!target) return;
        if (isBlockedByExternalModal(target)) return;
        target.focus({ preventScroll: true });
      };

      if (typeof requestAnimationFrame === 'function') {
        rafIdRef.current = requestAnimationFrame(run);
      } else {
        run();
      }
    },
    [cancelPendingFrame, resolveTargetFromPlan],
  );

  const focusAfterDelete = useCallback(
    (deletedKey: string) => {
      const plan = buildPlan(deletedKey);
      pendingPlanRef.current = null;
      scheduleFocusFromPlan(plan);
    },
    [buildPlan, scheduleFocusFromPlan],
  );

  const prepareDeleteFocus = useCallback(
    (deletedKey: string) => {
      pendingPlanRef.current = buildPlan(deletedKey);
    },
    [buildPlan],
  );

  const onDialogCloseAutoFocus = useCallback(
    (event: Event) => {
      const plan = pendingPlanRef.current;
      if (!plan) return;
      pendingPlanRef.current = null;
      event.preventDefault();
      scheduleFocusFromPlan(plan);
    },
    [scheduleFocusFromPlan],
  );

  return {
    registerItemRef,
    focusAfterDelete,
    prepareDeleteFocus,
    onDialogCloseAutoFocus,
  };
}
