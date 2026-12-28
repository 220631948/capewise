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
 *   - 2026-12-27: Added contract tests for signInWithGoogle deferral, signUpWithEmail
 *     sendEmailVerification dispatch, SignInPage provisioningFailed guard, JoinPage
 *     auto-redemption preservation, and POST /api/register-tenant middleware.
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
    'src/components/landing/PricingSection.tsx',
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

test('Requirement 3 & 6: RegisterTenantPage preserves state={{ from: location }} on auth links and restores destination after provisioning', () => {
  const code = readCode('src/pages/RegisterTenantPage.tsx');
  assert.match(code, /to="\/sign-up"\s+state=\{\{\s*from:\s*location\s*\}\}/);
  assert.match(code, /to="\/sign-in"\s+state=\{\{\s*from:\s*location\s*\}\}/);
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

test('Requirement 6: TenantAuthGuard renders WorkspaceOnboardingModal inline while preserving sign-in redirect state', () => {
  const code = readCode('src/components/TenantAuthGuard.tsx');
  assert.match(code, /<WorkspaceOnboardingModal\s*\/>/);
  assert.doesNotMatch(code, /<Navigate\s+to="\/register-tenant"/);
  assert.match(code, /<Navigate\s+to="\/sign-in"\s+state=\{\{\s*from:\s*location\s*\}\}\s+replace/);
});

test('Requirement 4: server.ts mounts POST /api/workspace/auto-provision with requireAuth() and autoProvisionLimiter', () => {
  const rawServer = readFileSync(join(root, 'server.ts'), 'utf8');
  assert.match(
    rawServer,
    /app\.post\(\s*['"]\/api\/workspace\/auto-provision['"]\s*,\s*requireAuth\(\)\s*,\s*autoProvisionLimiter/,
  );
  assert.match(
    rawServer,
    /app\.post\(\s*['"]\/api\/register-tenant['"]\s*,\s*requireAuth\(\)\s*,\s*registerTenantLimiter/,
  );
});

test('Google invite deferral: signInWithGoogle accepts AuthSignInOptions and skips provisioning when deferred', () => {
  const authContextCode = readCode('src/contexts/AuthContext.tsx');
  assert.match(
    authContextCode,
    /const\s+signInWithGoogle\s*=\s*useCallback\(\s*async\s*\(\s*options\?:\s*AuthSignInOptions\s*\)/,
    'signInWithGoogle must accept options?: AuthSignInOptions',
  );
  assert.doesNotMatch(
    authContextCode,
    /const\s+shouldAutoProvision\s*=\s*true\b/,
    'signInWithGoogle must not hardcode shouldAutoProvision = true',
  );
  const googleStart = authContextCode.indexOf('const signInWithGoogle');
  const signUpStart = authContextCode.indexOf('const signUpWithEmail');
  assert.ok(googleStart !== -1 && signUpStart > googleStart);
  const googleBody = authContextCode.slice(googleStart, signUpStart);
  assert.match(
    googleBody,
    /const\s+shouldAutoProvision\s*=\s*!options\?\.deferPersonalWorkspaceProvisioning/,
  );
  assert.match(googleBody, /if\s*\(\s*shouldAutoProvision\s*\)\s*\{\s*beginWorkspaceProvisioning\(\)/);
  assert.match(googleBody, /if\s*\(\s*resultUser\s*&&\s*shouldAutoProvision\s*\)/);
});

test('Email verification dispatch: signUpWithEmail calls sendEmailVerification for unverified new users without blocking', () => {
  const authContextCode = readCode('src/contexts/AuthContext.tsx');
  const signUpStart = authContextCode.indexOf('const signUpWithEmail');
  const signInStart = authContextCode.indexOf('const signInWithEmail');
  assert.ok(signUpStart !== -1 && signInStart > signUpStart);
  const signUpBody = authContextCode.slice(signUpStart, signInStart);
  assert.ok(signUpBody.includes('sendEmailVerification'), 'signUpWithEmail must load sendEmailVerification');
  assert.match(
    signUpBody,
    /if\s*\(\s*!result\.user\.emailVerified\s*\)\s*\{[\s\S]*?try\s*\{[\s\S]*?await\s+sendEmailVerification\(\s*result\.user\s*\)[\s\S]*?\}\s*catch/,
    'signUpWithEmail must call sendEmailVerification inside a non-blocking try/catch when !result.user.emailVerified',
  );
});

test('SignInPage failure guard: tracks provisioningFailed and blocks redirect when provisioning fails', () => {
  const signInCode = readCode('src/pages/SignInPage.tsx');
  assert.match(signInCode, /\[provisioningFailed,\s*setProvisioningFailed\]\s*=\s*useState\(false\)/);
  assert.match(
    signInCode,
    /if\s*\(\s*user\s*&&\s*!isProvisioningWorkspace[\s\S]*?!provisioningFailed\s*\)\s*\{\s*navigate\(/,
    'SignInPage redirect effect must guard on !provisioningFailed',
  );
  assert.match(signInCode, /setProvisioningFailed\(true\)/);
});

test('JoinPage preserves auto-redemption for tenantless users and confirmation dialog for personal workspaces', () => {
  const joinCode = readCode('src/pages/JoinPage.tsx');
  assert.match(joinCode, /if\s*\(\s*!claims\?\.tenantId\s*\)\s*\{[\s\S]*?redeemInvite\(false\)/);
  assert.match(joinCode, /hasPersonalWorkspaceClaim\s*\|\|\s*Boolean\(upgradePrompt\)/);
});
