/**
 * ============================================================
 * FILE: e2e-verification/super-admin-pages.spec.ts
 * PURPOSE:
 *   Test CapeWise authenticated super-admin pages against the
 *   LOCAL Firebase emulator at http://localhost:3000 using Playwright
 *   chromium-desktop. Signs in once as super_admin via the real
 *   /sign-in form, then loads each of the 5 admin pages and records
 *   load status, header render, page/console/network errors.
 * RESPONSIBILITIES:
 *   - Real sign-in via /sign-in form (email + password + Initialize Session)
 *   - Wait for sign-in button enabled before clicking
 *   - Load each super-admin page, waitForURL + 1500ms
 *   - Capture pageerror, console errors, network 4xx/5xx
 *   - Screenshot on failure; note role redirects
 * ARCHITECTURE ROLE:
 *   One-off verification spec (no production impact).
 * KEY ELEMENTS:
 *   - test.describe block with 5 page tests
 *   - signInAsSuperAdmin helper
 *   - collectErrors helper (page/console/network)
 * DEPENDENCIES:
 *   - @playwright/test
 *   - Firebase emulator on localhost:3000 (server already running)
 *   - PLAYWRIGHT_BASE_URL=http://localhost:3000
 * AI AGENT NOTES:
 *   - Do NOT modify code. Test only these 5 super_admin pages.
 *   - Button name matches /Initialize Session|Decrypting/i
 * ============================================================
 */
import { test, expect } from '@playwright/test';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000';

const SUPER_ADMIN = {
  email: 'fdavids0214@gmail.com',
  password: 'CapeWiseSeedAdmin1!',
};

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

function collectErrors(page: import('@playwright/test').Page): Collected {
  const collected: Collected = {
    pageErrors: [],
    consoleErrors: [],
    networkFails: [],
    crashed: false,
  };

  page.on('pageerror', err => {
    collected.pageErrors.push(`${err.message}`.slice(0, 300));
  });

  page.on('console', msg => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (
        text.includes('favicon') ||
        text.includes('.map') ||
        text.includes('hot-update') ||
        text.includes('font')
      ) {
        return;
      }
      collected.consoleErrors.push(text.slice(0, 300));
    }
  });

  page.on('response', res => {
    if (res.status() >= 400) {
      const url = res.url();
      if (
        url.includes('favicon') ||
        url.includes('.map') ||
        url.includes('hot-update') ||
        url.includes('font')
      ) {
        return;
      }
      collected.networkFails.push(`${res.status()} ${url}`);
    }
  });

  return collected;
}

async function signInAsSuperAdmin(page: import('@playwright/test').Page): Promise<void> {
  await page.goto(`${BASE}/sign-in`, { waitUntil: 'domcontentloaded' });

  const email = page.locator('#email');
  await email.waitFor({ state: 'visible', timeout: 15000 });
  await email.fill(SUPER_ADMIN.email);

  const password = page.locator('#password');
  await password.fill(SUPER_ADMIN.password);

  const button = page.getByRole('button', { name: /Initialize Session|Decrypting/i }).first();
  await button.waitFor({ state: 'visible', timeout: 15000 });
  // Firebase initializes the button disabled; wait until enabled (poll, since 'enabled' is not a waitFor state).
  let enabled = false;
  for (let i = 0; i < 60 && !enabled; i++) {
    enabled = await button.isEnabled().catch(() => false);
    if (!enabled) await page.waitForTimeout(500);
  }
  if (!enabled) throw new Error('Sign-in button did not become enabled');
  await button.click();

  await page.waitForURL(/\/app/, { timeout: 45000 });
  await page.waitForTimeout(500);
}

test.describe('Super-admin authenticated pages (localhost:3000 emulator)', () => {
  for (const p of PAGES) {
    test(`[super_admin] ${p.name} loads at ${p.path}`, async ({ page }) => {
      const errors = collectErrors(page);

      await signInAsSuperAdmin(page);

      await page.goto(`${BASE}${p.path}`, { waitUntil: 'domcontentloaded' });
      await page.waitForURL(`${BASE}${p.path}`, { timeout: 45000 });
      await page.waitForTimeout(1500);

      const title = await page.title().catch(() => '');
      const bodyText = (await page.locator('body').textContent().catch(() => null)) ?? '';

      // Header / app shell renders: CollapsibleSidebar navigation present on admin pages.
      const headerRenders =
        (await page.locator('nav, [role="navigation"], aside, [role="banner"], header').count()) > 0;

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
        }),
      );

      if (result.status === 'FAIL') {
        await page.screenshot({
          path: `e2e-verification/failure-${p.name.replace(/\s+/g, '-')}.png`,
          fullPage: true,
        }).catch(() => {});
      }

      expect(result.status).toBe('PASS');
    });
  }
});
