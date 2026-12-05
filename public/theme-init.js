/**
 * ============================================================
 * FILE: public/theme-init.js
 * PURPOSE:
 *   Re-apply the stored UI theme to <html> before first paint so dark-mode
 *   users never see a light flash. Extracted from index.html on 2026-11-29
 *   because the production Content-Security-Policy has no nonce and no
 *   'unsafe-inline' for script-src, so an inline <script> was blocked on
 *   every deployed route.
 *
 * RESPONSIBILITIES:
 *   - Add or remove the `dark` class on documentElement before paint
 *   - Stay dependency-free and synchronous (no modules, no await, no fetch)
 *   - Never throw: a blocked read must degrade to the light theme only
 *
 * ARCHITECTURE ROLE:
 *   Runs as a classic (non-module) script referenced from index.html, ahead of
 *   the Vite entry bundle. It only seeds the class; src/contexts/ThemeContext.tsx
 *   is the owner of theme state and reconciles this class on mount and on every
 *   preference change.
 *
 * KEY ELEMENTS:
 *   - IIFE with a try/catch around the localStorage read
 *   - Reads the same `vite-ui-theme` key ThemeContext writes
 *
 * DEPENDENCIES:
 *   - localStorage (wrapped in try/catch for private-mode and blocked-storage cases)
 *   - window.matchMedia (only consulted when the stored value is 'system')
 *
 * DATA FLOW:
 *   Input: localStorage['vite-ui-theme'] ('light' | 'dark' | 'system' | absent)
 *   Output: `dark` class added to or removed from <html>; no return value
 *
 * CHANGE NOTES:
 *   - 2026-11-29: created from the index.html inline block (see the pre-removal
 *     hash sha256-0uGHljZ46UVU2dIjjpxuXd7DyFBtqaDQFo1CCbDJg/c=). Logic is byte
 *     equivalent apart from the IIFE wrapper the file needs.
 *   - The theme key is read from localStorage, so a user who never chose a theme
 *     and whose OS reports dark still resolves to dark here, matching ThemeContext.
 *
 * AI AGENT NOTES:
 *   - This file must stay a classic script. `type="module"` defers it until after
 *     the bundle, which reintroduces the flash it exists to remove.
 *   - Keep it out of the Vite bundle: it lives in public/ and is served verbatim,
 *     so it needs no build step and loads before the entry chunk.
 *   - Do not add DOM reads beyond <html>: it must not depend on the app shell,
 *     which does not exist yet when it runs.
 * ============================================================
 */
(function () {
  try {
    var theme = localStorage.getItem('vite-ui-theme') || 'system';
    var isDark =
      theme === 'dark' ||
      (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList[isDark ? 'add' : 'remove']('dark');
  } catch (e) {}
})();