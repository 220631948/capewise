/**
 * ============================================================
 * FILE: src/lib/focusFallback.ts
 * PURPOSE:
 *   Deterministic keyboard focus recovery for list, table, card, and chip
 *   deletion flows (WCAG 2.2 SC 2.4.3 Focus Order, Technique G59). Prevents
 *   keyboard and screen-reader focus from dropping to document.body when an
 *   active delete trigger unmounts from the DOM.
 *
 * RESPONSIBILITIES:
 *   - Capture pre-deletion trigger, enclosing item ancestor chain, sibling
 *     references, origin modal, and nearest ancestor heading/landmark
 *   - Restore focus deterministically: connected trigger -> next connected
 *     sibling item -> previous connected sibling item -> explicit fallback ->
 *     nearest ancestor heading -> nearest landmark / #main-content
 *   - Skip hidden or responsive-hidden controls (e.g. md:hidden) before focusing
 *   - Guard against stealing focus while another modal dialog is open
 *   - Never assign positive tabIndex values (avoiding WCAG F44 / F85)
 *
 * ARCHITECTURE ROLE:
 *   Shared accessibility utility consumed by DestructiveActionContext,
 *   ConfirmDialog, and direct state-removal UI components.
 *
 * KEY ELEMENTS:
 *   - MODAL_SELECTOR
 *   - DeletionFocusContext
 *   - captureDeletionFocusContext
 *   - restoreDeletionFocus
 *   - scheduleRestoreDeletionFocus
 *   - isElementFocusableAndVisible
 *   - findFirstFocusableDescendant
 *
 * DEPENDENCIES:
 *   - Browser DOM APIs only (framework-free)
 *
 * DATA FLOW:
 *   Input: Trigger HTMLElement prior to item unmount + optional explicit fallback
 *   Output: Programmatic .focus({ preventScroll: true }) on the deterministic target
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Use realm-safe isHtmlElement() guard for minimal JSDOM
 *     environments where globalThis.HTMLElement is unset, and unquoted
 *     [role=main] CSS selector to satisfy verify-main-landmark-contract.
 *   - 2026-12-29: Initial implementation of automatic DOM neighbor and landmark
 *     focus fallback for workspace deletion flows.
 * ============================================================
 */

/** Selector for modal overlays that own focus while open (matches useRouteFocusReset). */
export const MODAL_SELECTOR = '[role="dialog"],[role="alertdialog"],[aria-modal="true"]';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const LANDMARK_SELECTOR = 'section,aside,main,[role="region"],[role=main],#main-content';
const HEADING_SELECTOR = 'h1,h2,h3,h4,h5,h6,[role="heading"]';

const BOUNDARY_TAGS = new Set([
  'BODY',
  'HTML',
  'MAIN',
  'SECTION',
  'ASIDE',
  'NAV',
  'HEADER',
  'FOOTER',
  'TABLE',
  'TBODY',
  'THEAD',
  'TFOOT',
  'UL',
  'OL',
  'FORM',
]);

const BOUNDARY_ROLES = new Set([
  'dialog',
  'alertdialog',
  'region',
  'main',
  'navigation',
  'banner',
  'contentinfo',
  'complementary',
  'tabpanel',
  'list',
  'grid',
  'listbox',
  'menu',
]);

const MAX_ANCESTOR_DEPTH = 10;

export interface AncestorSnapshot {
  el: HTMLElement;
  parent: HTMLElement | null;
  nextSiblings: HTMLElement[];
  prevSiblings: HTMLElement[];
}

export interface DeletionFocusContext {
  triggerEl: HTMLElement | null;
  originModal: HTMLElement | null;
  ancestors: AncestorSnapshot[];
  ancestorHeading: HTMLElement | null;
  ancestorLandmark: HTMLElement | null;
}

export interface RestoreDeletionFocusOptions {
  /** Optional modal element currently closing that should not block focus restoration. */
  ignoreModalEl?: HTMLElement | null;
  /** Ignore Radix temporary data-aria-hidden="true" markers while a modal is closing. */
  ignoreModalAriaHidden?: boolean;
}

