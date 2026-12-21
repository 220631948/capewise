/**
 * ============================================================
 * FILE: src/hooks/useAccessibleModal.ts
 * PURPOSE:
 *   Shared accessible dialog hook for complex stateful workspace overlays
 *   (e.g. OmniSearchPalette, WorkspacePanelLayout multi-snap bottom sheets,
 *   DealDossierDrawer, RightDetailDrawer) that cannot safely move into a
 *   Radix DialogPortal without regressing custom portals, drag gestures,
 *   or map peek pass-through.
 *
 * RESPONSIBILITIES:
 *   - Maintain a module-level modal stack so Escape closes only the top-most
 *     open dialog layer (WCAG 2.2 SC 2.1.1 G202, SC 2.1.2 G21)
 *   - Capture document.activeElement on open and restore focus on close,
 *     with optional fallback lookup for remounted trigger controls
 *     (WCAG 2.2 SC 2.4.3 G59, resolving F85)
 *   - Trap Tab and Shift+Tab across visible, enabled focusable descendants
 *     when isModal is true, while allowing focus inside nested Radix popper
 *     portals ([data-radix-popper-content-wrapper])
 *   - Mark non-ancestor sibling subtrees with inert and aria-hidden="true"
 *     using reference counting while isModal is true so assistive tech and
 *     keyboard users cannot reach background content
 *   - Return standardized dialog ARIA props (role="dialog", aria-modal,
 *     aria-label/aria-labelledby/aria-describedby, tabIndex={-1})
 *     (WCAG 2.2 SC 4.1.2 G108, ARIA14, ARIA16)
 *
 * ARCHITECTURE ROLE:
 *   Companion to src/components/ui/Dialog.tsx and Sheet.tsx. Standard modals
 *   and simple drawers must use Radix Dialog/Sheet; this hook is strictly
 *   for complex non-portal or multi-snap workspace overlays.
 *
 * KEY ELEMENTS:
 *   - useAccessibleModal(options): returns { dialogProps, isTopMost }
 *   - getFocusableElements(container): visible, enabled focusable query
 *   - applySiblingInert(container): ref-counted inert + aria-hidden manager
 *
 * DEPENDENCIES:
 *   - React (useEffect, useRef, useState, useCallback, RefObject)
 *
 * DATA FLOW:
 *   Input:
 *     isOpen, isModal (default true), onClose, ariaLabel / ariaLabelledBy /
 *     ariaDescribedBy, initialFocusRef, containerRef, restoreFocusFallback
 *   Output:
 *     dialogProps to spread onto the dialog surface container + isTopMost flag
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial implementation with nested stack Escape handling,
 *     ancestor-safe ref-counted inert/aria-hidden toggling, Radix popper
 *     exemption, and focus restoration.
 *
 * AI AGENT NOTES:
 *   - Never mark ancestors of the active dialog container inert.
 *   - Keep this hook limited to complex overlays; use Dialog/Sheet elsewhere.
 * ============================================================
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'object',
  'embed',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const RADIX_POPPER_SELECTOR = '[data-radix-popper-content-wrapper]';

const SKIP_INERT_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT']);

interface InertRecord {
  count: number;
  prevInert: boolean;
  prevAriaHidden: string | null;
}

const inertRegistry = new WeakMap<HTMLElement, InertRecord>();

/**
 * Module-level stack of currently open dialog IDs.
 * Only the top-most entry handles Escape so nested dialogs close one layer at a time.
 */
const modalStack: symbol[] = [];
const stackListeners = new Set<() => void>();

function notifyStackChange(): void {
  for (const listener of stackListeners) {
    listener();
  }
}

function pushModalStack(id: symbol): void {
  const existing = modalStack.indexOf(id);
  if (existing !== -1) {
    modalStack.splice(existing, 1);
  }
  modalStack.push(id);
  notifyStackChange();
}

function removeModalStack(id: symbol): void {
  const idx = modalStack.indexOf(id);
  if (idx !== -1) {
    modalStack.splice(idx, 1);
    notifyStackChange();
  }
}

function isTopOfModalStack(id: symbol): boolean {
  return modalStack.length > 0 && modalStack[modalStack.length - 1] === id;
}

/**
 * Returns true if an element is visible and enabled for sequential keyboard focus.
 * Works in both real browsers and jsdom (does not rely solely on offsetParent).
 */
export function isElementFocusable(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.hasAttribute('disabled')) return false;
  if ('disabled' in el && (el as HTMLButtonElement).disabled) return false;
  if (el.hasAttribute('hidden')) return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;

  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
  }

  return true;
}

/**
 * Queries all visible, enabled focusable descendants inside a container.
 */
export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return candidates.filter(isElementFocusable);
}

