/**
 * ============================================================
 * FILE: e2e/ci/guest-map-responsive-smoke.spec.ts
 * PURPOSE:
 *   Curated CI smoke regression verifying guest `/app/map` renders cleanly
 *   across desktop and mobile viewports with keyboard-accessible discovery
 *   panel transitions and no horizontal overflow.
 *
 * RESPONSIBILITIES:
 *   - Block all external HTTP(S) hosts for deterministic offline CI runs
 *   - Assert desktop guest map mounts primary canvas and left discovery panel
 *   - Assert mobile guest map opens Discovery & Intelligence dialog and
 *     restores focus on Escape without horizontal overflow
 *
 * ARCHITECTURE ROLE:
 *   Blocking PR browser smoke spec executed by `npm run test:e2e:ci` via
 *   `playwright.ci.config.ts` and `.github/workflows/ci.yml` (`jobs.e2e-smoke`).
 *
 * KEY ELEMENTS:
 *   - Desktop layout check, mobile discovery dialog focus-restoration check
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *
 * DATA FLOW:
 *   Input: Local server `/app/map`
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

const MAIN_CANVAS = '.maplibregl-canvas:not(#overview-mini-canvas *)';

test.beforeEach(async ({ context, baseURL }) => {
  if (!baseURL || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseURL).hostname)) {
    throw new Error('CI E2E guest map smoke tests require a local baseURL.');
  }
  const localOrigin = new URL(baseURL).origin;
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (/^https?:$/.test(url.protocol) && url.origin !== localOrigin) {
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  await context.addInitScript(() => {
    localStorage.setItem('capewise_onboarding_completed', 'true');
  });
});

test('desktop guest map renders primary canvas and discovery panel without overflow', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/app/map');

  await expect(
    page.getByRole('region', { name: 'Interactive Spatial Intelligence Map', exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await expect(page.locator(MAIN_CANVAS)).toBeVisible({ timeout: 30000 });
  await expect(page.locator('[data-panel-id="left-discovery"]').last()).toBeVisible();

  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(hasOverflow).toBe(false);
  expect(pageErrors).toEqual([]);
});

test('mobile guest map opens discovery dialog and restores focus on Escape', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app/map');

  await expect(
    page.getByRole('region', { name: 'Interactive Spatial Intelligence Map', exact: true }),
  ).toBeVisible({ timeout: 30000 });
  await expect(page.locator(MAIN_CANVAS)).toBeVisible({ timeout: 30000 });

  const opener = page.getByRole('button', { name: 'Open discovery panel', exact: true });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Discovery & Intelligence' });
  await expect(dialog).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();

  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(hasOverflow).toBe(false);
  expect(pageErrors).toEqual([]);
});
