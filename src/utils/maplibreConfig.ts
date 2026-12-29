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
 *   Central MapLibre GL runtime configurator. The six modules that create a
 *   map import it for its side effect or its exports: MapPage,
 *   MapCanvasZone, Map3DPage, OverviewMiniMap, MapFlythrough and
 *   TerrainHeroMap (verified by grep for `@/utils/maplibreConfig`,
 *   2026-10-10). SpatialStoryMap is NOT a consumer — it renders a stylised
 *   SVG and deliberately never imports maplibre-gl. Removed from the eager
 *   entry (main.tsx) 2026-09-14 so maplibre-gl + pmtiles stay out of the
 *   landing initial bundle and load only with map chunks.
 *
 * KEY ELEMENTS:
 *   - maplibregl (named and default export)
 *   - maplibreWorkerUrl (resolved worker asset URL string)
 *   - pmtilesProtocol (Protocol instance handling pmtiles:// range requests)
 *   - defaultTransformRequest (request transform for authenticated & guest tile calls)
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
 *   - 2026-09-14 landing perf: eager main.tsx import removed; consumers
 *     (MapPage + lazy landing/3D/mini/flythrough map modules) import this
 *     module so worker URL + pmtiles protocol init before map mount
 *     without pulling vendor-gis into the entry chunk. Idempotent.
 *
 *   - 2026-12-28: Switched from static /maplibre-gl-worker.mjs to Vite asset
 *     URL resolution (new URL('../../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href)
 *     so every build emits a hashed, version-matched same-origin worker bundle
 *     without executing the browser worker module under Node/tsx unit tests.
 *
 * AI AGENT NOTES:
 *   - Must be imported before any Map instance or Source element is mounted.
 *   - File documentation header strictly maintained.
 * ============================================================
 */
import * as maplibregl from 'maplibre-gl';
import { PMTiles, Protocol } from 'pmtiles';
import { getCurrentIdToken } from '@/lib/firebase';

const maplibreWorkerUrl = new URL(
  '../../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs',
  import.meta.url,
).href;

let pmtilesProtocol: Protocol | null = null;
let pmtilesArchiveConfigured = false;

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

/**
 * Add a PMTiles archive to the registered MapLibre protocol.
 * Call this with an Azure Blob SAS URL to stream parcel tiles directly
 * from cloud storage without an intermediate API proxy.
 *
 * @param archiveUrl — full URL to the .pmtiles archive (e.g. Azure Blob SAS URL)
 * @param archiveName — human-readable name for logging
 */
async function addPmtilesArchive(archiveUrl: string, archiveName?: string): Promise<void> {
  if (!pmtilesProtocol) {
    throw new Error('PMTiles protocol not initialized. Ensure maplibreConfig.ts has run in a browser context.');
  }

  try {
    const source = new PMTiles(archiveUrl);
    const header = await source.getHeader();
    pmtilesProtocol.add(source);
    pmtilesArchiveConfigured = true;
    console.log(`[PMTiles] Archive '${archiveName || archiveUrl}' added to protocol:`);
    console.log(`[PMTiles]   tileType: ${header.tileType}`);
    console.log(`[PMTiles]   zoom: ${header.minZoom}-${header.maxZoom}`);
    console.log(`[PMTiles]   tiles: ${header.numTileContents}`);
  } catch (err) {
    console.error(`[PMTiles] Failed to add archive '${archiveName || archiveUrl}':`, err);
    throw err;
  }
}

/**
 * Standard MapLibre request transform for CapeWise GIS.
 * Injects Authorization Bearer token when an authenticated session is active.
 * For unauthenticated sessions, replaces /api/tiles requests with an empty
 * protobuf vector tile to cleanly prevent 401 Unauthorized console errors.
 */
export function defaultTransformRequest(url: string): { url: string; headers?: Record<string, string> } {
  if (url.includes('/api/tiles') || url.includes('/api/')) {
    const token = getCurrentIdToken();
    if (token) {
      return {
        url,
        headers: {
          Authorization: `Bearer ${token}`
        }
      };
    }
    // For unauthenticated sessions, suppress 401 console errors on vector tiles
    if (url.includes('/api/tiles')) {
      return {
        url: 'data:application/x-protobuf;base64,'
      };
    }
  }
  return { url };
}

export { maplibregl, maplibreWorkerUrl, pmtilesProtocol, pmtilesArchiveConfigured };
export { addPmtilesArchive };
export default maplibregl;