function isInsideRadixPopper(node: Element | null): boolean {
  if (!node || typeof node.closest !== 'function') return false;
  return Boolean(node.closest(RADIX_POPPER_SELECTOR));
}

function shouldSkipInert(el: HTMLElement): boolean {
  if (SKIP_INERT_TAGS.has(el.tagName)) return true;
  if (el.matches(RADIX_POPPER_SELECTOR)) return true;
  if (el.hasAttribute('data-radix-portal')) return true;
  if (el.getAttribute('aria-live')) return true;
  return false;
}

/**
 * Walks up from `container` to `document.body` and marks every non-ancestor
 * sibling HTMLElement as `inert` + `aria-hidden="true"`, with reference counting
 * so nested modals never prematurely release background locks.
 */
function applySiblingInert(container: HTMLElement): () => void {
  const lockedElements: HTMLElement[] = [];

  let current: HTMLElement | null = container;
  while (current && current !== document.body && current.parentElement) {
    const parent: HTMLElement = current.parentElement;
    for (const child of Array.from(parent.children)) {
      if (child === current) continue;
      if (!(child instanceof HTMLElement)) continue;
      if (shouldSkipInert(child)) continue;

      const existing = inertRegistry.get(child);
      if (existing) {
        existing.count += 1;
      } else {
        const prevInert = Boolean((child as HTMLElement & { inert?: boolean }).inert || child.hasAttribute('inert'));
        const prevAriaHidden = child.getAttribute('aria-hidden');
        inertRegistry.set(child, {
          count: 1,
          prevInert,
          prevAriaHidden,
        });
        try {
          (child as HTMLElement & { inert?: boolean }).inert = true;
        } catch {
          // Fallback for environments where HTMLElement.prototype.inert is readonly/unsupported
        }
        child.setAttribute('inert', '');
        child.setAttribute('aria-hidden', 'true');
      }
      lockedElements.push(child);
    }
    current = parent;
  }

  return () => {
    for (const el of lockedElements) {
      const record = inertRegistry.get(el);
      if (!record) continue;
      record.count -= 1;
      if (record.count <= 0) {
        inertRegistry.delete(el);
        try {
          (el as HTMLElement & { inert?: boolean }).inert = record.prevInert;
        } catch {
          // Ignore environments without native inert setter
        }
        if (record.prevInert) {
          el.setAttribute('inert', '');
        } else {
          el.removeAttribute('inert');
        }
        if (record.prevAriaHidden === null) {
          el.removeAttribute('aria-hidden');
        } else {
          el.setAttribute('aria-hidden', record.prevAriaHidden);
        }
      }
    }
  };
}

export interface UseAccessibleModalOptions<T extends HTMLElement = HTMLDivElement> {
  /** Whether the overlay is currently mounted and active. */
  isOpen: boolean;
  /**
   * Whether the overlay behaves as a modal dialog (traps Tab focus and marks
   * background siblings inert). Set to `false` for non-modal pass-through
   * states such as mobile `peek` bottom sheets. Defaults to `true`.
   */
  isModal?: boolean;
  /** Callback invoked when the user presses Escape while this overlay is top-most. */
  onClose?: () => void;
  /** Accessible name via aria-label (use either ariaLabel or ariaLabelledBy). */
  ariaLabel?: string;
  /** ID of the heading element naming the dialog via aria-labelledby. */
  ariaLabelledBy?: string;
  /** Optional ID of the element describing the dialog via aria-describedby. */
  ariaDescribedBy?: string;
  /** Optional external ref for the dialog container; merged with internal ref. */
  containerRef?: RefObject<T | null>;
  /** Optional ref to focus first when the dialog opens. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Whether to move focus into the dialog on open. Defaults to `true`. */
  autoFocus?: boolean;
  /**
   * Optional fallback resolver for focus restoration when the original trigger
   * element was unmounted and remounted (e.g. mobile sheet reopen controls).
   */
  restoreFocusFallback?: () => HTMLElement | null;
}

export interface AccessibleModalDialogProps<T extends HTMLElement = HTMLDivElement> {
  ref: (node: T | null) => void;
  role: 'dialog';
  'aria-modal': boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  tabIndex: -1;
}

export interface UseAccessibleModalResult<T extends HTMLElement = HTMLDivElement> {
  dialogProps: AccessibleModalDialogProps<T>;
  isTopMost: boolean;
}

