/**
 * ============================================================
 * FILE: scripts/qa/verify-landing-preload-manifest.test.mjs
 * PURPOSE:
 *   Build-manifest and static import regression guard ensuring the public
 *   landing entry (`dist/index.html`) never regresses to eagerly preloading
 *   `vendor-firebase`, `mapLayerRegistry`, `coctHeritageBoundaries`,
 *   `vendor-radix`, monolithic `vendor-ui-`, or `/app`-only `mapsDiagnostics`.
 *
 * RESPONSIBILITIES:
 *   - Parse `<link rel="modulepreload">` and `<script type="module">` tags
 *     from `dist/index.html` (building into a temp outDir if `dist/index.html`
 *     is absent, e.g. in parallel CI `jobs.tests`)
 *   - Fail if forbidden chunks (`vendor-firebase`, `mapLayerRegistry`,
 *     `coctHeritageBoundaries`, `vendor-radix`, `vendor-ui-`, `mapsDiagnostics`)
 *     appear in eager preloads
 *   - Verify global context providers do not statically import Firebase SDKs
 *   - Verify `src/lib/mapLocalStateCleanup.ts` does not import `mapLayerRegistry`
 *   - Self-check the detector against a known-bad HTML fixture
 *
 * ARCHITECTURE ROLE:
 *   Wired into `npm run test:quality` in `.github/workflows/ci.yml`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os,
 *     node:path, node:url
 * ============================================================
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST_INDEX = path.join(ROOT, 'dist', 'index.html');
const VITE_BIN = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

const FORBIDDEN_EAGER_CHUNKS = [
  'vendor-firebase',
  'mapLayerRegistry',
  'coctHeritageBoundaries',
  'vendor-radix',
  'vendor-ui-',
  'mapsDiagnostics',
];

let tempOutDir = null;

after(() => {
  if (tempOutDir && fs.existsSync(tempOutDir)) {
    fs.rmSync(tempOutDir, { recursive: true, force: true });
    tempOutDir = null;
  }
});

function resolveIndexHtmlPath() {
  if (fs.existsSync(DIST_INDEX)) {
    return DIST_INDEX;
  }
  tempOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capewise-preload-manifest-'));
  execFileSync(
    process.execPath,
    [VITE_BIN, 'build', '--outDir', tempOutDir, '--emptyOutDir', '--logLevel', 'error'],
    { cwd: ROOT, stdio: 'pipe' },
  );
  const builtIndexPath = path.join(tempOutDir, 'index.html');
  assert.ok(
    fs.existsSync(builtIndexPath),
    `Expected Vite build to emit ${builtIndexPath}`,
  );
  return builtIndexPath;
}

function extractEagerJsAssets(html) {
  const assets = [];
  const re = /<link[^>]+rel=["']modulepreload["'][^>]+href=["']([^"']+)["']|<script[^>]+type=["']module["'][^>]+src=["']([^"']+)["']/gi;
  let match;
  while ((match = re.exec(html)) !== null) {
    assets.push(match[1] || match[2]);
  }
  return assets;
}

function findForbiddenEagerPreloads(html) {
  const assets = extractEagerJsAssets(html);
  const violations = [];
  for (const href of assets) {
    for (const forbidden of FORBIDDEN_EAGER_CHUNKS) {
      if (href.includes(forbidden)) {
        violations.push({ href, forbidden });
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
      <link rel="modulepreload" crossorigin href="/assets/mapLayerRegistry-456.js">
      <link rel="modulepreload" crossorigin href="/assets/vendor-ui-789.js">
      <link rel="modulepreload" crossorigin href="/assets/mapsDiagnostics-012.js">
    </head></html>
  `;
  const violations = findForbiddenEagerPreloads(badHtml);
  assert.deepEqual(
    violations.map((v) => v.forbidden).sort(),
    ['mapLayerRegistry', 'mapsDiagnostics', 'vendor-firebase', 'vendor-ui-'],
  );
});

test('dist/index.html contains no forbidden eager JS preloads', () => {
  const indexPath = resolveIndexHtmlPath();
  const html = fs.readFileSync(indexPath, 'utf8');
  const assets = extractEagerJsAssets(html);
  assert.ok(assets.length > 0, 'expected at least one eager JS asset in dist/index.html');

  const violations = findForbiddenEagerPreloads(html);
  assert.deepEqual(
    violations,
    [],
    `Forbidden eager JS preloads found in dist/index.html: ${JSON.stringify(violations)}`,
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
