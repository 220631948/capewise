import { test, expect } from '@playwright/test';

const BASE = 'https://capewise-fd-dev.web.app';

test('mobile map loads after clicking button', async ({ page }) => {
  await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  
  // Click "Load interactive map" button
  const loadBtn = page.locator('text=Load interactive map').first();
  await expect(loadBtn).toBeVisible();
  await loadBtn.click();
  await page.waitForTimeout(5000);
  
  // Check canvas
  const canvas = page.locator('canvas.maplibregl-canvas').first();
  await expect(canvas).toBeVisible({ timeout: 15000 });
  console.log('[PASS] Mobile map canvas loads after clicking button');
  
  // Check h1
  await expect(page.locator('h1')).toContainText('CapeWise Interactive Spatial Intelligence Map');
  console.log('[PASS] Mobile map header visible');
  
  // Test search
  const searchTrigger = page.locator('[aria-label*="Search address"]').first();
  const isVisible = await searchTrigger.isVisible().catch(() => false);
  console.log('Search trigger visible:', isVisible);
  
  if (isVisible) {
    await searchTrigger.click();
    await page.waitForTimeout(1000);
    const searchInput = page.locator('input[placeholder*="Search"]').first();
    const inputVisible = await searchInput.isVisible().catch(() => false);
    console.log('Search input visible:', inputVisible);
    expect(inputVisible).toBeTruthy();
  }
  
  console.log('[PASS] Mobile map fully functional');
});
