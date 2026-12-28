/**
 * ============================================================
 * FILE: e2e/ci/map-webgl-smoke.spec.ts
 * PURPOSE:
 *   Curated CI smoke regression verifying `/app/map` mounts MapLibre using
 *   WebGL2 under headless Chromium SwiftShader without a disposable WebGL1
 *   probe, and degrades cleanly when WebGL2 context creation returns null.
 *
 * RESPONSIBILITIES:
 *   - Block all external HTTP(S) hosts so CI runs remain deterministic offline
 *   - Assert WebGL2 canvas startup and coordinate controls without page errors
 *   - Assert unavailable-WebGL2 fallback UI renders without page errors
 *
 * ARCHITECTURE ROLE:
 *   Blocking PR browser smoke spec executed by `npm run test:e2e:ci` via
 *   `playwright.ci.config.ts` and `.github/workflows/ci.yml` (`jobs.e2e-smoke`).
 *
 * KEY ELEMENTS:
 *   - Local-origin route guard, WebGL2 startup test, WebGL2 fallback test
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *
 * DATA FLOW:
 *   Input: Local server `/app/map`
 *   Output: Pass/fail assertions (failure traces retained in `test-results/`)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for curated CI browser smoke suite.
 *
 * AI AGENT NOTES:
 *   - Never import `e2e-verification/helpers/auth.ts` or require `DEV_TEST_*`
 *     secrets in `e2e/ci/`.
 *   - Never contact external production hosts.
 * ============================================================
 */
import { expect, test } from '@playwright/test';

const MAIN_CANVAS = '.maplibregl-canvas:not(#overview-mini-canvas *)';

test.beforeEach(async ({ context, baseURL }) => {
  if (!baseURL || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseURL).hostname)) {
    throw new Error('CI E2E map smoke tests require a local baseURL.');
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

test('mounts WebGL2 map canvas via SwiftShader without a WebGL1 probe', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    const calls: string[] = [];
    Object.defineProperty(window, '__mapContextRequests', { value: calls });
    HTMLCanvasElement.prototype.getContext = function (kind: string, ...args: unknown[]) {
      if (kind.includes('webgl')) calls.push(kind);
      return Reflect.apply(original, this, [kind, ...args]);
    } as typeof original;
  });

  await page.goto('/app/map');
  await expect(page.locator(MAIN_CANVAS)).toBeVisible({ timeout: 30000 });
  await expect(page.locator('button[aria-label^="Copy center coordinates"]')).toBeVisible();
  await expect(page.getByText('WebGL Graphics Acceleration Required')).toHaveCount(0);

  const requests = await page.evaluate(
    () => Reflect.get(window, '__mapContextRequests') as string[],
  );
  expect(requests).toContain('webgl2');
  expect(requests).not.toContain('webgl');
  expect(requests).not.toContain('experimental-webgl');
  expect(pageErrors).toEqual([]);
});

test('shows graphics fallback when WebGL2 context initialization returns null', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind: string, ...args: unknown[]) {
      return kind === 'webgl2' ? null : Reflect.apply(original, this, [kind, ...args]);
    } as typeof original;
  });

  await page.goto('/app/map');
  await expect(page.getByText('WebGL Graphics Acceleration Required')).toBeVisible({
    timeout: 30000,
  });
  await expect(page.locator(MAIN_CANVAS)).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});
