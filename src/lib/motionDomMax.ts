/**
 * ============================================================
 * FILE: src/lib/motionDomMax.ts
 * PURPOSE:
 *   Dedicated async feature-bundle entry for Motion's `domMax`
 *   runtime (layout and drag animations). Kept in its own module
 *   (never statically imported) so Vite/Rolldown emits `domMax` as a
 *   separate async chunk loaded only by lazy routes/sections that
 *   require layout or drag features.
 *
 * RESPONSIBILITIES:
 *   - Re-export `domMax` from `motion/react` for lazy `LazyMotion` boundaries
 *
 * ARCHITECTURE ROLE:
 *   Dynamically imported by lazy route/section boundaries such as
 *   `src/layouts/AppRouteShell.tsx`, `ProductCapabilitiesMatrix.tsx`,
 *   and `SourcesPage.tsx`.
 *
 * KEY ELEMENTS:
 *   - default export: `domMax`
 *
 * DEPENDENCIES:
 *   - motion/react (`domMax`)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created so `domMax` splits cleanly into an async chunk
 *     and never leaks into the eager landing preload graph.
 * ============================================================
 */
export { domMax as default } from 'motion/react';
