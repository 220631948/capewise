/**
 * ============================================================
 * FILE: e2e-verification/super-admin-pages.spec.ts
 * PURPOSE:
 *   Test CapeWise authenticated super-admin pages against the
 *   configured deployment using Playwright chromium-desktop.
 *   Signs in once via injectSuperAdmin (session reuse per ADR-QA-004),
 *   then navigates each admin page and records load status,
 *   header render, and error logs.
 * ============================================================
 */
import { test, expect, type Page } from '@playwright/test';
import { injectSuperAdmin } from './helpers/auth';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000';

const PAGES = [
  { path: '/app/admin-dashboard', name: 'SuperAdminDashboard' },
  { path: '/app/admin-users', name: 'SuperAdminUsersPage' },
  { path: '/app/admin-roles', name: 'SuperAdminRolesPage' },
  { path: '/app/admin-impersonation-logs', name: 'ImpersonationLogsPage' },
  { path: '/app/admin-tenants', name: 'TenantsPage' },
];

type Collected = {
  pageErrors: string[];
  consoleErrors: string[];
  networkFails: string[];
  crashed: boolean;
};

function collectErrors(page: Page): Collected {
  const collected: Collected = {
    pageErrors: [],
    consoleErrors: [],
    networkFails: [],
    crashed: false,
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

  page.on('pageerror', (err) => {
    const msg = `${err.message}`.slice(0, 300);
    if (!isBenign(msg)) collected.pageErrors.push(msg);
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text().slice(0, 300);
      if (!isBenign(text)) collected.consoleErrors.push(text);
    }
  });

  page.on('response', (res) => {
    if (res.status() >= 400) {
      const url = res.url();
      if (
        url.includes('favicon') ||
        url.includes('.map') ||
        url.includes('hot-update') ||
        url.includes('font') ||
        url.includes('sentry.io') ||
        /tile|openstreetmap|mapbox|cartodb|arcgis/.test(url)
      ) {
        return;
      }
      collected.networkFails.push(`${res.status()} ${url}`);
    }
  });

  return collected;
}

test.describe('Super-admin authenticated pages', () => {
  test.describe.configure({ mode: 'serial' });

  let page: Page;
  let errors: Collected;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    errors = collectErrors(page);
    await injectSuperAdmin(page);
    await expect(page).toHaveURL(/\/app/, { timeout: 30000 });
  });

  test.beforeEach(() => {
    errors.pageErrors = [];
    errors.consoleErrors = [];
    errors.networkFails = [];
    errors.crashed = false;
  });

  test.afterAll(async () => {
    if (page) await page.close();
  });

  for (const p of PAGES) {
    test(`[super_admin] ${p.name} loads at ${p.path}`, async () => {
      await page.goto(`${BASE}${p.path}`, { waitUntil: 'domcontentloaded' });
      await page.waitForURL(`${BASE}${p.path}`, { timeout: 30000 });
      await page.waitForTimeout(1500);

      const title = await page.title().catch(() => '');
      const bodyText =
        (await page
          .locator('body')
          .textContent()
          .catch(() => null)) ?? '';

      // Header / app shell renders: CollapsibleSidebar navigation present on admin pages.
      const headerRenders =
        (await page.locator('nav, [role="navigation"], aside, [role="banner"], header').count()) >
        0;

      const result = {
        status: 'PASS' as const,
        url: `${BASE}${p.path}`,
        title,
        headerRenders,
        crashed: errors.crashed,
        pageErrors: errors.pageErrors,
        consoleErrors: errors.consoleErrors,
        networkFails: errors.networkFails,
        roleRedirect: page.url() !== `${BASE}${p.path}`,
      };

      // Determine PASS/FAIL.
      let failReason: string | null = null;
      if (result.roleRedirect) {
        failReason = `redirected away from ${p.path} to ${page.url()}`;
      } else if (errors.pageErrors.length > 0) {
        failReason = `page errors: ${errors.pageErrors.join(' | ')}`;
      } else if (errors.networkFails.length > 0) {
        failReason = `network failures: ${errors.networkFails.join(' | ')}`;
      } else if (!bodyText.trim() || bodyText.trim().length < 10) {
        failReason = 'empty body content';
      }
      if (failReason) result.status = 'FAIL';

      console.log(
        JSON.stringify({
          test: `[super_admin] ${p.name}`,
          status: result.status,
          url: result.url,
          finalUrl: page.url(),
          title,
          headerRenders,
          roleRedirect: result.roleRedirect,
          pageErrors: errors.pageErrors,
          consoleErrors: errors.consoleErrors,
          networkFails: errors.networkFails,
          bodyLen: bodyText.trim().length,
          failReason,
        })
      );

      if (result.status === 'FAIL') {
        await page
          .screenshot({
            path: `e2e-verification/failure-${p.name.replace(/\s+/g, '-')}.png`,
            fullPage: true,
          })
          .catch(() => {});
      }

      expect(result.status).toBe('PASS');
    });
  }
});
