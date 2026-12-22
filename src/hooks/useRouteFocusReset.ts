/**
 * ============================================================
 * FILE: src/hooks/useRouteFocusReset.ts
 * PURPOSE:   Return keyboard and screen-reader focus to the page's <main> landmark
 *   after a client-side navigation, so a user is not left on a stale element (or on
 *   <body>) with no announcement of the new page. Closes A11Y-002 in
 *   docs/performance/03-ACCESSIBILITY-AUDIT.md and implements OPT-011 of
 *   docs/performance/09-PERFORMANCE-IMPLEMENTATION-PLAN.md.
 * RESPONSIBILITIES:
 *   - Focus #main-content on pathname change (both shells already render it with tabIndex={-1}).
 *   - Skip the very first mount, so an initial deep link never steals focus from the document.
 *   - Skip while a modal/dialog owns the viewport, which would break its focus trap.
 * ARCHITECTURE ROLE: Presentation hook consumed by the two route shells
 *   (src/layouts/PublicLayout.tsx, src/layouts/AppLayout.tsx). It is the only place
 *   post-navigation focus policy lives, so the shells cannot drift apart.
 * KEY ELEMENTS:       useRouteFocusReset()
 * DEPENDENCIES:       react (useEffect, useRef), react-router (useLocation).
 *   Imports from 'react-router', matching the shells; the repo also carries a
 *   react-router-dom v7 dependency, so do not mix the two specifiers in one tree.
 * DATA FLOW: Input: current pathname.  Output: DOM focus moved to the target element.
 * CHANGE NOTES:
 *   - preventScroll:true is deliberate. Neither shell has scroll restoration (only
 *     TenantSettingsPage/TasksPage scroll on tab change), so letting focus also scroll
 *     would jump the viewport on every navigation. The skip link remains the visible
 *     affordance, and the browser scrolls on its own when focus moves to the next
 *     real control.
 *   - [aria-modal] is included because several overlays (e.g.
 *     CadastreDataTableModal, DataAttributionModal) set both that and
 *     role="dialog"; a dialog opened without role would still be protected.
 *   - Track previous pathname via previousPathnameRef instead of a boolean
 *     isFirstMount ref so React StrictMode double-effect invocation on initial
 *     mount never steals focus from the top-of-document skip link.
 * AI AGENT NOTES:
 *   - Do not call this from page components. One call per shell keeps a single focus
 *     change per navigation; two calls fight each other and the last wins.
 *   - If a future route legitimately sets focus itself (a search palette, a wizard
 *     step), guard that focus here rather than removing this hook.
 * ============================================================
 */
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';

/** Selector for an overlay that must keep focus while it is open. */
const MODAL_SELECTOR = '[role="dialog"],[role="alertdialog"],[aria-modal="true"]';

export function useRouteFocusReset(targetId = 'main-content'): void {
  const { pathname } = useLocation();
  const previousPathnameRef = useRef(pathname);

  useEffect(() => {
    if (previousPathnameRef.current === pathname) return;
    previousPathnameRef.current = pathname;
    if (document.querySelector(MODAL_SELECTOR)) return;
    const el = document.getElementById(targetId);
    if (!el) return;
    el.focus({ preventScroll: true });
  }, [pathname, targetId]);
}
