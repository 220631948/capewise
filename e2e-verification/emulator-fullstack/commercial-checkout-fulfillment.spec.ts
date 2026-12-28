/**
 * ============================================================
 * FILE: e2e-verification/emulator-fullstack/commercial-checkout-fulfillment.spec.ts
 * PURPOSE:
 *   Fullstack Firebase Auth + Firestore emulator E2E suite for authenticated
 *   R199/R450 commercial checkout, /commercial/success Firestore order polling,
 *   and verifiable seal lookup on /verify/:sealId.
 *
 * RESPONSIBILITIES:
 *   - Reset seeded emulator state before tests
 *   - Authenticate seeded standard_user against Firebase Auth emulator
 *   - Verify CommercialSnapshotCheckoutModal prefills authenticated user email
 *   - Exercise live Express POST /api/commercial/checkout/snapshot for R199
 *     (TIER_1_FACTUAL) and R450 (TIER_2_FEASIBILITY) under MOCK_PAYFAST=true
 *     so no external PayFast redirects occur
 *   - Verify /commercial/success polls live GET /api/commercial/orders/:ref/status
 *     against Firestore emulator (PENDING -> PAID once order & seal are recorded)
 *   - Verify the issued seal ID resolves on live /verify/:sealId against Firestore
 *
 * ARCHITECTURE ROLE:
 *   Runs under `emulator-fullstack-e2e` with Auth (:9099) and Firestore (:18080) emulators.
 *
 * KEY ELEMENTS:
 *   - test.describe('Emulator Fullstack — Authenticated commercial checkout & polling')
 *
 * DEPENDENCIES:
 *   - @playwright/test, node:crypto, ../helpers/auth
 *
 * DATA FLOW:
 *   Input: Auth emulator user + live Express checkout/status/verify endpoints + Firestore emulator
 *   Output: Verified R199/R450 checkout sessions, PENDING->PAID order polling, and seal verification
 * ============================================================
 */

import { createHash, createHmac } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { SEEDED_ACCOUNTS, resetEmulatorSeed, signInViaUi } from '../helpers/auth';

const FIRESTORE_EMULATOR_BASE = 'http://127.0.0.1:18080/v1/projects/capewise-fd-dev/databases/(default)/documents';

