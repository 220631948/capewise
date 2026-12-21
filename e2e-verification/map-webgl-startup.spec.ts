/**
 * ============================================================
 * FILE: e2e-verification/map-webgl-startup.spec.ts
 * PURPOSE: Verify map startup uses the real WebGL2 renderer rather than a
 *   disposable capability probe, including unavailable-GPU recovery.
 * RESPONSIBILITIES:
 *   - Assert the ordinary map mounts without requesting a WebGL1 probe.
 *   - Assert unavailable WebGL2 shows the existing graphics fallback.
 * ARCHITECTURE ROLE: Local-only browser regression for the async map boundary.
 * KEY ELEMENTS: Two Playwright startup scenarios.
 * DEPENDENCIES: @playwright/test and a caller-owned local production preview.
 * DATA FLOW: Browser context interception -> local map -> DOM assertions.
 * CHANGE NOTES:
 *   - 2026-10-30: Covers startup and blocked upstream requests without credentials.
 * AI AGENT NOTES:
 *   - Use a local baseURL; never exercise production or seed user credentials.
 *   - Successful rendering needs a Chromium launch configuration supporting WebGL2.
 * ============================================================
 */
import { expect, test } from '@playwright/test';

/**
 * The main map canvas. The OverviewMiniMap inset (`#overview-mini-canvas`) also
 * mounts its own MapLibre `<canvas class="maplibregl-canvas">`, so a bare
 * `.maplibregl-canvas` resolves to two DOM elements and trips Playwright strict
 * mode. Scope to the primary map container instead.
 */
const MAIN_CANVAS = '.maplibregl-canvas:not(#overview-mini-canvas *)';

test.beforeEach(async ({ context, baseURL }) => {
  if (!baseURL || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseURL).hostname)) {
    throw new Error('These map startup tests require a local preview URL.');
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

test('mounts WebGL2 without a disposable WebGL1 probe despite blocked services', async ({
  page,
}) => {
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
    () => Reflect.get(window, '__mapContextRequests') as string[]
  );
  expect(requests).toContain('webgl2');
  expect(requests).not.toContain('webgl');
  expect(requests).not.toContain('experimental-webgl');
  expect(pageErrors).toEqual([]);
});

test('shows the graphics fallback when actual WebGL2 initialization fails', async ({ page }) => {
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
