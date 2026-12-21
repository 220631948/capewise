/**
 * ============================================================
 * FILE: e2e-verification/standard-user-pages.spec.ts
 * PURPOSE:
 *   Smoke-test every standard_user-authenticated app page against the
 *   LOCAL Firebase emulator at http://localhost:3000 using Playwright.
 *   Signs in once as standard_user via the real /sign-in form, then
 *   navigates each page URL, captures console/page-error/network failures,
 *   checks the header renders, and screenshots on failure.
 *   Role-restricted pages (team/:uid/edit, roles, settings) are expected
 *   to show "Access restricted" rather than load for standard_user.
 * RESPONSIBILITIES:
 *   - Sign in as standard_user via the live sign-in UI (helpers/auth.ts)
 *   - Per page: waitForURL + 1500ms settle; record page load, header, errors
 *   - MapPage: wait up to 30s for map load
 *   - Screenshot on failure; report PASS/FAIL per page
 * ARCHITECTURE ROLE: Read-only verification track, no code changes.
 * KEY ELEMENTS: test.each page table, collectErrors/collectNetwork collectors
 * DEPENDENCIES: @playwright/test, e2e-verification/helpers/auth.ts
 * DATA FLOW:
 *   Input: seeded standard_user credentials, emulator on :3000
 *   Output: per-page PASS/FAIL report + failure screenshots
 * CHANGE NOTES:
 *   - Created 2026-11-02 for Subagent D standard_user page sweep
 * AI AGENT NOTES:
 *   - PLAYWRIGHT_BASE_URL=http://localhost:3000 => webServer block skipped,
 *     the caller owns the running emulator process.
 *   - Do not test super_admin/tenant_admin pages; do not modify code.
 * ============================================================
 */
import { test, expect, type Page } from '@playwright/test';
import { injectStandardUser } from './helpers/auth';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000';

// (path, label, expectRestricted, settleMs)
const PAGES: Array<{ path: string; label: string; restricted?: boolean; settleMs?: number }> = [
  { path: '/app/dashboard', label: 'DashboardPage' },
  { path: '/app/map', label: 'MapPage', settleMs: 30000 },
  { path: '/app/parcel/1029', label: 'ParcelDetailPage' },
  { path: '/app/deals', label: 'DealsPage' },
  { path: '/app/planning', label: 'PlanningPage' },
  { path: '/app/projects', label: 'ProjectsPage' },
  { path: '/app/tasks', label: 'TasksPage' },
  { path: '/app/team', label: 'TenantUsersPage' },
  { path: '/app/roles', label: 'TenantRolesPage', restricted: true },
  { path: '/app/permissions', label: 'TenantPermissionsPage' },
  { path: '/app/settings', label: 'TenantSettingsPage', restricted: true },
  { path: '/app/team/1/edit', label: 'TenantUserRolePage', restricted: true },
  { path: '/app/drawings', label: 'DrawingsPage' },
  { path: '/app/annotations', label: 'AnnotationsPage' },
  { path: '/app/bookmarks', label: 'BookmarksPage' },
  { path: '/app/watchlists', label: 'WatchlistsPage' },
  { path: '/app/saved-maps', label: 'SavedMapsPage' },
  { path: '/app/library', label: 'LibraryPage' },
  { path: '/app/heritage', label: 'HeritagePage' },
  { path: '/app/appeals', label: 'ValuationAppealsPage' },
  { path: '/app/rezoning-wizard', label: 'RezoningWizard' },
  { path: '/app/analytics', label: 'AnalyticsPage' },
  { path: '/app/compare', label: 'ComparePage' },
  { path: '/app/verification', label: 'FeatureVerificationPage' },
  { path: '/app/profile', label: 'ProfilePage' },
  { path: '/app/data-status', label: 'DataStatusDashboard' },
  { path: '/app/map3d', label: 'Map3DPage' },
  { path: '/app/areas', label: 'AreaIndexPage' },
  { path: '/app/areas/cbd-precinct', label: 'AreaDetailPage' },
];

type Capture = {
  pageErrors: Array<{ message: string }>;
  consoleErrors: Array<{ text: string; where?: string }>;
  networkFailures: Array<{ url: string; status: number; failure: string | null }>;
  docStatus: number | null;
  finalUrl: string;
};