export function useAccessibleModal<T extends HTMLElement = HTMLDivElement>({
  isOpen,
  isModal = true,
  onClose,
  ariaLabel,
  ariaLabelledBy,
  ariaDescribedBy,
  containerRef: externalRef,
  initialFocusRef,
  autoFocus = true,
  restoreFocusFallback,
}: UseAccessibleModalOptions<T>): UseAccessibleModalResult<T> {
  const modalIdRef = useRef<symbol | null>(null);
  if (modalIdRef.current === null) {
    modalIdRef.current = Symbol('accessible-modal');
  }
  const modalId = modalIdRef.current;

  const internalRef = useRef<T | null>(null);
  const [containerNode, setContainerNode] = useState<T | null>(null);
  const [isTopMost, setIsTopMost] = useState(false);

  const previousActiveElementRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const restoreFocusFallbackRef = useRef(restoreFocusFallback);
  restoreFocusFallbackRef.current = restoreFocusFallback;

  const setRef = useCallback(
    (node: T | null) => {
      internalRef.current = node;
      if (externalRef && 'current' in externalRef) {
        (externalRef as { current: T | null }).current = node;
      }
      setContainerNode(node);
    },
    [externalRef]
  );

  // 1. Track top-of-stack membership for nested Escape handling
  useEffect(() => {
    const syncTopMost = () => setIsTopMost(isTopOfModalStack(modalId));
    stackListeners.add(syncTopMost);

    if (isOpen) {
      pushModalStack(modalId);
    } else {
      removeModalStack(modalId);
    }

    return () => {
      stackListeners.delete(syncTopMost);
      removeModalStack(modalId);
    };
  }, [isOpen, modalId]);

  // 2. Capture active element on open, move initial focus in, and restore focus on close
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      wasOpenRef.current = true;
      const active = document.activeElement;
      if (active instanceof HTMLElement && !internalRef.current?.contains(active)) {
        previousActiveElementRef.current = active;
      }
    }

    if (!isOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      const previous = previousActiveElementRef.current;
      previousActiveElementRef.current = null;

      const restoreFocus = (attempt: number): void => {
        if (previous && document.contains(previous) && isElementFocusable(previous)) {
          previous.focus();
          return;
        }
        const fallback = restoreFocusFallbackRef.current?.();
        if (fallback && document.contains(fallback) && isElementFocusable(fallback)) {
          fallback.focus();
          return;
        }
        if (attempt < 4 && typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => restoreFocus(attempt + 1));
        }
      };

      restoreFocus(0);
    }
  }, [isOpen]);

  // Restore focus if the component unmounts while open
  useEffect(() => {
    return () => {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        const previous = previousActiveElementRef.current;
        previousActiveElementRef.current = null;
        if (previous && document.contains(previous) && isElementFocusable(previous)) {
          previous.focus();
        } else {
          const fallback = restoreFocusFallbackRef.current?.();
          if (fallback && document.contains(fallback) && isElementFocusable(fallback)) {
            fallback.focus();
          }
        }
      }
    };
  }, []);

  // Move focus into the dialog once its container node is mounted
  useEffect(() => {
    if (!isOpen || !autoFocus || !containerNode) return;

    const preferred = initialFocusRef?.current;
    if (preferred && containerNode.contains(preferred) && isElementFocusable(preferred)) {
      preferred.focus();
      return;
    }

    const active = document.activeElement;
    if (active && containerNode.contains(active)) {
      return;
    }

    const focusables = getFocusableElements(containerNode);
    if (focusables.length > 0) {
      focusables[0].focus();
    } else {
      containerNode.focus();
    }
  }, [isOpen, autoFocus, containerNode, initialFocusRef]);

  // 3. Toggle inert + aria-hidden on sibling root subtrees while modal
  useEffect(() => {
    if (!isOpen || !isModal || !containerNode) return;
    return applySiblingInert(containerNode);
  }, [isOpen, isModal, containerNode]);

  // 4. Keydown handler: top-of-stack Escape + Tab/Shift+Tab focus containment
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTopOfModalStack(modalId)) return;

      if (event.key === 'Escape') {
        if (isInsideRadixPopper(document.activeElement)) {
          return;
        }
        if (onCloseRef.current) {
          event.preventDefault();
          event.stopPropagation();
          onCloseRef.current();
        }
        return;
      }

      if (event.key !== 'Tab' || !isModal) return;

      const container = internalRef.current;
      if (!container) return;

      const active = document.activeElement as HTMLElement | null;
      if (isInsideRadixPopper(active)) {
        return;
      }

      const focusables = getFocusableElements(container);
      if (focusables.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const activeIndex = active ? focusables.indexOf(active) : -1;

      if (activeIndex === -1) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }

      if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, isModal, modalId]);

  const dialogProps: AccessibleModalDialogProps<T> = {
    ref: setRef,
    role: 'dialog',
    'aria-modal': isModal,
    ...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
    ...(ariaLabelledBy ? { 'aria-labelledby': ariaLabelledBy } : {}),
    ...(ariaDescribedBy ? { 'aria-describedby': ariaDescribedBy } : {}),
    tabIndex: -1,
  };

  return {
    dialogProps,
    isTopMost,
  };
}
