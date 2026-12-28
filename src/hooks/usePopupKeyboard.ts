/**
 * ============================================================
 * FILE: src/hooks/usePopupKeyboard.ts
 * PURPOSE:
 *   Shared keyboard navigation and focus-management hook for custom popup
 *   widgets (listboxes and menus) across CapeWise. Centralizes roving focus
 *   (ArrowDown, ArrowUp, Home, End), Escape dismissal, initial focus entry,
 *   and trigger focus restoration using React.RefObject without forwardRef.
 *
 * RESPONSIBILITIES:
 *   - Move focus into a popup on open via requestAnimationFrame to avoid
 *     racing with motion.div entry animations in Safari/Firefox.
 *   - Support ArrowDown, ArrowUp, Home, End roving focus across selectable
 *     popup items ([role="option"] / [role="menuitem"]).
 *   - Dismiss on Escape and restore focus to the trigger ref (or the
 *     previously focused element captured when the popup opened).
 *
 * ARCHITECTURE ROLE:
 *   Shared UI accessibility hook consumed by MunicipalitySelector,
 *   AiProviderBadge, TenantSwitcher, and MapPage context menu (WCAG 2.2
 *   SC 2.1.1 Keyboard, SC 2.4.3 Focus Order, G202, G59, F85).
 *
 * KEY ELEMENTS:
 *   - UsePopupKeyboardOptions
 *   - UsePopupKeyboardResult
 *   - usePopupKeyboard
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useRef)
 *
 * DATA FLOW:
 *   Input:  isOpen, onClose, containerRef, optional triggerRef / initialFocusRef
 *   Output: { onKeyDown, focusItem }
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for WCAG 2.2 Level A popup remediation.
 *
 * AI AGENT NOTES:
 *   - Uses React.RefObject directly; never introduce React.forwardRef (React 19).
 *   - Focus restoration triggers only on true -> false transitions of isOpen so
 *     initial mount with isOpen=false never steals focus.
 * ============================================================
 */

import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';

export interface UsePopupKeyboardOptions {
  /** Whether the popup is currently open. */
  isOpen: boolean;
  /** Callback invoked to close the popup (e.g., on Escape). */
  onClose: () => void;
  /** Container element holding the popup items (e.g. listbox or menu). */
  containerRef: React.RefObject<HTMLElement | null>;
  /**
   * Optional trigger element ref to restore focus to when the popup closes.
   * When omitted or null, falls back to the element that held focus when the
   * popup opened.
   */
  triggerRef?: React.RefObject<HTMLElement | null>;
  /**
   * Optional element ref to receive initial focus on open (for example, a
   * search input inside a filterable listbox).
   */
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  /**
   * CSS selector matching navigable items inside `containerRef`.
   * Defaults to `'[role="option"], [role="menuitem"]'`.
   */
  itemSelector?: string;
  /**
   * Which item to focus on open when `initialFocusRef` is not provided.
   * Defaults to `'selected-or-first'`.
   */
  initialFocusStrategy?: 'selected-or-first' | 'first' | 'none';
  /**
   * Whether to restore focus to `triggerRef` (or previously focused element)
   * when `isOpen` transitions from true to false. Defaults to `true`.
   */
  restoreFocus?: boolean;
}

export interface UsePopupKeyboardResult {
  /** Keydown handler to attach to the popup container (or listbox/menu). */
  onKeyDown: (event: React.KeyboardEvent) => void;
  /** Programmatically focus an item by index (clamped/wrapped). */
  focusItem: (index: number) => void;
}

const DEFAULT_ITEM_SELECTOR = '[role="option"], [role="menuitem"]';

function getNavigableItems(
  container: HTMLElement | null,
  selector: string,
): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-disabled') !== 'true',
  );
}

function isTextInputElement(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type?.toLowerCase() ?? 'text';
    return !['button', 'checkbox', 'radio', 'submit', 'reset', 'file', 'image'].includes(type);
  }
  return false;
}

export function usePopupKeyboard({
  isOpen,
  onClose,
  containerRef,
  triggerRef,
  initialFocusRef,
  itemSelector = DEFAULT_ITEM_SELECTOR,
  initialFocusStrategy = 'selected-or-first',
  restoreFocus = true,
}: UsePopupKeyboardOptions): UsePopupKeyboardResult {
  const wasOpenRef = useRef<boolean>(false);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const focusItem = useCallback(
    (index: number) => {
      const items = getNavigableItems(containerRef.current, itemSelector);
      if (items.length === 0) return;
      const wrapped = ((index % items.length) + items.length) % items.length;
      items[wrapped]?.focus();
    },
    [containerRef, itemSelector],
  );

  // Manage initial focus entry on open and focus restoration on close.
  useEffect(() => {
    if (isOpen) {
      if (!wasOpenRef.current) {
        const active =
          typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        previousFocusRef.current = active;
      }
      wasOpenRef.current = true;

      if (initialFocusStrategy === 'none' && !initialFocusRef) {
        return;
      }

      const focusTarget = () => {
        if (initialFocusRef?.current) {
          initialFocusRef.current.focus();
          return;
        }
        const items = getNavigableItems(containerRef.current, itemSelector);
        if (items.length === 0) return;
        if (initialFocusStrategy === 'selected-or-first') {
          const selected = items.find((el) => el.getAttribute('aria-selected') === 'true');
          (selected ?? items[0])?.focus();
        } else if (initialFocusStrategy === 'first') {
          items[0]?.focus();
        }
      };

      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        const rafId = window.requestAnimationFrame(focusTarget);
        return () => window.cancelAnimationFrame(rafId);
      }
      focusTarget();
      return;
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      if (restoreFocus) {
        const target = triggerRef?.current ?? previousFocusRef.current;
        previousFocusRef.current = null;
        if (target && target.isConnected) {
          target.focus();
        }
      } else {
        previousFocusRef.current = null;
      }
    }
  }, [
    isOpen,
    containerRef,
    triggerRef,
    initialFocusRef,
    itemSelector,
    initialFocusStrategy,
    restoreFocus,
  ]);

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (!isOpen) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }

      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      const inTextInput = isTextInputElement(activeEl);

      // Preserve caret Home/End navigation when typing non-empty text in a filter input.
      if ((event.key === 'Home' || event.key === 'End') && inTextInput && activeEl.value.length > 0) {
        return;
      }

      if (
        event.key !== 'ArrowDown' &&
        event.key !== 'ArrowUp' &&
        event.key !== 'Home' &&
        event.key !== 'End'
      ) {
        return;
      }

      const items = getNavigableItems(containerRef.current, itemSelector);
      if (items.length === 0) return;

      event.preventDefault();

      if (event.key === 'Home') {
        items[0].focus();
        return;
      }

      if (event.key === 'End') {
        items[items.length - 1].focus();
        return;
      }

      const currentIdx = activeEl instanceof HTMLElement ? items.indexOf(activeEl) : -1;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const nextIdx =
        currentIdx === -1
          ? step === 1
            ? 0
            : items.length - 1
          : (currentIdx + step + items.length) % items.length;
      items[nextIdx].focus();
    },
    [isOpen, onClose, containerRef, itemSelector],
  );

  return { onKeyDown, focusItem };
}
