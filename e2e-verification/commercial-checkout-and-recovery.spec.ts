/**
 * ============================================================
 * FILE: e2e-verification/commercial-checkout-and-recovery.spec.ts
 * PURPOSE:
 *   Deterministic, network-stubbed Playwright E2E tests for CapeWise's
 *   commercial revenue and dossier recovery workflows:
 *   - CommercialSnapshotCheckoutModal (R199/R450 tier selection,
 *     invalid email guard, acknowledgement gate, 409 erf disambiguation,
 *     and checkout session creation)
 *   - /commercial/cancel tier & parcel preservation + retry modal launch
 *   - /commercial/success status polling (PENDING -> PAID, FAILED,
 *     CANCELLED), sealed PDF download, and 401/403 TOKEN_EXPIRED guidance
 *   - /support/report-recovery form prefill, submission, and error handling
 *
 * RESPONSIBILITIES:
 *   - Verify commercial checkout and recovery behavior at desktop & mobile
 *   - Run deterministically without live PayFast or Firebase calls
 *
 * ARCHITECTURE ROLE:
 *   Blocking CI critical-journey spec under `ci-critical-desktop` and
 *   `ci-critical-mobile` Playwright projects.
 *
 * KEY ELEMENTS:
 *   - Checkout modal tier switching, validation, 409 disambiguation
 *   - Cancel retry preservation, success polling + download, recovery form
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
  createMinimalPdfBuffer,
  stubArtifactDownload,
  stubCommercialCheckout,
  stubCommercialLookup,
  stubOrderStatusSequence,
  stubRecoveryRequest,
} from './helpers/criticalJourneyStubs';

test.describe('Commercial Dossier Checkout & Recovery', () => {
  test('checkout modal enforces tier selection, email & acknowledgement guards, 409 erf disambiguation, and creates session', async ({
    page,
  }) => {
    const collector = attachErrorCollectors(page);

    await stubCommercialLookup(page, (url) => {
      const erf = url.searchParams.get('erfNumber');
      const suburb = (url.searchParams.get('suburb') ?? '').trim();
      if (erf === '1029' && !suburb) {
        return {
          status: 409,
          body: {
            error: 'Multiple suburbs match this erf',
            suburbs: ['Claremont', 'Sea Point'],
          },
        };
      }
      return {
        status: 200,
        body: {
          erfNumber: erf || '1029',
          suburb: suburb || 'Claremont',
          sg26Code: 'C01600070000102900000',
          zoning: 'SR1',
          extentM2: 640,
          address: '12 Main Road, Claremont, Cape Town',
        },
      };
    });

    const capturedSessions = await stubCommercialCheckout(page, (payload) => ({
      status: 200,
      body: {
        sessionId: 'sess-fixture-001',
        checkoutUrl: '/commercial/success?session_id=sess-fixture-001',
        amountZar: payload.profile === 'TIER_2_FEASIBILITY' ? 450 : 199,
        profile: (payload.profile as 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY') || 'TIER_1_FACTUAL',
      },
    }));

    await stubOrderStatusSequence(page, [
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

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const buyButton = page.getByRole('button', { name: /Buy instant dossier/i });
    await buyButton.scrollIntoViewIfNeeded();
    await buyButton.click();

    const dialog = page.getByRole('dialog', { name: /Commercial Checkout/i });
    await expect(dialog).toBeVisible();

    const tier1Button = dialog.getByRole('button', {
      name: /Tier 1 — Official Property & Valuation Fact Pack/i,
    });
    const tier2Button = dialog.getByRole('button', {
      name: /Tier 2 — PermitWise Development Feasibility/i,
    });
    await expect(tier1Button).toHaveAttribute('aria-pressed', 'true');
    await expect(tier2Button).toHaveAttribute('aria-pressed', 'false');

    // Switch to Tier 2 (R450) and confirm acknowledgement copy updates
    await tier2Button.click();
    await expect(tier2Button).toHaveAttribute('aria-pressed', 'true');
    await expect(tier1Button).toHaveAttribute('aria-pressed', 'false');
    await expect(dialog.locator('label[for="checkout-acknowledge"]')).toContainText('Tier 2 (R450)');

    // Enter erf number without suburb to exercise 409 disambiguation
    await dialog.locator('#checkout-erf-number').fill('1029');

    const submitButton = dialog.getByRole('button', { name: /Create Checkout Session/i });
    await expect(submitButton).toBeDisabled();

    // Invalid email keeps submit disabled and surfaces inline error copy
    const emailInput = dialog.locator('#checkout-buyer-email');
    await emailInput.fill('not-an-email');
    await expect(dialog.getByText('Enter a valid email address.')).toBeVisible();
    await expect(emailInput).toHaveAttribute('aria-invalid', 'true');
    await expect(submitButton).toBeDisabled();

    // Valid email still requires acknowledgement checkbox
    await emailInput.fill(SYNTHETIC_BUYER_EMAIL);
    await expect(dialog.getByText('Enter a valid email address.')).toBeHidden();
    await expect(submitButton).toBeDisabled();

    // Tick acknowledgement checkbox -> CTA becomes enabled
    await dialog.locator('#checkout-acknowledge').check();
    await expect(submitButton).toBeEnabled();

    // Submit triggers lookup -> 409 disambiguation
    await submitButton.click();
    await expect(dialog.getByText(/Multiple suburbs match erf/i)).toBeVisible();
    const claremontBtn = dialog.getByRole('button', { name: 'Claremont', exact: true });
    const seaPointBtn = dialog.getByRole('button', { name: 'Sea Point', exact: true });
    await expect(claremontBtn).toBeVisible();
    await expect(seaPointBtn).toBeVisible();

    // Select Claremont -> resolves lookup -> creates session -> redirects to /commercial/success
    await claremontBtn.click();
    await expect(page).toHaveURL(/\/commercial\/success\?session_id=sess-fixture-001/);

    expect(capturedSessions).toHaveLength(1);
    expect(capturedSessions[0]).toMatchObject({
      profile: 'TIER_2_FEASIBILITY',
      erfNumber: '1029',
      suburb: 'Claremont',
      buyerEmail: SYNTHETIC_BUYER_EMAIL,
    });
    expect(collector.pageErrors).toEqual([]);
  });

  test('/commercial/cancel preserves erf, suburb, and R450 tier and launches retry modal', async ({
    page,
  }) => {
    const collector = attachErrorCollectors(page);

    await page.goto(
      '/commercial/cancel?erfNumber=1029&suburb=Claremont&profile=TIER_2_FEASIBILITY',
      { waitUntil: 'domcontentloaded' },
    );

    await expect(page.getByRole('heading', { name: /Your checkout was cancelled/i })).toBeVisible();
    await expect(page.getByText('Erf 1029')).toBeVisible();
    await expect(page.getByText('Claremont')).toBeVisible();
    await expect(page.getByText('Tier 2 (R450)')).toBeVisible();

    await page.getByRole('button', { name: /Retry checkout/i }).click();

    const dialog = page.getByRole('dialog', { name: /Commercial Checkout/i });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('1029')).toBeVisible();
    await expect(dialog.getByText('Claremont')).toBeVisible();
    const tier2Button = dialog.getByRole('button', {
      name: /Tier 2 — PermitWise Development Feasibility/i,
    });
    await expect(tier2Button).toHaveAttribute('aria-pressed', 'true');
    expect(collector.pageErrors).toEqual([]);
  });

  test('/commercial/success polls PENDING to PAID and downloads sealed PDF', async ({ page }) => {
    const collector = attachErrorCollectors(page);
    const pdfBuffer = createMinimalPdfBuffer('Erf 1029 Claremont Sealed Dossier');

    const statusStub = await stubOrderStatusSequence(page, [
      { status: 200, body: { status: 'PENDING' } },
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

    await stubArtifactDownload(page, () => ({
      status: 200,
      pdfBuffer,
    }));

    await page.goto('/commercial/success?session_id=sess-poll-001', {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      page.getByRole('heading', { name: /Finalising your sealed PDF dossier/i }),
    ).toBeVisible();

    // Poll interval is 3s; wait for transition to PAID ready state
    await expect(page.getByRole('heading', { name: /Your sealed PDF is ready/i })).toBeVisible({
      timeout: 10000,
    });
    expect(statusStub.getCallCount()).toBeGreaterThanOrEqual(2);
    await expect(page.getByText(SYNTHETIC_SHORT_CODE)).toBeVisible();
    await expect(page.getByText(SYNTHETIC_SEAL_ID)).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Download Sealed PDF Dossier/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain(SYNTHETIC_SHORT_CODE);
    await expect(page.getByRole('heading', { name: /Dossier downloaded/i })).toBeVisible();
    expect(collector.pageErrors).toEqual([]);
  });

  test('/commercial/success handles FAILED, CANCELLED, and 401/403 TOKEN_EXPIRED states', async ({
    page,
  }) => {
    const collector = attachErrorCollectors(page);

    // 1. FAILED order status
    await stubOrderStatusSequence(page, [{ status: 200, body: { status: 'FAILED' } }]);
    await page.goto('/commercial/success?session_id=sess-failed-001', {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByRole('alert')).toContainText(
      /This payment could not be completed and no dossier was issued/i,
    );

    // 2. CANCELLED order status
    await page.unroute('**/api/commercial/orders/*/status');
    await stubOrderStatusSequence(page, [{ status: 200, body: { status: 'CANCELLED' } }]);
    await page.goto('/commercial/success?session_id=sess-cancelled-001', {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByRole('alert')).toContainText(
      /This payment was cancelled and no dossier was issued/i,
    );

    // 3. 401 TOKEN_EXPIRED on download directs user to /support/report-recovery
    await stubArtifactDownload(page, () => ({
      status: 401,
      jsonBody: {
        code: 'TOKEN_EXPIRED',
        error: 'Download link expired.',
      },
    }));

    await page.goto(
      `/commercial/success?token=${SYNTHETIC_ENTITLEMENT_TOKEN}&sealId=${SYNTHETIC_SEAL_ID}&shortCode=${SYNTHETIC_SHORT_CODE}`,
      { waitUntil: 'domcontentloaded' },
    );
    await expect(page.getByRole('heading', { name: /Your sealed PDF is ready/i })).toBeVisible();
    await page.getByRole('button', { name: /Download Sealed PDF Dossier/i }).click();

    await expect(page.getByRole('alert')).toContainText(/24-hour download link has expired/i);
    const recoveryLink = page.getByRole('link', { name: /Go to Report Recovery/i });
    await expect(recoveryLink).toBeVisible();
    await expect(recoveryLink).toHaveAttribute(
      'href',
      `/support/report-recovery?sealId=${encodeURIComponent(SYNTHETIC_SEAL_ID)}&reason=TOKEN_EXPIRED`,
    );

    // Follow recovery link to /support/report-recovery
    await recoveryLink.click();
    await expect(page).toHaveURL(/\/support\/report-recovery\?sealId=.*reason=TOKEN_EXPIRED/);
    expect(collector.pageErrors).toEqual([]);
  });

  test('/support/report-recovery prefills expired seal, submits recovery request, and handles errors', async ({
    page,
  }) => {
    const collector = attachErrorCollectors(page);
    let failNext = true;

    const captured = await stubRecoveryRequest(page, () => {
      if (failNext) {
        failNext = false;
        return {
          status: 429,
          body: { error: 'Too many recovery attempts. Please wait before retrying.' },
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

    await page.goto(
      `/support/report-recovery?sealId=${SYNTHETIC_SHORT_CODE}&reason=TOKEN_EXPIRED`,
      { waitUntil: 'domcontentloaded' },
    );

    await expect(page.getByRole('heading', { name: /Recover your sealed PDF dossier/i })).toBeVisible();
    await expect(page.getByText(/previous download link has expired/i)).toBeVisible();
    await expect(page.locator('#recovery-seal-id')).toHaveValue(SYNTHETIC_SHORT_CODE);

    const submitButton = page.getByRole('button', { name: /Request fresh download link/i });
    await expect(submitButton).toBeDisabled();

    await page.locator('#recovery-email').fill(SYNTHETIC_BUYER_EMAIL);
    await expect(submitButton).toBeEnabled();

    // First submit returns error -> alert visible, inputs remain editable
    await submitButton.click();
    await expect(page.getByRole('alert')).toContainText(/Too many recovery attempts/i);
    await expect(page.locator('#recovery-email')).toHaveValue(SYNTHETIC_BUYER_EMAIL);

    // Second submit succeeds -> uniform confirmation status
    await submitButton.click();
    await expect(page.getByRole('heading', { name: /Recovery request received/i })).toBeVisible();
    await expect(
      page.getByText(/If a completed purchase matches that email address and seal code/i),
    ).toBeVisible();

    expect(captured).toHaveLength(2);
    expect(captured[1]).toEqual({
      buyerEmail: SYNTHETIC_BUYER_EMAIL,
      sealId: SYNTHETIC_SHORT_CODE,
    });
    expect(collector.pageErrors).toEqual([]);
  });
});
