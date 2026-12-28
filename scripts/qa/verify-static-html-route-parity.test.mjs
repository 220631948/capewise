/**
 * ============================================================
 * FILE: scripts/qa/verify-static-html-route-parity.test.mjs
 * PURPOSE:
 *   Unit tests for `scripts/qa/verify-static-html-route-parity.mjs`.
 *   Verifies that the four intentional SEO static HTML landing pages
 *   pass cleanly on the live repository, and that the gate fails closed
 *   on React route collisions, missing `firebase.json` rewrites, missing
 *   `public/sitemap.xml` entries, inline executable `<script>` tags, and
 *   stale `dist/*.html` artifacts.
 *
 * RESPONSIBILITIES:
 *   - Verify live repository passes with the four intentional SEO HTML pages
 *   - Verify fail-closed detection of a static HTML file colliding with a
 *     declared React route in `src/App.tsx` (e.g. `support.html` -> `/support`)
 *   - Verify fail-closed detection of an unlisted static HTML file missing
 *     from `firebase.json` rewrites and/or `public/sitemap.xml`
 *   - Verify fail-closed detection of inline executable `<script>` tags while
 *     permitting `<script src="...">` and `<script type="application/ld+json">`
 *   - Verify `dist/*.html` scanning ignores `dist/index.html` and catches
 *     unlisted or colliding built HTML files
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover`; guards `npm run qa:static-html-routes`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:path, node:url
 *   - ./verify-static-html-route-parity.mjs
 *
 * DATA FLOW:
 *   Input:  synthetic HTML/config fixtures and live repository files
 *   Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside `scripts/qa/verify-static-html-route-parity.mjs`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractReactRoutes,
  extractFirebaseStaticHtmlRewrites,
  extractSitemapPaths,
  findInlineExecutableScripts,
  verifyStaticHtmlRouteParity,
  verifyRepoStaticHtmlRouteParity,
} from './verify-static-html-route-parity.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const SAMPLE_APP_TSX = `
export default function App() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/support" element={<SupportPage />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/sources/:sourceId" element={<SourceDetailPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
`;

const SAMPLE_FIREBASE_JSON = JSON.stringify({
  hosting: {
    public: 'dist',
    rewrites: [
      { source: '/cadastral-mapping-cape-town', destination: '/cadastral-mapping-cape-town.html' },
      { source: '**', destination: '/index.html' },
    ],
  },
});

const SAMPLE_SITEMAP_XML = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://capewise.co.za/</loc></url>
  <url><loc>https://capewise.co.za/cadastral-mapping-cape-town</loc></url>
</urlset>
`;

const VALID_SEO_HTML = `<!doctype html>
<html lang="en">
<head>
  <title>SEO Landing Page</title>
  <script type="application/ld+json">{"@context":"https://schema.org"}</script>
  <script src="/theme-init.js"></script>
</head>
<body><main><h1>Cape Town</h1></main></body>
</html>
`;

test('extractReactRoutes parses static and parameterized routes and excludes wildcard', () => {
  const routes = extractReactRoutes(SAMPLE_APP_TSX);
  assert.deepEqual(routes, ['/', '/privacy', '/sources/:sourceid', '/support']);
});

test('extractFirebaseStaticHtmlRewrites returns explicit non-wildcard static HTML rewrites', () => {
  const rewrites = extractFirebaseStaticHtmlRewrites(SAMPLE_FIREBASE_JSON);
  assert.deepEqual(rewrites, [
    { source: '/cadastral-mapping-cape-town', destination: '/cadastral-mapping-cape-town.html' },
  ]);
});

test('extractSitemapPaths parses clean-URL pathnames from sitemap XML', () => {
  const paths = extractSitemapPaths(SAMPLE_SITEMAP_XML);
  assert.deepEqual(paths, ['/', '/cadastral-mapping-cape-town']);
});

test('findInlineExecutableScripts allows JSON-LD and external scripts but rejects inline JS', () => {
  assert.deepEqual(findInlineExecutableScripts(VALID_SEO_HTML), []);

  const withInlineJs = `<html><body><script>alert('blocked')</script></body></html>`;
  assert.equal(findInlineExecutableScripts(withInlineJs).length, 1);

  const withTypedModuleInlineJs = `<html><body><script type="module">console.log(1)</script></body></html>`;
  assert.equal(findInlineExecutableScripts(withTypedModuleInlineJs).length, 1);

  const withCommentedScript = `<html><body><!-- <script>ignored()</script> --></body></html>`;
  assert.deepEqual(findInlineExecutableScripts(withCommentedScript), []);

  const withOverlappingCommentAndScript = `<html><body><!<!--- -->--><script>alert(1)</script></body></html>`;
  assert.equal(findInlineExecutableScripts(withOverlappingCommentAndScript).length, 1);

  const withUnterminatedComment = `<html><body><!-- <script>ignored()</script>`;
  assert.deepEqual(findInlineExecutableScripts(withUnterminatedComment), []);
});

test('verifyStaticHtmlRouteParity passes for an allowlisted SEO page without inline scripts', () => {
  const result = verifyStaticHtmlRouteParity({
    publicHtmlFiles: [{ relPath: 'cadastral-mapping-cape-town.html', content: VALID_SEO_HTML }],
    distHtmlFiles: [
      { relPath: 'index.html', content: '<!doctype html><html></html>' },
      { relPath: 'cadastral-mapping-cape-town.html', content: VALID_SEO_HTML },
    ],
    appTsxContent: SAMPLE_APP_TSX,
    firebaseJsonContent: SAMPLE_FIREBASE_JSON,
    sitemapXmlContent: SAMPLE_SITEMAP_XML,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.violations, []);
});

test('verifyStaticHtmlRouteParity fails on a colliding static HTML file (e.g. support.html)', () => {
  const result = verifyStaticHtmlRouteParity({
    publicHtmlFiles: [
      { relPath: 'support.html', content: '<!doctype html><html><body>Support</body></html>' },
    ],
    appTsxContent: SAMPLE_APP_TSX,
    firebaseJsonContent: JSON.stringify({
      hosting: {
        rewrites: [
          { source: '/support', destination: '/support.html' },
          { source: '**', destination: '/index.html' },
        ],
      },
    }),
    sitemapXmlContent: `<urlset><url><loc>https://capewise.co.za/support</loc></url></urlset>`,
  });

  assert.equal(result.ok, false);
  assert.equal(result.violations.length, 1);
  assert.equal(result.violations[0].ruleId, 'route-collision');
  assert.equal(result.violations[0].file, 'public/support.html');
  assert.equal(result.violations[0].route, '/support');
});

test('verifyStaticHtmlRouteParity fails on an unlisted static HTML file missing from firebase.json and sitemap.xml', () => {
  const result = verifyStaticHtmlRouteParity({
    publicHtmlFiles: [
      { relPath: 'unlisted-landing.html', content: VALID_SEO_HTML },
    ],
    appTsxContent: SAMPLE_APP_TSX,
    firebaseJsonContent: SAMPLE_FIREBASE_JSON,
    sitemapXmlContent: SAMPLE_SITEMAP_XML,
  });

  assert.equal(result.ok, false);
  assert.deepEqual(
    result.violations.map((v) => v.ruleId),
    ['missing-firebase-rewrite', 'missing-sitemap-entry'],
  );
});

test('verifyStaticHtmlRouteParity fails when a static HTML file contains an inline executable <script>', () => {
  const htmlWithInlineScript = `${VALID_SEO_HTML}\n<script>document.getElementById('x').click();</script>`;
  const result = verifyStaticHtmlRouteParity({
    publicHtmlFiles: [
      { relPath: 'cadastral-mapping-cape-town.html', content: htmlWithInlineScript },
    ],
    appTsxContent: SAMPLE_APP_TSX,
    firebaseJsonContent: SAMPLE_FIREBASE_JSON,
    sitemapXmlContent: SAMPLE_SITEMAP_XML,
  });

  assert.equal(result.ok, false);
  assert.equal(result.violations.length, 1);
  assert.equal(result.violations[0].ruleId, 'inline-script-blocked-by-csp');
});

test('verifyStaticHtmlRouteParity catches colliding or unlisted files in dist/ while ignoring dist/index.html', () => {
  const result = verifyStaticHtmlRouteParity({
    publicHtmlFiles: [{ relPath: 'cadastral-mapping-cape-town.html', content: VALID_SEO_HTML }],
    distHtmlFiles: [
      { relPath: 'index.html', content: '<!doctype html><html><script>/* vite entry ignored */</script></html>' },
      { relPath: 'support.html', content: '<!doctype html><html><body>Stale</body></html>' },
    ],
    appTsxContent: SAMPLE_APP_TSX,
    firebaseJsonContent: SAMPLE_FIREBASE_JSON,
    sitemapXmlContent: SAMPLE_SITEMAP_XML,
  });

  assert.equal(result.ok, false);
  assert.ok(result.violations.some((v) => v.file === 'dist/support.html' && v.ruleId === 'route-collision'));
  assert.ok(result.violations.every((v) => v.file !== 'dist/index.html'));
});

test('verifyRepoStaticHtmlRouteParity passes on the live repository with the four intentional SEO HTML pages', () => {
  const result = verifyRepoStaticHtmlRouteParity(REPO_ROOT);

  assert.deepEqual(result.violations, []);
  assert.equal(result.ok, true);
  assert.deepEqual(result.checkedPublicFiles, [
    'cadastral-mapping-cape-town.html',
    'municipal-rates-modelling-cape-town.html',
    'property-intelligence-cape-town.html',
    'zoning-screening-cape-town.html',
  ]);
  assert.ok(result.reactRoutes.includes('/support'));
});
