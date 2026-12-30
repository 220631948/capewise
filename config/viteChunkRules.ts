/**
 * ============================================================
 * FILE: config/viteChunkRules.ts
 * PURPOSE:
 *   Isolated Vite 8 / Rolldown vendor chunking rules (`manualChunks` and
 *   `viteCodeSplittingGroups`) extracted from `vite.config.ts` so future
 *   chunking tweaks do not collide with base Vite server, proxy, or plugin
 *   configuration across open pull requests.
 *
 * RESPONSIBILITIES:
 *   - Route `node_modules` and Vite internal preload-helper module IDs to
 *     deterministic named vendor chunks (`vendor-react`, `vendor-toast`,
 *     `vendor-radix`, `vendor-motion`, `vendor-gis`, `vendor-draw`,
 *     `vendor-turf`, `vendor-d3`, `vendor-firebase`, `vendor-algolia`,
 *     `vendor-pdf`).
 *   - Export priority-pinned `viteCodeSplittingGroups` for Rolldown
 *     `build.rollupOptions.output.codeSplitting.groups`.
 *
 * ARCHITECTURE ROLE:
 *   Imported by `vite.config.ts` at build time. Protected by
 *   `.github/sensitive-paths.txt` so chunk boundary changes still receive
 *   explicit maintainer review without locking unrelated `vite.config.ts`
 *   edits.
 *
 * KEY ELEMENTS:
 *   - manualChunks(id): function-form chunk router for vendor packages
 *   - viteCodeSplittingGroups: priority-ordered Rolldown codeSplitting groups
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript module; consumed by Vite 8 / Rolldown)
 *
 * DATA FLOW:
 *   Input:  Rolldown module ID string
 *   Output: Named vendor chunk string or `undefined` for default code-splitting
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Extracted verbatim from `vite.config.ts` to isolate vendor
 *     chunk rules from base Vite server/plugin configuration and prevent
 *     repeat PR conflict cascades while keeping `dist/` output identical under
 *     `npm run qa:lazy-chunks`.
 *
 * AI AGENT NOTES:
 *   - Keep the priority-20 `vendor-react` pin (`\0vite/preload-helper.js` and
 *     `vite/modulepreload-polyfill`) and priority-10 `vendor-turf` / `vendor-pdf`
 *     pins intact; run `npm run build && npm run qa:lazy-chunks` after any edit.
 * ============================================================
 */

