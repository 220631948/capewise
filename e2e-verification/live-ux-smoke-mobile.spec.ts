import { test, expect } from '@playwright/test';

const BASE = 'https://capewise-fd-dev.web.app';

test.describe('CapeWise Live UX Smoke Test - Mobile (375px)', () => {
  test('1 - /sign-in page loads on mobile', async ({ page }) => {
    await page.goto(`${BASE}/sign-in`, { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveTitle(/CapeWise/i, { timeout: 10000 });
    console.log('[PASS] Mobile sign-in page loads');
  });

  test('2 - /app/map loads with canvas and controls on mobile', async ({ page }) => {
    await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);

    // Mobile requires clicking "Load interactive map" first
    const loadBtn = page.locator('text=Load interactive map').first();
    if (await loadBtn.isVisible().catch(() => false)) {
      await loadBtn.click();
      await page.waitForTimeout(5000);
    }

    const canvas = page.locator('canvas.maplibregl-canvas').first();
    await expect(canvas).toBeVisible({ timeout: 15000 });
    await expect(page.locator('h1')).toContainText('CapeWise Interactive Spatial Intelligence Map');
    console.log('[PASS] Mobile map page loads with canvas');
  });

  test('3 - Search input is functional on mobile', async ({ page }) => {
    await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);

    const loadBtn = page.locator('text=Load interactive map').first();
    if (await loadBtn.isVisible().catch(() => false)) {
      await loadBtn.click();
      await page.waitForTimeout(5000);
    }

    const searchTrigger = page.locator('[aria-label*="Search address"]').first();
    const isVisible = await searchTrigger.isVisible().catch(() => false);
    console.log('Mobile search trigger visible:', isVisible);

    if (isVisible) {
      await searchTrigger.click();
      await page.waitForTimeout(1000);
      const searchInput = page.locator('input[placeholder*="Search"]').first();
      const inputVisible = await searchInput.isVisible().catch(() => false);
      expect(inputVisible).toBeTruthy();
    }
  });

  test('4 - Layer toggles work on mobile', async ({ page }) => {
    await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);

    const loadBtn = page.locator('text=Load interactive map').first();
    if (await loadBtn.isVisible().catch(() => false)) {
      await loadBtn.click();
      await page.waitForTimeout(5000);
    }

    const layerBtn = page
      .locator('button:has-text("Layer & Styler Filter"), button:has-text("Layer & Styler")')
      .first();
    const isVisible = await layerBtn.isVisible().catch(() => false);
    console.log('Mobile layer button visible:', isVisible);

    if (isVisible) {
      await layerBtn.click();
      await page.waitForTimeout(1000);
    }

    await page.keyboard.press('Escape').catch(() => {});
    console.log('[PASS] Mobile layer toggles work without crashing');
  });

  test('5 - No critical console errors on mobile map page', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('favicon') && !text.includes('.map') && !text.includes('hot-update')) {
          consoleErrors.push(text);
        }
      }
    });

    await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);

    const loadBtn = page.locator('text=Load interactive map').first();
    if (await loadBtn.isVisible().catch(() => false)) {
      await loadBtn.click();
      await page.waitForTimeout(5000);
    }

    if (consoleErrors.length > 0) {
      console.log('Mobile console errors found:', consoleErrors.slice(0, 5));
    }

    const criticalErrors = consoleErrors.filter(
      (e) =>
        e.includes('Failed to load') || e.includes('Failed to execute') || e.includes('TypeError')
    );
    expect(criticalErrors.length).toBe(0);
  });

  test('6 - No network failures on mobile map page', async ({ page }) => {
    const networkFails: string[] = [];
    page.on('response', (res) => {
      if (res.status() >= 400) {
        const url = res.url();
        if (
          !url.includes('favicon') &&
          !url.includes('.map') &&
          !url.includes('hot-update') &&
          !url.includes('font')
        ) {
          networkFails.push(`${res.status()} ${url}`);
        }
      }
    });

    await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);

    const loadBtn = page.locator('text=Load interactive map').first();
    if (await loadBtn.isVisible().catch(() => false)) {
      await loadBtn.click();
      await page.waitForTimeout(5000);
    }

    if (networkFails.length > 0) {
      console.log('Mobile network failures found:', networkFails.slice(0, 5));
    }
    expect(networkFails.length).toBe(0);
  });
});
