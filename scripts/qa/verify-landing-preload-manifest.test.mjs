/**
 * ============================================================
 * FILE: scripts/qa/verify-landing-preload-manifest.test.mjs
 * PURPOSE:
 *   Build-manifest regression guard for the public landing page eager
 *   preload graph in dist/index.html. Fails if Firebase SDKs, GIS layer
 *   registries, heritage boundary data, or unused Radix UI overlay chunks
 *   re-enter the eager <script> / <link rel="modulepreload"> tags.
 *
 * RESPONSIBILITIES:
 *   - Parse eager JS asset URLs from dist/index.html
 *   - Assert vendor-firebase, mapLayerRegistry, coctHeritageBoundaries,
 *     and unused vendor-radix chunks are absent from eager preloads
 *   - Verify total eager gzip-6 JS payload stays well below the 492.1 KiB
 *     baseline
 *
 * ARCHITECTURE ROLE:
 *   Runs under npm run test:quality (including in CI's parallel `tests` job
 *   where `dist/` is not prebuilt) and can be executed standalone via
 *   `node --test scripts/qa/verify-landing-preload-manifest.test.mjs`.
 *
 * KEY ELEMENTS:
 *   - FORBIDDEN_EAGER_CHUNKS: regex patterns for chunks banned from `/`
 *   - extractEagerJsAssets(): extracts <script src> and <link rel="modulepreload" href>
 *   - before()/after() hooks: reuses `dist/` when already built, or runs an isolated
 *     `vite build --outDir <tmp>` when `dist/index.html` is absent and cleans up `<tmp>`
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os,
 *     node:path, node:url, node:zlib
 *   - dist/index.html (or on-demand Vite production build into a temp dir)
 *
 * DATA FLOW:
 *   Input: index.html and referenced assets/*.js files from production build
 *   Output: TAP pass/fail assertions
 *
 * CHANGE NOTES:
 *   - Created as part of the route-scoped providers and vendor-ui chunk-split
 *     optimization (baseline 1,587.2 KiB raw / 492.1 KiB gzip -> 712.3 KiB raw / 228.5 KiB gzip).
 *   - 2026-12-22: Added on-demand isolated Vite build fallback when `dist/index.html`
 *     is absent so the test passes in CI's parallel `Quality, Authz, Domain & Unit Tests`
 *     job without coupling it to `Lint, Typecheck & Build`.
 *
 * AI AGENT NOTES:
 *   - Never relax FORBIDDEN_EAGER_CHUNKS without an explicit architecture decision.
 *   - vendor-radix-slot (tiny Slot primitive used by Button) is allowed;
 *     the monolithic vendor-radix-<hash>.js chunk is forbidden.
 * ============================================================
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIST_DIR = path.join(ROOT, 'dist');
const DIST_INDEX = path.join(DIST_DIR, 'index.html');
const VITE_BIN = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

const FORBIDDEN_EAGER_CHUNKS = [
  { label: 'vendor-firebase', pattern: /\/vendor-firebase-[^/]+\.js$/ },
  { label: 'mapLayerRegistry', pattern: /\/mapLayerRegistry-[^/]+\.js$/ },
  { label: 'coctHeritageBoundaries', pattern: /\/coctHeritageBoundaries-[^/]+\.js$/ },
  { label: 'vendor-radix (monolithic)', pattern: /\/vendor-radix-(?!slot-)[^/]+\.js$/ },
];

let buildDir = DIST_DIR;
let buildIndex = DIST_INDEX;
let tempBuildDir = null;

before(() => {
  if (fs.existsSync(DIST_INDEX)) {
    buildDir = DIST_DIR;
    buildIndex = DIST_INDEX;
    return;
  }

  tempBuildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capewise-preload-manifest-'));
  execFileSync(
    process.execPath,
    [VITE_BIN, 'build', '--outDir', tempBuildDir, '--emptyOutDir', '--logLevel', 'error'],
    { cwd: ROOT, stdio: 'pipe' }
  );
  buildDir = tempBuildDir;
  buildIndex = path.join(tempBuildDir, 'index.html');
});

after(() => {
  if (tempBuildDir) {
    fs.rmSync(tempBuildDir, { recursive: true, force: true });
    tempBuildDir = null;
  }
});

function extractEagerJsAssets(html) {
  const assets = new Set();
  for (const match of html.matchAll(/<script[^>]+src="(\/assets\/[^"]+\.js)"/gi)) {
    assets.add(match[1]);
  }
  for (const match of html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="(\/assets\/[^"]+\.js)"/gi)) {
    assets.add(match[1]);
  }
  for (const match of html.matchAll(/<link[^>]+href="(\/assets\/[^"]+\.js)"[^>]+rel="modulepreload"/gi)) {
    assets.add(match[1]);
  }
  return [...assets];
}

test('dist/index.html exists from production build', () => {
  assert.ok(
    fs.existsSync(buildIndex),
    `index.html not found at ${buildIndex} — production Vite build did not produce index.html`
  );
});

test('dist/index.html eager preloads exclude vendor-firebase, mapLayerRegistry, coctHeritageBoundaries, and unused vendor-radix', () => {
  const html = fs.readFileSync(buildIndex, 'utf8');
  const eagerAssets = extractEagerJsAssets(html);
  assert.ok(eagerAssets.length > 0, 'Expected at least one eager JS asset in index.html');

  for (const forbidden of FORBIDDEN_EAGER_CHUNKS) {
    const offending = eagerAssets.filter((asset) => forbidden.pattern.test(asset));
    assert.deepEqual(
      offending,
      [],
      `Forbidden chunk "${forbidden.label}" re-entered index.html eager preloads: ${offending.join(', ')}`
    );
  }
});

test('dist/index.html eager JS gzip-6 payload stays at least 250 KiB below the 492.1 KiB baseline', () => {
  const html = fs.readFileSync(buildIndex, 'utf8');
  const eagerAssets = extractEagerJsAssets(html);
  let totalGzipBytes = 0;

  for (const asset of eagerAssets) {
    const filePath = path.join(buildDir, asset.replace(/^\//, ''));
    const raw = fs.readFileSync(filePath);
    totalGzipBytes += zlib.gzipSync(raw, { level: 6 }).length;
  }

  const totalGzipKiB = totalGzipBytes / 1024;
  const maxAllowedKiB = 492.1 - 250.0; // 242.1 KiB ceiling
  assert.ok(
    totalGzipKiB <= maxAllowedKiB,
    `Eager JS gzip-6 payload (${totalGzipKiB.toFixed(1)} KiB) exceeds ${maxAllowedKiB.toFixed(1)} KiB budget`
  );
});
