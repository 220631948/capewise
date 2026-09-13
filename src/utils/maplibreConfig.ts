/**
 * ============================================================
 * FILE: src/utils/maplibreConfig.ts
 * PURPOSE:
 *   Configures and exports MapLibre GL instance with pre-configured
 *   Web Worker asset URL to ensure GeoJSON and vector tile workers
 *   resolve correctly in Vite dev and production bundles without 404s.
 *
 * RESPONSIBILITIES:
 *   - Resolve MapLibre worker script via Vite asset query (?url)
 *   - Configure maplibregl.setWorkerUrl globally on startup
 *   - Expose window.maplibregl for diagnostic interrogation
 *
 * ARCHITECTURE ROLE:
 *   Central MapLibre GL runtime configurator imported early in the
 *   application lifecycle (main.tsx and MapPage.tsx) to eliminate
 *   unresolved GeoJSON worker dispatch promises.
 *
 * KEY ELEMENTS:
 *   - maplibregl (named and default export)
 *   - maplibreWorkerUrl (resolved worker asset URL string)
 *
 * DEPENDENCIES:
 *   - maplibre-gl
 *   - maplibre-gl/dist/maplibre-gl-worker.mjs?url
 *
 * DATA FLOW:
 *   Input:
 *     Vite bundler asset resolution of maplibre-gl-worker.mjs.
 *   Output:
 *     Configured maplibregl module with functional worker thread pool.
 *
 * CHANGE NOTES:
 *   - 2026-09-08: Resolved critical bug where defaultWorkerUrl() returned 404
 *     under Vite module pre-bundling, hanging all GeoJSON worker pipelines.
 *   - 2026-09-08: Configured static public /maplibre-gl-worker.mjs and /maplibre-gl-shared.mjs
 *     to eliminate module worker MIME type mismatch (HTML fallback) in production builds.
 *
 * AI AGENT NOTES:
 *   - Must be imported before any Map instance or Source element is mounted.
 *   - AGENTS.md §10 documentation header strictly maintained.
 * ============================================================
 */
import * as maplibregl from 'maplibre-gl';

const maplibreWorkerUrl = '/maplibre-gl-worker.mjs';

if (typeof window !== 'undefined') {
  if (typeof (maplibregl as any).setWorkerUrl === 'function') {
    (maplibregl as any).setWorkerUrl(maplibreWorkerUrl);
  }
  (window as any).maplibregl = maplibregl;
  (window as any).maplibreWorkerUrl = maplibreWorkerUrl;
}

export { maplibregl, maplibreWorkerUrl };
export default maplibregl;
