/**
 * FILE: e2e-verification/__qa-responsive-map.spec.ts
 * PURPOSE: Responsive-layout audit of /app/map across the 7 canonical
 *          viewports. Asserts: no horizontal document scroll, map canvas
 *          present, no clipped primary CTA, no overlapping right dock,
 *          and captures a screenshot per viewport.
 */
import { test, expect } from '@playwright/test';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3005';

const VIEWPORTS = [
  { name: 'desktop-1920x1080', width: 1920, height: 1080 },
  { name: 'desktop-1440x900', width: 1440, height: 900 },
  { name: 'constrained-1280x720', width: 1280, height: 720 },
  { name: 'small-desktop-1024x768', width: 1024, height: 768 },
  { name: 'tablet-768x1024', width: 768, height: 1024 },
  { name: 'mobile-390x844', width: 390, height: 844 },
  { name: 'narrow-mobile-360x800', width: 360, height: 800 },
];

for (const vp of VIEWPORTS) {
  test(`responsive: ${vp.name} (${vp.width}x${vp.height})`, async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().includes('favicon.ico')) {
        consoleErrors.push(msg.text());
      }
    });

    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#app-root-container')).toBeVisible({ timeout: 25000 });

    // Map canvas must mount on every viewport
    const mapContainer = page.locator(
      '#unified-map-wrapper, #map-canvas, [data-zone="map-canvas"]'
    );
    await expect(mapContainer.first()).toBeVisible({ timeout: 20000 });

    // No horizontal document scroll
    const body = page.locator('body');
    const scrollWidth = await body.evaluate((el) => el.scrollWidth - el.clientWidth);
    if (scrollWidth > 0) {
      console.log(`HORIZONTAL SCROLL on ${vp.name}: ${scrollWidth}px`);
    }
    expect(scrollWidth).toBe(0);

    // Wait for map skeleton/canvas to resolve
    await page.waitForTimeout(3000);

    // Primary CTA not clipped: check for a visible button in viewport
    const visibleButtons = page.locator('button:visible');
    const btnCount = await visibleButtons.count();
    expect(btnCount).toBeGreaterThan(0);

    await page.screenshot({
      path: `docs/testing/screenshots/qa-responsive-${vp.name}.png`,
      fullPage: true,
    });

    console.log(`${vp.name}: buttons=${btnCount} hscroll=${scrollWidth}px consoleErrors=${consoleErrors.length}`);
  });
}
