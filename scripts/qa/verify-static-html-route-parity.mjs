#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-static-html-route-parity.mjs
 * PURPOSE:
 *   Fail-closed static-HTML vs SPA route parity gate. Scans all `.html`
 *   files under `public/` (and `dist/` when built, excluding `dist/index.html`)
 *   to prevent static HTML files from shadowing declared React routes in
 *   `src/App.tsx`, shipping outside the explicit `firebase.json` allowlist
 *   and `public/sitemap.xml`, or containing inline executable `<script>`
 *   tags blocked by the production `script-src 'self'` Content-Security-Policy.
 *
 * RESPONSIBILITIES:
 *   - Recursively enumerate `.html` files under `public/` and (when present)
 *     `dist/` (excluding `dist/index.html`)
 *   - Extract declared React `<Route path="...">` routes from `src/App.tsx`
 *     and fail on any static HTML clean-URL collision
 *   - Verify every static HTML file has an explicit rewrite entry in
 *     `firebase.json` (`hosting.rewrites`) and a clean-URL `<loc>` entry in
 *     `public/sitemap.xml`
 *   - Fail when any static HTML file contains an inline executable `<script>`
 *     tag blocked by `script-src 'self'` (allowing `<script src="...">` and
 *     non-executable `application/ld+json` / `application/json` data blocks)
 *
 * ARCHITECTURE ROLE:
 *   Blocking QA gate wired into `package.json` (`qa:static-html-routes` and
 *   `gates`), `.github/workflows/ci.yml` (`jobs.lint-typecheck-build`), and
 *   `AGENTS.md` (`## Quality gates`).
 *
 * KEY ELEMENTS:
 *   - extractReactRoutes(appTsxContent)
 *   - extractFirebaseStaticHtmlRewrites(firebaseJsonContent)
 *   - extractSitemapPaths(sitemapXmlContent)
 *   - findInlineExecutableScripts(htmlContent)
 *   - collectHtmlFiles(dirPath, options)
 *   - verifyStaticHtmlRouteParity(inputs)
 *   - verifyRepoStaticHtmlRouteParity(repoRoot)
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url (built-in Node modules only)
 *
 * DATA FLOW:
 *   Input:  `public/**\/*.html`, optional `dist/**\/*.html`, `src/App.tsx`,
 *           `firebase.json`, `public/sitemap.xml`
 *   Output: PASS/FAIL report on stdout/stderr; exit 0 on parity, exit 1 on violation
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created after retiring orphaned `public/support.html` that
 *     shadowed `/support` and silently discarded support/POPIA/PAIA tickets.
 * ============================================================
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');

/**
 * Normalize a route path to a canonical lowercase form without a trailing slash
 * (except for the root path `/`).
 */
function normalizeRoutePath(routePath) {
  const trimmed = routePath.trim();
  if (!trimmed) return '';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  if (withLeading === '/') return '/';
  return withLeading.replace(/\/+$/, '').toLowerCase();
}

/**
 * Convert a relative HTML path (POSIX separators) to its clean-URL route path.
 * Examples:
 *   - `support.html` -> `/support`
 *   - `cadastral-mapping-cape-town.html` -> `/cadastral-mapping-cape-town`
 *   - `guides/index.html` -> `/guides`
 */
export function htmlRelPathToCleanRoute(relPath) {
  const posixPath = relPath.split(sep).join('/').replace(/^\/+/, '');
  const withoutExt = posixPath.replace(/\.html$/i, '');
  const withoutTrailingIndex = withoutExt.replace(/(?:^|\/)index$/i, '');
  return normalizeRoutePath(`/${withoutTrailingIndex}`);
}

/**
 * Strip JS/TS block and line comments from source text while preserving newlines.
 */
function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}

/**
 * Extract all declared static `<Route path="...">` paths from `src/App.tsx`.
 */
export function extractReactRoutes(appTsxContent) {
  const stripped = stripJsComments(appTsxContent);
  const routes = new Set();
  const routeRegex = /<Route\b[^>]*\bpath\s*=\s*["']([^"']+)["']/g;

  for (const match of stripped.matchAll(routeRegex)) {
    const rawPath = match[1].trim();
    if (!rawPath || rawPath === '*') continue;
    const normalized = normalizeRoutePath(rawPath);
    if (normalized) {
      routes.add(normalized);
    }
  }

  return [...routes].sort();
}

/**
 * Extract explicit static-HTML rewrites from `firebase.json` (`hosting.rewrites`),
 * excluding wildcard rewrites (`**`) and the SPA fallback (`/index.html`).
 */
