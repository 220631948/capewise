/**
 * ============================================================
 * FILE: scripts/qa/verify-seo-contract.test.mjs
 * PURPOSE:
 *   Guards alignment between Firebase Hosting response headers
 *   (`firebase.json`), crawler directives (`public/robots.txt`),
 *   sitemap coverage (`public/sitemap.xml`), public SPA routes
 *   (`src/App.tsx`), static marketing landing pages
 *   (`public/*-cape-town.html`), and governance leak scanning
 *   (`scripts/qa/verify-user-facing-governance-leaks.mjs`).
 *
 * RESPONSIBILITIES:
 *   - Assert `/app/map` and every sitemap URL receive no `noindex` header in `firebase.json`
 *   - Assert protected `/app/*` workspace paths retain `X-Robots-Tag: noindex, nofollow`
 *   - Assert existing `/**` security headers in `firebase.json` remain intact
 *   - Assert `public/sitemap.xml` includes `/app/map`, `/rates`, `/pilot`, `/verify`, and all 4 static landing pages
 *   - Assert `public/robots.txt` permits crawling those public paths while disallowing `/app/` and `/api/`
 *   - Assert `src/App.tsx` mounts `/rates`, `/pilot`, and `/verify` as public routes
 *   - Assert static `public/*-cape-town.html` pages contain zero internal governance/helper leaks,
 *     link to `/rates`, `/pilot`, and `/verify`, preserve advisory disclaimers, and use `/rates`
 *     as the primary CTA on `public/municipal-rates-modelling-cape-town.html`
 *   - Assert `verify-user-facing-governance-leaks.mjs` scans `public`
 *
 * ARCHITECTURE ROLE:
 *   Wired into `npm run test:quality` and auto-discovered by `npm run test:discover` / `npm run gates`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *
 * DATA FLOW:
 *   Input:  firebase.json, public/robots.txt, public/sitemap.xml, public/*-cape-town.html,
 *           src/App.tsx, scripts/qa/verify-user-facing-governance-leaks.mjs
 *   Output: pass/fail assertions via Node test runner
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to prevent regressions in SEO indexing headers, sitemap/robots
 *     coverage, static landing page CTAs, and internal copy hygiene.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CANONICAL_ORIGIN = 'https://capewise.co.za';

const STATIC_LANDING_PAGES = [
  'public/cadastral-mapping-cape-town.html',
  'public/zoning-screening-cape-town.html',
  'public/municipal-rates-modelling-cape-town.html',
  'public/property-intelligence-cape-town.html',
];

const CORE_PUBLIC_ROUTES = ['/app/map', '/rates', '/pilot', '/verify'];

const PRIVATE_WORKSPACE_PATHS = [
  '/app/dashboard',
  '/app/deals',
  '/app/settings',
  '/app/projects',
  '/app/projects/proj-123',
  '/app/team/invite',
  '/app/team/user-1/edit',
  '/app/planning/wizard',
  '/app/admin-dashboard',
];

/**
 * Compile a Firebase Hosting `source` glob pattern (supporting `**`, `*`, `?`,
 * and extglob negation `!(a|b)`) into a full-path RegExp.
 */
function firebaseGlobToRegExp(glob) {
  let out = '^';
  let i = 0;
  while (i < glob.length) {
    if (glob.startsWith('!(', i)) {
      const close = glob.indexOf(')', i + 2);
      assert.ok(close !== -1, `Unclosed extglob in firebase.json source pattern: ${glob}`);
      const alternatives = glob
        .slice(i + 2, close)
        .split('|')
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      out += `(?!${alternatives.join('|')}(?:/|$))[^/]+`;
      i = close + 1;
      continue;
    }
    if (glob.startsWith('/**', i)) {
      out += '/.*';
      i += 3;
      continue;
    }
    if (glob.startsWith('**', i)) {
      out += '.*';
      i += 2;
      continue;
    }
    const ch = glob[i];
    if (ch === '*') {
      out += '[^/]*';
    } else if (ch === '?') {
      out += '[^/]';
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
    i += 1;
  }
  out += '$';
  return new RegExp(out);
}

/**
 * Compute effective Firebase Hosting headers for a pathname by applying every
 * matching rule in `hosting.headers` in declaration order.
 */
function resolveHostingHeaders(config, pathname) {
  const effective = new Map();
  for (const rule of config.hosting.headers) {
    const matcher = rule.regex
      ? new RegExp(rule.regex)
      : firebaseGlobToRegExp(rule.source);
    if (matcher.test(pathname)) {
      for (const header of rule.headers) {
        effective.set(header.key.toLowerCase(), header.value);
      }
    }
  }
  return effective;
}

/**
 * Extract all `<url>` entries from `public/sitemap.xml`.
 */
function parseSitemap(xml) {
  const entries = [];
  const urlBlockRe = /<url>([\s\S]*?)<\/url>/g;
  for (const match of xml.matchAll(urlBlockRe)) {
    const block = match[1];
    const loc = block.match(/<loc>([^<]+)<\/loc>/)?.[1]?.trim() ?? '';
    const lastmod = block.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1]?.trim() ?? '';
    const changefreq = block.match(/<changefreq>([^<]+)<\/changefreq>/)?.[1]?.trim() ?? '';
    const priority = block.match(/<priority>([^<]+)<\/priority>/)?.[1]?.trim() ?? '';
    entries.push({ loc, lastmod, changefreq, priority });
  }
  return entries;
}

