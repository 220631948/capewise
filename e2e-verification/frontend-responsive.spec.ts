/**
 * ============================================================
 * FILE: e2e-verification/frontend-responsive.spec.ts
 * PURPOSE: Risk-based real-route responsive checks without authentication.
 * RESPONSIBILITIES:
 *   - Check the requested ten widths in both map themes.
 *   - Exercise guest layers, selection menus, zoom and map panning.
 *   - Capture synthetic-free public screenshots and geometry diagnostics.
 * ARCHITECTURE ROLE: Local browser regression, not a full role/state audit.
 * KEY ELEMENTS: guest matrix and public-route reflow tests.
 * DEPENDENCIES: Playwright, local application host, public basemap services.
 * DATA FLOW: Input: guest route. Output: assertions, attachments/screenshots.
 * CHANGE NOTES:
 *   - Uses real guest route, not legacy localStorage auth injection.
 *   - Browser-local theme selection is the only seeded preference.
 * AI AGENT NOTES:
 *   - DOM/WebGL canvas size is not a GPU performance certification.
 *   - No test claims authenticated exports, roles or saved-map persistence.
 * ============================================================
 */
import { test, expect } from '@playwright/test';

/**
 * The main map canvas. The OverviewMiniMap inset (`#overview-mini-canvas`) also
 * mounts its own MapLibre `<canvas class="maplibregl-canvas">`, so a bare
 * `.maplibregl-canvas` resolves to two DOM elements and trips Playwright strict
 * mode. Scope to the primary map container to keep the assertion on the canvas
 * the guest interacts with.
 */
const MAIN_CANVAS = '.maplibregl-canvas:not(#overview-mini-canvas *)';

const widths = [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920, 2560];

for (const theme of ['light', 'dark']) {
  for (const width of widths) {
    test(`guest map ${theme} ${width}px: canvas and discovery remain reachable`, async ({
      page,
    }) => {
      const height = width < 768 ? 844 : 900;
      await page.setViewportSize({ width, height });
      await page.addInitScript(
        (themeName) => localStorage.setItem('vite-ui-theme', themeName),
        theme
      );
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto('/app/map');
      const map = page.getByRole('region', {
        name: 'Interactive Spatial Intelligence Map',
        exact: true,
      });
      await expect(map).toBeVisible({ timeout: 45000 });
      const canvas = page.locator(MAIN_CANVAS);
      await expect(canvas).toBeVisible({ timeout: 45000 });
      const geometry = await canvas.evaluate((element) => ({
        width: element.getBoundingClientRect().width,
        height: element.getBoundingClientRect().height,
        overflow: document.documentElement.scrollWidth > innerWidth,
        theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
      }));
      expect(geometry.width).toBeGreaterThan(100);
      expect(geometry.height).toBeGreaterThan(100);
      expect(geometry.overflow).toBe(false);
      expect(geometry.theme).toBe(theme);
      if (width < 1024) {
        const opener = page.getByRole('button', { name: 'Open discovery panel', exact: true });
        await opener.click();
        const dialog = page.getByRole('dialog', { name: 'Discovery & Intelligence' });
        await expect(dialog).toBeVisible();
        // Keyboard focus cannot escape into the obscured map.
        for (let step = 0; step < 4; step++) {
          await page.keyboard.press('Tab');
          expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(
            true
          );
        }
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(opener).toBeFocused();
      } else {
        await expect(page.locator('[data-panel-id="left-discovery"]').last()).toBeVisible();
      }
      expect(errors).toEqual([]);
      await test
        .info()
        .attach('geometry', { body: JSON.stringify(geometry), contentType: 'application/json' });
      if ([320, 768, 1440, 2560].includes(width)) {
        await page.screenshot({
          path: `.ai-memory/evidence/frontend-overhaul-20261022/after-map-${theme}-${width}.png`,
        });
      }
    });
  }
}

test('guest map: menus, zoom and mouse pan survive discovery transitions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app/map');
  const map = page.getByRole('region', {
    name: 'Interactive Spatial Intelligence Map',
    exact: true,
  });
  await expect(page.locator(MAIN_CANVAS)).toBeVisible({ timeout: 45000 });
  // The mobile toolbar is SpatialActionPill: the split "Select" trigger cycles
  // single/multi, and the "More selection modes" chevron opens the mode list.
  // Menu items pair a label with a description ("Box / Rectangle" + "Drag
  // bounding box"), so the accessible name is the concatenation — match by
  // substring rather than exact equality.
  const moreModes = page.getByRole('button', { name: 'More selection modes', exact: true });
  await moreModes.click();
  await page.getByRole('button', { name: 'Box / Rectangle' }).click();
  await expect(page.getByRole('button', { name: 'Box', exact: true })).toBeVisible();
  await moreModes.click();
  await page.getByRole('button', { name: 'Single Select' }).click();
  await expect(page.getByRole('button', { name: 'Select', exact: true })).toBeVisible();
  const beforeZoom = (await map.innerText()).match(/\bz\s*(\d+\.\d+)/)?.[1];
  expect(beforeZoom).toBeDefined();
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect
    .poll(async () => (await map.innerText()).match(/\bz\s*(\d+\.\d+)/)?.[1])
    .not.toBe(beforeZoom);
  const center = page.getByRole('button', { name: /Copy center coordinates/ });
  const beforePan = await center.getAttribute('aria-label');
  const bounds = await page.locator(MAIN_CANVAS).boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + bounds!.width / 2 + 50, bounds!.y + bounds!.height / 2 + 30, {
    steps: 8,
  });
  await page.mouse.up();
  await expect.poll(() => center.getAttribute('aria-label')).not.toBe(beforePan);
});

for (const route of ['/', '/sources', '/sign-in', '/sign-up', '/register-tenant']) {
  for (const width of [320, 768, 1440]) {
    test(`public ${route} ${width}px: landmark and horizontal reflow`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(route);
      await expect(page.getByRole('main')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true
      );
    });
  }
}
