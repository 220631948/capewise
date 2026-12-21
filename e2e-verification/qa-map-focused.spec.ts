/**
 * Focused QA test: sign in as standard_user, navigate to /app/map,
 * capture screenshots and console/network errors at desktop and mobile viewports.
 */
import { test, expect } from '@playwright/test';
import { signInViaUi } from './helpers/auth';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3010';

test.describe('Authenticated map QA', () => {
  test('standard_user can sign in and load map page', async ({ page }) => {
    const consoleErrors: string[] = [];
    const httpFails: Array<{ url: string; status?: number }> = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 300));
    });
    page.on('response', (res) => {
      if (res.status() >= 400)
        httpFails.push({ url: res.url().split('?')[0].slice(-120), status: res.status() });
    });

    await signInViaUi(page, 'standard_user');
    await expect(page).toHaveURL(/\/app/);

    await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(5000);

    // Desktop viewport
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.screenshot({
      path: '/tmp/opencode/ux-baseline/shots/qa_map_desktop.png',
      fullPage: false,
    });

    // Mobile viewport
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(2000);
    await page.screenshot({
      path: '/tmp/opencode/ux-baseline/shots/qa_map_mobile.png',
      fullPage: false,
    });

    console.log('CONSOLE_ERRORS:', JSON.stringify(consoleErrors));
    console.log('HTTP_FAILS:', JSON.stringify(httpFails));

    // Assert no console errors on map load
    expect(consoleErrors.length).toBe(0);
    expect(httpFails.length).toBe(0);
  });
});
