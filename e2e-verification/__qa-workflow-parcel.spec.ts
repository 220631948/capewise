/**
 * FILE: e2e-verification/__qa-workflow-parcel.spec.ts
 * PURPOSE: Real user workflow test as a guest on /app/map:
 *   select a parcel → RightDetailDrawer opens → inspect → close.
 *   Verifies the drawer workflow still works after the dock integration.
 */
import { test, expect } from '@playwright/test';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3005';

const PARCEL = {
  id: 'erf-12345-dev',
  erfNumber: '12345',
  suburb: 'CITY BOWL',
  lisKey: '00012345',
  valuation: 6500000,
  ratesEstimate: 4200,
  zoning: 'GB5',
  extentM2: 850,
  coordinates: [18.4241, -33.9249],
  properties: { ERF_NO: '12345', ALLOTMENT: 'CAPE TOWN', VALUATION: 6500000, ZONING: 'GB5', AREA_M2: 850 },
};

test('guest parcel selection opens and closes RightDetailDrawer', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().includes('favicon.ico')) consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push('PAGE ERROR: ' + err.message));

  await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#app-root-container')).toBeVisible({ timeout: 25000 });
  await expect(
    page.locator('#unified-map-wrapper, #map-canvas, [data-zone="map-canvas"]')
  ).toBeVisible({ timeout: 40000 });

  // Select a parcel via the omni event (same mechanism OmniSearchPalette uses)
  await page.evaluate((p) => {
    window.dispatchEvent(
      new CustomEvent('omni:select-property', { detail: { ...p, properties: p.properties } })
    );
  }, PARCEL);

  // Drawer should open: wait for its close button / content
  const drawerClose = page.locator('button[aria-label="Close parcel details drawer"]').first();
  await expect(drawerClose).toBeVisible({ timeout: 15000 });

  // Property info should be present in the drawer (erf number rendered, visible)
  await expect(page.locator('text=12345').filter({ visible: true }).first()).toBeVisible({ timeout: 10000 });

  // Close via the drawer's close button (canonical close path)
  await drawerClose.click();
  await page.waitForTimeout(800);

  // Drawer should close: close button gone
  await expect(drawerClose).toBeHidden({ timeout: 10000 });

  await page.waitForTimeout(2000);
  console.log('\n=== WORKFLOW CONSOLE ERRORS ===');
  console.log(JSON.stringify(consoleErrors, null, 2));
});
