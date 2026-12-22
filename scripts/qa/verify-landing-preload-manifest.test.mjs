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
 *   - Self-contained fallback: when dist/index.html is absent (e.g., parallel CI
 *     jobs.tests runner without a prior build step), invokes Vite into a temporary
 *     outDir once and cleans it up in after().
 * ============================================================
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const distIndexPath = path.resolve(process.cwd(), 'dist', 'index.html');
const viteBinPath = path.resolve(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js');

let cachedAssets = null;
let tempOutDir = null;

after(() => {
  if (tempOutDir && fs.existsSync(tempOutDir)) {
    fs.rmSync(tempOutDir, { recursive: true, force: true });
    tempOutDir = null;
  }
});

function resolveIndexHtmlPath() {
  if (fs.existsSync(distIndexPath)) {
    return distIndexPath;
  }
  tempOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capewise-preload-manifest-'));
  execFileSync(
    process.execPath,
    [viteBinPath, 'build', '--outDir', tempOutDir, '--emptyOutDir', '--logLevel', 'error'],
    { cwd: process.cwd(), stdio: 'pipe' },
  );
  const builtIndexPath = path.join(tempOutDir, 'index.html');
  assert.ok(
    fs.existsSync(builtIndexPath),
    `Expected Vite build to emit ${builtIndexPath}`,
  );
  return builtIndexPath;
}

function readEagerJsPreloads() {
  if (cachedAssets !== null) {
    return cachedAssets;
  }
  const indexPath = resolveIndexHtmlPath();
  const html = fs.readFileSync(indexPath, 'utf8');
  const pattern = /<(?:script[^>]+type="module"[^>]+src|link[^>]+rel="modulepreload"[^>]+href)="([^"]+\.js)"/g;
  const assets = [];
  let match;
  while ((match = pattern.exec(html)) !== null) {
    assets.push(match[1]);
  }
  assert.ok(assets.length > 0, 'Expected at least one eager Vite JS asset in built index.html');
  cachedAssets = assets;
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
