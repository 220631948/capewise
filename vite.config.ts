/**
 * ============================================================
 * FILE: vite.config.ts
 * PURPOSE:
 *   Vite build and dev-server configuration for the CapeWise React client.
 *   Wires the React and Tailwind CSS v4 plugins, the `@` path alias, a
 *   multi-tier vendor chunking strategy for heavy GIS/map/chart dependencies,
 *   env-driven define replacements, and an HMR/watch setup suited to
 *   containerized development.
 *
 * RESPONSIBILITIES:
 *   - Registers @vitejs/plugin-react and @tailwindcss/vite.
 *   - Builds to dist/ with esbuild minification (sourcemaps off).
 *   - Splits vendor dependencies into named chunks via rollupOptions.manualChunks:
 *       vendor-react : react, react-dom, react-router, scheduler
 *       vendor-gis   : maplibre-gl, mapbox-gl-draw*, @mapbox/*, @turf/*, geojson-vt, vt-pbf
 *       vendor-charts: recharts, d3
 *       vendor-firebase: firebase, @firebase/*
 *       vendor-radix : @radix-ui/*
 *       vendor-motion: motion
 *       vendor-icons : lucide-react
 *       vendor-algolia: algoliasearch
 *   - Injects GOOGLE_MAPS_PLATFORM_KEY at build time via define.
 *   - Alias `@` -> ./src and pins react / react-dom to node_modules copies.
 *   - Dev server: optional HMR disable, clientPort override, 120s timeout,
 *     polling watch (1s interval) for filesystem-notify-hostile environments.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by `vite build` / `vite dev` for the client bundle. The server
 *   bundle is produced separately by esbuild (see package.json build script).
 *   Chunk isolation keeps the heavy GIS rendering stack (MapLibre GL)
 *   out of the main app chunk, per the client-viewport rendering stack in
 *   AGENTS.md section 2.
 *
 * KEY ELEMENTS:
 *   - default export: defineConfig(() => ({...}))
 *   - plugins: [react(), tailwindcss()]
 *   - build.rollupOptions.output.codeSplitting.groups: priority-pinned
 *     vendor-turf group + function-form manualChunks router (see below)
 *   - resolve.alias: { '@': ./src, react, react-dom }
 *
 * DEPENDENCIES:
 *   - @tailwindcss/vite, @vitejs/plugin-react
 *   - vite (defineConfig)
 *   - node built-in: path
 *   - env: GOOGLE_MAPS_PLATFORM_KEY, DISABLE_HMR, CLIENT_PORT
 *
 * DATA FLOW:
 *   Input:
 *     Vite mode + process.env (GOOGLE_MAPS_PLATFORM_KEY, HMR flags).
 *   Output:
 *     dist/ client bundle with multi-tier vendor chunking; configured dev server.
 *
 * CHANGE NOTES:
 *   - manualChunks returns a name only when id includes node_modules for a
 *     matched lib; other node_modules fall back to default Vite chunking.
 *   - PERF TRACK 2026-09-03: Implemented vendor-map / vendor-geo / vendor-charts /
 *     vendor-firebase / vendor-ui / vendor-algolia chunk split to eliminate the
 *     monolithic 2.7 MB index chunk and 735 kB MapPage chunk warnings.
 *   - 2026-09-06 PERF TRACK: Separated vendor-react from vendor-ui to deduplicate
 *     React runtime; consolidated vendor-map + vendor-geo into vendor-gis per spec.
 *   - 2026-09-08 PERF TRACK: Separated vendor-draw (mapbox-gl-draw) and vendor-turf
 *     (@turf/*) from vendor-gis to isolate on-demand drawing/analysis tools from core map rendering.
 *   - 2026-09-11 PERF TRACK: Separated vendor-d3 from heavy chart bundles; removed static vendor-charts manualChunk so recharts is on-demand codesplit, eliminating duplicate React CJS packaging and removing 457 KB chart payload from initial page loads.
 *   - chunkSizeWarningLimit raised to 2500 kB (maplibre-gl itself is ~1 MB
 *     minified and cannot be split further without upstream changes).
 *   - `define` inlines GOOGLE_MAPS_PLATFORM_KEY at build time (empty string
 *     fallback), so runtime window/env reads are not used.
 *   - watch.usePolling + interval 1000 compensates for environments without
 *     inotify (WSL, some CI/containers).
 *   - 2026-09-04 HMR fix: default clientPort to the Express host port (PORT-aware since
 *     2026-10-13; was hardcoded 3000, so `PORT=3005 npx tsx server.ts` left the HMR client
 *     dialling a dead port and logging a console error) to prevent ERR_CONNECTION_REFUSED on 24678.
 *   - 2026-09-08 HMR stability: added comprehensive ignored glob list to server.watch to prevent non-source file changes (worktrees, artifacts, logs, .mcp.json) from triggering Vite full page reloads.
 *   - 2026-09-05 PERF TRACK: removed the @deck.gl/* branch from the vendor-geo
 *     condition; deck.gl is no longer a dependency (see package.json).
  *   - 2026-09-14 Task-2 perf: wrapped manualChunks in codeSplitting.groups
  *     with a priority-10 `/\/@turf\//` pin so shared turf leaves
  *     (helpers/meta/clone/projection, imported by mapbox-gl-draw's
  *     create_midpoint) stay in vendor-turf. Rolldown otherwise absorbs them
  *     into vendor-draw, forcing an eager modulepreload of the deferred draw
  *     chunk on /app/map. All other ids route through manualChunks unchanged.
 *   - 2026-12-21: Removed legacy react-router-dom and framer-motion chunk
 *     predicates after consolidating animation imports on motion/react and
 *     dropping unused legacy packages from package.json.
 *   - 2026-12-23: Removed static vendor-icons manualChunk so lucide-react icons
 *     code-split per route (keeping 40+ authenticated workspace/routeManifest
 *     icons out of the eager `/` landing preload graph).
 *   - 2026-12-29: Pinned `\0vite/preload-helper.js` into `vendor-react` so Vite 8
 *     Rolldown never assigns the shared dynamic-import preload helper to the lazy
 *     `vendor-motion` chunk (which otherwise forces `index-*.js` and `index.html`
 *     to eagerly preload `vendor-motion`).
 *   - 2026-12-30: Added `shareLocationQueryWorkerPlugin` (build-only, pre-enforce)
 *     to emit `src/workers/locationQueryWorker.ts` inside the main Rolldown build
 *     graph so the ES module worker reuses `vendor-turf` instead of duplicating
 *     jsts/polyclip in an isolated IIFE bundle.
 *
 * AI AGENT NOTES:
 *   - Keep the `@` alias consistent with tsconfig paths (tsconfig.json).
 *   - Add new GIS-heavy dependencies to the vendor-geo condition if bundle
 *     splitting should keep them out of main.
 *   - Vite 6 uses rollupOptions.output.manualChunks (function form); the
 *     `advancedChunks` object form is Rolldown/Vite-7 era, not applicable here.
 *     Do not migrate without a Vite major bump.
  *   - 2026-09-14 Task-2 correction: repo is on Vite 8 (Rolldown core), where
  *     manualChunks(fn) is sugar for codeSplitting.groups[{name: fn}]; the
  *     Task-2 pin above uses codeSplitting.groups directly with priority.
  *     Keep the pin when touching chunk rules (see CHANGE NOTES).
 *   - Animation standard: `motion/react` is the sole canonical animation
 *     package (`framer-motion` has been removed).
 *   - Do not add raw hex/surface colors here; the design token source of truth
 *     is src/index.css (AGENTS.md section 9).
 * ============================================================
 */

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

