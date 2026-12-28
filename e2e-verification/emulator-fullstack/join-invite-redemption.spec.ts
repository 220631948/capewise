/**
 * ============================================================
 * FILE: e2e-verification/emulator-fullstack/join-invite-redemption.spec.ts
 * PURPOSE:
 *   Fullstack Firebase Auth + Firestore emulator E2E suite for /join
 *   invitation preview and personal-to-organization workspace upgrade redemption.
 *
 * RESPONSIBILITIES:
 *   - Reset seeded emulator state before tests for isolation
 *   - Verify live GET /api/invite/preview against Firestore emulator for
 *     expired, revoked, exhausted, and valid invites
 *   - Authenticate a personal-workspace user against the Firebase Auth emulator
 *   - Verify explicit personal-workspace upgrade confirmation UI
 *   - Redeem via live POST /api/invite/validate, verify customToken exchange
 *     via signInWithCustomToken + refreshCustomClaims, redirect to /app/map,
 *     and confirm Firestore users/{uid}.tenantId transitioned to tenant-alpha
 *
 * ARCHITECTURE ROLE:
 *   Runs under `emulator-fullstack-e2e` with Auth (:9099) and Firestore (:18080) emulators.
 *
 * KEY ELEMENTS:
 *   - test.describe('Emulator Fullstack — /join invite preview & redemption')
 *
 * DEPENDENCIES:
 *   - @playwright/test, ../helpers/auth
 *
 * DATA FLOW:
 *   Input: Seeded Firestore tenant_invites + Auth emulator personal user
 *   Output: Verified live Express -> Firestore writes and custom-token sign-in
 * ============================================================
 */

import { test, expect } from '@playwright/test';
import {
  getEmulatorTestAccount,
  resetEmulatorSeed,
  signInWithCredentials,
} from '../helpers/auth';

const PERSONAL_USER = getEmulatorTestAccount('PERSONAL', {
  email: 'personal-upgrade-e2e@example.local',
  password: 'CHANGE_ME',
  uid: 'dev-personal-upgrade-uid',
});

const FIRESTORE_EMULATOR_BASE = 'http://127.0.0.1:18080/v1/projects/capewise-fd-dev/databases/(default)/documents';

test.describe('Emulator Fullstack — /join invite preview & redemption', () => {
  test.beforeEach(() => {
    resetEmulatorSeed();
  });

  test('renders live Firestore preview states for expired, revoked, and exhausted invites', async ({ page }) => {
    await page.goto('/join?invite=E2E-INVITE-EXPIRED', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /Invitation expired/i })).toBeVisible();

    await page.goto('/join?invite=E2E-INVITE-REVOKED', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /Invitation revoked/i })).toBeVisible();

    await page.goto('/join?invite=E2E-INVITE-EXHAUSTED', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /Invitation already used/i })).toBeVisible();
  });

  test('upgrades a signed-in personal workspace user via live POST /api/invite/validate and custom token exchange', async ({ page }) => {
    await signInWithCredentials(page, PERSONAL_USER, { bypassOnboarding: true });

    await page.goto('/join?invite=E2E-INVITE-UPGRADE', { waitUntil: 'domcontentloaded' });

    // Live GET /api/invite/preview should render Alpha Properties metadata
    await expect(page.getByRole('heading', { name: /Alpha Properties/i })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/Switch from your personal workspace/i)).toBeVisible({ timeout: 15000 });

    // Confirm upgrade and observe live POST /api/invite/validate response
    const validateResponsePromise = page.waitForResponse(
      (res) => res.url().includes('/api/invite/validate') && res.request().method() === 'POST',
      { timeout: 15000 },
    );

    await page.getByRole('button', { name: /Confirm & join Alpha Properties/i }).click();

    const validateResponse = await validateResponsePromise;
    expect(validateResponse.status()).toBe(200);
    const validateBody = (await validateResponse.json()) as {
      success?: boolean;
      tenantId?: string;
      upgradedFromPersonalWorkspace?: boolean;
      customToken?: string;
    };
    expect(validateBody.success).toBe(true);
    expect(validateBody.tenantId).toBe('tenant-alpha');
    expect(validateBody.upgradedFromPersonalWorkspace).toBe(true);
    expect(typeof validateBody.customToken).toBe('string');
    expect((validateBody.customToken || '').length).toBeGreaterThan(20);

    // Browser completes signInWithCustomToken + refreshCustomClaims and lands on /app/map
    await page.waitForURL(/\/app\/map/, { timeout: 20000 });

    // Verify real Express-to-Firestore write in Firestore emulator
    const userDocRes = await fetch(`${FIRESTORE_EMULATOR_BASE}/users/${encodeURIComponent(PERSONAL_USER.uid)}`, {
      headers: { Authorization: 'Bearer owner' },
    });
    expect(userDocRes.ok).toBe(true);
    const userDoc = (await userDocRes.json()) as {
      fields?: { tenantId?: { stringValue?: string }; workspaceType?: { stringValue?: string } };
    };
    expect(userDoc.fields?.tenantId?.stringValue).toBe('tenant-alpha');
    expect(userDoc.fields?.workspaceType?.stringValue).toBe('organization');
  });
});
