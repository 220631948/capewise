/**
 * ============================================================
 * FILE: scripts/app-route-titles.static.test.ts
 * PURPOSE:
 *   Static parity and unit test suite verifying that every non-redirect /app/*
 *   route declared in src/App.tsx is mapped in src/config/appRouteTitles.ts,
 *   that titles are unique and front-loaded, and that AppLayout / NotFoundPage
 *   uphold WCAG 2.2 SC 2.4.2 and hook-ordering guardrails.
 *
 * RESPONSIBILITIES:
 *   - Parse src/App.tsx to extract all non-redirect /app/* routes under AppLayout
 *   - Assert 100% parity with APP_ROUTE_TITLES (no unmapped routes, no duplicates)
 *   - Verify resolveAppRouteTitle and formatAppTitle edge cases (params, trailing
 *     slashes, static-before-param precedence, fallback)
 *   - Guard hook placement in AppLayout.tsx (useAppRouteTitle before !isAuthReady)
 *   - Guard react-router import discipline and meta[name="description"] separation
 *   - Verify NotFoundPage.tsx invokes useRouteMeta
 *
 * ARCHITECTURE ROLE:
 *   Companion to scripts/app-layout-hooks.static.test.ts in npm run test:authz
 *   (and npm run test:all). Runs via node:test with zero network or Firebase deps.
 *
 * KEY ELEMENTS:
 *   - extractMountedAppRoutePatterns(): parses the <Route path="/app" element={<AppRouteShell />}> block
 *   - APP_ROUTE_TITLES, resolveAppRouteTitle, formatAppTitle
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - src/config/appRouteTitles.ts
 *   - src/App.tsx, src/layouts/AppRouteShell.tsx, src/layouts/AppLayout.tsx,
 *     src/hooks/useAppRouteTitle.ts, src/pages/NotFoundPage.tsx (read as text for static invariants)
 *
 * DATA FLOW:
 *   Input: route declarations in src/App.tsx and registry in appRouteTitles.ts
 *   Output: TAP assertions; non-zero exit if any /app/* route lacks a title
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Updated /app route block start matcher to accept AppRouteShell
 *     (which wraps AppLayout) in addition to AppLayout after route-scoped
 *     provider shell split.
 *   - 2026-12-21: Created to prevent silent regressions whenever new /app/* routes
 *     are added to src/App.tsx.
 *   - 2026-12-24: Updated /app route shell marker to <Route path="/app" element={<AppRouteShell />}>
 *     (introduced in #694) and added assertion that AppRouteShell renders <AppLayout />.
 *
 * AI AGENT NOTES:
 *   - If this test fails after adding a new /app/* route in src/App.tsx, add a
 *     descriptive entry in src/config/appRouteTitles.ts rather than weakening
 *     the parser or assertions.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  APP_FALLBACK_TITLE,
  APP_ROUTE_TITLES,
  APP_TITLE_SUFFIX,
  formatAppTitle,
  resolveAppRouteTitle,
} from '../src/config/appRouteTitles.ts';
import { APP_ROUTE_MANIFEST } from '../src/config/routeManifest.ts';

const ROOT = process.cwd();
const APP_TSX_PATH = path.resolve(ROOT, 'src/App.tsx');
const APP_ROUTE_SHELL_PATH = path.resolve(ROOT, 'src/layouts/AppRouteShell.tsx');
const APP_LAYOUT_PATH = path.resolve(ROOT, 'src/layouts/AppLayout.tsx');
const APP_ROUTE_SHELL_PATH = path.resolve(ROOT, 'src/layouts/AppRouteShell.tsx');
const APP_TITLE_HOOK_PATH = path.resolve(ROOT, 'src/hooks/useAppRouteTitle.ts');
const APP_ROUTE_TITLES_PATH = path.resolve(ROOT, 'src/config/appRouteTitles.ts');
const NOT_FOUND_PATH = path.resolve(ROOT, 'src/pages/NotFoundPage.tsx');

/**
 * Extracts all non-redirect route paths declared inside
 * `<Route path="/app" element={<AppRouteShell />}>` (or `<AppLayout />`) in src/App.tsx,
 * supporting both literal `<Route>` declarations and manifest-driven `APP_ROUTE_MANIFEST`
 * mounting.
 */
