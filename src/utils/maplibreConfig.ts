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
 *   - Register pmtiles:// protocol via pmtiles.Protocol on maplibregl (Decision D18)
 *   - Expose window.maplibregl and window.pmtilesProtocol for diagnostic interrogation
 *
 * ARCHITECTURE ROLE:
 *   Central MapLibre GL runtime configurator imported by every lazy
 *   map-creating module (MapPage, TerrainHeroMap, SpatialStoryMap,
 *   LandingMiniMap, Map3DPage, OverviewMiniMap, MapFlythrough). Removed
 *   from the eager entry (main.tsx) 2026-09-14 so maplibre-gl + pmtiles
 *   stay out of the landing initial bundle and load only with map chunks.
 *
 * KEY ELEMENTS:
 *   - maplibregl (named and default export)
 *   - maplibreWorkerUrl (resolved worker asset URL string)
 *   - pmtilesProtocol (Protocol instance handling pmtiles:// range requests)
 *
 * DEPENDENCIES:
 *   - maplibre-gl
 *   - pmtiles (Protocol)
 *   - maplibre-gl/dist/maplibre-gl-worker.mjs?url
 *
 * DATA FLOW:
 *   Input:
 *     Vite bundler asset resolution and PMTiles HTTP Range Requests.
 *   Output:
 *     Configured maplibregl module with functional worker thread pool and PMTiles protocol.
 *
 * CHANGE NOTES:
 *   - 2026-09-08: Resolved critical bug where defaultWorkerUrl() returned 404
 *     under Vite module pre-bundling, hanging all GeoJSON worker pipelines.
 *   - 2026-09-08: Configured static public /maplibre-gl-worker.mjs and /maplibre-gl-shared.mjs
 *     to eliminate module worker MIME type mismatch (HTML fallback) in production builds.
 *   - 2026-09-08 Decision D18: Registered PMTiles Protocol on maplibregl for static master cadastre streaming.
 *   - 2026-09-30: Removed a global Object.prototype mutation that patched
 *     `sdfPatterns`. Root cause was worker/main-thread VERSION SKEW, not a
 *     MapLibre renderer bug: public/maplibre-gl-{worker,shared}.mjs were a
 *     stale build whose FillBucket never set `sdfPatterns`, while the 6.9.0
 *     main-thread fill renderer reads `bucket.sdfPatterns[layer.id]`. The static
 *     worker pair is now byte-identical to the installed maplibre-gl dist.
 *   - 2026-09-30: Never mutate Object.prototype to work around a library error.
 *     It is app-wide prototype pollution (breaks `'x' in obj` feature detection
 *     and is flagged by CodeQL/SonarQube), and it masks the real fault.
 *   - 2026-09-14 landing perf: eager main.tsx import removed; consumers
 *     (MapPage + lazy landing/3D/mini/flythrough map modules) import this
 *     module so worker URL + pmtiles protocol init before map mount
 *     without pulling vendor-gis into the entry chunk. Idempotent.
 *
 * AI AGENT NOTES:
 *   - Must be imported before any Map instance or Source element is mounted.
 *   - public/maplibre-gl-worker.mjs and public/maplibre-gl-shared.mjs MUST stay
 *     byte-identical to node_modules/maplibre-gl/dist of the SAME version. The
 *     worker imports "./maplibre-gl-shared.mjs" relatively, so the pair ships
 *     together; after any maplibre-gl bump re-copy BOTH files. Symptom of skew is
 *     "Cannot read properties of undefined" from draw_fill.ts:146.
 *   - AGENTS.md §10 documentation header strictly maintained.
 * ============================================================
 */
import * as maplibregl from 'maplibre-gl';
import { Protocol } from 'pmtiles';

const maplibreWorkerUrl = '/maplibre-gl-worker.mjs';

let pmtilesProtocol: Protocol | null = null;

if (typeof window !== 'undefined') {
  if (typeof (maplibregl as any).setWorkerUrl === 'function') {
    (maplibregl as any).setWorkerUrl(maplibreWorkerUrl);
  }
  if (typeof (maplibregl as any).addProtocol === 'function') {
    pmtilesProtocol = new Protocol();
    (maplibregl as any).addProtocol('pmtiles', pmtilesProtocol.tile);
  }
  (window as any).maplibregl = maplibregl;
  (window as any).maplibreWorkerUrl = maplibreWorkerUrl;
  (window as any).pmtilesProtocol = pmtilesProtocol;
}

export { maplibregl, maplibreWorkerUrl, pmtilesProtocol };
export default maplibregl;
