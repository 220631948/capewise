/**
 * ============================================================
 * FILE: e2e/ci/public-routes-smoke.spec.ts
 * PURPOSE:
 *   Curated CI smoke regression covering core public routes defined in
 *   `src/App.tsx` (landing page + spatial story explorer, sources, rates,
 *   verify, auth entry routes, and unknown-route 404 handling) without
 *   credentials or external network calls.
 *
 * RESPONSIBILITIES:
 *   - Block all external HTTP(S) hosts for deterministic offline CI runs
 *   - Verify landing hero, spatial-story tablist keyboard navigation, and zero
 *     uncaught page errors
 *   - Verify core public routes render `<main>` with no horizontal overflow at
 *     desktop and mobile viewports
 *   - Verify unknown routes render a clean 404 state
 *
 * ARCHITECTURE ROLE:
 *   Blocking PR browser smoke spec executed by `npm run test:e2e:ci` via
 *   `playwright.ci.config.ts` and `.github/workflows/ci.yml` (`jobs.e2e-smoke`).
 *
 * KEY ELEMENTS:
 *   - Landing spatial-story keyboard test, public route matrix, 404 check
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *
 * DATA FLOW:
 *   Input: Local server public routes (`/`, `/sources`, `/rates`, `/verify`,
 *          `/sign-in`, `/sign-up`, `/register-tenant`, unknown path)
 *   Output: Pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for curated CI browser smoke suite.
 *
 * AI AGENT NOTES:
 *   - Keep credential-free and external-host-free; never import
 *     `e2e-verification/helpers/auth.ts`.
 * ============================================================
 */
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ context, baseURL }) => {
  if (!baseURL || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseURL).hostname)) {
    throw new Error('CI E2E public route smoke tests require a local baseURL.');
  }
  const localOrigin = new URL(baseURL).origin;
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (/^https?:$/.test(url.protocol) && url.origin !== localOrigin) {
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
});

test('landing renders hero and six-chapter spatial story tablist with keyboard navigation', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('h1').first()).toBeVisible();
  await expect(page.getByRole('main')).toBeVisible();

  const section = page.locator('#spatial-story');
  await section.scrollIntoViewIfNeeded();
  await expect(section).toBeVisible();

  const tablist = section.getByRole('tablist', { name: 'Cape Town spatial story chapters' });
  await expect(tablist.getByRole('tab')).toHaveCount(6);
  await expect(tablist.getByRole('tab', { selected: true })).toHaveCount(1);

  const panel = section.getByRole('tabpanel');
  await expect(panel).toContainText('CBD Transport Nexus');

  await tablist.getByRole('tab', { selected: true }).press('ArrowRight');
  await expect(panel).not.toContainText('CBD Transport Nexus');
  await expect(section.locator('canvas')).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

const PUBLIC_ROUTES = ['/sources', '/rates', '/verify', '/sign-in', '/sign-up', '/register-tenant'];
const VIEWPORTS = [
  { label: 'desktop', width: 1280, height: 720 },
  { label: 'mobile', width: 390, height: 844 },
];

for (const route of PUBLIC_ROUTES) {
  for (const vp of VIEWPORTS) {
    test(`public ${route} (${vp.label} ${vp.width}px) renders main without horizontal overflow`, async ({
      page,
    }) => {
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));

      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('main')).toBeVisible();

      const hasHorizontalOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(hasHorizontalOverflow).toBe(false);
      expect(pageErrors).toEqual([]);
    });
  }
}

test('unknown route renders honest 404 page without uncaught errors', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/this-route-does-not-exist-ci-smoke', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('main')).toBeVisible();
  await expect(page.getByText(/404|not found/i).first()).toBeVisible();
  expect(pageErrors).toEqual([]);
});
