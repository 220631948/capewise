/**
 * ============================================================
 * FILE: e2e-verification/public-stubbed/commercial-recovery-and-errors.spec.ts
 * PURPOSE:
 *   Fast stubbed Playwright E2E suite covering commercial cancel retry,
 *   report link recovery, API 500 UI recovery, and NotFoundPage (404) links.
 *
 * RESPONSIBILITIES:
 *   - Verify /commercial/cancel displays parcel/tier summary and opens checkout modal on retry
 *   - Verify /support/report-recovery handles expired-token context, validation,
 *     API 500 error recovery, and uniform confirmation on 200 retry
 *   - Verify unknown routes render NotFoundPage with working navigation links
 *
 * ARCHITECTURE ROLE:
 *   Runs under the `public-stubbed-e2e` Playwright project in CI without Firebase emulators.
 *
 * KEY ELEMENTS:
 *   - test.describe('Commercial Cancel, Report Recovery, API 500 & 404')
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *
 * DATA FLOW:
 *   Input: /commercial/cancel, /support/report-recovery, unknown route
 *   Output: Verified modal retry, 500->200 recovery, and 404 navigation
 * ============================================================
 */

import { test, expect } from '@playwright/test';

test.describe('Commercial Cancel, Report Recovery, API 500 & 404', () => {
  test('/commercial/cancel displays parcel & tier summary and opens retry checkout modal', async ({ page }) => {
    await page.goto('/commercial/cancel?erfNumber=1554&suburb=Green%20Point&profile=TIER_2_FEASIBILITY', {
      waitUntil: 'domcontentloaded',
    });

    await expect(page.getByRole('heading', { name: /Your checkout was cancelled/i })).toBeVisible();
    await expect(page.getByText(/Erf 1554/i)).toBeVisible();
    await expect(page.getByText(/Green Point/i)).toBeVisible();
    await expect(page.getByText(/R\s?450/i).first()).toBeVisible();

    await page.getByRole('button', { name: /Retry checkout/i }).click();

    const modal = page.getByRole('dialog', { name: /Commercial Checkout/i });
    await expect(modal).toBeVisible();
    await expect(modal.getByText('1554', { exact: true })).toBeVisible();
    await expect(modal.getByText('Green Point', { exact: true })).toBeVisible();
    await expect(modal.getByRole('button', { name: /Tier 2.*R450/i })).toHaveAttribute('aria-pressed', 'true');
    await expect(modal.locator('#checkout-buyer-email')).toBeVisible();

    await modal.getByRole('button', { name: /Close checkout modal/i }).click();
    await expect(modal).toBeHidden();

    // Verify recovery links are present
    await expect(page.getByRole('link', { name: /Return to Map/i })).toHaveAttribute('href', '/app/map');
    await expect(page.getByRole('link', { name: /Back to Home/i })).toHaveAttribute('href', '/');
  });

  test('/support/report-recovery handles expired-link banner, API 500 recovery, and success confirmation', async ({ page }) => {
    let attemptCount = 0;

    await page.route('**/api/commercial/recovery/request', async (route) => {
      attemptCount += 1;
      if (attemptCount === 1) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Temporary recovery service outage. Please try again.' }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          message:
            'If a completed purchase matches that email address and seal code, we will send a fresh download link to that email address.',
        }),
      });
    });

    await page.goto('/support/report-recovery?sealId=CW-1554ABCD&reason=TOKEN_EXPIRED', {
      waitUntil: 'domcontentloaded',
    });

    await expect(page.getByRole('heading', { name: /Recover your sealed PDF dossier/i })).toBeVisible();
    await expect(page.getByText(/24-hour entitlement window/i)).toBeVisible();
    await expect(page.locator('#recovery-seal-id')).toHaveValue('CW-1554ABCD');

    const submitBtn = page.getByRole('button', { name: /Request fresh download link/i });
    await expect(submitBtn).toBeDisabled();

    await page.locator('#recovery-email').fill('buyer@example.com');
    await expect(submitBtn).toBeEnabled();

    // First attempt returns API 500 -> accessible alert displayed without crashing
    await submitBtn.click();
    await expect(page.getByRole('alert')).toContainText(/Temporary recovery service outage/i);

    // Retry returns 200 -> uniform confirmation rendered
    await submitBtn.click();
    await expect(page.getByRole('heading', { name: /Recovery request received/i })).toBeVisible();
    await expect(page.getByText(/send a fresh download link to that email address/i)).toBeVisible();
    expect(attemptCount).toBe(2);
  });

  test('unknown route renders NotFoundPage with working home and map links', async ({ page }) => {
    await page.goto('/this-route-does-not-exist-e2e', { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('404', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Page not found/i })).toBeVisible();
    await expect(page).toHaveTitle(/Page not found/i);

    const homeLink = page.getByRole('link', { name: /Back to home/i });
    const mapLink = page.getByRole('link', { name: /Open the map/i });
    await expect(homeLink).toHaveAttribute('href', '/');
    await expect(mapLink).toHaveAttribute('href', '/app/map');

    await homeLink.click();
    await expect(page).toHaveURL(/\/$/);
  });
});