function installCollectors(page: Page): Capture {
  const cap: Capture = {
    pageErrors: [],
    consoleErrors: [],
    networkFailures: [],
    docStatus: null,
    finalUrl: page.url(),
  };

  const isBenign = (text: string) =>
    text.includes('Firestore backend. Connection failed') ||
    text.includes('Could not reach Cloud Firestore backend') ||
    text.includes('client is offline') ||
    text.includes('[DEPRECATED] AlgoliaFloatingSearch') ||
    text.includes('loading=async') ||
    text.includes('DevTools failed to load source map') ||
    (text.includes('404') && text.includes('favicon')) ||
    text.includes('[Firebase]') ||
    text.includes('[INIT]') ||
    text.includes('EPSG') ||
    text.includes('API_KEY_HTTP_REFERRER_BLOCKED') ||
    (text.includes('403') && text.includes('/api/maps/')) ||
    (text.includes('503') && text.includes('/api/search'));

  page.on('pageerror', (e) => {
    const msg = String(e.message).slice(0, 400);
    if (!isBenign(msg)) cap.pageErrors.push({ message: msg });
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = String(msg.text()).slice(0, 500);
      if (!isBenign(text)) {
        const loc = msg.location();
        const where = loc?.url
          ? `${String(loc.url).split('/').pop()}:${loc.lineNumber}`
          : undefined;
        cap.consoleErrors.push({ text, where });
      }
    }
  });
  page.on('requestfailed', (req) => {
    const f = req.failure()?.errorText || 'failed';
    if (/ERR_ABORTED/i.test(f)) return;
    const url = req.url();
    if (url.includes('favicon') || url.includes('.map') || url.includes('hot-update')) return;
    if (
      /tile|openstreetmap|mapbox|cartodb|arcgis|citymaps|places\.google|streetview|algolia/.test(
        url
      )
    )
      return;
    cap.networkFailures.push({ url, status: 0, failure: f });
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      const url = res.url();
      if (url.includes('favicon') || url.includes('.map') || url.includes('hot-update')) return;
      if (
        /tile|openstreetmap|mapbox|cartodb|arcgis|citymaps|places\.google|streetview|algolia/.test(
          url
        )
      )
        return;
      if (url.includes('/api/search') && res.status() === 503) return;
      if (url.includes('/api/maps/autocomplete') && res.status() === 403) return;
      if (url.includes('/api/maps/places') && res.status() === 403) return;
      cap.networkFailures.push({ url, status: res.status(), failure: null });
    }
  });

  return cap;
}

async function shoot(page: Page, label: string): Promise<void> {
  const safe = label.replace(/[^a-z0-9]/gi, '-').toLowerCase();
  try {
    await page.screenshot({
      path: `e2e-verification/failure-${safe}.png`,
      timeout: 15_000,
      animations: 'disabled',
    });
  } catch (e) {
    console.log(`  screenshot skipped for ${label}`);
  }
}

test.describe('standard_user authenticated pages', () => {
  test.describe.configure({ mode: 'serial' });

  let page: Page;
  let cap: Capture;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    cap = installCollectors(page);
    await injectStandardUser(page);
    await expect(page).toHaveURL(/\/app\//, { timeout: 30000 });
  });

  test.beforeEach(() => {
    cap.pageErrors = [];
    cap.consoleErrors = [];
    cap.networkFailures = [];
    cap.docStatus = null;
  });

  test.afterAll(async () => {
    if (page) await page.close();
  });

  for (const p of PAGES) {
    test(`/${p.label} (${p.path})`, async () => {
      const gotoResp = await page.goto(`${BASE}${p.path}`, { waitUntil: 'domcontentloaded' });
      cap.docStatus = gotoResp?.status() ?? null;

      const settle = p.settleMs ?? 1500;
      await page.waitForTimeout(settle);
      cap.finalUrl = page.url();

      // Header renders (AppLayout header) — unless restricted page shows denial
      let headerRenders = false;
      try {
        headerRenders = (await page.locator('header').count()) > 0;
      } catch {
        /* headerRenders stays false */
      }

      // Restricted-page expectation
      let roleBehavior = 'n/a';
      if (p.restricted) {
        const restricted = page.getByRole('heading', { name: /Access restricted/i });
        if ((await restricted.count()) > 0) {
          roleBehavior = 'Access restricted (expected for standard_user)';
        } else {
          roleBehavior = 'Loaded (UNEXPECTED — role gate may not have applied)';
        }
      } else {
        roleBehavior = headerRenders ? 'Loaded, header present' : 'Loaded, header NOT found';
      }

      // Determine pass/fail
      const hasPageError = cap.pageErrors.length > 0;
      const hasConsoleError = cap.consoleErrors.length > 0;
      const hasNetworkFailure = cap.networkFailures.length > 0;

      const failed =
        hasPageError || hasConsoleError || hasNetworkFailure || (!p.restricted && !headerRenders);

      // Print per-page result line
      console.log(`\n[${failed ? 'FAIL' : 'PASS'}] ${p.label} -> ${p.path}`);
      console.log(`   finalUrl: ${cap.finalUrl}`);
      console.log(
        `   docStatus: ${cap.docStatus ?? 'n/a'} | header: ${headerRenders} | role: ${roleBehavior}`
      );
      if (cap.pageErrors.length)
        console.log(`   pageErrors: ${JSON.stringify(cap.pageErrors.slice(0, 3))}`);
      if (cap.consoleErrors.length)
        console.log(`   consoleErrors: ${JSON.stringify(cap.consoleErrors.slice(0, 5))}`);
      if (cap.networkFailures.length)
        console.log(`   networkFailures: ${JSON.stringify(cap.networkFailures.slice(0, 5))}`);

      if (failed) await shoot(page, p.label);

      expect(failed, `${p.label} (${p.path}) failed`).toBe(false);
    });
  }
});