/**
 * Evaluate robots.txt rules for `User-agent: *` using standard longest-path-match
 * semantics (Allow wins ties).
 */
function isAllowedByRobotsTxt(robotsTxt, pathname) {
  const rules = [];
  let inStarGroup = false;
  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const uaMatch = /^User-agent:\s*(.+)$/i.exec(line);
    if (uaMatch) {
      inStarGroup = uaMatch[1].trim() === '*';
      continue;
    }
    if (!inStarGroup) continue;
    const dirMatch = /^(Allow|Disallow):\s*(.*)$/i.exec(line);
    if (dirMatch) {
      const directive = dirMatch[1].toLowerCase();
      const pattern = dirMatch[2].trim();
      if (pattern) rules.push({ directive, pattern });
    }
  }

  let best = null;
  for (const rule of rules) {
    const regexStr =
      '^' +
      rule.pattern
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*');
    if (new RegExp(regexStr).test(pathname)) {
      if (
        !best ||
        rule.pattern.length > best.pattern.length ||
        (rule.pattern.length === best.pattern.length && rule.directive === 'allow')
      ) {
        best = rule;
      }
    }
  }
  return !best || best.directive === 'allow';
}

test('firebase.json serves no noindex header on /app/map and sitemap routes while keeping private /app/* noindex', () => {
  const firebaseConfig = JSON.parse(readFileSync(resolve(ROOT, 'firebase.json'), 'utf8'));
  const sitemapXml = readFileSync(resolve(ROOT, 'public/sitemap.xml'), 'utf8');
  const sitemapEntries = parseSitemap(sitemapXml);

  // /app/map and every sitemap URL must be indexable.
  for (const entry of sitemapEntries) {
    const { pathname } = new URL(entry.loc);
    const headers = resolveHostingHeaders(firebaseConfig, pathname);
    const robotsHeader = headers.get('x-robots-tag') ?? '';
    assert.ok(
      !/noindex/i.test(robotsHeader),
      `firebase.json must not send noindex on sitemap route ${pathname} (got X-Robots-Tag: "${robotsHeader}")`,
    );
  }

  // Protected tenant workspace routes under /app/* must retain X-Robots-Tag: noindex, nofollow.
  for (const privatePath of PRIVATE_WORKSPACE_PATHS) {
    const headers = resolveHostingHeaders(firebaseConfig, privatePath);
    assert.equal(
      headers.get('x-robots-tag'),
      'noindex, nofollow',
      `firebase.json must send "X-Robots-Tag: noindex, nofollow" on private workspace path ${privatePath}`,
    );
  }

  // Existing global security headers must remain present.
  const rootHeaders = resolveHostingHeaders(firebaseConfig, '/');
  for (const key of [
    'content-security-policy',
    'strict-transport-security',
    'x-frame-options',
    'x-content-type-options',
    'referrer-policy',
    'permissions-policy',
  ]) {
    assert.ok(rootHeaders.get(key), `firebase.json is missing required global security header ${key}`);
  }
});

