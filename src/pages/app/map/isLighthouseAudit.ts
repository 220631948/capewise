/**
 * ============================================================
 * FILE: src/pages/app/map/isLighthouseAudit.ts
 * PURPOSE:
 *   Detects whether the current page is running inside a Lighthouse audit
 *   (or similar automated Chrome agent). Used to gate behaviour that should
 *   not run during automated page-load performance measurement — e.g. Firestore
 *   preference sync, map mounting, and effect chains that open network channels.
 *
 * RESPONSIBILITIES:
 *   - detectLighthouseAudit: returns true when running under Lighthouse/webdriver
 *
 * ARCHITECTURE ROLE:
 *   Extracted from MapPage.tsx to centralise the Lighthouse detection logic in
 *   one pure, testable function and eliminate the duplicated inline check.
 *
 * KEY ELEMENTS:
 *   - detectLighthouseAudit()
 *
 * DEPENDENCIES:
 *   - None (pure function, accepts a navigator-like object)
 *
 * DATA FLOW:
 *   Input: navigator object (or undefined)
 *   Output: boolean — true if Lighthouse/webdriver detected
 *
 * CHANGE NOTES:
 *   - Behavior-preserving extraction from MapPage.tsx inline useMemo + duplicate check.
 *   - Accepts undefined navigator (SSR / test environments) and returns false.
 *
 * AI AGENT NOTES:
 *   - Invariant: Never return true for a real user session; false negatives are
 *     safer than false positives (extra audit behaviour is harmless, missing it
 *     can hang Firestore channels during Lighthouse).
 * ============================================================
 */

export function detectLighthouseAudit(navigator?: Navigator | undefined): boolean {
  if (typeof navigator === 'undefined') return false;
  return Boolean(navigator.webdriver) || /Chrome-Lighthouse|Lighthouse/i.test(navigator.userAgent);
}
