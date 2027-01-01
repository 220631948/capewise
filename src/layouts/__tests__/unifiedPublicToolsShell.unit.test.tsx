/**
 * ============================================================
 * FILE: src/layouts/__tests__/unifiedPublicToolsShell.unit.test.tsx
 * PURPOSE:
 *   Verifies the unified AppLayout shell migration for public interactive
 *   tools, PublicLayout grouped explorer navigation, LeftDiscoveryRail
 *   auth-aware quick jumps, and AnalyticsPage SPA navigation.
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(process.cwd());

const FIVE_PUBLIC_EXPLORERS = [
  '/app/heritage',
  '/app/suburbs',
  '/app/services/billing',
  '/app/services/arrears',
  '/app/services/valuations',
] as const;

const PUBLIC_TOOL_PATHS = [
  '/rates',
  '/second-dwelling',
  '/micro-developer',
  '/str-screener',
  '/hospitality-screener',
  '/liquor-screener',
  '/water-resilience',
  '/semigration-screener',
  '/cad-preview',
  '/sell-ready',
  '/developers',
  '/wayleave-screener',
  '/inclusionary-housing',
  '/verify',
] as const;

describe('Unified interactive tools shell and public navigation contracts', () => {
  it('mounts all fourteen public interactive tools under AppRouteShell without forcing auth hydration', () => {
    const appSource = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    const publicNavCatalogSource = fs.readFileSync(
      path.join(REPO_ROOT, 'src/config/publicNavCatalog.ts'),
      'utf8',
    );
    const appRouteShellSource = fs.readFileSync(path.join(REPO_ROOT, 'src/layouts/AppRouteShell.tsx'), 'utf8');
    const appLayoutSource = fs.readFileSync(path.join(REPO_ROOT, 'src/layouts/AppLayout.tsx'), 'utf8');

    const publicToolsShellBlock = appSource.match(
      /<Route element=\{<AppRouteShell \/>\}>([\s\S]*?)<\/Route>/,
    );
    assert.ok(publicToolsShellBlock, 'src/App.tsx must mount top-level public tools inside <Route element={<AppRouteShell />}>');
    assert.ok(
      publicToolsShellBlock[1].includes('PUBLIC_TOOL_ROUTE_TABLE.map'),
      'src/App.tsx must declaratively mount PUBLIC_TOOL_ROUTE_TABLE inside <Route element={<AppRouteShell />}>',
    );

    const publicComponentsBlock = appSource.match(
      /const PUBLIC_TOOL_COMPONENTS:[\s\S]*?=\s*\{([\s\S]*?)\};/,
    );
    assert.ok(publicComponentsBlock, 'src/App.tsx must define PUBLIC_TOOL_COMPONENTS');

    for (const routePath of [...PUBLIC_TOOL_PATHS, '/verify/:sealId']) {
      const routeKey = routePath.replace(/^\//, '');
      assert.ok(
        publicNavCatalogSource.includes(`'${routePath}'`),
        `Expected ${routePath} to be declared in PUBLIC_TOOL_CATALOG`,
      );
      assert.ok(
        publicComponentsBlock[1].includes(`'${routeKey}':`) ||
          publicComponentsBlock[1].includes(`${routeKey}:`),
        `Expected ${routeKey} to be mapped in PUBLIC_TOOL_COMPONENTS`,
      );
    }

    assert.ok(
      appRouteShellSource.includes('isAuthRequiredPath(location.pathname)'),
      'AppRouteShell must gate eager Firebase Auth initialization on isAuthRequiredPath(location.pathname)',
    );
    assert.ok(
      appLayoutSource.includes('isAuthRequiredPath(location.pathname)'),
      'AppLayout must not block public tool rendering with the auth splash screen',
    );
  });

  it('exposes all 5 public /app/* explorers and 4 public tools in PublicLayout without Radix imports', () => {
    const publicLayoutSource = fs.readFileSync(path.join(REPO_ROOT, 'src/layouts/PublicLayout.tsx'), 'utf8');
    const publicNavCatalogSource = fs.readFileSync(path.join(REPO_ROOT, 'src/config/publicNavCatalog.ts'), 'utf8');

    assert.ok(
      !publicLayoutSource.includes('@radix-ui/'),
      'PublicLayout must remain free of @radix-ui imports to preserve landing chunk budget',
    );
    assert.ok(
      publicLayoutSource.includes('PUBLIC_EXPLORER_ROUTES') && publicLayoutSource.includes('PUBLIC_TOOL_ROUTES'),
      'PublicLayout must consume shared PUBLIC_EXPLORER_ROUTES and PUBLIC_TOOL_ROUTES from publicNavCatalog',
    );

    for (const explorerPath of FIVE_PUBLIC_EXPLORERS) {
      assert.ok(
        publicLayoutSource.includes(`'${explorerPath}'`) || publicNavCatalogSource.includes(`'${explorerPath}'`),
        `PublicLayout (or publicNavCatalog) must expose public explorer ${explorerPath}`,
      );
    }

    for (const toolPath of PUBLIC_TOOL_PATHS) {
      assert.ok(
        publicLayoutSource.includes(`'${toolPath}'`) || publicNavCatalogSource.includes(`'${toolPath}'`),
        `PublicLayout (or publicNavCatalog) must expose public tool ${toolPath}`,
      );
    }

    assert.ok(
      publicLayoutSource.includes('<span>Explorers</span>') &&
        publicLayoutSource.includes('<span>Tools</span>') &&
        publicLayoutSource.includes('aria-expanded={openMenu === \'explorers\'}') &&
        publicLayoutSource.includes('aria-expanded={openMenu === \'tools\'}'),
      'PublicLayout desktop header must provide grouped Explorers and Tools dropdown menus',
    );
  });

  it('derives LeftDiscoveryRail quick jumps from the unified route manifest with auth-aware lock indicators', () => {
    const railSource = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/map/rail/LeftDiscoveryRail.tsx'),
      'utf8',
    );

    assert.ok(
      railSource.includes('getMapRailQuickJumps'),
      'LeftDiscoveryRail must derive quick jumps from getMapRailQuickJumps in routeManifest',
    );
    assert.ok(
      railSource.includes('useOptionalAuth()') || railSource.includes('useAuth()'),
      'LeftDiscoveryRail must read auth state via useOptionalAuth() or useAuth()',
    );
    assert.ok(
      railSource.includes("const isLocked = !isAuthenticated && entry.guard !== 'public'") &&
        railSource.includes("navigate('/sign-in'"),
      'LeftDiscoveryRail must route locked guest shortcuts to /sign-in with return state',
    );
    assert.ok(
      railSource.includes('<Lock '),
      'LeftDiscoveryRail must render a lock badge on auth-gated shortcuts for guests',
    );
  });

  it('replaces duplicate raw anchors in AnalyticsPage with a single SPA Link to /app/suburbs', () => {
    const analyticsSource = fs.readFileSync(
      path.join(REPO_ROOT, 'src/pages/app/AnalyticsPage.tsx'),
      'utf8',
    );

    assert.ok(
      !analyticsSource.includes('href="/app/suburbs"'),
      'AnalyticsPage must not use raw <a href="/app/suburbs">',
    );
    assert.ok(
      !analyticsSource.includes('href="/app/areas"') && !analyticsSource.includes('to="/app/areas"'),
      'AnalyticsPage must not link to legacy /app/areas alias',
    );
    assert.ok(
      analyticsSource.includes('to="/app/suburbs"'),
      'AnalyticsPage must use SPA <Link to="/app/suburbs">',
    );
  });

  it('removes dark-pinned public-editorial wrappers from migrated public tool pages', () => {
    const migratedPages = [
      'src/pages/RatesCalculatorPage.tsx',
      'src/pages/SecondDwellingScreenerPage.tsx',
      'src/pages/StrScreenerPage.tsx',
      'src/pages/VerifyReportPage.tsx',
      'src/pages/CadPreviewPage.tsx',
      'src/pages/SellReadyPage.tsx',
      'src/pages/DevelopersPage.tsx',
    ];

    for (const relPath of migratedPages) {
      const source = fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
      assert.ok(
        !source.includes('className="public-editorial'),
        `${relPath} must not pin .public-editorial dark mode under AppLayout`,
      );
      assert.ok(
        !source.includes('bg-surface-950'),
        `${relPath} must use semantic bg-canvas instead of hardcoded bg-surface-950`,
      );
    }
  });
});
