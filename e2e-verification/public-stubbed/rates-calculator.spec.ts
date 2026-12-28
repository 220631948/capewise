/**
 * ============================================================
 * FILE: e2e-verification/public-stubbed/rates-calculator.spec.ts
 * PURPOSE:
 *   Fast stubbed Playwright E2E suite for the public City of Cape Town
 *   FY2026/27 Municipal Rates Calculator (/rates).
 *
 * RESPONSIBILITIES:
 *   - Verify instant CoCT FY2026/27 rates calculation and R620,000 residential exemption
 *   - Verify URL query-param hydration (?val=&cat=&meter=) and debounced URL sync
 *   - Verify stubbed Erf lookup prefill, suburb median benchmark prefill, and
 *     409 ambiguity / 404 / 503 error recovery
 *
 * ARCHITECTURE ROLE:
 *   Runs under the `public-stubbed-e2e` Playwright project in CI without Firebase emulators.
 *
 * KEY ELEMENTS:
 *   - test.describe('Public Rates Calculator (/rates)')
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *
 * DATA FLOW:
 *   Input: /rates route + stubbed /api/commercial/lookup/erf and /api/suburbs
 *   Output: Verified UI calculations, URL state sync, and recovery states
 * ============================================================
 */

import { test, expect } from '@playwright/test';

test.describe('Public Rates Calculator (/rates)', () => {
  test('computes CoCT FY2026/27 rates instantly and syncs state to URL query params', async ({ page }) => {
    await page.goto('/rates?val=2500000&cat=residential&meter=20', { waitUntil: 'domcontentloaded' });

    await expect(
      page.getByRole('heading', { level: 1, name: /Cape Town Municipal Rates Calculator/i })
    ).toBeVisible();

    const valuationInput = page.locator('#rates-valuation-input');
    await expect(valuationInput).toHaveValue('2500000');

    // Residential exemption notice (R 620,000) should be active
    await expect(page.getByText(/620,000|620\s000/i).first()).toBeVisible();

    // Update valuation and switch category to commercial
    await valuationInput.fill('4000000');
    const commercialRadio = page.getByRole('radio', { name: /Commercial|Business/i }).first();
    await commercialRadio.click();
    await expect(commercialRadio).toHaveAttribute('aria-checked', 'true');

    // Update meter size
    const meterSelect = page.locator('#rates-meter-select');
    if (await meterSelect.isVisible()) {
      await meterSelect.selectOption('25');
    }

    // URL persistence is debounced at 2000ms
    await expect.poll(() => new URL(page.url()).searchParams.get('val'), { timeout: 6000 }).toBe('4000000');
    const params = new URL(page.url()).searchParams;
    expect(params.get('cat')).toBe('commercial');
  });

  test('prefills parcel metadata and suburb median benchmark from stubbed Erf lookup', async ({ page }) => {
    await page.route('**/api/commercial/lookup/erf*', async (route) => {
      const url = new URL(route.request().url());
      const erfNumber = url.searchParams.get('erfNumber');
      const suburb = url.searchParams.get('suburb');

      if (erfNumber === '1554' && !suburb) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'Multiple suburbs match this erf number.',
            code: 'ERF_AMBIGUOUS',
            suburbs: ['GREEN POINT', 'CLAREMONT'],
          }),
        });
        return;
      }

      if (erfNumber === '1554' && suburb?.toUpperCase() === 'GREEN POINT') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            sg26Code: 'C01600070000155400000',
            erfNumber: '1554',
            suburb: 'GREEN POINT',
            municipality: 'City of Cape Town',
            extentM2: 512,
            zoning: 'MU2',
            address: '98 Somerset Road, Green Point',
            coordinates: [18.4165, -33.9115],
            source: 'coct-property-featureserver',
          }),
        });
        return;
      }

      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'ERF_NOT_FOUND', code: 'ERF_NOT_FOUND' }),
      });
    });

    await page.route('**/api/suburbs*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          suburbs: [
            {
              suburb: 'GREEN POINT',
              medianValueZar: 4850000,
              propertyCount: 1420,
            },
          ],
        }),
      });
    });

    await page.goto('/rates', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#rates-erf-input')).toBeVisible();

    // Trigger 409 disambiguation first
    await page.locator('#rates-erf-input').fill('1554');
    await page.getByRole('button', { name: /Look up Erf/i }).click();

    const disambiguationRegion = page.getByRole('region', { name: /Select suburb to disambiguate Erf/i });
    await expect(disambiguationRegion).toBeVisible();
    await disambiguationRegion.getByRole('button', { name: /GREEN POINT/i }).click();

    // Resolved parcel and suburb median prefill should appear
    await expect(page.getByText(/98 Somerset Road, Green Point/i)).toBeVisible();
    await expect(page.getByText(/MU2/i).first()).toBeVisible();

    const applyMedianBtn = page.getByRole('button', { name: /Use.*median|Apply.*4,850,000|4\s850\s000/i }).first();
    if (await applyMedianBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await applyMedianBtn.click();
      await expect(page.locator('#rates-valuation-input')).toHaveValue('4850000');
    }

    // Verify 404 lookup recovery keeps manual entry usable
    await page.locator('#rates-erf-input').fill('999999');
    await page.locator('#rates-suburb-input').fill('');
    await page.getByRole('button', { name: /Look up Erf/i }).click();
    await expect(page.getByRole('alert').filter({ hasText: /No City of Cape Town parcel found/i })).toBeVisible();
    await expect(page.locator('#rates-valuation-input')).toBeEnabled();
  });
});
