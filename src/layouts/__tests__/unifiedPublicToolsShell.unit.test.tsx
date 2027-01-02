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
import {
  PUBLIC_ACQUISITION_ROUTES,
  PUBLIC_EXPLORER_ROUTES,
  PUBLIC_TOOL_ROUTES,
} from '@/config/publicNavCatalog';

const REPO_ROOT = path.resolve(process.cwd());

const CATALOG_PUBLIC_EXPLORERS = PUBLIC_EXPLORER_ROUTES.map((entry) => entry.fullPath);
const CATALOG_PUBLIC_TOOLS = PUBLIC_TOOL_ROUTES.map((entry) => entry.fullPath);
const CATALOG_PUBLIC_ACQUISITION = PUBLIC_ACQUISITION_ROUTES.map((entry) => entry.fullPath);

describe('Unified interactive tools shell and public navigation contracts', () => {
  it('mounts all catalog-backed public interactive tools under AppRouteShell without forcing auth hydration', () => {
    const appSource = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    const appRouteShellSource = fs.readFileSync(path.join(REPO_ROOT, 'src/layouts/AppRouteShell.tsx'), 'utf8');
    const appLayoutSource = fs.readFileSync(path.join(REPO_ROOT, 'src/layouts/AppLayout.tsx'), 'utf8');

    const publicToolsShellBlock = appSource.match(
      /<Route element=\{<AppRouteShell \/>\}>([\s\S]*?)<\/Route>/,
    );
    assert.ok(publicToolsShellBlock, 'src/App.tsx must mount top-level public tools inside <Route element={<AppRouteShell />}>');
    const blockBody = publicToolsShellBlock[1];

    assert.ok(CATALOG_PUBLIC_TOOLS.includes('/micro-developer'), 'PUBLIC_TOOL_ROUTES must include /micro-developer');
    assert.ok(CATALOG_PUBLIC_TOOLS.includes('/water-resilience'), 'PUBLIC_TOOL_ROUTES must include /water-resilience');

    for (const routePath of [...CATALOG_PUBLIC_TOOLS, '/verify/:sealId']) {
      assert.ok(
        blockBody.includes(`path="${routePath}"`),
        `Expected ${routePath} to be mounted inside <Route element={<AppRouteShell />}>`,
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

  it('exposes all catalog public explorers and acquisition routes in PublicLayout without Radix imports or hardcoded duplicates', () => {
    const publicLayoutSource = fs.readFileSync(path.join(REPO_ROOT, 'src/layouts/PublicLayout.tsx'), 'utf8');
    const publicNavCatalogSource = fs.readFileSync(path.join(REPO_ROOT, 'src/config/publicNavCatalog.ts'), 'utf8');

    assert.ok(
      !publicLayoutSource.includes('@radix-ui/'),
      'PublicLayout must remain free of @radix-ui imports to preserve landing chunk budget',
    );
    assert.ok(
      publicLayoutSource.includes('getReadyPublicExplorerRoutes') &&
        publicLayoutSource.includes('PUBLIC_TOOLS_MENU_ROUTES') &&
        publicLayoutSource.includes('PUBLIC_HEADER_PRIMARY_ACQUISITION_ROUTES'),
      'PublicLayout must consume shared explorer and acquisition catalogs from publicNavCatalog',
    );

    for (const duplicateTarget of ['/cad-preview', '/sell-ready', '/developers']) {
      assert.ok(
        !publicLayoutSource.includes(`to="${duplicateTarget}"`) &&
          !publicLayoutSource.includes(`to='${duplicateTarget}'`),
        `PublicLayout must not hardcode duplicate Link to="${duplicateTarget}"`,
      );
    }

    for (const explorerPath of CATALOG_PUBLIC_EXPLORERS) {
      assert.ok(
        publicLayoutSource.includes(`'${explorerPath}'`) || publicNavCatalogSource.includes(`'${explorerPath}'`),
        `PublicLayout (or publicNavCatalog) must expose public explorer ${explorerPath}`,
      );
    }

    for (const toolPath of CATALOG_PUBLIC_ACQUISITION) {
      assert.ok(
        publicLayoutSource.includes(`'${toolPath}'`) || publicNavCatalogSource.includes(`'${toolPath}'`),
        `PublicLayout (or publicNavCatalog) must expose public acquisition route ${toolPath}`,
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

  it('removes dark-pinned public-editorial wrappers from all four migrated public tool pages', () => {
    const migratedPages = [
      'src/pages/RatesCalculatorPage.tsx',
      'src/pages/SecondDwellingScreenerPage.tsx',
      'src/pages/StrScreenerPage.tsx',
      'src/pages/VerifyReportPage.tsx',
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
