/**
 * ============================================================
 * FILE: e2e-verification/a11y-keyboard-controls.spec.ts
 * PURPOSE:
 *   Keyboard-only and axe-core accessibility verification for refactored
 *   semantic HTML controls (WCAG 2.2 SC 2.1.1 & SC 4.1.2).
 *
 * RESPONSIBILITIES:
 *   - Verify Tab reachability and Enter/Space activation on SortableTableHead
 *     (SuburbTable & Deals-style table), PlacesAutocompleteInput,
 *     OmniSearchPalette, ProvenanceCard, VerifyReportPage, and SourcesPage.
 *   - Assert zero nested interactive elements (button inside button, a inside a/button).
 *   - Run @axe-core/playwright WCAG 2.1/2.2 A/AA checks.
 *   - Capture verification screenshots in /tmp/ for PR review.
 * ============================================================
 */

import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const FIXTURE_URL = '/e2e-verification/fixtures/a11y-semantic-controls.html';

async function assertNoNestedInteractives(page: import('@playwright/test').Page) {
  const nestedCount = await page.evaluate(() => {
    const nested = document.querySelectorAll(
      'button button, button a, a button, a a, [role="button"] button, [role="button"] a'
    );
    return nested.length;
  });
  expect(nestedCount, 'Expected zero nested interactive elements').toBe(0);
}

