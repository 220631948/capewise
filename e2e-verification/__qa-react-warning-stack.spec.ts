/**
 * FILE: e2e-verification/__qa-react-warning-stack.spec.ts
 * PURPOSE: Capture the full console args (including Error stack traces) for
 *          the reproducible React "state update on unmounted component" warning
 *          during the parcel -> drawer workflow, to trace the source component.
 */
import { test, expect } from '@playwright/test';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3005';

test('capture React warning stack traces on /app/map', async ({ page }) => {
  const warnings: Array<{ text: string; args: string[] }> = [];
  page.on('console', (msg) => {
    if ((msg.type() === 'warning' || msg.type() === 'error')) {
      const t = msg.text();
      if (t.includes('has not mounted yet') || t.includes('Warning:')) {
        const args: string[] = [];
        try {
          const arr = msg.args();
          for (const a of arr) {
            args.push(String(a));
          }
        } catch {}
        warnings.push({ text: t, args });
      }
    }
  });
  page.on('pageerror', (err) => warnings.push({ text: 'PAGE ERROR: ' + err.message, args: [] }));

  await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#app-root-container')).toBeVisible({ timeout: 25000 });
  await expect(
    page.locator('#unified-map-wrapper, #map-canvas, [data-zone="map-canvas"]')
  ).toBeVisible({ timeout: 40000 });

  // Trigger parcel selection -> drawer workflow (reproducible warning source)
  await page.evaluate((p) => {
    window.dispatchEvent(new CustomEvent('omni:select-property', { detail: p }));
  }, {
    id: 'erf-12345-dev',
    erfNumber: '12345',
    suburb: 'CITY BOWL',
    valuation: 6500000,
    zoning: 'GB5',
    extentM2: 850,
    coordinates: [18.4241, -33.9249],
    properties: { ERF_NO: '12345', VALUATION: 6500000, ZONING: 'GB5', AREA_M2: 850 },
  });
  await page.waitForTimeout(3000);

  console.log('\n=== REACT WARNING STACKS ===');
  console.log(JSON.stringify(warnings, null, 2));
});
