/**
 * ============================================================
 * FILE: scripts/qa/verify-public-seo-parity.test.mjs
 * PURPOSE:
 *   Static QA drift-guard contract test ensuring public acquisition routes
 *   and guest-capable /app/* routes stay aligned across:
 *   - src/config/appRouteTable.ts (APP_ROUTE_TABLE)
 *   - public/sitemap.xml
 *   - public/robots.txt
 *   - firebase.json (hosting.headers X-Robots-Tag rules)
 *   - src/components/landing/AppScreensExplorer.tsx (APP_WORKSTATIONS)
 *   - src/components/landing/FeatureCards.tsx
 *   - src/components/landing/CustomerSolutionsSection.tsx
 *   - src/layouts/PublicLayout.tsx
 *
 * RESPONSIBILITIES:
 *   - Verify public/sitemap.xml is valid XML containing every non-redirect
 *     static guard: 'public' /app/* route and promoted public screener, and
 *     containing zero guard: 'auth' or guard: 'role' routes
 *   - Verify public/robots.txt allows every non-redirect guard: 'public'
 *     /app/* route before Disallow: /app/ and disallows every auth/role route
 *   - Verify firebase.json serves X-Robots-Tag: index, follow for every
 *     non-redirect guard: 'public' /app/* route and X-Robots-Tag: noindex,
 *     nofollow for every auth/role route
 *   - Verify APP_WORKSTATIONS in AppScreensExplorer.tsx never marks a
 *     guard: 'public' route as isAuthGated: true (and keeps auth/role routes
 *     marked isAuthGated: true)
 *   - Verify landing discovery components and PublicLayout footer expose
 *     working guest links to promoted public tools and directories
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:all` (`scripts/qa/run-discovered-tests.mjs`)
 *   and enforced under `npm run gates` and CI `tests` shards.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - fast-xml-parser, typescript
 *   - src/config/appRouteTable.ts
 *   - src/config/publicNavCatalog.ts
 *   - src/config/publicNavReadiness.ts
 *
 * DATA FLOW:
 *   Input: Static repository config and source files
 *   Output: Pass/fail drift-guard assertions
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Updated PublicLayout footer check to also resolve readiness-gated
 *     readyExplorerRoutes via getReadyPublicExplorerRoutes(getPublicNavReadiness())
 *     after PublicLayout switched from PUBLIC_EXPLORER_ROUTES.map to
 *     readyExplorerRoutes.map.
 *   - 2026-12-31: Updated PublicLayout footer check to resolve catalog-backed
 *     PUBLIC_EXPLORER_ROUTES and PUBLIC_TOOL_ROUTES from src/config/publicNavCatalog.ts.
 *   - 2026-12-30: Created to prevent sitemap, robots.txt, Firebase Hosting
 *     X-Robots-Tag, and landing page auth-gating drift for public routes.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { XMLParser } from 'fast-xml-parser';
import ts from 'typescript';
import { APP_ROUTE_TABLE } from '../../src/config/appRouteTable.ts';
import {
  PUBLIC_EXPLORER_ROUTES,
  PUBLIC_TOOL_ROUTES,
  getReadyPublicExplorerRoutes,
} from '../../src/config/publicNavCatalog.ts';
import { getPublicNavReadiness } from '../../src/config/publicNavReadiness.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const PROMOTED_PUBLIC_SCREENERS = ['/rates', '/second-dwelling', '/str-screener'];

/**
 * Materialize parameterized route templates (e.g. `/app/areas/:areaId`) into
 * representative concrete paths for robots.txt and Firebase glob evaluation.
 */
function materializeRoutePath(fullPath) {
  return fullPath.replace(/:([a-zA-Z0-9_]+)/g, 'sample-$1');
}

/**
 * Parse robots.txt directives for `User-agent: *` preserving declaration order.
 */
