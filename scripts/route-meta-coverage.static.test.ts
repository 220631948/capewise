/**
 * ============================================================
 * FILE: scripts/route-meta-coverage.static.test.ts
 * PURPOSE:
 *   Static regression guard for WCAG 2.2 SC 2.4.2 (Page Titled) across every
 *   mounted route in src/App.tsx. Prevents future routes from shipping without
 *   a document.title update and ensures authenticated /app/* pages omit SEO
 *   <meta name="description"> tags.
 *
 * RESPONSIBILITIES:
 *   - Parse every page component mounted in src/App.tsx (public + /app/*)
 *   - Verify each page component file invokes useRouteMeta(
 *   - Verify authenticated /app/* pages pass { title } only (no description)
 *   - Verify AppLayout invokes useRouteTitleFallback above its !isAuthReady return
 *
 * ARCHITECTURE ROLE:
 *   Static quality test running under node:test / tsx with zero network or
 *   browser dependencies.
 *
 * KEY ELEMENTS:
 *   - extractMountedRouteComponents
 *   - resolveImportMap
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - src/App.tsx, src/layouts/AppLayout.tsx, mounted page files
 *
 * DATA FLOW:
 *   Input: src/App.tsx and referenced page source files
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added PreserveRouteRedirect to NON_PAGE_COMPONENTS (pure
 *     redirect wrapper for public route aliases, analogous to Navigate/IndexRedirect).
 *   - 2026-12-25: Updated minimum unique /app/* page component count from 42 to 41
 *     after /app/areas (AreaIndexPage) was consolidated into a redirect alias to /app/suburbs.
 *   - 2026-12-21: Created alongside authenticated useRouteMeta rollout.
 *
 * AI AGENT NOTES:
 *   - When adding a new route to src/App.tsx, call useRouteMeta({ title }) in
 *     authenticated pages or useRouteMeta({ title, description }) in public pages.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = process.cwd();
const APP_TSX_PATH = path.resolve(REPO_ROOT, 'src/App.tsx');
const APP_LAYOUT_PATH = path.resolve(REPO_ROOT, 'src/layouts/AppLayout.tsx');

const NON_PAGE_COMPONENTS = new Set([
  'Route',
  'PublicLayout',
  'SourcesHealthLayout',
  'AppLayout',
  'AppRouteShell',
  'TenantAuthGuard',
  'RequireAuth',
  'RequireRole',
  'Navigate',
  'PreserveRouteRedirect',
  'Outlet',
  'IndexRedirect',
  'AppIndexRedirect',
  'Suspense',
]);

function resolveAliasPath(specifier: string): string {
  const rel = specifier.startsWith('@/')
    ? path.join('src', specifier.slice(2))
    : path.join('src', specifier.replace(/^\.\//, ''));
  for (const ext of ['.tsx', '.ts', '/index.tsx', '/index.ts']) {
    const candidate = path.resolve(REPO_ROOT, rel + ext);
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`Could not resolve module specifier "${specifier}" from src/App.tsx`);
}

function parseImportMap(appSource: string): Map<string, string> {
  const map = new Map<string, string>();

  // Eager named imports: import { LandingPage } from '@/pages/Landing';
  const eagerRe = /import\s+\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]/g;
  for (const m of appSource.matchAll(eagerRe)) {
    const names = m[1].split(',').map((s) => s.trim().split(/\s+as\s+/).pop()!).filter(Boolean);
    for (const name of names) {
      map.set(name, m[2]);
    }
  }

  // Lazy imports: const MapPage = lazy(() => import('@/pages/app/MapPage')...)
  const lazyRe = /const\s+(\w+)\s*=\s*lazy\(\s*\(\)\s*=>\s*[\s\S]*?import\(['"]([^'"]+)['"]\)/g;
  for (const m of appSource.matchAll(lazyRe)) {
    map.set(m[1], m[2]);
  }

  return map;
}

function extractMountedPageComponents(appSource: string): {
  publicPages: Set<string>;
  appPages: Set<string>;
} {
  const appRouteStart = appSource.indexOf('<Route path="/app" element={<AppRouteShell />}>');
  assert.ok(appRouteStart !== -1, 'Could not locate /app route block in src/App.tsx');

  const appRouteEnd = appSource.indexOf('Direct root aliases for admin routes', appRouteStart);
  assert.ok(appRouteEnd !== -1, 'Could not locate end of /app route block in src/App.tsx');

  const publicSection = appSource.slice(0, appRouteStart);
  const appSection = appSource.slice(appRouteStart, appRouteEnd);

  const extractFromSection = (section: string): Set<string> => {
    const found = new Set<string>();
    const routeElementRe = /<Route\b[^>]*element=\{([\s\S]*?)\}\s*\/>/g;
    for (const m of section.matchAll(routeElementRe)) {
      const jsx = m[1];
      const tagRe = /<([A-Z][A-Za-z0-9]*)\b/g;
      for (const tag of jsx.matchAll(tagRe)) {
        const name = tag[1];
        if (!NON_PAGE_COMPONENTS.has(name)) {
          found.add(name);
        }
      }
    }
    return found;
  };

  const appPages = extractFromSection(appSection);

  // Manifest-driven /app/* routes map paths to components in APP_ROUTE_COMPONENTS
  const manifestMapMatch = appSource.match(
    /const\s+APP_ROUTE_COMPONENTS\b[^=]*=\s*\{([\s\S]*?)\};/,
  );
  if (manifestMapMatch) {
    const entryRe = /:\s*([A-Z][A-Za-z0-9]*)\b/g;
    for (const m of manifestMapMatch[1].matchAll(entryRe)) {
      if (!NON_PAGE_COMPONENTS.has(m[1])) {
        appPages.add(m[1]);
      }
    }
  }

  const publicPages = extractFromSection(publicSection);

  // Declaratively mounted public interactive tools live in PUBLIC_TOOL_COMPONENTS
  const publicToolMapMatch = appSource.match(
    /const\s+PUBLIC_TOOL_COMPONENTS\b[^=]*=\s*\{([\s\S]*?)\};/,
  );
  if (publicToolMapMatch) {
    const entryRe = /:\s*([A-Z][A-Za-z0-9]*)\b/g;
    for (const m of publicToolMapMatch[1].matchAll(entryRe)) {
      if (!NON_PAGE_COMPONENTS.has(m[1])) {
        publicPages.add(m[1]);
      }
    }
  }

  return {
    publicPages,
    appPages,
  };
}

test('every mounted page component in src/App.tsx invokes useRouteMeta', () => {
  const appSource = fs.readFileSync(APP_TSX_PATH, 'utf8');
  const importMap = parseImportMap(appSource);
  const { publicPages, appPages } = extractMountedPageComponents(appSource);

  assert.ok(publicPages.size >= 14, `Expected at least 14 public pages (incl. NotFoundPage), found ${publicPages.size}`);
  assert.ok(appPages.size >= 41, `Expected at least 41 unique /app/* page components, found ${appPages.size}`);

  const missing: string[] = [];
  for (const comp of new Set([...publicPages, ...appPages])) {
    const specifier = importMap.get(comp);
    assert.ok(specifier, `Component ${comp} is mounted in src/App.tsx but has no matching import`);
    const filePath = resolveAliasPath(specifier);
    const source = fs.readFileSync(filePath, 'utf8');
    if (!/\buseRouteMeta\s*\(/.test(source)) {
      missing.push(`${comp} (${path.relative(REPO_ROOT, filePath)})`);
    }
  }

  assert.deepStrictEqual(
    missing,
    [],
    `Mounted page components missing useRouteMeta(): ${missing.join(', ')}`,
  );
});

test('mounted /app/* pages pass { title } only without meta description', () => {
  const appSource = fs.readFileSync(APP_TSX_PATH, 'utf8');
  const importMap = parseImportMap(appSource);
  const { appPages } = extractMountedPageComponents(appSource);

  const offenders: string[] = [];
  for (const comp of appPages) {
    const specifier = importMap.get(comp);
    assert.ok(specifier, `Missing import for ${comp}`);
    const filePath = resolveAliasPath(specifier);
    const source = fs.readFileSync(filePath, 'utf8');
    const calls = source.match(/useRouteMeta\s*\(\s*\{[\s\S]*?\}\s*\)/g) || [];
    for (const call of calls) {
      if (/\bdescription\s*:/.test(call)) {
        offenders.push(`${comp} (${path.relative(REPO_ROOT, filePath)})`);
      }
    }
  }

  assert.deepStrictEqual(
    offenders,
    [],
    `Authenticated /app/* pages must not pass description to useRouteMeta: ${offenders.join(', ')}`,
  );
});

test('AppLayout invokes useRouteTitleFallback above the !isAuthReady early return', () => {
  const source = fs.readFileSync(APP_LAYOUT_PATH, 'utf8');
  const fallbackIdx = source.indexOf('useRouteTitleFallback(');
  const authReadyReturnIdx = source.indexOf('if (!isAuthReady)');

  assert.ok(fallbackIdx !== -1, 'AppLayout must invoke useRouteTitleFallback');
  assert.ok(authReadyReturnIdx !== -1, 'Expected if (!isAuthReady) guard in AppLayout');
  assert.ok(
    fallbackIdx < authReadyReturnIdx,
    'useRouteTitleFallback must be called before if (!isAuthReady) to prevent React #310',
  );
});
