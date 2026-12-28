/**
 * ============================================================
 * FILE: e2e-verification/emulator-fullstack/first-run-onboarding.spec.ts
 * PURPOSE:
 *   Fullstack Firebase Auth + Firestore emulator E2E suite verifying
 *   unbypassed first-run workspace onboarding without setting
 *   `capewise_onboarding_completed` in localStorage.
 *
 * RESPONSIBILITIES:
 *   - Reset seeded emulator state before test
 *   - Sign in as the seeded tenantless user with bypassOnboarding: false
 *   - Confirm localStorage does NOT contain capewise_onboarding_completed
 *   - Navigate to a protected workspace route (/app/projects)
 *   - Verify WorkspaceOnboardingModal appears inline, submit team/personal
 *     workspace creation via live POST /api/register-tenant, exchange customToken,
 *     and confirm the protected route unlocks in place
 *
 * ARCHITECTURE ROLE:
 *   Runs under `emulator-fullstack-e2e` with Auth (:9099) and Firestore (:18080) emulators.
 *
 * KEY ELEMENTS:
 *   - test.describe('Emulator Fullstack — Unbypassed first-run workspace onboarding')
 *
 * DEPENDENCIES:
 *   - @playwright/test, ../helpers/auth
 *
 * DATA FLOW:
 *   Input: Seeded tenantless Auth user + live /api/register-tenant
 *   Output: Verified inline WorkspaceOnboardingModal activation and unlocked /app/projects
 * ============================================================
 */

import { test, expect } from '@playwright/test';
import {
  getEmulatorTestAccount,
  resetEmulatorSeed,
  signInWithCredentials,
} from '../helpers/auth';

const ONBOARDING_USER = getEmulatorTestAccount('ONBOARDING', {
  email: 'onboarding-e2e@example.local',
  password: 'CHANGE_ME',
  uid: 'dev-onboarding-uid',
});

test.describe('Emulator Fullstack — Unbypassed first-run workspace onboarding', () => {
  test.beforeEach(() => {
    resetEmulatorSeed();
  });

  test('renders WorkspaceOnboardingModal without localStorage bypass and provisions workspace live', async ({ page }) => {
    // Sign in WITHOUT setting capewise_onboarding_completed
    await signInWithCredentials(page, ONBOARDING_USER, { bypassOnboarding: false });

    const onboardingFlag = await page.evaluate(() => localStorage.getItem('capewise_onboarding_completed'));
    expect(onboardingFlag).toBeNull();

    // Navigate to a protected tenant route — TenantAuthGuard must render WorkspaceOnboardingModal inline
    await page.goto('/app/projects', { waitUntil: 'domcontentloaded' });

    const modalHeading = page.getByRole('heading', { name: /Activate your CapeWise workspace/i });
    await expect(modalHeading).toBeVisible({ timeout: 15000 });

    // Switch to Team Organization mode and create a real tenant via POST /api/register-tenant
    await page.getByRole('radio', { name: /Team Organization/i }).click();
    await page.locator('#onboarding-org-name').fill('E2E Cape Planning Studio');

    const registerResponsePromise = page.waitForResponse(
      (res) => res.url().includes('/api/register-tenant') && res.request().method() === 'POST',
      { timeout: 15000 },
    );

    await page.getByRole('button', { name: /Create Team Organization/i }).click();

    const registerResponse = await registerResponsePromise;
    expect(registerResponse.status()).toBe(200);
    const registerBody = (await registerResponse.json()) as {
      message?: string;
      tenantId?: string;
      customToken?: string;
    };
    expect(registerBody.message).toBe('Tenant registered successfully');
    expect(typeof registerBody.tenantId).toBe('string');
    expect(typeof registerBody.customToken).toBe('string');

    // Modal should close and /app/projects should unlock in place
    await expect(modalHeading).toBeHidden({ timeout: 15000 });
    await expect(page).toHaveURL(/\/app\/projects/);
  });
});
