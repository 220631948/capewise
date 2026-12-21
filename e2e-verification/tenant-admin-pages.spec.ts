/**
 * ============================================================
 * FILE: e2e-verification/tenant-admin-pages.spec.ts
 * PURPOSE:
 *   Verify the 8 tenant_admin-authenticated app pages load
 *   against the LOCAL Firebase emulator at http://localhost:3000.
 *   Signs in once as tenant_admin via the real /sign-in form,
 *   then visits each page and records page errors, console errors,
 *   and 4xx/5xx network failures. Screenshots on failure.
 *
 * RESPONSIBILITIES:
 *   - Sign in as tenant_admin (admin@companya.com) via live form
 *   - Visit each target page, wait for URL + 1500ms settle
 *   - Collect console/page errors + network failures per page
 *   - Detect role-redirect vs successful load
 *   - Screenshot on failure
 *
 * ARCHITECTURE ROLE: Subagent C tenant_admin page verification harness.
 *
 * KEY ELEMENTS:
 *   - TENANT_ADMIN_PAGES: the 8 pages to test
 *   - setupCollectors: console/page/network capture
 *   - test.each over pages
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *   - e2e-verification/helpers/auth (injectTenantAdmin)
 *
 * DATA FLOW:
 *   Input: PLAYWRIGHT_BASE_URL=http://localhost:3000 +
 *     DEV_TEST_TENANT_ADMIN_* env vars
 *   Output: per-page PASS/FAIL + evidence + failure screenshots
 *
 * CHANGE NOTES:
 *   - Created 2026-11-02 for Subagent C tenant_admin page QA
 * ============================================================
 */
import { test, expect, type Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { injectTenantAdmin } from './helpers/auth';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000';
const REPORT_DIR = path.join(process.cwd(), 'qa_artifacts', 'tenant-admin-pages');
if (!fs.existsSync(REPORT_DIR)) fs.mkdirSync(REPORT_DIR, { recursive: true });

const TENANT_ADMIN_PAGES = [
  { path: '/app/tenant-dashboard', label: 'TenantDashboard' },
  { path: '/app/team/invite', label: 'TenantAddUserPage' },
  { path: '/app/roles/new', label: 'TenantRoleEditPage' },
  { path: '/app/team', label: 'TenantUsersPage' },
  { path: '/app/permissions', label: 'TenantPermissionsPage' },
  { path: '/app/settings', label: 'TenantSettingsPage' },
  { path: '/app/team/JknQAR4KwQat2hHELdVoMrUs6rk2/edit', label: 'TenantUserRolePage' },
  { path: '/app/workspaces', label: 'WorkspacesPage' },
];

type Collector = {
  consoleErrors: string[];
  pageErrors: string[];
  networkFails: string[];
  consoleWarns: string[];
};

function setupCollectors(page: Page): Collector {
  const c: Collector = { consoleErrors: [], pageErrors: [], networkFails: [], consoleWarns: [] };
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
    text.includes('API_KEY_HTTP_REFERRER_BLOCKED');

  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    if (type === 'error' && !isBenign(text)) c.consoleErrors.push(text);
    if (type === 'warning' && !isBenign(text)) c.consoleWarns.push(text);
    if (text.includes('Unhandled Promise Rejection') || text.includes('Uncaught (in promise)')) {
      c.consoleErrors.push(`[unhandled-rejection] ${text}`);
    }
  });
  page.on('pageerror', (err) => {
    const msg = err.message + (err.stack ? `\n${err.stack.slice(0, 800)}` : '');
    if (msg.includes('Firestore') && msg.includes('offline')) return;
    if (isBenign(msg)) return;
    c.pageErrors.push(msg);
  });
  page.on('response', (res) => {
    const url = res.url();
    const status = res.status();
    if (status >= 400) {
      if (url.includes('favicon') || url.includes('.map') || url.includes('hot-update')) return;
      const isTile =
        /tile|openstreetmap|mapbox|cartodb|arcgis|citymaps|places\.google|streetview|algolia/.test(
          url
        );
      if (isTile) return;
      c.networkFails.push(`${status} ${url}`);
    }
  });
  return c;
}

async function screenshotOnFailure(page: Page, label: string): Promise<string | null> {
  const safe = label.replace(/[^a-z0-9]/gi, '-').toLowerCase();
  const file = path.join(REPORT_DIR, `fail-${safe}.png`);
  try {
    await page.screenshot({ path: file, timeout: 15_000, animations: 'disabled' });
    return file;
  } catch (e) {
    console.log(
      `  screenshot skipped for ${label}: ${String((e as Error).message)
        .split('\n')[0]
        .slice(0, 80)}`
    );
    return null;
  }
}

test.describe('Tenant Admin authenticated pages', () => {
  test.describe.configure({ mode: 'serial' });

  let page: Page;
  let collector: Collector;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    collector = setupCollectors(page);
    await injectTenantAdmin(page);
    await expect(page).toHaveURL(/\/app/, { timeout: 30000 });
  });

  test.beforeEach(() => {
    collector.pageErrors = [];
    collector.consoleErrors = [];
    collector.networkFails = [];
    collector.consoleWarns = [];
  });

  test.afterAll(async () => {
    if (page) await page.close();
  });

  for (const p of TENANT_ADMIN_PAGES) {
    test(`${p.label} (${p.path}) loads as tenant_admin`, async () => {
      await page.goto(`${BASE}${p.path}`, { waitUntil: 'domcontentloaded' });
      await page.waitForURL(`${BASE}${p.path}`, { timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(1500);

      const finalUrl = page.url();
      const redirected = !finalUrl.startsWith(`${BASE}${p.path}`);

      console.log(
        `[tenant-admin/${p.label}] url=${finalUrl} redirected=${redirected} ` +
          `pageErrors=${collector.pageErrors.length} consoleErrors=${collector.consoleErrors.length} ` +
          `networkFails=${collector.networkFails.length}`
      );
      if (collector.consoleErrors.length)
        console.log(`  consoleErrors:`, collector.consoleErrors.slice(0, 5));
      if (collector.networkFails.length)
        console.log(`  networkFails:`, collector.networkFails.slice(0, 5));
      if (collector.pageErrors.length)
        console.log(`  pageErrors:`, collector.pageErrors.slice(0, 5));

      // Header renders: look for a nav/app shell element.
      const headerPresent = await page
        .locator('header, [role="banner"], nav, .sidebar, .layout-shell')
        .first()
        .isVisible()
        .catch(() => false);

      const crash = collector.pageErrors.length > 0;
      const hardFail = collector.networkFails.length > 0;
      const failed = crash || hardFail || redirected;

      if (failed) {
        const shot = await screenshotOnFailure(page, p.label);
        console.log(`  ${redirected ? 'ROLE_REDIRECT' : 'FAIL'} -> screenshot: ${shot || 'none'}`);
      }

      expect(
        crash,
        `uncaught page errors on ${p.path}: ${JSON.stringify(collector.pageErrors.slice(0, 3))}`
      ).toBe(false);
      expect(
        hardFail,
        `4xx/5xx network failures on ${p.path}: ${JSON.stringify(collector.networkFails.slice(0, 5))}`
      ).toBe(false);
      expect(headerPresent, `no header/app shell rendered on ${p.path}`).toBe(true);
    });
  }
});
