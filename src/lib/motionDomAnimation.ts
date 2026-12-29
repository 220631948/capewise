/**
 * ============================================================
 * FILE: src/lib/motionDomAnimation.ts
 * PURPOSE:
 *   Dedicated async feature-bundle entry for Motion's `domAnimation`
 *   runtime. Kept in its own module (never statically imported) so
 *   Vite/Rolldown emits `domAnimation` as a separate async chunk
 *   outside `dist/index.html` eager modulepreload tags.
 *
 * RESPONSIBILITIES:
 *   - Re-export `domAnimation` from `motion/react` for `LazyMotion`
 *
 * ARCHITECTURE ROLE:
 *   Dynamically imported by `src/App.tsx` via `LazyMotion`'s async
 *   `features` loader.
 *
 * KEY ELEMENTS:
 *   - default export: `domAnimation`
 *
 * DEPENDENCIES:
 *   - motion/react (`domAnimation`)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to avoid Rolldown INEFFECTIVE_DYNAMIC_IMPORT
 *     when `motion/react` is statically imported for `LazyMotion`/`m`.
 * ============================================================
 */
export { domAnimation as default } from 'motion/react';