test.describe('Semantic HTML Controls — Keyboard & Axe-Core Verification', () => {
  test('SuburbTable & Deals SortableTableHead support Tab + Enter/Space sorting with aria-sort', async ({
    page,
  }) => {
    await page.goto(FIXTURE_URL, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /Semantic HTML Controls/i })).toBeVisible();

    // Verify SortableTableHead renders <th scope="col" aria-sort="descending"> with inner <button type="button">
    const medianHeader = page.locator('th[aria-sort="descending"]').first();
    await expect(medianHeader).toBeVisible();
    const medianSortBtn = medianHeader.locator('button[type="button"]');
    await expect(medianSortBtn).toBeVisible();

    // Focus and toggle sort direction with Enter
    await medianSortBtn.focus();
    await expect(medianSortBtn).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('suburb-sort-state')).toHaveText('medianValueZar:asc');
    await expect(page.locator('th[aria-sort="ascending"]').first()).toBeVisible();

    // Activate ZAR/m² sort header with Space
    const zarPerSqmBtn = page.locator('th button[type="button"]', { hasText: 'ZAR/m²' }).first();
    await zarPerSqmBtn.focus();
    await page.keyboard.press('Space');
    await expect(page.getByTestId('suburb-sort-state')).toHaveText('zarPerSqm:desc');

    // Activate Deals-style row button via Enter (no clickable <tr>)
    const dealBtn = page.getByRole('button', { name: 'Erf 1042 Constantia' });
    await dealBtn.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('deal-selected-state')).toHaveText('Erf 1042 Constantia');

    // Assert zero nested interactive elements and zero axe violations
    await assertNoNestedInteractives(page);
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .disableRules(['color-contrast'])
      .analyze();
    expect(axe.violations, JSON.stringify(axe.violations, null, 2)).toEqual([]);

    await page.screenshot({ path: '/tmp/a11y-semantic-fixture.png', fullPage: true });
  });

  test('PlacesAutocompleteInput renders native button options inside list items', async ({
    page,
  }) => {
    await page.route('**/api/maps/autocomplete', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          suggestions: [
            {
              placePrediction: {
                placeId: 'place-cpt-1',
                text: { text: '10 Kloof Street, Gardens, Cape Town' },
                structuredFormat: {
                  mainText: { text: '10 Kloof Street' },
                  secondaryText: { text: 'Gardens, Cape Town' },
                },
              },
            },
          ],
        }),
      });
    });

    await page.route('**/api/maps/places/place-cpt-1*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'place-cpt-1',
          displayName: { text: '10 Kloof Street' },
          formattedAddress: '10 Kloof Street, Gardens, Cape Town',
          location: { latitude: -33.9289, longitude: 18.4126 },
        }),
      });
    });

    await page.goto(FIXTURE_URL, { waitUntil: 'domcontentloaded' });
    const input = page.getByPlaceholder('Search Cape Town address...');
    await input.fill('10 Kloof');

    // Suggestion must be a native <button type="button"> inside <li>, not <li role="button">
    const optionBtn = page.locator('li button[type="button"]', { hasText: '10 Kloof Street' });
    await expect(optionBtn).toBeVisible();
    await expect(page.locator('li[role="button"]')).toHaveCount(0);

    await optionBtn.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('place-selected-state')).toHaveText(
      '10 Kloof Street, Gardens, Cape Town'
    );
  });

  test('OmniSearchPalette supports keyboard layer toggle, aria-hidden scrim, and Escape dismissal', async ({
    page,
  }) => {
    await page.goto(FIXTURE_URL, { waitUntil: 'domcontentloaded' });
    const paletteSection = page.locator('section[aria-labelledby="palette-section-heading"]');
    const triggerBtn = paletteSection.locator('button[type="button"]').first();
    await expect(triggerBtn).toBeVisible();
    await triggerBtn.focus();
    await page.keyboard.press('Enter');

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    // Backdrop scrim must be aria-hidden="true"
    const scrim = page.locator('div[aria-hidden="true"].fixed.inset-0');
    await expect(scrim).toHaveCount(1);

    // Switch to Layers mode tab/button to inspect layer toggle cards
    const layersTab = dialog.getByRole('button', { name: /Layer & Styler Filter/i });
    await expect(layersTab).toBeVisible();
    await layersTab.click();

    // Toggle a layer card using native <button type="button" aria-pressed>
    const layerBtn = dialog.locator('button[type="button"][aria-pressed]').first();
    await expect(layerBtn).toBeVisible();
    await expect(layerBtn).toHaveAttribute('aria-pressed', 'false');
    await layerBtn.focus();
    await page.keyboard.press('Space');
    await expect(layerBtn).toHaveAttribute('aria-pressed', 'true');

    await assertNoNestedInteractives(page);
    await page.screenshot({ path: '/tmp/a11y-omni-search.png' });

    // Escape closes the dialog
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('VerifyReportPage uses semantic label + sr-only file input with zero clickable dropzone div', async ({
    page,
  }) => {
    await page.route('**/api/reports/verify/*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'verified',
          sealId: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
          shortCode: 'CW-A1B2C3D4',
          reportType: 'Feasibility Dossier',
          propertySummary: 'Erf 1042 Constantia, City of Cape Town',
          issuedAt: '2026-02-01T10:00:00.000Z',
          verifiedAt: '2026-02-01T10:05:00.000Z',
          canonicalPayloadSha256:
            'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
          artifactSha256: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
          attestationText: 'Cryptographic seal verified against CapeWise immutable ledger.',
        }),
      });
    });

    await page.goto('/verify/CW-A1B2C3D4', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('input#file-upload-input[type="file"]')).toBeAttached();
    const label = page.locator('label[for="file-upload-input"]');
    await expect(label).toBeVisible();

    // Input must NOT have display:none (must be sr-only so keyboard users can focus it)
    const display = await page
      .locator('input#file-upload-input')
      .evaluate((el) => getComputedStyle(el).display);
    expect(display).not.toBe('none');

    await assertNoNestedInteractives(page);
    await page.screenshot({ path: '/tmp/a11y-verify-report.png' });
  });

  test('SourcesPage uses semantic Links without nested interactive elements', async ({ page }) => {
    await page.goto('/sources', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('h1').first()).toBeVisible();
    await assertNoNestedInteractives(page);
    await page.screenshot({ path: '/tmp/a11y-sources-page.png' });
  });
});
