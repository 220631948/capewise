/**
 * ============================================================
 * FILE: scripts/qa/verify-landing-preload-manifest.test.mjs
 * PURPOSE:
 *   Build-manifest regression guard for dist/index.html eager modulepreload
 *   and entry module tags. Fails if heavy GIS registry modules
 *   (mapLayerRegistry, coctHeritageBoundaries), the monolithic vendor-ui chunk,
 *   or /app-only mapsDiagnostics re-enter the public landing preload graph.
 *
 * RESPONSIBILITIES:
 *   - Parse dist/index.html eager <script type="module"> and <link rel="modulepreload"> tags
 *   - Fail loudly if dist/index.html has not been built yet
 *   - Assert mapLayerRegistry and coctHeritageBoundaries are absent from eager preloads
 *   - Assert the monolithic vendor-ui chunk and mapsDiagnostics are absent from eager preloads
 *
 * ARCHITECTURE ROLE:
 *   Quality-regression gate member, executed by `npm run test:quality` after
 *   `npm run build` in CI.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - dist/index.html produced by `vite build` / `npm run build`
 *
 * DATA FLOW:
 *   Input:  dist/index.html
 *   Output: Pass/fail assertions on eager JS preload URLs
 *
 * CHANGE NOTES:
 *   - Guards the AuthContext -> mapLocalStateCleanup extraction, Vite vendor-ui
 *     chunk split, and dynamic mapsDiagnostics import in src/App.tsx.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const distIndexPath = path.resolve(process.cwd(), 'dist', 'index.html');

function readEagerJsPreloads() {
  assert.ok(
    fs.existsSync(distIndexPath),
    'dist/index.html not found — run `npm run build` (or `npx vite build`) before running this regression test',
  );
  const html = fs.readFileSync(distIndexPath, 'utf8');
  const pattern = /<(?:script[^>]+type="module"[^>]+src|link[^>]+rel="modulepreload"[^>]+href)="([^"]+\.js)"/g;
  const assets = [];
  let match;
  while ((match = pattern.exec(html)) !== null) {
    assets.push(match[1]);
  }
  assert.ok(assets.length > 0, 'Expected at least one eager Vite JS asset in dist/index.html');
  return assets;
}

test('dist/index.html eager preloads exclude mapLayerRegistry and coctHeritageBoundaries', () => {
  const assets = readEagerJsPreloads();
  const forbidden = ['mapLayerRegistry', 'coctHeritageBoundaries'];
  const leaked = assets.filter((href) => forbidden.some((name) => href.includes(name)));
  assert.deepEqual(
    leaked,
    [],
    `GIS registry chunks leaked back into dist/index.html eager preloads: ${leaked.join(', ')}`,
  );
});

test('dist/index.html eager preloads exclude monolithic vendor-ui and /app-only mapsDiagnostics', () => {
  const assets = readEagerJsPreloads();
  const forbidden = ['vendor-ui-', 'mapsDiagnostics'];
  const leaked = assets.filter((href) => forbidden.some((name) => href.includes(name)));
  assert.deepEqual(
    leaked,
    [],
    `Disallowed chunks leaked back into dist/index.html eager preloads: ${leaked.join(', ')}`,
  );
});