test('public/sitemap.xml and public/robots.txt cover /app/map, /rates, /pilot, and /verify without conflicts', () => {
  const sitemapXml = readFileSync(resolve(ROOT, 'public/sitemap.xml'), 'utf8');
  const robotsTxt = readFileSync(resolve(ROOT, 'public/robots.txt'), 'utf8');
  const entries = parseSitemap(sitemapXml);

  assert.ok(entries.length >= 17, `Expected at least 17 sitemap URLs, found ${entries.length}`);

  const locs = new Set();
  for (const entry of entries) {
    assert.ok(
      entry.loc.startsWith(`${CANONICAL_ORIGIN}/`),
      `Sitemap URL must use canonical origin ${CANONICAL_ORIGIN}: ${entry.loc}`,
    );
    assert.ok(!locs.has(entry.loc), `Duplicate sitemap URL: ${entry.loc}`);
    locs.add(entry.loc);
    assert.match(entry.lastmod, /^\d{4}-\d{2}-\d{2}$/, `Invalid lastmod for ${entry.loc}: ${entry.lastmod}`);
    assert.match(
      entry.changefreq,
      /^(always|hourly|daily|weekly|monthly|yearly|never)$/,
      `Invalid changefreq for ${entry.loc}: ${entry.changefreq}`,
    );
    const prio = Number(entry.priority);
    assert.ok(!Number.isNaN(prio) && prio >= 0 && prio <= 1, `Invalid priority for ${entry.loc}: ${entry.priority}`);
  }

  for (const route of [
    '/',
    ...CORE_PUBLIC_ROUTES,
    '/cadastral-mapping-cape-town',
    '/zoning-screening-cape-town',
    '/municipal-rates-modelling-cape-town',
    '/property-intelligence-cape-town',
  ]) {
    const expectedUrl = `${CANONICAL_ORIGIN}${route}`;
    assert.ok(locs.has(expectedUrl), `public/sitemap.xml is missing ${expectedUrl}`);
    assert.ok(
      isAllowedByRobotsTxt(robotsTxt, route),
      `public/robots.txt must permit crawling ${route}`,
    );
  }

  // Private /app/* and /api/* paths must stay disallowed in robots.txt.
  for (const privatePath of [...PRIVATE_WORKSPACE_PATHS, '/api/health']) {
    assert.ok(
      !isAllowedByRobotsTxt(robotsTxt, privatePath),
      `public/robots.txt must disallow ${privatePath}`,
    );
  }

  assert.match(
    robotsTxt,
    /^Sitemap:\s*https:\/\/capewise\.co\.za\/sitemap\.xml\s*$/m,
    'public/robots.txt must declare the canonical sitemap URL',
  );
});

test('src/App.tsx mounts /rates, /pilot, and /verify as public routes', () => {
  const appSource = readFileSync(resolve(ROOT, 'src/App.tsx'), 'utf8');
  for (const routePath of ['/rates', '/pilot', '/verify']) {
    assert.match(
      appSource,
      new RegExp(`<Route\\s+path=["']${routePath}["']`),
      `src/App.tsx must mount public route ${routePath}`,
    );
  }
});

test('static public/*-cape-town.html pages are free of internal leaks, link self-serve routes, and keep advisory disclaimers', () => {
  for (const relPath of STATIC_LANDING_PAGES) {
    const html = readFileSync(resolve(ROOT, relPath), 'utf8');

    // No internal governance markers or helper function names.
    assert.doesNotMatch(html, /\b(?:AGENTS|GEMINI|CLAUDE)\.md\b/i, `${relPath} must not reference internal agent docs`);
    assert.doesNotMatch(html, /\bcoctFY2025\s*\(/i, `${relPath} must not expose internal helper coctFY2025()`);
    assert.doesNotMatch(html, /(?:&sect;|§)\s*5\b/, `${relPath} must not expose internal section marker §5`);

    // Must link to all core self-serve routes.
    for (const target of ['/app/map', '/rates', '/pilot', '/verify']) {
      assert.match(
        html,
        new RegExp(`href=["']${target}["']`),
        `${relPath} must include a link to ${target}`,
      );
    }

    // Must preserve advisory / non-statutory disclaimer language.
    assert.match(
      html,
      /advisory|not a statutory determination|not an enacted tariff list|confirm current (?:tariffs|rates) with the City/i,
      `${relPath} must preserve advisory disclaimer copy`,
    );
  }

  // Primary CTA on municipal-rates-modelling-cape-town.html must point to /rates.
  const ratesLandingHtml = readFileSync(
    resolve(ROOT, 'public/municipal-rates-modelling-cape-town.html'),
    'utf8',
  );
  const primaryCtaMatch = ratesLandingHtml.match(/<a\s+[^>]*class="cta"[^>]*>/i);
  assert.ok(primaryCtaMatch, 'public/municipal-rates-modelling-cape-town.html must define a primary .cta link');
  assert.match(
    primaryCtaMatch[0],
    /href="\/rates"/,
    'Primary .cta on public/municipal-rates-modelling-cape-town.html must link to /rates',
  );
});

test('verify-user-facing-governance-leaks.mjs scans public/ in SCAN_ROOTS', () => {
  const gateSource = readFileSync(
    resolve(ROOT, 'scripts/qa/verify-user-facing-governance-leaks.mjs'),
    'utf8',
  );
  const scanRootsMatch = gateSource.match(/const\s+SCAN_ROOTS\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(scanRootsMatch, 'Could not locate SCAN_ROOTS in verify-user-facing-governance-leaks.mjs');
  assert.match(
    scanRootsMatch[1],
    /['"]public['"]/,
    'SCAN_ROOTS in verify-user-facing-governance-leaks.mjs must include "public"',
  );
});
