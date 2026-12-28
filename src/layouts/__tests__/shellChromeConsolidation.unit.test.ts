/**
 * ============================================================
 * FILE: src/layouts/__tests__/shellChromeConsolidation.unit.test.ts
 * PURPOSE:
 *   Regression unit tests for authenticated header chrome consolidation,
 *   global banner priority coordination, static chrome animation removal,
 *   and public dark theme consistency.
 *
 * RESPONSIBILITIES:
 *   - Verify selectOperationalBanner priority order (offline > profileError > apiError)
 *   - Verify no continuous non-loading animations remain on static chrome
 *   - Verify ThemeToggle is omitted from dark-locked public pages and retained in AppLayout
 *   - Verify NotFoundPage uses dark public-editorial tokens with zero auth/network deps
 *   - Verify PublicLayout exposes visible mobile CapeWise wordmark and collapsible mobile nav
 *
 * ARCHITECTURE ROLE:
 *   Unit regression guard for layout chrome contracts.
 *
 * KEY ELEMENTS:
 *   - Tests importing selectOperationalBanner and reading layout/page source contracts
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *
 * DATA FLOW:
 *   Input: layout state flags and component source files
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added regression tests for PublicLayout lg navigation breakpoint and SpatialStorySection safe overflow-x-auto tablist centering.
 *   - 2026-12-21: Created for header chrome, banner priority, and public dark theme consolidation.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const readRepoFile = (relPath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

function stripBlockComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

describe('Shell chrome consolidation, banner priority, and public dark theme', () => {
  it('selects at most one operational banner in priority order: offline -> profileError -> apiError', async () => {
    // Re-evaluate the exact priority function without triggering browser-only module side effects
    const appLayoutSrc = readRepoFile('src/layouts/AppLayout.tsx');
    assert.ok(
      appLayoutSrc.includes('export function selectOperationalBanner'),
      'AppLayout must export selectOperationalBanner'
    );

    const fnMatch = appLayoutSrc.match(
      /export function selectOperationalBanner\([^)]*\)[^{]*\{([\s\S]*?)\n\}/
    );
    assert.ok(fnMatch, 'selectOperationalBanner body must be parseable');

    const selectOperationalBanner = new Function(
      'params',
      fnMatch[1]
    ) as (params: {
      isOnline: boolean;
      hasProfileError: boolean;
      hasApiError: boolean;
    }) => 'offline' | 'profileError' | 'apiError' | null;

    assert.strictEqual(
      selectOperationalBanner({ isOnline: false, hasProfileError: true, hasApiError: true }),
      'offline',
      'Offline banner must take precedence over profileError and apiError'
    );
    assert.strictEqual(
      selectOperationalBanner({ isOnline: true, hasProfileError: true, hasApiError: true }),
      'profileError',
      'Profile recovery banner must take precedence over apiError when online'
    );
    assert.strictEqual(
      selectOperationalBanner({ isOnline: true, hasProfileError: false, hasApiError: true }),
      'apiError',
      'API error banner must render when online with no profileError'
    );
    assert.strictEqual(
      selectOperationalBanner({ isOnline: true, hasProfileError: false, hasApiError: false }),
      null,
      'No operational banner should render when healthy'
    );
  });

  it('keeps ImpersonationBanner mounted above operational banners with required E2E IDs', () => {
    const appLayoutCode = stripBlockComments(readRepoFile('src/layouts/AppLayout.tsx'));
    const impIdx = appLayoutCode.indexOf('<ImpersonationBanner />');
    const offlineIdx = appLayoutCode.indexOf("activeOperationalBanner === 'offline'");
    const profileIdx = appLayoutCode.indexOf("activeOperationalBanner === 'profileError'");
    const apiIdx = appLayoutCode.indexOf("activeOperationalBanner === 'apiError'");

    assert.ok(impIdx !== -1, 'AppLayout must mount ImpersonationBanner');
    assert.ok(
      impIdx < offlineIdx && offlineIdx < profileIdx && profileIdx < apiIdx,
      'Banner render order must be ImpersonationBanner -> offline -> profileError -> apiError'
    );

    const impSrc = readRepoFile('src/components/admin/ImpersonationBanner.tsx');
    assert.ok(impSrc.includes('id="impersonation-notification-bar"'));
    assert.ok(impSrc.includes('id="end-impersonation-btn"'));
    assert.ok(impSrc.includes('animate-spin'), 'Loader2 loading spinner must remain intact');
  });

  it('removes continuous non-loading animations from static chrome while keeping real loading spinners', () => {
    const targets = [
      'src/layouts/AppLayout.tsx',
      'src/components/layout/CollapsibleSidebar.tsx',
      'src/components/admin/ImpersonationBanner.tsx',
      'src/pages/SourcesPage.tsx',
    ];
    const forbidden = ['animate-pulse', 'animate-bounce', 'animate-ping', 'animate-spin-slow'];

    for (const file of targets) {
      const code = stripBlockComments(readRepoFile(file));
      for (const cls of forbidden) {
        assert.ok(
          !code.includes(cls),
          `${file} must not contain continuous non-loading animation class "${cls}"`
        );
      }
    }

    const appLayoutCode = stripBlockComments(readRepoFile('src/layouts/AppLayout.tsx'));
    assert.ok(
      appLayoutCode.includes('animate-spin'),
      'AppLayout must preserve animate-spin on real Suspense/auth loading spinners'
    );
  });

  it('merges connectivity buttons into a single status pill with EPSG:4326 and checkAllServices()', () => {
    const appLayoutCode = stripBlockComments(readRepoFile('src/layouts/AppLayout.tsx'));
    const checkMatches = appLayoutCode.match(/checkAllServices\(\)/g) ?? [];
    assert.strictEqual(
      checkMatches.length,
      1,
      'AppLayout should invoke checkAllServices() from one consolidated handler'
    );
    const onClickHandlerMatches = appLayoutCode.match(/onClick=\{handleConnectivityCheck\}/g) ?? [];
    assert.strictEqual(
      onClickHandlerMatches.length,
      1,
      'AppLayout should render exactly one connectivity pill button'
    );
    assert.ok(appLayoutCode.includes('EPSG:4326'), 'Unified connectivity pill must display EPSG:4326');
  });

  it('aligns CollapsibleSidebar and AppLayout on MapPin + CapeWise GIS', () => {
    const sidebarCode = stripBlockComments(readRepoFile('src/components/layout/CollapsibleSidebar.tsx'));
    const appLayoutCode = stripBlockComments(readRepoFile('src/layouts/AppLayout.tsx'));

    assert.ok(sidebarCode.includes('<MapPin'), 'CollapsibleSidebar must use MapPin brand icon');
    assert.ok(sidebarCode.includes('CapeWise GIS'), 'CollapsibleSidebar must display CapeWise GIS');
    assert.ok(appLayoutCode.includes('<MapPin'), 'AppLayout must use MapPin brand icon');
    assert.ok(appLayoutCode.includes('CapeWise GIS'), 'AppLayout must display CapeWise GIS');
    assert.ok(
      appLayoutCode.includes('showDesktopSidebar ? "flex md:hidden" : "flex"'),
      'AppLayout header brand link must hide on desktop when CollapsibleSidebar is mounted'
    );
  });

  it('removes ThemeToggle from dark-locked public pages while preserving it in AppLayout', () => {
    for (const page of [
      'src/pages/SignInPage.tsx',
      'src/pages/VerifyReportPage.tsx',
      'src/pages/SourcesPage.tsx',
    ]) {
      const code = stripBlockComments(readRepoFile(page));
      assert.ok(!code.includes('ThemeToggle'), `${page} must not render or import ThemeToggle`);
    }

    const appLayoutCode = stripBlockComments(readRepoFile('src/layouts/AppLayout.tsx'));
    assert.ok(appLayoutCode.includes('<ThemeToggle />'), 'AppLayout must retain ThemeToggle');
  });

  it('styles NotFoundPage with dark public-editorial tokens and zero auth/network dependencies', () => {
    const notFoundCode = stripBlockComments(readRepoFile('src/pages/NotFoundPage.tsx'));
    assert.ok(notFoundCode.includes('bg-surface-950'), 'NotFoundPage must use bg-surface-950');
    assert.ok(notFoundCode.includes('text-surface-50'), 'NotFoundPage must use text-surface-50');
    assert.ok(notFoundCode.includes('text-surface-300'), 'NotFoundPage must use text-surface-300');
    assert.ok(!notFoundCode.includes('bg-surface-50'), 'NotFoundPage must not use light bg-surface-50');
    assert.ok(!notFoundCode.includes('useAuth'), 'NotFoundPage must remain free of auth dependencies');
    assert.ok(!notFoundCode.includes('fetch('), 'NotFoundPage must remain free of network dependencies');
  });

  it('keeps PublicLayout mobile wordmark visible and mobile navigation collapsible in one row', () => {
    const publicLayoutCode = stripBlockComments(readRepoFile('src/layouts/PublicLayout.tsx'));
    assert.ok(
      !publicLayoutCode.includes('sr-only sm:not-sr-only'),
      'PublicLayout must not hide the mobile CapeWise wordmark with sr-only'
    );
    assert.ok(
      publicLayoutCode.includes('aria-controls="public-mobile-nav"'),
      'PublicLayout must provide a collapsible mobile navigation toggle'
    );
    assert.ok(
      publicLayoutCode.includes('id="public-mobile-nav"'),
      'PublicLayout mobile navigation must match aria-controls ID'
    );
  });

  it('uses lg breakpoint for PublicLayout desktop nav and collapsible mobile toggles', () => {
    const publicLayoutCode = stripBlockComments(readRepoFile('src/layouts/PublicLayout.tsx'));
    assert.ok(
      publicLayoutCode.includes('aria-label="Primary" className="hidden lg:flex'),
      'PublicLayout primary desktop nav must activate at lg: to prevent tablet horizontal overflow'
    );
    assert.ok(
      !publicLayoutCode.includes('aria-label="Primary" className="hidden md:flex'),
      'PublicLayout primary desktop nav must not activate at md:'
    );
    const lgHiddenMatches = publicLayoutCode.match(/\blg:hidden\b/g) ?? [];
    assert.ok(
      lgHiddenMatches.length >= 2,
      'PublicLayout must use lg:hidden on both the mobile menu button and #public-mobile-nav'
    );
    assert.ok(
      !publicLayoutCode.includes('className="md:hidden'),
      'PublicLayout must not hide mobile navigation controls at md:'
    );
  });

  it('keeps SpatialStorySection tablist safely centered without sm:justify-center on overflow-x-auto', () => {
    const storyCode = stripBlockComments(readRepoFile('src/components/landing/SpatialStorySection.tsx'));
    const tablistMatch = storyCode.match(/role="tablist"[\s\S]*?className="([^"]+)"/);
    assert.ok(tablistMatch, 'SpatialStorySection must render a role="tablist" container');
    const tablistClasses = tablistMatch[1];
    assert.ok(
      tablistClasses.includes('overflow-x-auto'),
      'SpatialStorySection tablist must allow horizontal scrolling'
    );
    assert.ok(
      tablistClasses.includes('justify-start'),
      'SpatialStorySection tablist must align to justify-start when overflowing'
    );
    assert.ok(
      !tablistClasses.includes('sm:justify-center') && !tablistClasses.includes('justify-center'),
      'SpatialStorySection tablist must not combine overflow-x-auto with justify-center/sm:justify-center'
    );
    assert.ok(
      storyCode.includes('first:ml-auto last:mr-auto'),
      'SpatialStorySection tab buttons must use first:ml-auto last:mr-auto for safe centering'
    );
    assert.ok(
      storyCode.includes('scrollIntoView'),
      'SpatialStorySection keyboard navigation must scroll the newly focused tab into view'
    );
  });
});
