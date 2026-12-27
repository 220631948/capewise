#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/build-server.mjs
 * PURPOSE:
 *   Bundles server.ts into dist/server.cjs using esbuild while
 *   baking build-time SENTRY_RELEASE and SENTRY_ENVIRONMENT values
 *   as fallback constants for runtime Sentry initialization.
 *
 * RESPONSIBILITIES:
 *   - Bundle server.ts as a Node.js CommonJS artifact (dist/server.cjs)
 *     with external vite and companion source map (dist/server.cjs.map)
 *   - Embed SENTRY_RELEASE and SENTRY_ENVIRONMENT via esbuild define
 *     constants so deployed artifacts retain release metadata even when
 *     runtime App Settings omit those variables
 *
 * ARCHITECTURE ROLE:
 *   Invoked by `npm run build` immediately after `vite build`.
 *
 * KEY ELEMENTS:
 *   - __CAPEWISE_BUILD_SENTRY_RELEASE__
 *   - __CAPEWISE_BUILD_SENTRY_ENVIRONMENT__
 *
 * DEPENDENCIES:
 *   - esbuild
 * ============================================================
 */
import { build } from 'esbuild';

const buildSentryRelease = (process.env.SENTRY_RELEASE || '').trim();
const buildSentryEnvironment = (process.env.SENTRY_ENVIRONMENT || '').trim();

await build({
  entryPoints: ['server.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['vite'],
  sourcemap: true,
  outfile: 'dist/server.cjs',
  define: {
    'import.meta.env': 'process.env',
    __CAPEWISE_BUILD_SENTRY_RELEASE__: JSON.stringify(buildSentryRelease),
    __CAPEWISE_BUILD_SENTRY_ENVIRONMENT__: JSON.stringify(buildSentryEnvironment),
  },
});