function isBoundaryElement(el: HTMLElement): boolean {
  if (BOUNDARY_TAGS.has(el.tagName)) return true;
  if (el.id === 'main-content') return true;
  const role = el.getAttribute('role');
  if (role && BOUNDARY_ROLES.has(role)) return true;
  if (el.getAttribute('aria-modal') === 'true') return true;
  if (
    el.tagName === 'DIV' &&
    (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby'))
  ) {
    return true;
  }
  return false;
}

function isDisabledControl(el: HTMLElement): boolean {
  if ('disabled' in el && Boolean((el as HTMLButtonElement).disabled)) {
    return true;
  }
  return el.getAttribute('aria-disabled') === 'true';
}

function hasHiddenAncestorOrStyle(el: HTMLElement, ignoreModalAriaHidden = false): boolean {
  let cur: HTMLElement | null = el;
  const win = el.ownerDocument?.defaultView;
  while (cur && cur !== el.ownerDocument?.body) {
    if (cur.hasAttribute('hidden') || cur.hasAttribute('inert')) {
      return true;
    }
    if (cur.getAttribute('aria-hidden') === 'true') {
      const isTemporaryModalHide = ignoreModalAriaHidden && cur.getAttribute('data-aria-hidden') === 'true';
      if (!isTemporaryModalHide) {
        return true;
      }
    }
    if (cur.style.display === 'none' || cur.style.visibility === 'hidden' || cur.style.visibility === 'collapse') {
      return true;
    }
    if (win && typeof win.getComputedStyle === 'function') {
      const style = win.getComputedStyle(cur);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
        return true;
      }
    }
    cur = cur.parentElement;
  }
  return false;
}

function isBrowserLayoutActive(doc: Document): boolean {
  const body = doc.body;
  if (!body || typeof body.getClientRects !== 'function') return false;
  return body.getClientRects().length > 0;
}

/**
 * Checks whether an element is connected, not disabled, and visually rendered
 * (skipping hidden responsive elements such as `md:hidden`).
 */
export function isElementVisible(
  el: HTMLElement | null | undefined,
  ignoreModalAriaHidden = false,
): el is HTMLElement {
  if (!el || !el.isConnected) return false;
  if (hasHiddenAncestorOrStyle(el, ignoreModalAriaHidden)) return false;

  const doc = el.ownerDocument;
  if (doc && isBrowserLayoutActive(doc)) {
    const hasRects = typeof el.getClientRects === 'function' && el.getClientRects().length > 0;
    const hasOffsetParent = el.offsetParent !== null;
    if (!hasRects && !hasOffsetParent) {
      return false;
    }
  }
  return true;
}

export function isElementFocusableAndVisible(
  el: HTMLElement | null | undefined,
  ignoreModalAriaHidden = false,
): el is HTMLElement {
  if (!isElementVisible(el, ignoreModalAriaHidden)) return false;
  if (isDisabledControl(el)) return false;
  const tabIndexAttr = el.getAttribute('tabindex');
  if (tabIndexAttr !== null) {
    const parsed = Number.parseInt(tabIndexAttr, 10);
    if (Number.isNaN(parsed) || parsed < 0) return false;
  }
  return true;
}

function isNaturallyFocusable(el: HTMLElement): boolean {
  if (isDisabledControl(el)) return false;
  return el.matches(FOCUSABLE_SELECTOR);
}

/**
 * Returns the first visible, focusable descendant inside `root` (or `root`
 * itself if it is directly focusable and visible).
 */
export function findFirstFocusableDescendant(
  root: HTMLElement | null | undefined,
  ignoreModalAriaHidden = false,
): HTMLElement | null {
  if (!root || !root.isConnected) return null;
  if (isNaturallyFocusable(root) && isElementFocusableAndVisible(root, ignoreModalAriaHidden)) {
    return root;
  }
  const candidates = root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    if (isElementFocusableAndVisible(candidate, ignoreModalAriaHidden)) {
      return candidate;
    }
  }
  return null;
}

function focusElement(
  el: HTMLElement,
  allowProgrammaticTabIndex: boolean,
  ignoreModalAriaHidden = false,
): boolean {
  if (!isElementVisible(el, ignoreModalAriaHidden)) return false;
  if (allowProgrammaticTabIndex && !isNaturallyFocusable(el)) {
    // Only ever assign tabIndex = -1 for programmatic fallback targets (never positive).
    const existingAttr = el.getAttribute('tabindex');
    if (existingAttr === null) {
      el.tabIndex = -1;
    }
  }
  el.focus({ preventScroll: true });
  return true;
}

function findNearestAncestorHeading(startEl: HTMLElement): HTMLElement | null {
  let cur: HTMLElement | null = startEl.parentElement;
  while (cur && cur !== startEl.ownerDocument?.body) {
    const heading = cur.querySelector<HTMLElement>(HEADING_SELECTOR);
    if (heading && !startEl.contains(heading) && isElementVisible(heading, true)) {
      return heading;
    }
    if (cur.matches(LANDMARK_SELECTOR)) {
      break;
    }
    cur = cur.parentElement;
  }
  return null;
}