/** Route a node_modules id to a named chunk, or return undefined to use default. */
export function manualChunks(id: string): string | undefined {
  // ── React core, router & Vite preload helper (vendor-react) ────────────────
  // Keep `\0vite/preload-helper.js` pinned in vendor-react so Rolldown does not
  // absorb it into vendor-motion (which also uses dynamic import()) and force
  // `index-*.js` to statically import / eagerly preload vendor-motion on `/`.
  if (
    id.includes('vite/preload-helper') ||
    id.includes('/node_modules/react/') ||
    id.endsWith('/node_modules/react') ||
    id.includes('/node_modules/react-dom/') ||
    id.endsWith('/node_modules/react-dom') ||
    id.includes('/node_modules/react-router/') ||
    id.includes('/node_modules/react-is/') ||
    id.includes('/node_modules/scheduler/') ||
    id.includes('/node_modules/use-sync-external-store/') ||
    id.includes('/node_modules/prop-types/')
  ) {
    return 'vendor-react';
  }
  // ── Drawing tools (vendor-draw) ────────────────────────────────────────────
  if (
    id.includes('/mapbox-gl-draw') ||
    id.includes('/mapbox__mapbox-gl-draw/')
  ) {
    return 'vendor-draw';
  }
  // ── Modular Turf Geospatial (vendor-turf) ───────────────────────────────────
  if (
    id.includes('/@turf/') ||
    id.includes('/turf/')
  ) {
    return 'vendor-turf';
  }
  // ── Map rendering & Geospatial (vendor-gis) ────────────────────────────────
  if (
    id.includes('/maplibre-gl/') ||
    id.includes('/@mapbox/') ||
    id.includes('/geojson-vt/') ||
    id.includes('/vt-pbf/')
  ) {
    return 'vendor-gis';
  }
  // ── D3 scales & color interpolation (vendor-d3) ─────────────────────────────
  if (
    id.includes('/d3/') ||
    id.includes('/d3-')
  ) {
    return 'vendor-d3';
  }
  // ── Firebase client SDK ────────────────────────────────────────────────────
  if (
    id.includes('/firebase/') ||
    id.includes('/@firebase/')
  ) {
    return 'vendor-firebase';
  }
  // ── Algolia search ─────────────────────────────────────────────────────────
  if (
    id.includes('/algoliasearch/')
  ) {
    return 'vendor-algolia';
  }
  // ── UI primitives, animations & icons (split out of legacy vendor-ui) ──────
  // Keep @radix-ui/react-slot, @radix-ui/react-compose-refs (tiny ~1.5 KiB
  // primitives used by Button on `/`), tslib, and Vite's internal preload
  // helper in vendor-react so Rolldown does not absorb them into vendor-radix
  // or vendor-motion and force `/` to eagerly preload deferred chunks.
  if (
    id.includes('/@radix-ui/react-slot/') ||
    id.includes('/@radix-ui/react-compose-refs/') ||
    id.includes('/node_modules/tslib/') ||
    id.includes('vite/preload-helper') ||
    id.includes('vite/modulepreload-polyfill')
  ) {
    return 'vendor-react';
  }
  // Keep @radix-ui/react-toast and its leaf primitives in vendor-toast so
  // unconditionally pre-mounting Toaster at app root (WCAG 2.2 SC 4.1.3) does
  // not pull unused Dialog/Select/Tabs overlays from vendor-radix onto `/`.
  if (
    id.includes('/@radix-ui/react-toast/') ||
    id.includes('/@radix-ui/primitive/') ||
    id.includes('/@radix-ui/react-collection/') ||
    id.includes('/@radix-ui/react-context/') ||
    id.includes('/@radix-ui/react-dismissable-layer/') ||
    id.includes('/@radix-ui/react-portal/') ||
    id.includes('/@radix-ui/react-presence/') ||
    id.includes('/@radix-ui/react-primitive/') ||
    id.includes('/@radix-ui/react-use-callback-ref/') ||
    id.includes('/@radix-ui/react-use-controllable-state/') ||
    id.includes('/@radix-ui/react-use-effect-event/') ||
    id.includes('/@radix-ui/react-use-escape-keydown/') ||
    id.includes('/@radix-ui/react-use-layout-effect/') ||
    id.includes('/@radix-ui/react-visually-hidden/')
  ) {
    return 'vendor-toast';
  }
  if (id.includes('/@radix-ui/')) {
    return 'vendor-radix';
  }
  // ── Canonical Motion animation runtime (vendor-motion) ─────────────────────
  if (
    id.includes('/node_modules/motion/') ||
    id.includes('/node_modules/motion-dom/') ||
    id.includes('/node_modules/motion-utils/')
  ) {
    return 'vendor-motion';
  }
  // ── Lucide icons: code-split per route (no monolithic vendor-icons chunk) ──
  // Keeping lucide-react on default Rolldown code-splitting ensures `/` only
  // loads landing icons instead of eagerly preloading 40+ authenticated
  // workspace icons from routeManifest.ts and /app/* routes.
  // ── PDF generation (vendor-pdf) ────────────────────────────────────────────
  if (
    id.includes('/pdf-lib/') ||
    id.includes('pdf-lib')
  ) {
    return 'vendor-pdf';
  }
  return undefined;
}

/**
 * Priority-pinned Rolldown codeSplitting groups.
 *
 * - Priority 20 (`vendor-react`): pins Vite's virtual preload-helper and
 *   modulepreload-polyfill alongside React core so Rolldown cannot place them
 *   inside lazy vendor chunks (e.g. `vendor-motion`).
 * - Priority 15 (`vendor-toast`): keeps Toaster leaf primitives out of
 *   `vendor-radix`.
 * - Priority 10 (`vendor-turf`, `vendor-pdf`): pins shared `@turf/*` leaves
 *   out of `vendor-draw` and isolates `pdf-lib`.
 * - Fallback (`manualChunks`): routes remaining vendor modules.
 */
export const viteCodeSplittingGroups = [
  {
    name: 'vendor-react',
    test: /(?:\0?vite\/preload-helper(?:\.js)?$|vite\/modulepreload-polyfill|\/node_modules\/(?:react|react-dom|react-router|react-is|scheduler|use-sync-external-store|prop-types|tslib|@radix-ui\/react-slot|@radix-ui\/react-compose-refs)(?:\/|$))/,
    priority: 20,
  },
  {
    name: 'vendor-toast',
    test: /\/node_modules\/@radix-ui\/(?:react-toast|primitive|react-collection|react-context|react-dismissable-layer|react-portal|react-presence|react-primitive|react-use-callback-ref|react-use-controllable-state|react-use-effect-event|react-use-escape-keydown|react-use-layout-effect|react-visually-hidden)(?:\/|$)/,
    priority: 15,
  },
  { name: 'vendor-turf', test: /\/@turf\//, priority: 10 },
  { name: 'vendor-pdf', test: /\/pdf-lib\//, priority: 10 },
  { name: manualChunks, debugName: 'manual-chunks' },
];
