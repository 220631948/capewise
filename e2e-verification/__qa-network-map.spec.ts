/**
 * FILE: e2e-verification/__qa-network-map.spec.ts
 * PURPOSE: Capture failed network requests + console errors on /app/map
 *          to classify connection-refused errors (blocked billable vs defect).
 */
import { test, expect } from '@playwright/test';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3005';

test('capture failed requests and console errors on /app/map', async ({ page }) => {
  const consoleErrors: string[] = [];
  const failedRequests: Array<{ url: string; status: number | null; resourceType: string }> = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().includes('favicon.ico')) {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => consoleErrors.push('PAGE ERROR: ' + err.message));
  page.on('requestfailed', (req) => {
    failedRequests.push({
      url: req.url(),
      status: null,
      resourceType: req.resourceType(),
    });
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      failedRequests.push({
        url: res.url(),
        status: res.status(),
        resourceType: res.request().resourceType(),
      });
    }
  });

  await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#app-root-container')).toBeVisible({ timeout: 25000 });
  await expect(
    page.locator('#unified-map-wrapper, #map-canvas, [data-zone="map-canvas"]')
  ).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(3000); // let map tiles / resources attempt to load

  console.log('\n=== CONSOLE ERRORS ===');
  console.log(JSON.stringify(consoleErrors, null, 2));
  console.log('\n=== FAILED NETWORK REQUESTS (>=400 or failed) ===');
  console.log(JSON.stringify(failedRequests, null, 2));
});
