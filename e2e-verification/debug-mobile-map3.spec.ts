import { test, expect } from '@playwright/test';

const BASE = 'https://capewise-fd-dev.web.app';

test('mobile map all buttons', async ({ page }) => {
  await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  
  // Get all buttons
  const buttons = page.locator('button');
  const btnCount = await buttons.count();
  console.log('Total buttons:', btnCount);
  
  for (let i = 0; i < btnCount; i++) {
    const btn = buttons.nth(i);
    const text = await btn.textContent();
    const vis = await btn.isVisible().catch(() => false);
    if (vis) {
      console.log(`Button ${i}: "${text?.trim()}"`);
    }
  }
  
  // Also look for any clickable elements with "load" or "map" in text
  const allElements = page.locator('[role="button"], a, [onclick]');
  const elCount = await allElements.count();
  console.log('\\nAll clickable elements:', elCount);
  
  for (let i = 0; i < Math.min(elCount, 30); i++) {
    const el = allElements.nth(i);
    const text = await el.textContent();
    const vis = await el.isVisible().catch(() => false);
    if (vis && text && text.trim().length > 0) {
      console.log(`Element ${i}: "${text.trim()}"`);
    }
  }
});
