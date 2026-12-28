/**
 * ============================================================
 * FILE: e2e-verification/error-recovery.spec.ts
 * PURPOSE:
 *   Deterministic, network-stubbed Playwright E2E tests verifying
 *   graceful UI recovery when stubbed API endpoints return HTTP 500
 *   and verifying NotFoundPage heading, document title, and recovery
 *   navigation links on unknown routes.
 *
 * RESPONSIBILITIES:
 *   - Assert HTTP 500 responses keep forms editable and retryable
 *     without uncaught runtime crashes across recovery, rates, verify,
 *     and commercial success pages
 *   - Assert NotFoundPage renders 404 heading, title, and working links
 *     to `/` and `/app/map`
 *
 * ARCHITECTURE ROLE:
 *   Blocking CI critical-journey spec under `ci-critical-desktop` and
 *   `ci-critical-mobile` Playwright projects.
 *
 * KEY ELEMENTS:
 *   - Stubbed HTTP 500 recovery assertions, NotFoundPage navigation checks
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *   - ./helpers/criticalJourneyStubs
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created as part of deterministic stubbed CI E2E suite.
 * ============================================================
 */
import { test, expect } from '@playwright/test';
import {
  SYNTHETIC_BUYER_EMAIL,
  SYNTHETIC_ENTITLEMENT_TOKEN,
  SYNTHETIC_SEAL_ID,
  SYNTHETIC_SHORT_CODE,
  attachErrorCollectors,
  stubCommercialLookup,
  stubOrderStatusSequence,
  stubRecoveryRequest,
  stubVerifySeal,
} from './helpers/criticalJourneyStubs';

test.describe('API 500 Failure & 404 NotFoundPage Recovery', () => {
  test('recovers gracefully from HTTP 500 across report recovery, rates lookup, seal verification, and order polling', async ({
    page,
  }) => {
    const collector = attachErrorCollectors(page);

    // 1. Report recovery HTTP 500 -> keeps inputs editable and succeeds on retry
    let recoveryAttempt = 0;
    await stubRecoveryRequest(page, () => {
      recoveryAttempt += 1;
      if (recoveryAttempt === 1) {
        return {
          status: 500,
          body: { error: 'Temporary server error while processing recovery request.' },
        };
      }
      return {
        status: 200,
        body: {
          message:
            'If a completed purchase matches that email address and seal code, we will send a fresh download link to that email address.',
        },
      };
    });

    await page.goto('/support/report-recovery', { waitUntil: 'domcontentloaded' });
    await page.locator('#recovery-email').fill(SYNTHETIC_BUYER_EMAIL);
    await page.locator('#recovery-seal-id').fill(SYNTHETIC_SHORT_CODE);
    await page.getByRole('button', { name: /Request fresh download link/i }).click();

    await expect(page.getByRole('alert')).toContainText(/Temporary server error/i);
    await expect(page.locator('#recovery-email')).toBeEditable();
    await page.getByRole('button', { name: /Request fresh download link/i }).click();
    await expect(page.getByRole('heading', { name: /Recovery request received/i })).toBeVisible();

    // 2. Rates erf lookup HTTP 500 -> shows error alert while manual calculator stays functional
    await stubCommercialLookup(page, () => ({
      status: 500,
      body: { error: 'Cadastre upstream error' },
    }));
    await page.goto('/rates', { waitUntil: 'domcontentloaded' });
    await page.locator('#rates-erf-input').fill('1029');
    await page.getByRole('button', { name: /Look up Erf/i }).click();

    await expect(page.getByRole('alert')).toContainText(
      /City of Cape Town cadastre lookup is temporarily unavailable/i,
    );
    await page.locator('#rates-valuation-input').fill('3620000');
    await expect(page.getByText(/R\s*1[,\s]753\/mo/)).toBeVisible();

    // 3. Verify seal HTTP 500 -> displays error alert without crashing
    await stubVerifySeal(page, () => ({
      status: 500,
      body: { error: 'Verification registry temporarily unavailable.' },
    }));
    await page.goto(`/verify/${SYNTHETIC_SHORT_CODE}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText(/Verification registry temporarily unavailable/i)).toBeVisible();

    // 4. Order status HTTP 500 on /commercial/success -> Try again recovers to PAID
    await stubOrderStatusSequence(page, [
      { status: 500, body: { error: 'Order status service unavailable.' } },
      {
        status: 200,
        body: {
          status: 'PAID',
          sealId: SYNTHETIC_SEAL_ID,
          shortCode: SYNTHETIC_SHORT_CODE,
          entitlementToken: SYNTHETIC_ENTITLEMENT_TOKEN,
          erfNumber: '1029',
          suburb: 'Claremont',
        },
      },
    ]);
    await page.goto('/commercial/success?session_id=sess-500-retry', {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByRole('alert')).toContainText(/Order status service unavailable/i);
    await page.getByRole('button', { name: /Try again/i }).click();
    await expect(page.getByRole('heading', { name: /Your sealed PDF is ready/i })).toBeVisible();

    expect(collector.pageErrors).toEqual([]);
  });

  test('renders NotFoundPage heading, document title, and working links to / and /app/map on unknown routes', async ({
    page,
  }) => {
    const collector = attachErrorCollectors(page);

    await page.goto('/unknown-route-e2e-verification-404', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Page not found', level: 1 })).toBeVisible();
    await expect(page).toHaveTitle('Page not found — CapeWise GIS');

    const homeLink = page.getByRole('link', { name: /Back to home/i });
    const mapLink = page.getByRole('link', { name: /Open the map/i });
    await expect(homeLink).toHaveAttribute('href', '/');
    await expect(mapLink).toHaveAttribute('href', '/app/map');

    // Verify Back to home navigates cleanly
    await homeLink.click();
    await expect(page).toHaveURL(/\/$/);

    // Return to unknown route and verify Open the map navigates cleanly
    await page.goto('/another-unknown-route-404', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Page not found', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: /Open the map/i }).click();
    await expect(page).toHaveURL(/\/app\/map/);
    await expect(page.locator('header').first()).toBeVisible({ timeout: 15000 });
    expect(collector.pageErrors).toEqual([]);
  });
});