export function extractFirebaseStaticHtmlRewrites(firebaseJsonContent) {
  const config = JSON.parse(firebaseJsonContent);
  const rewrites = config?.hosting?.rewrites;
  if (!Array.isArray(rewrites)) return [];

  const results = [];
  for (const entry of rewrites) {
    if (!entry || typeof entry.source !== 'string' || typeof entry.destination !== 'string') {
      continue;
    }
    const source = entry.source.trim();
    const destination = entry.destination.trim();
    if (!destination.toLowerCase().endsWith('.html')) continue;
    if (destination.toLowerCase() === '/index.html') continue;
    if (source.includes('*')) continue;

    results.push({
      source: normalizeRoutePath(source),
      destination: destination.startsWith('/') ? destination.toLowerCase() : `/${destination.toLowerCase()}`,
    });
  }

  return results;
}

/**
 * Extract normalized clean-URL pathnames from `<loc>...</loc>` entries in `public/sitemap.xml`.
 */
export function extractSitemapPaths(sitemapXmlContent) {
  const paths = new Set();
  const locRegex = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;

  for (const match of sitemapXmlContent.matchAll(locRegex)) {
    const rawUrl = match[1].trim();
    try {
      const parsed = new URL(rawUrl);
      paths.add(normalizeRoutePath(parsed.pathname));
    } catch {
      if (rawUrl.startsWith('/')) {
        paths.add(normalizeRoutePath(rawUrl));
      }
    }
  }

  return [...paths].sort();
}

/**
 * Strip HTML comments (`<!-- ... -->`) in a single linear pass using explicit
 * index scanning (avoids incomplete single-pass regex sanitization and ReDoS).
 * Replaces each comment with a single space so adjacent fragments cannot fuse
 * into new comment delimiters. Unterminated `<!--` comments run to EOF.
 */
function stripHtmlComments(htmlContent) {
  let result = '';
  let cursor = 0;

  while (cursor < htmlContent.length) {
    const commentStart = htmlContent.indexOf('<!--', cursor);
    if (commentStart === -1) {
      result += htmlContent.slice(cursor);
      break;
    }

    result += `${htmlContent.slice(cursor, commentStart)} `;
    const commentEnd = htmlContent.indexOf('-->', commentStart + 4);
    if (commentEnd === -1) {
      break;
    }
    cursor = commentEnd + 3;
  }

  return result;
}

/**
 * Detect inline executable `<script>` tags blocked by `script-src 'self'`.
 * External scripts (`src=...`) and non-executable JSON/JSON-LD data blocks
 * (`type="application/ld+json"` or `type="application/json"`) are allowed.
 */
export function findInlineExecutableScripts(htmlContent) {
  const withoutComments = stripHtmlComments(htmlContent);
  const violations = [];
  const scriptTagRegex = /<script\b([^>]*)>/gi;

  for (const match of withoutComments.matchAll(scriptTagRegex)) {
    const attrs = match[1] ?? '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    if (
      /\btype\s*=\s*(?:"application\/(?:ld\+json|json)"|'application\/(?:ld\+json|json)'|application\/(?:ld\+json|json)(?=[\s>]|$))/i.test(
        attrs,
      )
    ) {
      continue;
    }
    violations.push(match[0]);
  }

  return violations;
}

/**
 * Recursively collect `.html` files under `dirPath`.
 * Returns `[]` if `dirPath` does not exist.
 */
export function collectHtmlFiles(dirPath, { excludeRootIndex = false } = {}) {
  if (!existsSync(dirPath) || !statSync(dirPath).isDirectory()) {
    return [];
  }

  const collected = [];

  function walk(currentDir) {
    const entries = readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.html')) {
        const relPath = relative(dirPath, fullPath).split(sep).join('/');
        if (excludeRootIndex && relPath.toLowerCase() === 'index.html') {
          continue;
        }
        collected.push({
          relPath,
          fullPath,
          content: readFileSync(fullPath, 'utf8'),
        });
      }
    }
  }

  walk(dirPath);
  collected.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return collected;
}

/**
 * Run all static-HTML vs SPA route parity checks against supplied inputs.
 */
