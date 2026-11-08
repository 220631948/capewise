/**
 * FILE: e2e-verification/__qa-server-check.spec.ts
 * PURPOSE: Confirm dev server on 3005 serves /app/map and /sign-in.
 */
import { test, expect } from '@playwright/test';

const BASE = 'http://localhost:3005';

test('server check: /app/map and /sign-in serve', async ({ page }) => {
  await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#app-root-container')).toBeVisible({ timeout: 25000 });
  console.log('/app/map OK, title:', await page.title());

  await page.goto(`${BASE}/sign-in`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('text=Sign in, h1, button, input')).toBeVisible({ timeout: 15000 });
  console.log('/sign-in OK, title:', await page.title());
});
