/**
 * ============================================================
 * FILE: vite.config.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's . layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: vite.config.ts
 * PURPOSE:
 *   Vite build and dev-server configuration for the CapeWise React client.
 *   Wires the React and Tailwind CSS v4 plugins, the `@` path alias, a
 *   vendor chunk for heavy GIS libraries, env-driven define replacements,
 *   and an HMR/watch setup suited to containerized development.
 *
 * RESPONSIBILITIES:
 *   - Loads env vars per mode via loadEnv(mode, '.', '').
 *   - Registers @vitejs/plugin-react and @tailwindcss/vite.
 *   - Builds to dist/ with esbuild minification (sourcemaps off).
 *   - Splits @deck.gl / maplibre-gl / @vis.gl into a `vendor-gis` chunk via
 *     rollupOptions manualChunks.
 *   - Injects GOOGLE_MAPS_PLATFORM_KEY at build time via define.
 *   - Alias `@` -> ./src and pins react / react-dom to node_modules copies.
 *   - Dev server: optional HMR disable, clientPort override, 120s timeout,
 *     polling watch (1s interval) for filesystem-notify-hostile environments.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by `vite build` / `vite dev` for the client bundle. The server
 *   bundle is produced separately by esbuild (see package.json build script).
 *   Chunk isolation keeps the heavy GIS rendering stack (MapLibre GL, deck.gl)
 *   out of the main app chunk, per the client-viewport rendering stack in
 *   AGENTS.md section 2.
 *
 * KEY ELEMENTS:
 *   - default export: defineConfig(({mode}) => ({...}))
 *   - plugins: [react(), tailwindcss()]
 *   - build.rollupOptions.output.manualChunks: 'vendor-gis'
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
 *     dist/ client bundle with GIS vendor chunking; configured dev server.
 *
 * CHANGE NOTES:
 *   - manualChunks returns a name only when id includes node_modules GIS libs;
 *     other node_modules fall back to default Vite chunking.
 *   - `define` inlines GOOGLE_MAPS_PLATFORM_KEY at build time (empty string
 *     fallback), so runtime window/env reads are not used.
 *   - watch.usePolling + interval 1000 compensates for environments without
 *     inotify (WSL, some CI/containers).
 *
 * AI AGENT NOTES:
 *   - Keep the `@` alias consistent with tsconfig paths (tsconfig.json).
 *   - Add new GIS-heavy dependencies to the vendor-gis condition if bundle
 *     splitting should keep them out of main.
 *   - Do not add raw hex/surface colors here; the design token source of truth
 *     is src/index.css (AGENTS.md section 9).
 * ============================================================
 */

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  return {
    base: '/',
    plugins: [react(), tailwindcss()],
    build: {
      outDir: 'dist',
      assetsDir: 'assets',
      sourcemap: false,
      minify: 'esbuild',
      rollupOptions: {
         output: {
           manualChunks(id) {
             if (id.includes('node_modules')) {
               if (id.includes('@deck.gl') || id.includes('maplibre-gl') || id.includes('@vis.gl') || id.includes('@turf')) {
                 return 'vendor-gis';
               }
               if (id.includes('firebase')) {
                 return 'vendor-firebase';
               }
               if (id.includes('recharts') || id.includes('d3')) {
                 return 'vendor-charts';
               }
               if (id.includes('lucide-react')) {
                 return 'vendor-icons';
               }
               if (id.includes('framer-motion') || id.includes('react-router') || id.includes('@radix-ui')) {
                 return 'vendor-ui';
               }
             }
           }
         }
       }
    },
    define: {
      'process.env.GOOGLE_MAPS_PLATFORM_KEY': JSON.stringify(process.env.GOOGLE_MAPS_PLATFORM_KEY || '')
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        'react': path.resolve(__dirname, './node_modules/react'),
        'react-dom': path.resolve(__dirname, './node_modules/react-dom'),
      },
    },
    server: { 
      hmr: process.env.DISABLE_HMR === 'true' ? false : { overlay: false, clientPort: process.env.CLIENT_PORT ? parseInt(process.env.CLIENT_PORT, 10) : undefined, timeout: 120000 }, 
      watch: { usePolling: true, interval: 1000 },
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
