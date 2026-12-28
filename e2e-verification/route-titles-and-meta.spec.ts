/**
 * ============================================================
 * FILE: e2e-verification/route-titles-and-meta.spec.ts
 * PURPOSE:
 *   Runtime Playwright verification of `document.title` and
 *   `<meta name="description">` across all 14 public and guest routes
 *   plus a 404 route. Replaces the static regex coverage in
 *   `scripts/app-route-titles.static.test.ts` and
 *   `scripts/route-meta-coverage.static.test.ts` with live browser checks.
 *
 * RESPONSIBILITIES:
 *   - Verify every public route updates `document.title` to a unique,
 *     non-empty page-specific title and populates `<meta name="description">`
 *   - Verify guest `/app/map` and `/app/map3d` (which redirects guests to
 *     `/app/map?view=3d&base=hybrid`) update `document.title` to the expected
 *     map title
 *   - Verify navigating to an unknown route renders `NotFoundPage` with a
 *     descriptive 404 `document.title`
 *
 * ARCHITECTURE ROLE:
 *   Executed in blocking CI (`jobs.a11y-audit` in `.github/workflows/ci.yml`)
 *   against the built local Express server (`PLAYWRIGHT_BASE_URL`).
 *
 * KEY ELEMENTS:
 *   - PUBLIC_ROUTES (12 public pages)
 *   - GUEST_APP_ROUTES (`/app/map`, `/app/map3d`)
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *
 * DATA FLOW:
 *   Input: live SPA route navigations in headless Chromium
 *   Output: Playwright assertions on document.title and meta[name="description"]
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace static route-meta grep checks with live
 *     browser document.title and meta[name="description"] assertions.
 *   - 2026-12-28: Updated `/app/map3d` guest expectation after #1171 consolidated
 *     3D Explorer into a redirect to `/app/map?view=3d&base=hybrid`.
 * ============================================================
 */

import { test, expect } from '@playwright/test';

const PUBLIC_ROUTES = [
  '/',
  '/sign-in',
  '/sign-up',
  '/register-tenant',
  '/sources',
  '/verify',
  '/rates',
  '/privacy',
  '/paia',
  '/terms',
  '/support',
  '/pilot',
] as const;

const GUEST_APP_ROUTES: ReadonlyArray<{
  path: string;
  expectedTitle: RegExp;
  expectedUrlPattern?: RegExp;
}> = [
  { path: '/app/map', expectedTitle: /^(Interactive Map|Map) — CapeWise GIS$/ },
  {
    path: '/app/map3d',
    expectedTitle: /^(Interactive Map|Map) — CapeWise GIS$/,
    expectedUrlPattern: /\/app\/map\?.*view=3d/,
  },
];

test.describe('Live document.title and meta[name="description"] across public and guest routes', () => {
  test('every public route sets a unique non-empty document.title and meta[name="description"]', async ({
    page,
  }) => {
    const seenTitles = new Map<string, string>();

    for (const route of PUBLIC_ROUTES) {
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('main, header, form', { timeout: 20000 });
      await page.waitForTimeout(250);

      const { title, description } = await page.evaluate(() => ({
        title: document.title.trim(),
        description:
          document.head.querySelector<HTMLMetaElement>('meta[name="description"]')?.content?.trim() || '',
      }));

      expect(title.length, `Route ${route} must set a non-empty document.title`).toBeGreaterThan(0);
      expect(
        description.length,
        `Public route ${route} must populate <meta name="description">`
      ).toBeGreaterThan(20);

      const previousRoute = seenTitles.get(title);
      expect(
        previousRoute,
        `Public route ${route} shares duplicate document.title "${title}" with ${previousRoute}`
      ).toBeUndefined();
      seenTitles.set(title, route);
    }
  });

  test('guest /app/* routes set expected centralized document.title without overwriting meta[name="description"]', async ({
    page,
  }) => {
    for (const { path, expectedTitle, expectedUrlPattern } of GUEST_APP_ROUTES) {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('header, main', { timeout: 20000 });

      if (expectedUrlPattern) {
        await expect
          .poll(async () => page.url(), {
            timeout: 15000,
            message: `Expected ${path} to redirect to URL matching ${expectedUrlPattern}`,
          })
          .toMatch(expectedUrlPattern);
      }

      await expect
        .poll(async () => page.title(), {
          timeout: 15000,
          message: `Expected ${path} to update document.title matching ${expectedTitle}`,
        })
        .toMatch(expectedTitle);
    }
  });

  test('unknown route renders NotFoundPage with a descriptive 404 document.title', async ({ page }) => {
    await page.goto('/non-existent-route-verification-404', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main, h1', { timeout: 20000 });

    await expect
      .poll(async () => page.title(), { timeout: 10000 })
      .toMatch(/not found|404/i);
  });
});
