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
 *   - defaultTransformRequest (request transform for API origin resolution, auth & guest tile calls)
 *   - transformMapLibreRequest (testable core transform accepting an optional token provider)
 *
 * DEPENDENCIES:
 *   - maplibre-gl
 *   - pmtiles (Protocol)
 *   - maplibre-gl/dist/maplibre-gl-worker.mjs?url
 *   - @/lib/firebase (getCurrentIdToken)
 *   - @/utils/apiConfig (getApiBaseUrl, resolveApiUrl)
 *
 * DATA FLOW:
 *   Input:
 *     Vite bundler asset resolution and PMTiles HTTP Range Requests.
 *   Output:
 *     Configured maplibregl module with functional worker thread pool and PMTiles protocol.
 *
 * CHANGE NOTES:
 *   - 2027-01-02: Updated defaultTransformRequest to resolve relative /api/ and
 *     mismatched same-origin /api/ URLs against getApiBaseUrl()/resolveApiUrl()
 *     so MapLibre Web Worker tile fetches route to the Azure API origin on
 *     Firebase Hosting instead of hitting static 404 rewrites.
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
 * AI AGENT NOTES:
 *   - Must be imported before any Map instance or Source element is mounted.
 *   - AGENTS.md §10 documentation header strictly maintained.
 * ============================================================
 */
import * as maplibregl from 'maplibre-gl';
import { PMTiles, Protocol } from 'pmtiles';
import { getCurrentIdToken } from '@/lib/firebase';
import { getApiBaseUrl, resolveApiUrl } from '@/utils/apiConfig';

const maplibreWorkerUrl = '/maplibre-gl-worker.mjs';

let pmtilesProtocol: Protocol | null = null;
let pmtilesArchiveConfigured = false;

interface MapLibreRuntime {
  setWorkerUrl?: (url: string) => void;
  addProtocol?: (name: string, fn: Protocol['tile']) => void;
}

interface MapLibreWindow extends Window {
  maplibregl?: typeof maplibregl;
  maplibreWorkerUrl?: string;
  pmtilesProtocol?: Protocol | null;
}

if (typeof window !== 'undefined') {
  const maplibreRuntime = maplibregl as unknown as MapLibreRuntime;
  if (typeof maplibreRuntime.setWorkerUrl === 'function') {
    maplibreRuntime.setWorkerUrl(maplibreWorkerUrl);
  }
  if (typeof maplibreRuntime.addProtocol === 'function') {
    pmtilesProtocol = new Protocol();
    maplibreRuntime.addProtocol('pmtiles', pmtilesProtocol.tile);
  }
  const win = window as MapLibreWindow;
  win.maplibregl = maplibregl;
  win.maplibreWorkerUrl = maplibreWorkerUrl;
  win.pmtilesProtocol = pmtilesProtocol;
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
 * Resolve relative `/api/` URLs and same-origin canonicalized `/api/` URLs
 * against the active API origin (`getApiBaseUrl()` / `resolveApiUrl()`).
 * External tile URLs (OpenAerialMap, basemaps, etc.) and `pmtiles://` URLs
 * are returned unchanged.
 */
function resolveMapLibreApiUrl(url: string): string {
  if (url.startsWith('/api/')) {
    return resolveApiUrl(url);
  }
  if (
    typeof window !== 'undefined' &&
    window.location?.origin &&
    window.location.origin !== 'null'
  ) {
    const sameOriginApiPrefix = `${window.location.origin}/api/`;
    if (url.startsWith(sameOriginApiPrefix)) {
      const apiBase = getApiBaseUrl();
      if (apiBase && apiBase !== window.location.origin) {
        return resolveApiUrl(url.slice(window.location.origin.length));
      }
    }
  }
  return url;
}

/**
 * Core MapLibre request transform accepting an optional ID token provider
 * so unit tests can exercise authenticated and unauthenticated flows
 * deterministically.
 */
export function transformMapLibreRequest(
  url: string,
  getIdToken: () => string | null = getCurrentIdToken,
): { url: string; headers?: Record<string, string> } {
  const resolvedUrl = resolveMapLibreApiUrl(url);
  if (resolvedUrl.includes('/api/tiles') || resolvedUrl.includes('/api/')) {
    const token = getIdToken();
    if (token) {
      return {
        url: resolvedUrl,
        headers: {
          Authorization: `Bearer ${token}`,
        },
      };
    }
    // For unauthenticated sessions, suppress 401 console errors on vector tiles
    if (resolvedUrl.includes('/api/tiles')) {
      return {
        url: 'data:application/x-protobuf;base64,',
      };
    }
  }
  return { url: resolvedUrl };
}

/**
 * Standard MapLibre request transform for CapeWise GIS.
 * Resolves relative `/api/` and same-origin `/api/` URLs to the active API
 * origin before worker dispatch, injects Authorization Bearer token when an
 * authenticated session is active, and replaces unauthenticated `/api/tiles`
 * requests with an empty protobuf vector tile to prevent 401 console errors.
 */
export function defaultTransformRequest(url: string): { url: string; headers?: Record<string, string> } {
  return transformMapLibreRequest(url, getCurrentIdToken);
}

export { maplibregl, maplibreWorkerUrl, pmtilesProtocol, pmtilesArchiveConfigured };
export { addPmtilesArchive };
export default maplibregl;
