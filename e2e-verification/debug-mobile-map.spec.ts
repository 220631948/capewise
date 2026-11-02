import { test, expect } from '@playwright/test';

const BASE = 'https://capewise-fd-dev.web.app';

test('debug mobile map', async ({ page }) => {
  await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);
  
  console.log('URL:', page.url());
  console.log('Title:', await page.title());
  
  // Check all canvas elements
  const allCanvas = page.locator('canvas');
  const canvasCount = await allCanvas.count();
  console.log('Total canvas elements:', canvasCount);
  
  for (let i = 0; i < canvasCount; i++) {
    const c = allCanvas.nth(i);
    const isVis = await c.isVisible().catch(() => false);
    const box = await c.boundingBox();
    console.log(`Canvas ${i}: visible=${isVis}`, box ? `box=${JSON.stringify(box)}` : 'no box');
  }
  
  // Check for maplibregl elements
  const maplibre = page.locator('.maplibregl-map, .maplibregl-canvas');
  const maplibreCount = await maplibre.count();
  console.log('Maplibre elements:', maplibreCount);
  
  // Get body text
  const bodyText = await page.locator('body').textContent();
  console.log('Body text (first 300):', bodyText?.slice(0, 300));
  
  await page.screenshot({ path: '/tmp/mobile-map-debug.png', fullPage: true });
  console.log('Screenshot saved to /tmp/mobile-map-debug.png');
});
