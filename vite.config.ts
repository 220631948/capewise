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
 *   - Loads env vars per mode via loadEnv(mode, '.', '').
 *   - Registers @vitejs/plugin-react and @tailwindcss/vite.
 *   - Builds to dist/ with esbuild minification (sourcemaps off).
 *   - Splits vendor dependencies into named chunks via rollupOptions.manualChunks:
 *       vendor-react : react, react-dom, react-router, scheduler
 *       vendor-gis   : maplibre-gl, mapbox-gl-draw*, @mapbox/*, @turf/*, geojson-vt, supercluster, vt-pbf
 *       vendor-charts: recharts, d3, @react-spring
 *       vendor-firebase: firebase, @firebase/*
 *       vendor-ui    : @radix-ui, framer-motion, motion, lucide-react, styling utils
 *       vendor-algolia: algoliasearch, react-instantsearch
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
 *   - default export: defineConfig(({mode}) => ({...}))
 *   - plugins: [react(), tailwindcss()]
 *   - build.rollupOptions.output.manualChunks: function-form chunk router
 *   - resolve.alias: { '@': ./src, react, react-dom }
 *
 * DEPENDENCIES:
 *   - @tailwindcss/vite, @vitejs/plugin-react
 *   - vite (defineConfig, loadEnv)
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
 *   - 2026-09-04 HMR fix: default clientPort to 3000 to match Express host and
 *     prevent ERR_CONNECTION_REFUSED on 24678.
 *   - 2026-09-08 HMR stability: added comprehensive ignored glob list to server.watch to prevent non-source file changes (worktrees, artifacts, logs, .mcp.json) from triggering Vite full page reloads.
 *   - 2026-09-05 PERF TRACK: removed the @deck.gl/* branch from the vendor-geo
 *     condition; deck.gl is no longer a dependency (see package.json).
 *
 * AI AGENT NOTES:
 *   - Keep the `@` alias consistent with tsconfig paths (tsconfig.json).
 *   - Add new GIS-heavy dependencies to the vendor-geo condition if bundle
 *     splitting should keep them out of main.
 *   - Vite 6 uses rollupOptions.output.manualChunks (function form); the
 *     `advancedChunks` object form is Rolldown/Vite-7 era, not applicable here.
 *     Do not migrate without a Vite major bump.
 *   - Animation standard: `motion/react` is canonical; `framer-motion` is
 *     legacy-preserved. Never remove either package (PERF TRACK preserve rule).
 *   - Do not add raw hex/surface colors here; the design token source of truth
 *     is src/index.css (AGENTS.md section 9).
 * ============================================================
 */

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

/** Route a node_modules id to a named chunk, or return undefined to use default. */
function manualChunks(id: string): string | undefined {
  // ── React core & router (vendor-react) ─────────────────────────────────────
  if (
    id.includes('/node_modules/react/') ||
    id.endsWith('/node_modules/react') ||
    id.includes('/node_modules/react-dom/') ||
    id.endsWith('/node_modules/react-dom') ||
    id.includes('/node_modules/react-router/') ||
    id.includes('/node_modules/react-router-dom/') ||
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
    id.includes('/supercluster/') ||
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
    id.includes('/algoliasearch/') ||
    id.includes('/react-instantsearch/')
  ) {
    return 'vendor-algolia';
  }
  // ── UI primitives & icons (Radix, Lucide, styling, motion) ────────────────
  if (
    id.includes('/@radix-ui/') ||
    id.includes('/framer-motion/') ||
    id.includes('/node_modules/motion/') ||
    id.includes('/lucide-react/') ||
    id.includes('/class-variance-authority/') ||
    id.includes('/clsx/') ||
    id.includes('/tailwind-merge/')
  ) {
    return 'vendor-ui';
  }
  return undefined;
}

export default defineConfig(({mode}) => {
  // Landing page specific MapLibre optimizations
  const isLandingBuild = mode === 'development' || !process.env.VITE_BUILDING_APP;
  
  // Load environment variables
  const env = loadEnv(mode, '.', '');
  
  // Base configuration
  return {
    base: '/',
    plugins: [react(), tailwindcss()],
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
          manualChunks,
        },
      },
    },
    define: {
      'process.env.GOOGLE_MAPS_PLATFORM_KEY': JSON.stringify(process.env.GOOGLE_MAPS_PLATFORM_KEY || '')
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
    server: { 
      hmr: process.env.DISABLE_HMR === 'true' ? false : { overlay: false, clientPort: process.env.CLIENT_PORT ? parseInt(process.env.CLIENT_PORT, 10) : 3000, timeout: 120000 }, 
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
