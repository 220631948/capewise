/**
 * FILE: e2e-verification/__qa-smoke-map.spec.ts
 * PURPOSE: Baseline smoke test that /app/map loads on the dev server
 *          (port 3005, guest-capable, no auth required).
 */
import { test, expect } from '@playwright/test';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3005';

test('smoke: /app/map loads and renders map container', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().includes('favicon.ico')) errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#app-root-container')).toBeVisible({ timeout: 25000 });
  await expect(
    page.locator('#unified-map-wrapper, #map-canvas, [data-zone="map-canvas"]')
  ).toBeVisible({ timeout: 20000 });

  console.log('SMOKE console errors:', JSON.stringify(errors, null, 2));
  expect(errors).toEqual([]);
});