const LOCATION_QUERY_WORKER_ENTRY = path.resolve(
  import.meta.dirname,
  'src/workers/locationQueryWorker.ts',
);
const LOCATION_QUERY_WORKER_CLIENT = path.resolve(
  import.meta.dirname,
  'src/services/locationQueryWorkerClient.ts',
);
const LOCATION_QUERY_WORKER_URL_RE =
  /new\s+URL\(\s*['"]\.\.\/workers\/locationQueryWorker\.ts['"]\s*,\s*import\.meta\.url\s*\)/;

/**
 * Emits `src/workers/locationQueryWorker.ts` as an ES module entry chunk inside
 * the main Vite/Rolldown build graph so it shares `vendor-turf` instead of being
 * compiled by Vite's isolated worker sub-build into a standalone IIFE.
 *
 * Runs only during production builds (`apply: 'build'`) with `enforce: 'pre'`
 * so Vite dev mode continues serving the TypeScript worker source with HMR.
 */
function shareLocationQueryWorkerPlugin(): Plugin {
  let workerChunkRefId: string | null = null;
  const normalizedClientId = LOCATION_QUERY_WORKER_CLIENT.split(path.sep).join('/');

  return {
    name: 'capewise-share-location-query-worker',
    apply: 'build',
    enforce: 'pre',
    buildStart() {
      workerChunkRefId = this.emitFile({
        type: 'chunk',
        id: LOCATION_QUERY_WORKER_ENTRY,
        name: 'locationQueryWorker',
      });
    },
    transform(code, id) {
      const normalizedId = id.split('?')[0].split(path.sep).join('/');
      if (normalizedId !== normalizedClientId) return null;
      if (!workerChunkRefId) {
        this.error('locationQueryWorker chunk reference was not emitted in buildStart.');
      }
      if (!LOCATION_QUERY_WORKER_URL_RE.test(code)) {
        this.error(
          'Expected new URL(\'../workers/locationQueryWorker.ts\', import.meta.url) in src/services/locationQueryWorkerClient.ts.',
        );
      }
      return {
        code: code.replace(
          LOCATION_QUERY_WORKER_URL_RE,
          `import.meta.ROLLUP_FILE_URL_${workerChunkRefId}`,
        ),
        map: null,
      };
    },
  };
}

/** Route a node_modules id to a named chunk, or return undefined to use default. */
function manualChunks(id: string): string | undefined {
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

export default defineConfig(() => {
  // Base configuration
  return {
    base: '/',
    plugins: [shareLocationQueryWorkerPlugin(), react(), tailwindcss()],
    build: {
      outDir: 'dist',
      assetsDir: 'assets',
      sourcemap: false,
      minify: 'esbuild',
      // maplibre-gl minified is ~1 MB by itself — unavoidable without upstream changes.
      // Raise the warning limit so only truly oversized app chunks surface.
      chunkSizeWarningLimit: 2500,
      rollupOptions: {
        output: {
          // Task-2 perf: pin shared @turf/* leaves in vendor-turf (priority).
          // Without this, Rolldown absorbs helpers/meta/clone/projection — pulled
          // in by @mapbox/mapbox-gl-draw/src/lib/create_midpoint.js — into
          // vendor-draw, forcing an eager modulepreload of the deferred draw
          // chunk on /app/map. Priority removes them from the manualChunks
          // group; every other module id still routes through manualChunks().
          codeSplitting: {
            groups: [
              {
                // Pin Vite's virtual preload-helper alongside vendor-react so
                // Rolldown cannot place it inside lazy vendor chunks (e.g.
                // vendor-motion), which would force index-*.js to statically
                // import that lazy chunk on every route.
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
            ],
          },
        },
      },
    },
    define: {
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
    server: { 
      // clientPort must follow the Express host port (server.ts:319 = Number(process.env.PORT) || 3000),
      // otherwise running `PORT=3005 npx tsx server.ts` leaves the HMR client dialling a dead 3000.
      hmr: process.env.DISABLE_HMR === 'true' ? false : { overlay: false, clientPort: process.env.CLIENT_PORT ? parseInt(process.env.CLIENT_PORT, 10) : (Number(process.env.PORT) || 3000), timeout: 120000 }, 
      watch: { 
        usePolling: true, 
        interval: 1000,
        ignored: [
          '**/.git/**',
          '**/.claude/**',
          '**/artifacts/**',
          '**/qa_artifacts/**',
          '**/.system_generated/**',
          '**/.ai-memory/**',
          '**/.omg/**',
          '**/dist/**',
          '**/functions/**',
          '**/docs/**',
          '**/scripts/**',
          '**/.agents/**',
          '**/brain/**',
          '**/.brain/**',
          '**/.mcp.json',
          '**/*.md',
          '**/*.log',
          '**/*.tmp',
        ],
      },
      proxy: {
        '/api/cct-cadastre': { target: 'https://citymaps.capetown.gov.za', changeOrigin: true, rewrite: (path) => path.replace(/^\/api\/cct-cadastre/, '') }, '/api': {
          target: 'http://localhost:3000',
          changeOrigin: true,
          secure: false,
        },
      },
    },
  };
});
