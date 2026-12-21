/**
 * ============================================================
 * FILE: e2e-verification/rrp-v4-layout.spec.ts
 * PURPOSE:
 *   Regression coverage for the react-resizable-panels v4 workspace
 *   migration. Exercises desktop drag resizing, reload persistence,
 *   drag-to-collapse, and the edge expand affordance on /app/map.
 *
 * RESPONSIBILITIES:
 *   - Assert the initial left-rail ratio and drag the first Separator.
 *   - Verify `capewise:map:resize` fires during a layout change.
 *   - Reload and confirm the persisted layout survives.
 *   - Collapse via drag, expand via the edge button, and assert recovery.
 *
 * ARCHITECTURE ROLE:
 *   Browser-level verification for WorkspacePanelLayout; complements the
 *   broader S0-S12 composition suite without duplicating its screenshots.
 *
 * KEY ELEMENTS:
 *   - Single Playwright test using the shared emulator auth helper.
 *
 * DEPENDENCIES:
 *   - @playwright/test, ./helpers/auth, seeded Firebase emulators, dev server.
 *
 * DATA FLOW:
 *   Input: seeded super_admin session and /app/map. Output: pass/fail assertions.
 *
 * CHANGE NOTES:
 *   - Uses v4 `[data-group]`, `[data-panel]`, and `[data-separator]` hooks.
 *   - Captures pageerror only; network-console noise is not a layout failure.
 *
 * AI AGENT NOTES:
 *   - Requires `PLAYWRIGHT_BASE_URL` and seeded auth/firestore emulators.
 *   - Keep assertions behavioral; avoid pixel snapshots for panel geometry.
 * ============================================================
 */
import { test, expect } from '@playwright/test';
import { BASE, signInViaUi } from './helpers/auth';

test('react-resizable-panels v4 drag, collapse, expand, and persistence', async ({ page }) => {
  test.setTimeout(120_000);

  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));

  await signInViaUi(page, 'super_admin', { capewise_browse_mode: 'general' });
  await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-group]').first().waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(1_500);

  const group = page.locator('[data-group]').first();
  const leftPanel = page.locator('[data-panel][id="left-discovery"]');
  const leftSeparator = page.locator('[data-separator]').first();

  const groupBox = await group.boundingBox();
  const before = await leftPanel.boundingBox();
  expect(groupBox).not.toBeNull();
  expect(before).not.toBeNull();
  if (!groupBox || !before) throw new Error('Layout boxes unavailable');

  const initialRatio = before.width / groupBox.width;
  expect(initialRatio).toBeGreaterThan(0.14);
  expect(initialRatio).toBeLessThan(0.36);

  await page.evaluate(() => {
    (window as Window & { __capewiseResizeCount?: number }).__capewiseResizeCount = 0;
    window.addEventListener('capewise:map:resize', () => {
      const target = window as Window & { __capewiseResizeCount?: number };
      target.__capewiseResizeCount = (target.__capewiseResizeCount ?? 0) + 1;
    });
  });

  const separatorBox = await leftSeparator.boundingBox();
  if (!separatorBox) throw new Error('Separator box unavailable');
  const separatorY = separatorBox.y + separatorBox.height / 2;
  await page.mouse.move(separatorBox.x + separatorBox.width / 2, separatorY);
  await page.mouse.down();
  await page.mouse.move(separatorBox.x + 100, separatorY, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(500);

  const afterDrag = await leftPanel.boundingBox();
  if (!afterDrag) throw new Error('Left panel box unavailable after drag');
  expect(afterDrag.width).toBeGreaterThan(before.width + 40);

  const resizeCount = await page.evaluate(
    () => (window as Window & { __capewiseResizeCount?: number }).__capewiseResizeCount ?? 0
  );
  expect(resizeCount).toBeGreaterThan(0);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('[data-group]').first().waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(1_000);
  const afterReload = await leftPanel.boundingBox();
  if (!afterReload) throw new Error('Left panel box unavailable after reload');
  expect(Math.abs(afterReload.width - afterDrag.width)).toBeLessThan(12);

  const reloadSeparator = await leftSeparator.boundingBox();
  if (!reloadSeparator) throw new Error('Separator box unavailable after reload');
  await page.mouse.move(
    reloadSeparator.x + reloadSeparator.width / 2,
    reloadSeparator.y + reloadSeparator.height / 2
  );
  await page.mouse.down();
  await page.mouse.move(reloadSeparator.x - 500, reloadSeparator.y + reloadSeparator.height / 2, {
    steps: 12,
  });
  await page.mouse.up();
  await page.waitForTimeout(500);

  const expandDiscovery = page.getByRole('button', { name: 'Expand Discovery Rail' });
  await expect(expandDiscovery).toBeVisible({ timeout: 5_000 });
  const collapsedWidth = (await leftPanel.boundingBox())?.width ?? -1;
  expect(collapsedWidth).toBeLessThan(2);

  await expandDiscovery.click();
  await page.waitForTimeout(750);

  const expandedAgain = await leftPanel.boundingBox();
  if (!expandedAgain) throw new Error('Left panel box unavailable after expand');
  expect(expandedAgain.width).toBeGreaterThan(100);
  await expect(expandDiscovery).toBeHidden({ timeout: 5_000 });
  await expect(leftSeparator).toBeEnabled();

  expect(pageErrors).toEqual([]);
});