export function verifyStaticHtmlRouteParity({
  publicHtmlFiles,
  distHtmlFiles = [],
  appTsxContent,
  firebaseJsonContent,
  sitemapXmlContent,
}) {
  const reactRoutes = extractReactRoutes(appTsxContent);
  const reactRouteSet = new Set(reactRoutes);

  const firebaseRewrites = extractFirebaseStaticHtmlRewrites(firebaseJsonContent);
  const firebaseDestinationSet = new Set(firebaseRewrites.map((entry) => entry.destination));

  const sitemapPaths = extractSitemapPaths(sitemapXmlContent);
  const sitemapPathSet = new Set(sitemapPaths);

  const violations = [];

  const allTargets = [
    ...publicHtmlFiles.map((file) => ({ ...file, sourceDir: 'public' })),
    ...distHtmlFiles
      .filter((file) => file.relPath.toLowerCase() !== 'index.html')
      .map((file) => ({ ...file, sourceDir: 'dist' })),
  ];

  for (const file of allTargets) {
    const posixRelPath = file.relPath.split(sep).join('/').replace(/^\/+/, '');
    const displayPath = `${file.sourceDir}/${posixRelPath}`;
    const cleanRoute = htmlRelPathToCleanRoute(posixRelPath);
    const expectedDestination = `/${posixRelPath.toLowerCase()}`;

    if (reactRouteSet.has(cleanRoute)) {
      violations.push({
        ruleId: 'route-collision',
        file: displayPath,
        route: cleanRoute,
        message: `${displayPath} collides with declared React route "${cleanRoute}" in src/App.tsx.`,
      });
    }

    if (!firebaseDestinationSet.has(expectedDestination)) {
      violations.push({
        ruleId: 'missing-firebase-rewrite',
        file: displayPath,
        route: cleanRoute,
        message: `${displayPath} is missing an explicit rewrite entry targeting "${expectedDestination}" in firebase.json.`,
      });
    }

    if (!sitemapPathSet.has(cleanRoute)) {
      violations.push({
        ruleId: 'missing-sitemap-entry',
        file: displayPath,
        route: cleanRoute,
        message: `${displayPath} clean-URL route "${cleanRoute}" is missing from public/sitemap.xml.`,
      });
    }

    const inlineScripts = findInlineExecutableScripts(file.content);
    if (inlineScripts.length > 0) {
      violations.push({
        ruleId: 'inline-script-blocked-by-csp',
        file: displayPath,
        route: cleanRoute,
        count: inlineScripts.length,
        message: `${displayPath} contains ${inlineScripts.length} inline executable <script> tag(s) blocked by script-src 'self'.`,
      });
    }
  }

  return {
    ok: violations.length === 0,
    checkedPublicFiles: publicHtmlFiles.map((f) => f.relPath),
    checkedDistFiles: distHtmlFiles
      .filter((f) => f.relPath.toLowerCase() !== 'index.html')
      .map((f) => f.relPath),
    reactRoutes,
    firebaseRewrites,
    sitemapPaths,
    violations,
  };
}

/**
 * Run the parity check against a repository root on disk.
 */
export function verifyRepoStaticHtmlRouteParity(repoRoot = REPO_ROOT) {
  const publicDir = resolve(repoRoot, 'public');
  const distDir = resolve(repoRoot, 'dist');
  const appTsxPath = resolve(repoRoot, 'src/App.tsx');
  const firebaseJsonPath = resolve(repoRoot, 'firebase.json');
  const sitemapXmlPath = resolve(repoRoot, 'public/sitemap.xml');

  const publicHtmlFiles = collectHtmlFiles(publicDir, { excludeRootIndex: false });
  const distExists = existsSync(distDir) && statSync(distDir).isDirectory();
  const distHtmlFiles = distExists
    ? collectHtmlFiles(distDir, { excludeRootIndex: true })
    : [];

  const appTsxContent = readFileSync(appTsxPath, 'utf8');
  const firebaseJsonContent = readFileSync(firebaseJsonPath, 'utf8');
  const sitemapXmlContent = readFileSync(sitemapXmlPath, 'utf8');

  const result = verifyStaticHtmlRouteParity({
    publicHtmlFiles,
    distHtmlFiles,
    appTsxContent,
    firebaseJsonContent,
    sitemapXmlContent,
  });

  return {
    ...result,
    distScanned: distExists,
  };
}

function main() {
  const result = verifyRepoStaticHtmlRouteParity(REPO_ROOT);

  console.log(
    `[qa:static-html-routes] Scanned ${result.checkedPublicFiles.length} public/*.html file(s)` +
      (result.distScanned
        ? ` and ${result.checkedDistFiles.length} built dist/*.html file(s) (excluding dist/index.html)`
        : ' (dist/ not built; skipped dist/ scan)') +
      ` against ${result.reactRoutes.length} React route(s), ${result.firebaseRewrites.length} firebase.json rewrite(s), and ${result.sitemapPaths.length} sitemap URL(s).`,
  );

  if (result.ok) {
    console.log('[qa:static-html-routes] PASS - static HTML files match allowlisted routes and CSP rules.');
    process.exit(0);
  }

  console.error(
    `[qa:static-html-routes] FAIL - found ${result.violations.length} static HTML route parity violation(s):`,
  );
  for (const violation of result.violations) {
    console.error(`  - [${violation.ruleId}] ${violation.message}`);
  }
  process.exit(1);
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectRun) {
  main();
}