function extractMountedAppRoutePatterns(appTsxSource: string): string[] {
  const startMarkers = [
    '<Route path="/app" element={<AppRouteShell />}>',
    '<Route path="/app" element={<AppLayout />}>',
  ];
  let startIdx = -1;
  let matchedMarker = '';
  for (const marker of startMarkers) {
    const idx = appTsxSource.indexOf(marker);
    if (idx !== -1) {
      startIdx = idx;
      matchedMarker = marker;
      break;
    }
  }
  assert.ok(
    startIdx !== -1,
    'Could not find <Route path="/app" element={<AppRouteShell />}> or <AppLayout /> in src/App.tsx',
  );

  // Slice until the direct root aliases comment or closing Routes block after /app
  const afterStart = appTsxSource.slice(startIdx + matchedMarker.length);
  const endMarker = '{/* Direct root aliases for admin routes */}';
  const endIdx = afterStart.indexOf(endMarker);
  assert.ok(endIdx !== -1, 'Could not locate end of /app route block in src/App.tsx');

  const appBlock = afterStart.slice(0, endIdx);
  const patterns = new Set<string>();

  // Match each literal `<Route path="..." element={...} />` (single or multi-line)
  const routeRegex = /<Route\s+path="([^"]+)"\s+element=\{([\s\S]*?)\}\s*\/>/g;
  let match: RegExpExecArray | null;
  while ((match = routeRegex.exec(appBlock)) !== null) {
    const [, relPath, elementExpr] = match;
    // Skip redirect routes (<Navigate ... />)
    if (/<Navigate\b/.test(elementExpr)) {
      continue;
    }
    patterns.add(`/app/${relPath.replace(/^\/+/, '')}`);
  }

  // Include non-redirect routes mounted dynamically from APP_ROUTE_MANIFEST
  if (appBlock.includes('PUBLIC_APP_ROUTES.map') || appBlock.includes('PROTECTED_APP_ROUTES.map')) {
    for (const entry of APP_ROUTE_MANIFEST) {
      if (entry.disposition !== 'redirect') {
        patterns.add(entry.fullPath);
      }
    }
  }

  return [...patterns];
}

/** Converts a parameterized route pattern into a concrete sample pathname. */
function materializePattern(pattern: string): string {
  return pattern.replace(/:([A-Za-z0-9_]+)/g, (_, paramName: string) => `sample-${paramName}`);
}

test('Every non-redirect /app/* route in src/App.tsx is registered in APP_ROUTE_TITLES', () => {
  const shellSource = fs.readFileSync(APP_ROUTE_SHELL_PATH, 'utf8');
  assert.ok(
    shellSource.includes('<AppLayout />'),
    'AppRouteShell.tsx must render <AppLayout /> so /app/* routes receive centralized titles',
  );

  const appSource = fs.readFileSync(APP_TSX_PATH, 'utf8');
  if (appSource.includes('<Route path="/app" element={<AppRouteShell />}>')) {
    const shellSource = fs.readFileSync(APP_ROUTE_SHELL_PATH, 'utf8');
    assert.ok(
      shellSource.includes('<AppLayout />'),
      'AppRouteShell.tsx must render <AppLayout /> so useAppRouteTitle applies to all /app/* routes',
    );
  }
  const mountedPatterns = extractMountedAppRoutePatterns(appSource);

  assert.ok(
    mountedPatterns.length >= 43,
    `Expected at least 43 non-redirect /app/* routes in src/App.tsx, found ${mountedPatterns.length}`,
  );

  const registeredPatterns = new Set(APP_ROUTE_TITLES.map((entry) => entry.pattern));
  const missing = mountedPatterns.filter((p) => !registeredPatterns.has(p));

  assert.deepStrictEqual(
    missing,
    [],
    `Unmapped /app/* routes in src/App.tsx: ${missing.join(', ')}`,
  );

  // Also verify each concrete route resolves to a non-fallback title via matchPath
  for (const pattern of mountedPatterns) {
    const samplePath = materializePattern(pattern);
    const resolved = resolveAppRouteTitle(samplePath);
    assert.notStrictEqual(
      resolved,
      APP_FALLBACK_TITLE,
      `Route ${pattern} (sample ${samplePath}) fell back to default title`,
    );
  }
});

test('APP_ROUTE_TITLES entries are unique, non-empty, and front-loaded', () => {
  const seenPatterns = new Set<string>();
  const seenTitles = new Set<string>();

  for (const entry of APP_ROUTE_TITLES) {
    assert.ok(entry.pattern.startsWith('/app/'), `Pattern must start with /app/: ${entry.pattern}`);
    assert.ok(!seenPatterns.has(entry.pattern), `Duplicate pattern in APP_ROUTE_TITLES: ${entry.pattern}`);
    seenPatterns.add(entry.pattern);

    const trimmed = entry.title.trim();
    assert.ok(trimmed.length > 0, `Empty title for pattern ${entry.pattern}`);
    assert.ok(
      !trimmed.startsWith('CapeWise'),
      `Title for ${entry.pattern} should be front-loaded with page topic, not site name: "${trimmed}"`,
    );
    assert.ok(!seenTitles.has(trimmed), `Duplicate title "${trimmed}" for pattern ${entry.pattern}`);
    seenTitles.add(trimmed);
  }
});

