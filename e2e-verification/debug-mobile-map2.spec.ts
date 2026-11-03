import { test, expect } from '@playwright/test';

const BASE = 'https://capewise-fd-dev.web.app';

test('mobile map load button', async ({ page }) => {
  await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  
  // Look for "Load the interactive map" button
  const loadBtn = page.locator('text=Load the interactive map').first();
  const isVisible = await loadBtn.isVisible().catch(() => false);
  console.log('Load button visible:', isVisible);
  
  if (isVisible) {
    await loadBtn.click();
    await page.waitForTimeout(5000);
    
    const canvas = page.locator('canvas.maplibregl-canvas').first();
    const canvasVis = await canvas.isVisible().catch(() => false);
    console.log('Canvas visible after load click:', canvasVis);
    
    await page.screenshot({ path: '/tmp/mobile-map-loaded.png', fullPage: true });
    console.log('Screenshot saved');
  }
});
