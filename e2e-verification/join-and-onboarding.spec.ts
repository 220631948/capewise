/**
 * ============================================================
 * FILE: e2e-verification/join-and-onboarding.spec.ts
 * PURPOSE:
 *   Deterministic, network-stubbed Playwright E2E tests for CapeWise's
 *   organization invitation (/join) and first-run onboarding flows:
 *   - /join preview states: valid, missing, expired, revoked, exhausted
 *   - Return-path preservation from /join?invite=... to /sign-up and /sign-in
 *   - First-run guest onboarding on /app/map without pre-populating
 *     `capewise_onboarding_completed` or `capewise_guest_map_tip_dismissed`
 *     in localStorage
 *
 * RESPONSIBILITIES:
 *   - Verify invite preview states and auth navigation state preservation
 *   - Verify first-run guest onboarding card renders and persists dismissal
 *
 * ARCHITECTURE ROLE:
 *   Blocking CI critical-journey spec under `ci-critical-desktop` and
 *   `ci-critical-mobile` Playwright projects.
 *
 * KEY ELEMENTS:
 *   - Invite preview state matrix, router state return-path checks, GuestMapTip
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
import { attachErrorCollectors, stubInvitePreview } from './helpers/criticalJourneyStubs';

test.describe('Organization Invitation (/join) & First-Run Onboarding', () => {
  test('/join previews valid invite metadata and preserves return destination to /sign-up and /sign-in', async ({
    page,
  }) => {
    const collector = attachErrorCollectors(page);

    await stubInvitePreview(page, (code) => ({
      status: 200,
      body: {
        valid: true,
        status: 'valid',
        code,
        tenantName: 'Table Bay Planning Group',
        role: 'standard_user',
        emailHint: 'a***@planning.test',
        expiresAt: '2026-12-31T23:59:59.000Z',
      },
    }));

    await page.goto('/join?invite=INV-VALID-01', { waitUntil: 'domcontentloaded' });

    await expect(page.getByRole('heading', { name: /Workspace Invitation/i })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Table Bay Planning Group' })).toBeVisible();
    await expect(page.getByText('a***@planning.test')).toBeVisible();

    // Navigate to /sign-up and confirm router location.state.from preserves /join?invite=INV-VALID-01
    await page.getByRole('link', { name: /Create account to join/i }).click();
    await expect(page).toHaveURL(/\/sign-up$/);
    const signUpFrom = await page.evaluate(
      () =>
        (window.history.state as { usr?: { from?: { pathname?: string; search?: string } } })?.usr
          ?.from,
    );
    expect(signUpFrom).toMatchObject({
      pathname: '/join',
      search: '?invite=INV-VALID-01',
    });

    // Return to /join?invite=INV-VALID-01 and verify /sign-in preserves the same return path
    await page.goto('/join?invite=INV-VALID-01', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Table Bay Planning Group' })).toBeVisible();
    await page.getByRole('link', { name: /Sign in with existing account/i }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    const signInFrom = await page.evaluate(
      () =>
        (window.history.state as { usr?: { from?: { pathname?: string; search?: string } } })?.usr
          ?.from,
    );
    expect(signInFrom).toMatchObject({
      pathname: '/join',
      search: '?invite=INV-VALID-01',
    });
    expect(collector.pageErrors).toEqual([]);
  });

  test('/join renders actionable recovery states for missing, expired, revoked, and exhausted invites', async ({
    page,
  }) => {
    const collector = attachErrorCollectors(page);

    await stubInvitePreview(page, (code) => {
      switch (code) {
        case 'INV-EXPIRED':
          return {
            status: 410,
            body: {
              valid: false,
              status: 'expired',
              tenantName: 'Table Bay Planning Group',
            },
          };
        case 'INV-REVOKED':
          return {
            status: 410,
            body: {
              valid: false,
              status: 'revoked',
              tenantName: 'Table Bay Planning Group',
            },
          };
        case 'INV-EXHAUSTED':
          return {
            status: 409,
            body: {
              valid: false,
              status: 'exhausted',
              code: 'INVITE_EXHAUSTED',
              tenantName: 'Table Bay Planning Group',
            },
          };
        default:
          return {
            status: 404,
            body: {
              valid: false,
              status: 'invalid',
              code: 'INVITE_NOT_FOUND',
            },
          };
      }
    });

    // 1. Missing invite query param
    await page.goto('/join', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('alert')).toContainText('Missing invitation link');
    await expect(page.getByRole('link', { name: /Go to sign in/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /Return to home/i })).toBeVisible();

    // 2. Expired invite
    await page.goto('/join?invite=INV-EXPIRED', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('alert')).toContainText('Invitation expired');
    await expect(page.getByRole('alert')).toContainText('Table Bay Planning Group');

    // 3. Revoked invite
    await page.goto('/join?invite=INV-REVOKED', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('alert')).toContainText('Invitation revoked');
    await expect(page.getByRole('alert')).toContainText('Table Bay Planning Group');

    // 4. Exhausted invite
    await page.goto('/join?invite=INV-EXHAUSTED', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('alert')).toContainText('Invitation already used');
    await expect(page.getByRole('alert')).toContainText('Table Bay Planning Group');

    expect(collector.pageErrors).toEqual([]);
  });

  test('first-run guest onboarding renders on /app/map without suppressing localStorage and persists dismissal', async ({
    page,
  }) => {
    const collector = attachErrorCollectors(page);

    // Explicitly do NOT set capewise_onboarding_completed or capewise_guest_map_tip_dismissed
    await page.goto('/app/map', { waitUntil: 'domcontentloaded' });

    const initialFlags = await page.evaluate(() => ({
      onboarding: localStorage.getItem('capewise_onboarding_completed'),
      guestTipDismissed: localStorage.getItem('capewise_guest_map_tip_dismissed'),
    }));
    expect(initialFlags.onboarding).toBeNull();
    expect(initialFlags.guestTipDismissed).toBeNull();

    const onboardingTip = page.getByRole('region', {
      name: /Guest map getting started tip/i,
    });
    await expect(onboardingTip).toBeVisible({ timeout: 15000 });
    await expect(onboardingTip.getByText('Explore Cape Town parcels')).toBeVisible();
    await expect(onboardingTip.getByRole('link', { name: /Create account/i })).toBeVisible();

    await onboardingTip.getByRole('button', { name: /^Dismiss$/i }).click();
    await expect(onboardingTip).toBeHidden();

    const persistedFlag = await page.evaluate(() =>
      localStorage.getItem('capewise_guest_map_tip_dismissed'),
    );
    expect(persistedFlag).toBe('true');

    // Reload and confirm dismissal persists cleanly
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('header').first()).toBeVisible({ timeout: 15000 });
    await expect(onboardingTip).toBeHidden();
    expect(collector.pageErrors).toEqual([]);
  });
});
