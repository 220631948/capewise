/**
 * ============================================================
 * FILE: scripts/workspace-onboarding-flow.static.test.ts
 * PURPOSE:
 *   Static contract regression test ensuring public CTAs route logged-out
 *   visitors to /sign-up, auth pages do not loop to /register-tenant while
 *   logged out, redirect state is preserved across RegisterTenantPage and
 *   TenantAuthGuard, and server.ts mounts personal workspace provisioning
 *   with requireAuth() and autoProvisionLimiter.
 *
 * RESPONSIBILITIES:
 *   - Verify zero public CTAs link to /register-tenant
 *   - Verify AuthContext invokes /api/workspace/auto-provision + signInWithCustomToken
 *   - Verify RegisterTenantPage and TenantAuthGuard preserve state={{ from: location }}
 *   - Verify server.ts guards POST /api/workspace/auto-provision with requireAuth() and autoProvisionLimiter
 *
 * ARCHITECTURE ROLE:
 *   Static contract guard runnable via tsx --test without Firebase/network.
 *
 * KEY ELEMENTS:
 *   - stripComments helper and source contract assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *
 * DATA FLOW:
 *   Input: Source files read from disk
 *   Output: TAP assertions
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Updated Requirement 1 to verify extracted src/services/billing/pricingCta.ts
 *     routes public CTAs to /sign-up and PricingSection.tsx delegates to it without /register-tenant.
 *   - 2026-12-21: Created to pin public CTA unification and auto-provisioning flow.
 *
 * AI AGENT NOTES:
 *   - Never match comments; always strip comments before asserting source contracts.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function readCode(relPath: string): string {
  const raw = readFileSync(join(root, relPath), 'utf8');
  return raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

test('Requirement 1: Public CTAs route logged-out visitors to /sign-up instead of /register-tenant', () => {
  const publicCtaFiles = [
    'src/layouts/PublicLayout.tsx',
    'src/components/landing/CTASection.tsx',
    'src/services/billing/pricingCta.ts',
    'src/components/landing/LiveMvpGisCard.tsx',
    'src/components/landing/CustomerSolutionsSection.tsx',
  ];

  for (const file of publicCtaFiles) {
    const code = readCode(file);
    assert.ok(
      !code.includes('/register-tenant'),
      `${file} must not route logged-out CTAs to /register-tenant`,
    );
    assert.ok(
      code.includes('/sign-up'),
      `${file} must route public workspace CTA to /sign-up`,
    );
  }

  const pricingSectionCode = readCode('src/components/landing/PricingSection.tsx');
  assert.ok(
    !pricingSectionCode.includes('/register-tenant'),
    'src/components/landing/PricingSection.tsx must not route logged-out CTAs to /register-tenant',
  );
  assert.ok(
    pricingSectionCode.includes('@/services/billing/pricingCta') &&
      pricingSectionCode.includes('resolveSubscriptionPlanCta') &&
      pricingSectionCode.includes('resolveCreditPackCta'),
    'src/components/landing/PricingSection.tsx must delegate public CTA routing to @/services/billing/pricingCta',
  );
});

test('Requirement 2: SignUpPage and SignInPage do not render logged-out /register-tenant loop links', () => {
  for (const file of ['src/pages/SignUpPage.tsx', 'src/pages/SignInPage.tsx']) {
    const code = readCode(file);
    assert.ok(
      !code.includes('to="/register-tenant"') && !code.includes("to='/register-tenant'"),
      `${file} must not link logged-out users back to /register-tenant`,
    );
  }
});

test('Requirement 3 & 6: RegisterTenantPage preserves returnTo and state.from on auth links and restores destination after provisioning', () => {
  const code = readCode('src/pages/RegisterTenantPage.tsx');
  assert.match(code, /buildAuthSwitchPath\('\/sign-up',\s*location\.search,\s*location\.state\?\.from\)/);
  assert.match(code, /buildAuthSwitchPath\('\/sign-in',\s*location\.search,\s*location\.state\?\.from\)/);
  assert.match(code, /state=\{\{\s*from:\s*location\.state\?\.from\s*\?\?\s*location\s*\}\}/);
  assert.match(code, /location\.state/);
});

test('Requirement 5: AuthContext provisions personal workspace via /api/workspace/auto-provision and exchanges customToken', () => {
  const authContextCode = readCode('src/contexts/AuthContext.tsx');
  assert.ok(authContextCode.includes('/api/workspace/auto-provision'));
  assert.ok(authContextCode.includes('signInWithCustomToken'));

  const signUpCode = readCode('src/pages/SignUpPage.tsx');
  assert.ok(!signUpCode.includes('signInWithCustomToken'));
  assert.ok(signUpCode.includes('provisionPersonalWorkspace'));
});

test('Requirement 6: TenantAuthGuard renders WorkspaceOnboardingModal inline while preserving sign-in redirect state and returnTo', () => {
  const code = readCode('src/components/TenantAuthGuard.tsx');
  assert.match(code, /<WorkspaceOnboardingModal\s*\/>/);
  assert.doesNotMatch(code, /<Navigate\s+to="\/register-tenant"/);
  assert.match(
    code,
    /<Navigate[\s\S]*?to=\{buildAuthRouteUrl\('\/sign-in',\s*\{\s*returnTo:\s*location\s*\}\)\}[\s\S]*?state=\{\{\s*from:\s*location\s*\}\}[\s\S]*?replace/,
  );
});

test('Requirement 4: server.ts mounts POST /api/workspace/auto-provision with requireAuth() and autoProvisionLimiter', () => {
  const rawServer = readFileSync(join(root, 'server.ts'), 'utf8');
  assert.match(
    rawServer,
    /app\.post\(\s*['"]\/api\/workspace\/auto-provision['"]\s*,\s*requireAuth\(\)\s*,\s*autoProvisionLimiter/,
  );
});