test('resolveAppRouteTitle handles static-vs-param precedence, trailing slashes, and fallback', () => {
  assert.strictEqual(resolveAppRouteTitle('/app/map'), 'Map');
  assert.strictEqual(resolveAppRouteTitle('/app/map/'), 'Map');
  assert.strictEqual(resolveAppRouteTitle('/app/map3d'), '3D Map');
  assert.strictEqual(resolveAppRouteTitle('/app/team/invite'), 'Invite Team Member');
  assert.strictEqual(resolveAppRouteTitle('/app/team/user-42/edit'), 'Edit Team Member');
  assert.strictEqual(resolveAppRouteTitle('/app/roles/new'), 'New Role');
  assert.strictEqual(resolveAppRouteTitle('/app/roles/role-7/edit'), 'Edit Role');
  assert.strictEqual(resolveAppRouteTitle('/app/parcel/cct-104958'), 'Parcel Details');
  assert.strictEqual(resolveAppRouteTitle('/app/projects/proj-99'), 'Project Details');
  assert.strictEqual(resolveAppRouteTitle('/app/areas/cbd-precinct'), 'Area Analysis');
  assert.strictEqual(resolveAppRouteTitle('/app/unmapped-unknown-route'), APP_FALLBACK_TITLE);
});

test('formatAppTitle appends CapeWise GIS suffix cleanly without duplication', () => {
  assert.strictEqual(formatAppTitle('Map'), `Map — ${APP_TITLE_SUFFIX}`);
  assert.strictEqual(
    formatAppTitle(`Map — ${APP_TITLE_SUFFIX}`),
    `Map — ${APP_TITLE_SUFFIX}`,
  );
  assert.strictEqual(
    formatAppTitle('   '),
    `${APP_FALLBACK_TITLE} — ${APP_TITLE_SUFFIX}`,
  );
});

test('AppLayout calls useAppRouteTitle before !isAuthReady and renders a polite live region', () => {
  const shellSource = fs.readFileSync(APP_ROUTE_SHELL_PATH, 'utf8');
  assert.ok(
    shellSource.includes('<AppLayout />'),
    'AppRouteShell.tsx must render <AppLayout /> so /app/* routes inherit route title management',
  );

  const layoutSource = fs.readFileSync(APP_LAYOUT_PATH, 'utf8');
  const hookCallIdx = layoutSource.indexOf('useAppRouteTitle(');
  const authGuardIdx = layoutSource.indexOf('if (!isAuthReady)');

  assert.ok(hookCallIdx !== -1, 'AppLayout.tsx must call useAppRouteTitle()');
  assert.ok(authGuardIdx !== -1, 'AppLayout.tsx must contain the if (!isAuthReady) guard');
  assert.ok(
    hookCallIdx < authGuardIdx,
    'useAppRouteTitle() must be called unconditionally BEFORE if (!isAuthReady) in AppLayout.tsx',
  );

  assert.ok(
    layoutSource.includes('aria-live="polite"') && layoutSource.includes('aria-atomic="true"'),
    'AppLayout.tsx must render a polite atomic live region for route announcements',
  );
});

test('Router import discipline and meta description separation are preserved', () => {
  for (const filePath of [APP_LAYOUT_PATH, APP_TITLE_HOOK_PATH, APP_ROUTE_TITLES_PATH]) {
    const source = fs.readFileSync(filePath, 'utf8');
    assert.ok(
      !source.includes("from 'react-router-dom'") && !source.includes('from "react-router-dom"'),
      `${path.basename(filePath)} must import from 'react-router', never 'react-router-dom'`,
    );
  }

  const hookSource = fs.readFileSync(APP_TITLE_HOOK_PATH, 'utf8');
  assert.ok(
    !hookSource.includes('meta[name="description"]') && !hookSource.includes("meta[name='description']"),
    'useAppRouteTitle.ts must not modify <meta name="description"> on /app/* routes',
  );
});

test('NotFoundPage calls useRouteMeta with a descriptive 404 title', () => {
  const notFoundSource = fs.readFileSync(NOT_FOUND_PATH, 'utf8');
  assert.ok(
    notFoundSource.includes('useRouteMeta('),
    'NotFoundPage.tsx must invoke useRouteMeta() to set a descriptive 404 title',
  );
  assert.ok(
    notFoundSource.includes('Page not found — CapeWise GIS'),
    'NotFoundPage.tsx should set a descriptive 404 title with the CapeWise GIS suffix',
  );
});