function buildSignedEntitlementToken(params: {
  sealId: string;
  buyerEmail: string;
  sg26: string;
  profile: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
  secretKey: string;
}): string {
  const payload = JSON.stringify({
    sealId: params.sealId,
    buyerEmail: params.buyerEmail.toLowerCase().trim(),
    expiresAt: Date.now() + 24 * 3600 * 1000,
    sg26: params.sg26,
    profile: params.profile,
  });
  const encodedPayload = Buffer.from(payload).toString('base64url');
  const signature = createHmac('sha256', params.secretKey)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

async function seedPaidOrderAndSealInFirestoreEmulator(params: {
  sessionId: string;
  pspReference: string;
  buyerEmail: string;
  erfNumber: string;
  suburb: string;
  sg26: string;
  profile: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
  amountZar: number;
}): Promise<{ sealId: string; shortCode: string; entitlementToken: string }> {
  const sealId = createHash('sha256').update(`e2e-seal-${params.sessionId}`).digest('hex');
  const shortCode = `CW-${sealId.slice(0, 8).toUpperCase()}`;
  const secretKey = process.env.PAYMENT_HMAC_SECRET || 'emulator-test-hmac-secret-key';
  const entitlementToken = buildSignedEntitlementToken({
    sealId,
    buyerEmail: params.buyerEmail,
    sg26: params.sg26,
    profile: params.profile,
    secretKey,
  });
  const nowIso = new Date().toISOString();

  // 1. Write report_seals/{sealId} document to Firestore emulator
  const sealRes = await fetch(
    `${FIRESTORE_EMULATOR_BASE}/report_seals?documentId=${encodeURIComponent(sealId)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({
        fields: {
          id: { stringValue: sealId },
          shortCode: { stringValue: shortCode },
          parcelId: { stringValue: params.sg26 },
          erfNumber: { stringValue: params.erfNumber },
          allotmentArea: { stringValue: params.suburb },
          zoningCode: { stringValue: 'MU2' },
          valuationZar: { integerValue: '4850000' },
          profileType: { stringValue: params.profile },
          artifactSha256: { stringValue: sealId },
          issuedAt: { stringValue: nowIso },
          createdAt: { stringValue: nowIso },
          schemeDateVersion: { stringValue: '2026-07-01' },
          status: { stringValue: 'active' },
        },
      }),
    },
  );
  expect(sealRes.ok).toBe(true);

  // 2. Write commercial_transactions/{pspReference} document to Firestore emulator
  const txRes = await fetch(
    `${FIRESTORE_EMULATOR_BASE}/commercial_transactions?documentId=${encodeURIComponent(params.pspReference)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({
        fields: {
          pspReference: { stringValue: params.pspReference },
          sessionId: { stringValue: params.sessionId },
          amountZar: { integerValue: String(params.amountZar) },
          buyerEmail: { stringValue: params.buyerEmail },
          erfNumber: { stringValue: params.erfNumber },
          suburb: { stringValue: params.suburb },
          sg26: { stringValue: params.sg26 },
          profile: { stringValue: params.profile },
          status: { stringValue: 'PAID' },
          sealId: { stringValue: sealId },
          shortCode: { stringValue: shortCode },
          entitlementToken: { stringValue: entitlementToken },
          paidAt: { stringValue: nowIso },
          expiresAt: { stringValue: new Date(Date.now() + 24 * 3600 * 1000).toISOString() },
        },
      }),
    },
  );
  expect(txRes.ok).toBe(true);

  return { sealId, shortCode, entitlementToken };
}

test.describe('Emulator Fullstack — Authenticated commercial checkout & polling', () => {
  test.beforeEach(() => {
    resetEmulatorSeed();
  });

  test('prefills signed-in email, creates live R199 & R450 sessions, polls Firestore PENDING->PAID, and verifies seal', async ({ page }) => {
    await signInViaUi(page, 'standard_user');

    // Stub only the external CoCT ArcGIS lookup so CI never depends on external municipal uptime
    await page.route('**/api/commercial/lookup/erf*', async (route) => {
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
    });

    // Verify R199 (TIER_1_FACTUAL) live checkout session via API directly first
    const r199Res = await page.request.post('/api/commercial/checkout/snapshot', {
      data: {
        profile: 'TIER_1_FACTUAL',
        erfNumber: '1554',
        suburb: 'GREEN POINT',
        sg26: 'C01600070000155400000',
        buyerEmail: SEEDED_ACCOUNTS.standard_user.email,
        returnUrl: `${new URL(page.url()).origin}/commercial/success`,
        cancelUrl: `${new URL(page.url()).origin}/commercial/cancel`,
      },
    });
    expect(r199Res.status()).toBe(200);
    const r199Body = (await r199Res.json()) as { amountZar?: number; profile?: string; isMock?: boolean };
    expect(r199Body.amountZar).toBe(199);
    expect(r199Body.profile).toBe('TIER_1_FACTUAL');
    expect(r199Body.isMock).toBe(true);

    // Drive full browser UI flow for R450 (TIER_2_FEASIBILITY) checkout via /commercial/cancel retry modal
    await page.goto('/commercial/cancel?erfNumber=1554&suburb=Green%20Point&profile=TIER_2_FEASIBILITY', {
      waitUntil: 'domcontentloaded',
    });
    await page.getByRole('button', { name: /Retry checkout/i }).click();

    const modal = page.getByRole('dialog', { name: /Commercial Checkout/i });
    await expect(modal).toBeVisible();

    // Authenticated user email must be prefilled automatically
    await expect(modal.locator('#checkout-buyer-email')).toHaveValue(SEEDED_ACCOUNTS.standard_user.email);

    // Acknowledge disclaimer and submit to live POST /api/commercial/checkout/snapshot
    await modal.locator('#checkout-acknowledge').check();

    let checkoutData: {
      sessionId: string;
      checkoutUrl: string;
      amountZar: number;
      profile: string;
    } | null = null;
    let checkoutStatus = 0;

    // Pass-through route observer: hits the real Express backend and reads the JSON body
    // before the browser immediately navigates to checkoutUrl.
    await page.route('**/api/commercial/checkout/snapshot', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      const response = await route.fetch();
      checkoutStatus = response.status();
      checkoutData = (await response.json()) as {
        sessionId: string;
        checkoutUrl: string;
        amountZar: number;
        profile: string;
      };
      await route.fulfill({ response });
    });

    await modal.getByRole('button', { name: /Create Checkout Session/i }).click();

    // MockPaymentProvider redirects locally to /commercial/success?session_id=...&ref=...
    await page.waitForURL(/\/commercial\/success\?.*session_id=/, { timeout: 15000 });
    await page.unroute('**/api/commercial/checkout/snapshot');

    expect(checkoutStatus).toBe(200);
    expect(checkoutData).not.toBeNull();
    expect(checkoutData!.amountZar).toBe(450);
    expect(checkoutData!.profile).toBe('TIER_2_FEASIBILITY');
    expect(checkoutData!.checkoutUrl).toContain('/commercial/success');

    const successUrl = new URL(page.url());
    const sessionId = successUrl.searchParams.get('session_id') || checkoutData!.sessionId;
    const pspReference = successUrl.searchParams.get('ref') || `ord_${sessionId}`;

    // Initially Firestore has no PAID transaction yet -> live polling renders PENDING state
    await expect(page.getByRole('heading', { name: /Finalising your sealed PDF dossier/i })).toBeVisible({
      timeout: 10000,
    });

    // Simulate payment webhook fulfillment writing PAID transaction + report_seals doc in Firestore emulator
    const { sealId, shortCode } = await seedPaidOrderAndSealInFirestoreEmulator({
      sessionId,
      pspReference,
      buyerEmail: SEEDED_ACCOUNTS.standard_user.email,
      erfNumber: '1554',
      suburb: 'Green Point',
      sg26: 'C01600070000155400000',
      profile: 'TIER_2_FEASIBILITY',
      amountZar: 450,
    });

    // Polling interval (3s) or manual check transitions page to READY with verifiable seal ID
    await expect(page.getByRole('heading', { name: /Your sealed PDF is ready/i })).toBeVisible({
      timeout: 15000,
    });
    await expect(page.getByText(shortCode)).toBeVisible();
    await expect(page.getByText(sealId)).toBeVisible();

    // Follow public verification link to verify the live Firestore seal record
    await page.getByRole('link', { name: /Verify seal publicly/i }).click();
    await page.waitForURL(new RegExp(`/verify/${sealId}$`), { timeout: 15000 });
    await expect(page.getByText(/Registered — Artifact Bytes Not Checked/i)).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/Green Point/i).first()).toBeVisible();
    await expect(page.getByText(/MU2/i).first()).toBeVisible();
  });
});