function findNearestAncestorLandmark(startEl: HTMLElement): HTMLElement | null {
  const landmark = startEl.closest<HTMLElement>(LANDMARK_SELECTOR);
  if (landmark) return landmark;
  return startEl.ownerDocument?.getElementById('main-content') ?? null;
}

function isHtmlElement(value: unknown): value is HTMLElement {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as {
    nodeType?: unknown;
    focus?: unknown;
    ownerDocument?: Document | null;
  };
  const htmlElementCtor =
    candidate.ownerDocument?.defaultView?.HTMLElement ??
    (typeof HTMLElement !== 'undefined' ? HTMLElement : undefined);
  if (typeof htmlElementCtor === 'function') {
    return value instanceof htmlElementCtor;
  }
  return candidate.nodeType === 1 && typeof candidate.focus === 'function';
}

function collectSiblings(el: HTMLElement): { nextSiblings: HTMLElement[]; prevSiblings: HTMLElement[] } {
  const nextSiblings: HTMLElement[] = [];
  let next = el.nextElementSibling;
  while (next) {
    if (isHtmlElement(next)) {
      nextSiblings.push(next);
    }
    next = next.nextElementSibling;
  }

  const prevSiblings: HTMLElement[] = [];
  let prev = el.previousElementSibling;
  while (prev) {
    if (isHtmlElement(prev)) {
      prevSiblings.push(prev);
    }
    prev = prev.previousElementSibling;
  }

  return { nextSiblings, prevSiblings };
}

/**
 * Captures pre-deletion DOM context for a trigger element so focus can be
 * deterministically recovered after React unmounts the deleted item.
 */
export function captureDeletionFocusContext(triggerEl?: Element | null): DeletionFocusContext {
  const doc =
    triggerEl?.ownerDocument ??
    (typeof document !== 'undefined' ? document : null);

  const rawEl = triggerEl !== undefined ? triggerEl : doc?.activeElement ?? null;
  const resolvedTrigger =
    isHtmlElement(rawEl) && rawEl !== doc?.body && rawEl !== doc?.documentElement
      ? rawEl
      : null;

  if (!resolvedTrigger) {
    return {
      triggerEl: null,
      originModal: null,
      ancestors: [],
      ancestorHeading: null,
      ancestorLandmark: doc?.getElementById('main-content') ?? null,
    };
  }

  const originModal = resolvedTrigger.closest<HTMLElement>(MODAL_SELECTOR);
  const ancestors: AncestorSnapshot[] = [];

  let cur: HTMLElement | null = resolvedTrigger;
  let depth = 0;
  while (cur && depth < MAX_ANCESTOR_DEPTH) {
    if (cur !== resolvedTrigger && isBoundaryElement(cur)) {
      break;
    }
    const { nextSiblings, prevSiblings } = collectSiblings(cur);
    ancestors.push({
      el: cur,
      parent: cur.parentElement,
      nextSiblings,
      prevSiblings,
    });
    if (cur.matches('tr,li,[role="listitem"],[role="row"],article')) {
      break;
    }
    cur = cur.parentElement;
    depth += 1;
  }

  return {
    triggerEl: resolvedTrigger,
    originModal,
    ancestors,
    ancestorHeading: findNearestAncestorHeading(resolvedTrigger),
    ancestorLandmark: findNearestAncestorLandmark(resolvedTrigger),
  };
}

function hasOtherOpenModal(
  doc: Document,
  originModal: HTMLElement | null,
  ignoreModalEl: HTMLElement | null | undefined,
): boolean {
  const modals = doc.querySelectorAll<HTMLElement>(MODAL_SELECTOR);
  for (let i = 0; i < modals.length; i += 1) {
    const modal = modals[i];
    if (originModal && (modal === originModal || modal.contains(originModal))) {
      continue;
    }
    if (ignoreModalEl && (modal === ignoreModalEl || modal.contains(ignoreModalEl) || ignoreModalEl.contains(modal))) {
      continue;
    }
    return true;
  }
  return false;
}

/**
 * Restores keyboard focus after an item deletion following deterministic
 * WCAG 2.2 SC 2.4.3 / G59 order:
 * 1. Original trigger (if still connected & visible)
 * 2. First focusable descendant of the next connected sibling item
 * 3. First focusable descendant of the previous connected sibling item
 * 4. Explicit fallback element (if provided and connected)
 * 5. Nearest ancestor heading (with tabIndex = -1 if needed)
 * 6. Nearest ancestor landmark or #main-content (with tabIndex = -1 if needed)
 */
