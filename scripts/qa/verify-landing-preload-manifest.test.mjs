/**
 * ============================================================
 * FILE: scripts/qa/verify-landing-preload-manifest.test.mjs
 * PURPOSE:
 *   Build-manifest and static import regression guard for the public
 *   landing page eager preload graph in dist/index.html. Fails if
 *   Firebase SDKs, GIS layer registries, heritage boundary data,
 *   unused Radix UI overlay chunks, monolithic vendor-ui chunks, or
 *   `/app`-only mapsDiagnostics re-enter eager `<script>` /
 *   `<link rel="modulepreload">` tags, or if global providers
 *   reintroduce static Firebase runtime imports.
 *
 * RESPONSIBILITIES:
 *   - Parse eager JS asset URLs from dist/index.html (building on demand
 *     into an isolated temp dir when dist/index.html is absent in CI)
 *   - Self-check the detector against a known-bad HTML fixture
 *   - Assert vendor-firebase, mapLayerRegistry, coctHeritageBoundaries,
 *     and vendor-radix are absent from eager preloads
 *   - Verify total eager gzip-6 JS payload stays at least 250 KiB below
 *     the 492.1 KiB baseline
 *   - Verify global context providers do not statically import Firebase
 *     runtime modules and mapLocalStateCleanup does not import GIS registries
 *
 * ARCHITECTURE ROLE:
 *   Runs under npm run test:quality (including in CI's parallel `tests` job
 *   where `dist/` is not prebuilt) and can be executed standalone via
 *   `node --test scripts/qa/verify-landing-preload-manifest.test.mjs`.
 *
 * KEY ELEMENTS:
 *   - FORBIDDEN_EAGER_CHUNKS: regex patterns for chunks banned from `/`
 *   - extractEagerJsAssets(): extracts <script src> and <link rel="modulepreload" href>
 *   - findForbiddenEagerPreloads(): matches forbidden chunks against eager assets
 *   - before()/after() hooks: reuses `dist/` when already built, or runs an isolated
 *     `vite build --outDir <tmp>` when `dist/index.html` is absent and cleans up `<tmp>`
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os,
 *     node:path, node:url, node:zlib
 *   - dist/index.html (or on-demand Vite production build into a temp dir)
 *
 * DATA FLOW:
 *   Input: index.html, referenced assets/*.js files, and global provider source files
 *   Output: TAP pass/fail assertions
 *
 * CHANGE NOTES:
 *   - Created as part of the route-scoped providers and vendor-ui chunk-split
 *     optimization (baseline 1,587.2 KiB raw / 492.1 KiB gzip -> < 242.1 KiB gzip).
 *   - 2026-12-22: Combined on-demand isolated Vite build fallback and gzip-6
 *     budget check with static provider import assertions and detector fixture test.
 *   - 2026-12-28: Added vendor-motion to FORBIDDEN_EAGER_CHUNKS, verified
 *     motionDomAnimation emits as an async chunk outside dist/index.html
 *     modulepreload tags, and guarded entry landing components against static
 *     full `motion` imports.
 *
 * AI AGENT NOTES:
 *   - Never relax FORBIDDEN_EAGER_CHUNKS without an explicit architecture decision.
 *   - Tiny `@radix-ui/react-slot` / `@radix-ui/react-compose-refs` live in
 *     `vendor-react`, so any `vendor-radix-*` chunk is forbidden on `/`.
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
import {
  collectTransitiveStaticImports,
  extractStaticImports,
} from './verify-lazy-chunk-boundaries.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIST_DIR = path.join(ROOT, 'dist');
const DIST_INDEX = path.join(DIST_DIR, 'index.html');
const VITE_BIN = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

const FORBIDDEN_EAGER_CHUNKS = [
  { label: 'vendor-firebase', pattern: /\/vendor-firebase-[^/]+\.js$/ },
  { label: 'vendor-motion', pattern: /\/vendor-motion-[^/]+\.js$/ },
  { label: 'mapLayerRegistry', pattern: /\/mapLayerRegistry-[^/]+\.js$/ },
  { label: 'coctHeritageBoundaries', pattern: /\/coctHeritageBoundaries-[^/]+\.js$/ },
  { label: 'vendor-radix', pattern: /\/vendor-radix-[^/]+\.js$/ },
  { label: 'vendor-ui-', pattern: /\/vendor-ui-[^/]+\.js$/ },
  { label: 'mapsDiagnostics', pattern: /\/mapsDiagnostics-[^/]+\.js$/ },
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
  for (const match of html.matchAll(/<script[^>]+src=["'](\/assets\/[^"']+\.js)["']/gi)) {
    assets.add(match[1]);
  }
  for (const match of html.matchAll(/<link[^>]+rel=["']modulepreload["'][^>]+href=["'](\/assets\/[^"']+\.js)["']/gi)) {
    assets.add(match[1]);
  }
  for (const match of html.matchAll(/<link[^>]+href=["'](\/assets\/[^"']+\.js)["'][^>]+rel=["']modulepreload["']/gi)) {
    assets.add(match[1]);
  }
  return [...assets];
}

function findForbiddenEagerPreloads(html) {
  const eagerAssets = extractEagerJsAssets(html);
  const violations = [];
  for (const href of eagerAssets) {
    for (const forbidden of FORBIDDEN_EAGER_CHUNKS) {
      if (forbidden.pattern.test(href)) {
        violations.push({ href, forbidden: forbidden.label });
      }
    }
  }
  return violations;
}

test('detector catches forbidden eager preloads in a known-bad manifest fixture', () => {
  const badHtml = `
    <html><head>
      <script type="module" crossorigin src="/assets/index-abc.js"></script>
      <link rel="modulepreload" crossorigin href="/assets/vendor-firebase-123.js">
      <link rel="modulepreload" crossorigin href="/assets/vendor-motion-345.js">
      <link rel="modulepreload" crossorigin href="/assets/mapLayerRegistry-456.js">
      <link rel="modulepreload" crossorigin href="/assets/vendor-ui-789.js">
      <link rel="modulepreload" crossorigin href="/assets/mapsDiagnostics-012.js">
    </head></html>
  `;
  const violations = findForbiddenEagerPreloads(badHtml);
  assert.deepEqual(
    violations.map((v) => v.forbidden).sort(),
    ['mapLayerRegistry', 'mapsDiagnostics', 'vendor-firebase', 'vendor-motion', 'vendor-ui-'],
  );
});

test('dist/index.html exists from production build', () => {
  assert.ok(
    fs.existsSync(buildIndex),
    `index.html not found at ${buildIndex} — production Vite build did not produce index.html`
  );
});

test('dist/index.html eager preloads exclude vendor-firebase, vendor-motion, mapLayerRegistry, coctHeritageBoundaries, unused vendor-radix, vendor-ui-, and mapsDiagnostics', () => {
  const html = fs.readFileSync(buildIndex, 'utf8');
  const eagerAssets = extractEagerJsAssets(html);
  assert.ok(eagerAssets.length > 0, 'Expected at least one eager JS asset in index.html');

  const violations = findForbiddenEagerPreloads(html);
  assert.deepEqual(
    violations,
    [],
    `Forbidden eager JS preloads found in index.html: ${JSON.stringify(violations)}`
  );
});

test('entry bundle dist/assets/index-*.js contains no direct or transitive static import of vendor-motion', () => {
  const assetsDir = path.join(buildDir, 'assets');
  const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  const entryFile = jsFiles.find((f) => /^index-[^/]+\.js$/.test(f));
  assert.ok(entryFile, `Expected entry chunk index-*.js in ${assetsDir}`);

  const importGraph = new Map();
  for (const file of jsFiles) {
    const code = fs.readFileSync(path.join(assetsDir, file), 'utf8');
    importGraph.set(file, extractStaticImports(code));
  }

  const reachable = collectTransitiveStaticImports(entryFile, importGraph);
  const motionLeaks = [...reachable.entries()].filter(([file]) => /^vendor-motion(?:-[^./]+)?\.js$/.test(file));
  assert.deepEqual(
    motionLeaks,
    [],
    `Entry chunk ${entryFile} must not statically import vendor-motion: ${JSON.stringify(motionLeaks)}`
  );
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

test('global providers and map cleanup helper contain no static Firebase or GIS registry imports', () => {
  const providers = [
    'src/contexts/AuthContext.tsx',
    'src/contexts/useProfile.ts',
    'src/contexts/ConnectionHealthContext.tsx',
    'src/contexts/ImpersonationContext.tsx',
    'src/contexts/ThemeContext.tsx',
    'src/contexts/useLayerPreferences.ts',
    'src/hooks/useProjects.ts',
  ];

  // Match value imports (not `import type`) from firebase/*, @/lib/firebase, @/lib/safeFirestore, or AuditService
  const staticFirebaseImportRe =
    /^\s*import\s+(?!type\b)[^;\n]*from\s+['"](?:firebase\/(?:auth|firestore|app|storage)|@\/lib\/(?:firebase|safeFirestore)|\.\.\/lib\/firebase|@\/services\/AuditService)['"]/gm;

  for (const rel of providers) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const hits = src.match(staticFirebaseImportRe) || [];
    assert.deepEqual(hits, [], `${rel} must not statically import Firebase runtime modules: ${hits.join('; ')}`);
  }

  const cleanupSrc = fs
    .readFileSync(path.join(ROOT, 'src/lib/mapLocalStateCleanup.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  assert.doesNotMatch(
    cleanupSrc,
    /mapLayerRegistry|coctHeritageBoundaries/,
    'src/lib/mapLocalStateCleanup.ts must not reference mapLayerRegistry or coctHeritageBoundaries',
  );
});

test('domAnimation emits as a separate async chunk not listed in dist/index.html modulepreload tags', () => {
  const html = fs.readFileSync(buildIndex, 'utf8');
  const eagerAssets = new Set(extractEagerJsAssets(html));
  const assetFiles = fs.readdirSync(path.join(buildDir, 'assets'));
  const domAnimationChunks = assetFiles.filter((file) => /^motionDomAnimation-[^/]+\.js$/.test(file));

  assert.ok(
    domAnimationChunks.length > 0,
    'Expected a separate async motionDomAnimation-*.js chunk in dist/assets/'
  );

  for (const chunk of domAnimationChunks) {
    assert.ok(
      !eagerAssets.has(`/assets/${chunk}`),
      `Async domAnimation chunk /assets/${chunk} must not appear in dist/index.html eager preloads`
    );
  }
});

test('entry landing and skeleton components have zero static full motion.* imports', () => {
  const entryMotionConsumers = [
    'src/components/ui/SkeletonBlock.tsx',
    'src/components/landing/HeroCopy.tsx',
    'src/components/landing/cinematic/SceneOverlays.tsx',
    'src/components/landing/cinematic/InteractionHUD.tsx',
    'src/components/landing/spatial/SpatialPrimitives.tsx',
    'src/components/landing/spatial/SectionDivider.tsx',
  ];

  const staticFullMotionImportRe =
    /^\s*import\s+(?!type\b)\{[^}]*\bmotion\b[^}]*\}\s+from\s+['"]motion\/react['"]/gm;

  for (const rel of entryMotionConsumers) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const hits = src.match(staticFullMotionImportRe) || [];
    assert.deepEqual(
      hits,
      [],
      `${rel} must not statically import full \`motion\` from motion/react (use \`m\` with LazyMotion): ${hits.join('; ')}`
    );
  }

  const skeletonSrc = fs.readFileSync(path.join(ROOT, 'src/components/ui/SkeletonBlock.tsx'), 'utf8');
  assert.doesNotMatch(
    skeletonSrc,
    /from\s+['"]motion\/react['"]/,
    'src/components/ui/SkeletonBlock.tsx must use MotionPreferenceContext instead of motion/react'
  );
});

test('src/App.tsx and src/components/ui/SkeletonBlock.tsx contain no imports from motion/react', () => {
  const staticMotionImportRe = /^\s*import\s+[^;\n]*from\s+['"]motion\/react['"]/gm;
  for (const rel of ['src/App.tsx', 'src/components/ui/SkeletonBlock.tsx']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const hits = src.match(staticMotionImportRe) || [];
    assert.deepEqual(hits, [], `${rel} must not import motion/react: ${hits.join('; ')}`);
  }
});
