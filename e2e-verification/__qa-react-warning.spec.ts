/**
 * FILE: e2e-verification/__qa-react-warning.spec.ts
 * PURPOSE: Capture full text/stack of the React state-update warning on /app/map
 *          to trace its source file and root cause.
 */
import { test, expect } from '@playwright/test';

const BASE = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3005';

test('capture React warning stack', async ({ page }) => {
  const warnings: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'warning' || msg.type() === 'error') {
      const t = msg.text();
      if (t.includes('has not mounted yet') || t.includes('Warning:')) {
        warnings.push(t);
        // try to capture any stack from console args
        try {
          const args = msg.args();
          for (const a of args) {
            warnings.push('ARG: ' + String(a));
          }
        } catch {}
      }
    }
  });
  page.on('pageerror', (err) => warnings.push('PAGE ERROR: ' + err.message));

  await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#app-root-container')).toBeVisible({ timeout: 25000 });
  await page.waitForTimeout(4000);
  console.log('\n=== REACT WARNINGS ===');
  console.log(JSON.stringify(warnings, null, 2));
});