export function restoreDeletionFocus(
  context: DeletionFocusContext | null | undefined,
  explicitFallback?: HTMLElement | null,
  options?: RestoreDeletionFocusOptions,
): boolean {
  const doc =
    context?.triggerEl?.ownerDocument ??
    explicitFallback?.ownerDocument ??
    context?.ancestorLandmark?.ownerDocument ??
    (typeof document !== 'undefined' ? document : null);

  if (!doc) return false;

  if (hasOtherOpenModal(doc, context?.originModal ?? null, options?.ignoreModalEl)) {
    return false;
  }

  const ignoreModalAriaHidden = Boolean(options?.ignoreModalAriaHidden || options?.ignoreModalEl);

  // 1. Original trigger stayed connected
  if (context?.triggerEl && isElementFocusableAndVisible(context.triggerEl, ignoreModalAriaHidden)) {
    return focusElement(context.triggerEl, false, ignoreModalAriaHidden);
  }

  // 2 & 3. Find the highest disconnected ancestor whose parent is still connected
  // (the unmounted item wrapper) and focus its next or previous connected sibling.
  if (context && context.ancestors.length > 0) {
    let unmountedSnapshot: AncestorSnapshot | null = null;
    for (let i = context.ancestors.length - 1; i >= 0; i -= 1) {
      const snap = context.ancestors[i];
      if (!snap.el.isConnected && snap.parent?.isConnected) {
        unmountedSnapshot = snap;
        break;
      }
    }

    if (unmountedSnapshot) {
      for (const nextSibling of unmountedSnapshot.nextSiblings) {
        if (!nextSibling.isConnected) continue;
        const target = findFirstFocusableDescendant(nextSibling, ignoreModalAriaHidden);
        if (target && focusElement(target, false, ignoreModalAriaHidden)) {
          return true;
        }
      }

      for (const prevSibling of unmountedSnapshot.prevSiblings) {
        if (!prevSibling.isConnected) continue;
        const target = findFirstFocusableDescendant(prevSibling, ignoreModalAriaHidden);
        if (target && focusElement(target, false, ignoreModalAriaHidden)) {
          return true;
        }
      }
    }
  }

  // 4. Explicit fallback element
  if (explicitFallback && isElementVisible(explicitFallback, ignoreModalAriaHidden)) {
    if (isNaturallyFocusable(explicitFallback)) {
      return focusElement(explicitFallback, false, ignoreModalAriaHidden);
    }
    const descendant = findFirstFocusableDescendant(explicitFallback, ignoreModalAriaHidden);
    if (descendant && focusElement(descendant, false, ignoreModalAriaHidden)) {
      return true;
    }
    return focusElement(explicitFallback, true, ignoreModalAriaHidden);
  }

  // 5. Nearest ancestor heading
  if (context?.ancestorHeading && isElementVisible(context.ancestorHeading, ignoreModalAriaHidden)) {
    return focusElement(context.ancestorHeading, true, ignoreModalAriaHidden);
  }

  // 6. Nearest ancestor landmark or #main-content
  if (context?.ancestorLandmark && isElementVisible(context.ancestorLandmark, ignoreModalAriaHidden)) {
    return focusElement(context.ancestorLandmark, true, ignoreModalAriaHidden);
  }

  const mainContent = doc.getElementById('main-content');
  if (mainContent && isElementVisible(mainContent, ignoreModalAriaHidden)) {
    return focusElement(mainContent, true, ignoreModalAriaHidden);
  }

  return false;
}

/**
 * Schedules `restoreDeletionFocus` on the next animation frame so React has
 * committed the item unmount before neighbor connectivity is inspected.
 */
export function scheduleRestoreDeletionFocus(
  context: DeletionFocusContext | null | undefined,
  explicitFallback?: HTMLElement | null | (() => HTMLElement | null),
  options?: RestoreDeletionFocusOptions,
): () => void {
  const resolveFallback = () =>
    typeof explicitFallback === 'function' ? explicitFallback() : explicitFallback ?? null;

  if (typeof requestAnimationFrame === 'function') {
    const rafId = requestAnimationFrame(() => {
      restoreDeletionFocus(context, resolveFallback(), options);
    });
    return () => {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    };
  }

  const timeoutId = setTimeout(() => {
    restoreDeletionFocus(context, resolveFallback(), options);
  }, 0);
  return () => clearTimeout(timeoutId);
}
