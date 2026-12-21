/**
 * ============================================================
 * FILE: e2e-verification/frontend-primitives.spec.ts
 * PURPOSE: Behavioral browser regressions for shared frontend corrections.
 *   Exercises actual components in a dev-only fixture plus the guest map.
 * RESPONSIBILITIES:
 *   - Assert hover/toast/export contrast, narrow reflow and modal focus.
 *   - Require a reachable discovery opener without fabricating login state.
 * ARCHITECTURE ROLE: Playwright regression suite, existing test runner.
 * KEY ELEMENTS: themed contrast, confirmation, export and discovery tests.
 * DEPENDENCIES: @playwright/test, @axe-core/playwright, running Vite host.
 * DATA FLOW: Input: local host and synthetic fixture. Output: test assertions.
 * CHANGE NOTES:
 *   - No credentials, auth injectors, real exports or datastore writes.
 *   - axe is supplementary evidence, not a WCAG compliance certification.
 * AI AGENT NOTES:
 *   - Failure must not become conditional or unconditional success.
 *   - Keep all awaited actions and check original reproduction conditions.
 * ============================================================
 */
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const fixture = '/e2e-verification/fixtures/frontend-primitives.html';

for (const theme of ['light', 'dark']) {
  test(`${theme}: primary hover and semantic toast text retain AA contrast`, async ({ page }) => {
    await page.goto(`${fixture}?theme=${theme}&toasts=1`);
    await expect(page.getByTestId('primary')).toBeVisible();
    for (const variant of ['primary', 'default']) {
      await page.getByTestId(variant).hover();
      await page.waitForTimeout(250); // Let the real color transition settle.
      const results = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
      expect(results.violations, JSON.stringify(results.violations)).toEqual([]);
    }
    await expect(page.getByRole('button', { name: 'Loading action' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Loading action' })).toHaveAttribute(
      'aria-busy',
      'true'
    );
    await expect(page.getByRole('button', { name: 'Disabled action' })).toBeDisabled();
  });

  test(`${theme}: controlled confirmation restores its ordinary opener`, async ({ page }) => {
    await page.goto(`${fixture}?theme=${theme}`);
    const opener = page.getByRole('button', { name: 'Open confirmation', exact: true });
    await opener.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  for (const viewport of [
    { width: 320, height: 320 },
    { width: 667, height: 320 },
    { width: 1440, height: 900 },
  ]) {
    test(`${theme}: export remains readable and reachable at ${viewport.width}x${viewport.height}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto(`${fixture}?theme=${theme}`);
      await page.getByRole('button', { name: 'Open export fixture', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      const bounds = await dialog.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.y).toBeGreaterThanOrEqual(0);
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height);
      expect(bounds!.width).toBeLessThanOrEqual(viewport.width);
      const results = await new AxeBuilder({ page })
        .include('[role="dialog"]')
        .withRules(['color-contrast'])
        .analyze();
      expect(results.violations, JSON.stringify(results.violations)).toEqual([]);
      const csv = page.getByRole('button', { name: /Export 2 records as CSV/ });
      await csv.scrollIntoViewIfNeeded();
      await csv.click();
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(page.locator('output')).toHaveText('selected:csv');
    });
  }
}

for (const width of [320, 390, 768]) {
  test(`discovery opens and restores keyboard focus at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 568 });
    await page.goto(`${fixture}?layout=1`);
    const opener = page.getByRole('button', { name: 'Open discovery panel', exact: true });
    await expect(opener).toBeVisible();
    await opener.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Discovery & Intelligence' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Fixture layer' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Discovery & Intelligence' })).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(page.getByRole('button', { name: 'Canvas action' })).toBeVisible();
  });
}

test('guest map exposes narrow discovery without authenticated fixtures', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app/map');
  await expect(
    page.getByRole('region', { name: 'Interactive Spatial Intelligence Map', exact: true })
  ).toBeVisible({ timeout: 45000 });
  await page.getByRole('button', { name: 'Open discovery panel', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Discovery & Intelligence' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Discovery & Intelligence' })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Open discovery panel', exact: true })
  ).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const width of [320, 1440]) {
  test(`mode menus escape clipping and preserve callbacks at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 568 });
    await page.goto(`${fixture}?toolbar=1`);
    const select = page.getByRole('button', { name: /Select and inspect parcels/ });
    await select.click();
    const single = page.getByRole('menuitem', { name: 'Single Parcel', exact: true });
    await expect(single).toBeVisible();
    expect(
      await single.evaluate((element) => {
        const r = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })
    ).toBe(true);
    await page.getByRole('menuitem', { name: 'Box Rectangle', exact: true }).click();
    await expect(page.locator('output')).toHaveText('box:select');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(select).toBeFocused();
    const draw = page.getByRole('button', { name: 'Draw and annotate boundary', exact: true });
    await draw.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'Point Marker', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(draw).toBeFocused();
    await draw.press('Enter');
    const lineMode = page.getByRole('menuitem', { name: 'Line / Distance', exact: true });
    await page.keyboard.press('ArrowDown');
    await expect(lineMode).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('output')).toHaveText('box:draw_line_string');
    await expect(draw).toBeFocused();
  });
}