function parseWildcardRobotsRules(robotsText) {
  const lines = robotsText.split(/\r?\n/);
  let inWildcardGroup = false;
  const rules = [];

  for (let i = 0; i < lines.length; i += 1) {
    const cleaned = lines[i].replace(/#.*$/, '').trim();
    if (!cleaned) continue;

    const colonIdx = cleaned.indexOf(':');
    if (colonIdx === -1) continue;

    const directive = cleaned.slice(0, colonIdx).trim().toLowerCase();
    const value = cleaned.slice(colonIdx + 1).trim();

    if (directive === 'user-agent') {
      inWildcardGroup = value === '*';
      continue;
    }

    if (!inWildcardGroup) continue;

    if (directive === 'allow' || directive === 'disallow') {
      rules.push({ directive, pattern: value, line: i + 1 });
    }
  }

  return rules;
}

/**
 * Match a robots.txt path pattern against a concrete URL path (RFC 9309 prefix
 * matching with `*` wildcard and `$` end anchor).
 */
function matchesRobotsPattern(pattern, targetPath) {
  if (!pattern) return false;
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  const hasEndAnchor = pattern.endsWith('$');
  const regexBody = hasEndAnchor ? `${escaped.slice(0, -2)}$` : escaped;
  return new RegExp(`^${regexBody}`).test(targetPath);
}

/**
 * Evaluate whether a concrete path is allowed by robots.txt rules under
 * RFC 9309 longest-match precedence (ties broken in favor of Allow).
 */
function isPathAllowedByRobots(rules, targetPath) {
  let bestMatch = null;

  for (const rule of rules) {
    if (!rule.pattern) continue;
    if (!matchesRobotsPattern(rule.pattern, targetPath)) continue;

    if (
      !bestMatch ||
      rule.pattern.length > bestMatch.pattern.length ||
      (rule.pattern.length === bestMatch.pattern.length && rule.directive === 'allow')
    ) {
      bestMatch = rule;
    }
  }

  return bestMatch ? bestMatch.directive === 'allow' : true;
}

/**
 * Match a Firebase Hosting glob `source` pattern against a concrete URL path.
 */
function matchesFirebaseGlob(sourceGlob, targetPath) {
  let regexStr = '^';
  for (let i = 0; i < sourceGlob.length; i += 1) {
    const ch = sourceGlob[i];
    if (ch === '*' && sourceGlob[i + 1] === '*') {
      regexStr += '.*';
      i += 1;
    } else if (ch === '*') {
      regexStr += '[^/]*';
    } else if (/[.+?^${}()|[\]\\]/.test(ch)) {
      regexStr += `\\${ch}`;
    } else {
      regexStr += ch;
    }
  }
  regexStr += '$';
  return new RegExp(regexStr).test(targetPath);
}

/**
 * Evaluate Firebase Hosting effective response headers for a concrete URL path.
 * In Firebase Hosting, later matching header blocks override earlier ones for
 * the same header key (case-insensitive).
 */
function resolveFirebaseHeader(headerRules, targetPath, headerKey) {
  const targetKey = headerKey.toLowerCase();
  let resolved = null;

  for (const block of headerRules) {
    if (!block?.source || !Array.isArray(block.headers)) continue;
    if (!matchesFirebaseGlob(block.source, targetPath)) continue;

    for (const h of block.headers) {
      if (typeof h?.key === 'string' && h.key.toLowerCase() === targetKey) {
        resolved = h.value;
      }
    }
  }

  return resolved;
}

/**
 * Parse APP_WORKSTATIONS entries from AppScreensExplorer.tsx via TypeScript AST
 * to avoid importing React/browser modules inside a static QA contract test.
 */
function extractAppWorkstations(sourceText) {
  const sourceFile = ts.createSourceFile(
    'AppScreensExplorer.tsx',
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );

  const workstations = [];

  function readLiteral(expr) {
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      return expr.text;
    }
    if (expr.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (expr.kind === ts.SyntaxKind.FalseKeyword) return false;
    return undefined;
  }

  function visit(node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'APP_WORKSTATIONS' &&
      node.initializer &&
      ts.isArrayLiteralExpression(node.initializer)
    ) {
      for (const elem of node.initializer.elements) {
        if (!ts.isObjectLiteralExpression(elem)) continue;
        const entry = {};
        for (const prop of elem.properties) {
          if (!ts.isPropertyAssignment(prop)) continue;
          const propName = ts.isIdentifier(prop.name)
            ? prop.name.text
            : ts.isStringLiteral(prop.name)
              ? prop.name.text
              : null;
          if (!propName) continue;
          if (['id', 'route', 'isAuthGated', 'badgeLabel'].includes(propName)) {
            entry[propName] = readLiteral(prop.initializer);
          }
        }
        workstations.push(entry);
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return workstations;
}

const PUBLIC_APP_ROUTES = APP_ROUTE_TABLE.filter(
  (entry) => entry.guard === 'public' && entry.disposition !== 'redirect',
);
const PROTECTED_APP_ROUTES = APP_ROUTE_TABLE.filter(
  (entry) => entry.guard === 'auth' || entry.guard === 'role',
);

describe('Public SEO, crawler, header, and landing-link parity drift guard', () => {
  it('public/sitemap.xml is valid XML covering all static public /app/* routes and promoted screeners, with zero auth/role routes', () => {
    const xmlRaw = readFileSync(resolve(ROOT, 'public/sitemap.xml'), 'utf8');
    const parser = new XMLParser({ ignoreAttributes: false });
    const parsed = parser.parse(xmlRaw);

    const urls = parsed?.urlset?.url;
    assert.ok(Array.isArray(urls) && urls.length > 0, 'public/sitemap.xml must contain a valid <urlset> with <url> entries');

    const sitemapPaths = new Set();
    for (const entry of urls) {
      assert.ok(typeof entry.loc === 'string' && entry.loc.startsWith('https://'), `Invalid sitemap <loc>: ${entry.loc}`);
      const pathname = new URL(entry.loc).pathname;
      sitemapPaths.add(pathname);
    }

    for (const route of PUBLIC_APP_ROUTES) {
      if (route.fullPath.includes(':')) continue;
      assert.ok(
        sitemapPaths.has(route.fullPath),
        `Static guard: 'public' route ${route.fullPath} is missing from public/sitemap.xml`,
      );
    }

    for (const screenerPath of PROMOTED_PUBLIC_SCREENERS) {
      assert.ok(
        sitemapPaths.has(screenerPath),
        `Promoted public screener ${screenerPath} is missing from public/sitemap.xml`,
      );
    }

    for (const route of PROTECTED_APP_ROUTES) {
      assert.ok(
        !sitemapPaths.has(route.fullPath),
        `Protected (${route.guard}) route ${route.fullPath} must NOT appear in public/sitemap.xml`,
      );
    }
  });

  it('public/robots.txt allows every guard: public /app/* route before Disallow: /app/ and blocks every auth/role route', () => {
    const robotsRaw = readFileSync(resolve(ROOT, 'public/robots.txt'), 'utf8');
    const rules = parseWildcardRobotsRules(robotsRaw);

    const disallowAppRule = rules.find(
      (r) => r.directive === 'disallow' && r.pattern === '/app/',
    );
    assert.ok(disallowAppRule, 'public/robots.txt must keep Disallow: /app/ under User-agent: *');

    for (const route of PUBLIC_APP_ROUTES) {
      const samplePath = materializeRoutePath(route.fullPath);
      assert.equal(
        isPathAllowedByRobots(rules, samplePath),
        true,
        `Public route ${route.fullPath} (sample: ${samplePath}) is blocked by public/robots.txt`,
      );

      const matchingAllow = rules.find(
        (r) =>
          r.directive === 'allow' &&
          r.pattern.startsWith('/app/') &&
          matchesRobotsPattern(r.pattern, samplePath),
      );
      assert.ok(
        matchingAllow && matchingAllow.line < disallowAppRule.line,
        `Public route ${route.fullPath} must have an explicit Allow rule before Disallow: /app/ (line ${disallowAppRule.line})`,
      );
    }

    for (const route of PROTECTED_APP_ROUTES) {
      const samplePath = materializeRoutePath(route.fullPath);
      assert.equal(
        isPathAllowedByRobots(rules, samplePath),
        false,
        `Protected (${route.guard}) route ${route.fullPath} (sample: ${samplePath}) must remain disallowed by public/robots.txt`,
      );
    }
  });

  it('firebase.json serves X-Robots-Tag: index, follow for all public /app/* routes and noindex, nofollow for all auth/role routes', () => {
    const firebaseConfig = JSON.parse(readFileSync(resolve(ROOT, 'firebase.json'), 'utf8'));
    const headerRules = firebaseConfig?.hosting?.headers ?? [];

    const defaultAppRuleIndex = headerRules.findIndex(
      (block) =>
        block.source === '/app/**' &&
        Array.isArray(block.headers) &&
        block.headers.some(
          (h) => h.key === 'X-Robots-Tag' && h.value === 'noindex, nofollow',
        ),
    );
    assert.ok(
      defaultAppRuleIndex !== -1,
      'firebase.json must keep the default source: "/app/**" header rule setting X-Robots-Tag: noindex, nofollow',
    );

    for (const route of PUBLIC_APP_ROUTES) {
      const samplePath = materializeRoutePath(route.fullPath);
      const effectiveTag = resolveFirebaseHeader(headerRules, samplePath, 'X-Robots-Tag');
      assert.equal(
        effectiveTag,
        'index, follow',
        `Public route ${route.fullPath} (sample: ${samplePath}) must resolve X-Robots-Tag: index, follow in firebase.json, got ${effectiveTag}`,
      );
    }

    for (const route of PROTECTED_APP_ROUTES) {
      const samplePath = materializeRoutePath(route.fullPath);
      const effectiveTag = resolveFirebaseHeader(headerRules, samplePath, 'X-Robots-Tag');
      assert.equal(
        effectiveTag,
        'noindex, nofollow',
        `Protected (${route.guard}) route ${route.fullPath} (sample: ${samplePath}) must resolve X-Robots-Tag: noindex, nofollow in firebase.json, got ${effectiveTag}`,
      );
    }
  });

  it('AppScreensExplorer.tsx APP_WORKSTATIONS matches APP_ROUTE_TABLE auth-gating for every route', () => {
    const explorerSrc = readFileSync(
      resolve(ROOT, 'src/components/landing/AppScreensExplorer.tsx'),
      'utf8',
    );
    const workstations = extractAppWorkstations(explorerSrc);
    assert.ok(workstations.length > 0, 'Expected to parse APP_WORKSTATIONS entries from AppScreensExplorer.tsx');

    const routeGuardByPath = new Map(
      APP_ROUTE_TABLE.map((entry) => [entry.fullPath, entry.guard]),
    );

    for (const ws of workstations) {
      assert.ok(typeof ws.route === 'string', `Workstation ${ws.id} is missing a string route`);
      assert.equal(typeof ws.isAuthGated, 'boolean', `Workstation ${ws.id} is missing boolean isAuthGated`);

      const guard = routeGuardByPath.get(ws.route);
      assert.ok(guard, `Workstation ${ws.id} targets unknown route ${ws.route} not in APP_ROUTE_TABLE`);

      if (guard === 'public') {
        assert.equal(
          ws.isAuthGated,
          false,
          `Workstation ${ws.id} (${ws.route}) is guard: 'public' in APP_ROUTE_TABLE and must set isAuthGated: false`,
        );
      } else {
        assert.equal(
          ws.isAuthGated,
          true,
          `Workstation ${ws.id} (${ws.route}) is guard: '${guard}' in APP_ROUTE_TABLE and must set isAuthGated: true`,
        );
      }
    }

    const heritage = workstations.find((ws) => ws.id === 'heritage-env');
    assert.ok(heritage, 'Expected heritage-env workstation in AppScreensExplorer.tsx');
    assert.equal(heritage.isAuthGated, false);
    assert.ok(
      typeof heritage.badgeLabel === 'string' && !/\bpro\b|sign-in/i.test(heritage.badgeLabel),
      `heritage-env badgeLabel must not imply Pro or sign-in requirement, got "${heritage.badgeLabel}"`,
    );
  });

  it('Landing feature sections and PublicLayout footer expose guest discovery links', () => {
    const featureCardsSrc = readFileSync(
      resolve(ROOT, 'src/components/landing/FeatureCards.tsx'),
      'utf8',
    );
    const solutionsSrc = readFileSync(
      resolve(ROOT, 'src/components/landing/CustomerSolutionsSection.tsx'),
      'utf8',
    );
    const publicLayoutSrc = readFileSync(
      resolve(ROOT, 'src/layouts/PublicLayout.tsx'),
      'utf8',
    );

    for (const target of ['/second-dwelling', '/str-screener', '/app/suburbs']) {
      assert.ok(
        featureCardsSrc.includes(`"${target}"`) || featureCardsSrc.includes(`'${target}'`),
        `FeatureCards.tsx must link to ${target}`,
      );
      assert.ok(
        solutionsSrc.includes(`"${target}"`) || solutionsSrc.includes(`'${target}'`),
        `CustomerSolutionsSection.tsx must link to ${target}`,
      );
    }

    const footerSection = publicLayoutSrc.split('<footer')[1] ?? '';
    assert.ok(footerSection.length > 0, 'PublicLayout.tsx must render a <footer>');

    const footerTargets = new Set();
    for (const match of footerSection.matchAll(/to=["']([^"']+)["']/g)) {
      footerTargets.add(match[1]);
    }
    if (footerSection.includes('PUBLIC_EXPLORER_ROUTES.map')) {
      for (const entry of PUBLIC_EXPLORER_ROUTES) {
        footerTargets.add(entry.canonicalTarget);
      }
    } else if (
      footerSection.includes('readyExplorerRoutes.map') &&
      publicLayoutSrc.includes('getReadyPublicExplorerRoutes')
    ) {
      for (const entry of getReadyPublicExplorerRoutes(getPublicNavReadiness())) {
        footerTargets.add(entry.canonicalTarget);
      }
    }
    if (footerSection.includes('PUBLIC_TOOL_ROUTES.map')) {
      for (const entry of PUBLIC_TOOL_ROUTES) {
        footerTargets.add(entry.canonicalTarget);
      }
    }

    for (const footerTarget of ['/second-dwelling', '/str-screener', '/app/suburbs', '/app/heritage']) {
      assert.ok(
        footerTargets.has(footerTarget),
        `PublicLayout.tsx footer must link to ${footerTarget} directly or via publicNavCatalog`,
      );
    }
  });

  it('Drift-guard evaluators detect regressions when public overrides are removed', () => {
    const brokenRobots = parseWildcardRobotsRules(
      'User-agent: *\nAllow: /app/map\nDisallow: /app/\n',
    );
    assert.equal(isPathAllowedByRobots(brokenRobots, '/app/heritage'), false);
    assert.equal(isPathAllowedByRobots(brokenRobots, '/app/suburbs'), false);
    assert.equal(isPathAllowedByRobots(brokenRobots, '/app/areas/claremont'), false);
    assert.equal(isPathAllowedByRobots(brokenRobots, '/app/parcel/12345'), false);

    const brokenFirebaseHeaders = [
      {
        source: '/app/**',
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
      },
    ];
    assert.equal(
      resolveFirebaseHeader(brokenFirebaseHeaders, '/app/heritage', 'X-Robots-Tag'),
      'noindex, nofollow',
    );
    assert.equal(
      resolveFirebaseHeader(brokenFirebaseHeaders, '/app/suburbs', 'X-Robots-Tag'),
      'noindex, nofollow',
    );
  });
});
