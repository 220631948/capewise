/**
 * ============================================================
 * FILE: src/hooks/__tests__/useLazyPersonalWorkspaceProvisioning.unit.test.ts
 * PURPOSE:
 *   Unit and contract tests for lazy personal workspace provisioning on
 *   `/app/*` entry (`useLazyPersonalWorkspaceProvisioning.ts`), plus static
 *   verification of `AuthContext`, `SignInPage`, `SignUpPage`, `TenantAuthGuard`,
 *   and `AppRouteShell` invariants.
 *
 * RESPONSIBILITIES:
 *   - Verify unauthenticated guests on `/app/map` and `/app/map3d` never
 *     trigger personal workspace provisioning
 *   - Verify authenticated tenantless users entering `/app/*` trigger lazy
 *     provisioning once per user session
 *   - Verify existing organization members and super_admin users never trigger
 *     personal workspace provisioning
 *   - Verify `/join` and `/register-tenant` never trigger lazy provisioning
 *   - Verify AuthContext, SignInPage, SignUpPage, TenantAuthGuard, and
 *     AppRouteShell enforce lazy provisioning, sendEmailVerification, and
 *     retry UI contracts
 *
 * ARCHITECTURE ROLE:
 *   Standalone Node test suite (`tsx --test`) with zero live Firebase/network
 *   dependencies.
 *
 * KEY ELEMENTS:
 *   - shouldTriggerLazyPersonalWorkspaceProvisioning unit tests
 *   - Source contract checks for AuthContext, SignInPage, SignUpPage,
 *     TenantAuthGuard, and AppRouteShell
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../useLazyPersonalWorkspaceProvisioning.ts
 *
 * DATA FLOW:
 *   Input: Decision inputs and repository source files
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to verify lazy personal workspace provisioning on
 *     `/app/*` entry, guest map preservation, and invite handoff hygiene.
 *
 * AI AGENT NOTES:
 *   - Keep tests pure and fast without requiring Firebase emulators.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  shouldTriggerLazyPersonalWorkspaceProvisioning,
  hasAttemptedLazyProvisioningForUid,
  resetLazyPersonalWorkspaceAttemptsForTest,
  type LazyProvisioningDecisionInput,
} from '../useLazyPersonalWorkspaceProvisioning.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function readCode(relPath: string): string {
  const raw = readFileSync(join(root, relPath), 'utf8');
  return raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

function makeBaseInput(
  overrides: Partial<LazyProvisioningDecisionInput> = {},
): LazyProvisioningDecisionInput {
  return {
    userUid: 'uid_new_user_1',
    isAuthReady: true,
    authLoading: false,
    profileLoading: false,
    isProvisioningWorkspace: false,
    isSuperAdmin: false,
    forceBypass: false,
    activeTenantId: null,
    pathname: '/app/settings',
    hasAttemptedForUid: false,
    ...overrides,
  };
}

describe('shouldTriggerLazyPersonalWorkspaceProvisioning', () => {
  it('triggers once for an authenticated tenantless user entering /app/settings or /app/map', () => {
    assert.equal(
      shouldTriggerLazyPersonalWorkspaceProvisioning(makeBaseInput({ pathname: '/app/settings' })),
      true,
    );
    assert.equal(
      shouldTriggerLazyPersonalWorkspaceProvisioning(makeBaseInput({ pathname: '/app/map' })),
      true,
    );
    assert.equal(
      shouldTriggerLazyPersonalWorkspaceProvisioning(makeBaseInput({ pathname: '/app/map3d' })),
      true,
    );
  });

  it('never triggers for unauthenticated guests on /app/map or /app/map3d', () => {
    assert.equal(
      shouldTriggerLazyPersonalWorkspaceProvisioning(
        makeBaseInput({ userUid: null, pathname: '/app/map' }),
      ),
      false,
    );
    assert.equal(
      shouldTriggerLazyPersonalWorkspaceProvisioning(
        makeBaseInput({ userUid: '', pathname: '/app/map3d' }),
      ),
      false,
    );
  });

  it('never triggers while auth or profile is still loading or provisioning is in flight', () => {
    assert.equal(
      shouldTriggerLazyPersonalWorkspaceProvisioning(makeBaseInput({ isAuthReady: false })),
      false,
    );
    assert.equal(
      shouldTriggerLazyPersonalWorkspaceProvisioning(makeBaseInput({ authLoading: true })),
      false,
    );
    assert.equal(
      shouldTriggerLazyPersonalWorkspaceProvisioning(makeBaseInput({ profileLoading: true })),
      false,
    );
    assert.equal(
      shouldTriggerLazyPersonalWorkspaceProvisioning(
        makeBaseInput({ isProvisioningWorkspace: true }),
      ),
      false,
    );
  });

  it('never triggers when user already has an organization or personal tenantId', () => {
    assert.equal(
      shouldTriggerLazyPersonalWorkspaceProvisioning(
        makeBaseInput({ activeTenantId: 'tenant_acme_org' }),
      ),
      false,
    );
    assert.equal(
      shouldTriggerLazyPersonalWorkspaceProvisioning(
        makeBaseInput({ activeTenantId: 'personal_uid_new_user_1' }),
      ),
      false,
    );
  });

  it('never triggers for super_admin or dev forceBypass', () => {
    assert.equal(
      shouldTriggerLazyPersonalWorkspaceProvisioning(makeBaseInput({ isSuperAdmin: true })),
      false,
    );
    assert.equal(
      shouldTriggerLazyPersonalWorkspaceProvisioning(makeBaseInput({ forceBypass: true })),
      false,
    );
  });

  it('never blocks /join or /register-tenant', () => {
    assert.equal(
      shouldTriggerLazyPersonalWorkspaceProvisioning(makeBaseInput({ pathname: '/join' })),
      false,
    );
    assert.equal(
      shouldTriggerLazyPersonalWorkspaceProvisioning(
        makeBaseInput({ pathname: '/register-tenant' }),
      ),
      false,
    );
  });

  it('runs only once per user session when hasAttemptedForUid is true', () => {
    assert.equal(
      shouldTriggerLazyPersonalWorkspaceProvisioning(makeBaseInput({ hasAttemptedForUid: true })),
      false,
    );
    resetLazyPersonalWorkspaceAttemptsForTest();
    assert.equal(hasAttemptedLazyProvisioningForUid('uid_new_user_1'), false);
  });
});

describe('Lazy provisioning auth and route-guard source contracts', () => {
  it('AuthContext removes eager provisioning from signInWithGoogle/signUpWithEmail and sends email verification', () => {
    const code = readCode('src/contexts/AuthContext.tsx');
    assert.ok(!code.includes('shouldAutoProvision'), 'shouldAutoProvision must be removed');
    assert.ok(
      !code.includes('deferPersonalWorkspaceProvisioning'),
      'deferPersonalWorkspaceProvisioning must be removed from AuthContext',
    );
    assert.ok(
      code.includes('/api/provision-personal-workspace'),
      'provisionPersonalWorkspace must call POST /api/provision-personal-workspace',
    );
    assert.ok(
      code.includes('sendEmailVerification(result.user)'),
      'signUpWithEmail must dispatch sendEmailVerification for unverified accounts',
    );
  });

  it('SignInPage removes deferPersonalWorkspaceProvisioning and guards redirect with !provisioningFailed', () => {
    const code = readCode('src/pages/SignInPage.tsx');
    assert.ok(
      !code.includes('deferPersonalWorkspaceProvisioning'),
      'SignInPage must not pass deferPersonalWorkspaceProvisioning',
    );
    assert.match(
      code,
      /if\s*\(\s*user\s*&&\s*!isProvisioningWorkspace\s*&&\s*!provisioningFailed\s*\)/,
      'SignInPage redirect effect must guard on !provisioningFailed',
    );
  });

  it('SignUpPage removes eager provisionPersonalWorkspace and deferPersonalWorkspaceProvisioning', () => {
    const code = readCode('src/pages/SignUpPage.tsx');
    assert.ok(
      !code.includes('deferPersonalWorkspaceProvisioning'),
      'SignUpPage must not branch on deferPersonalWorkspaceProvisioning',
    );
    assert.ok(
      !code.includes('provisionPersonalWorkspace'),
      'SignUpPage must not eagerly invoke provisionPersonalWorkspace',
    );
  });

  it('TenantAuthGuard and AppRouteShell wire lazy provisioning with retry UI', () => {
    const guardCode = readCode('src/components/TenantAuthGuard.tsx');
    assert.ok(guardCode.includes('useLazyPersonalWorkspaceProvisioning'));
    assert.ok(guardCode.includes('Retry workspace setup'));
    assert.ok(guardCode.includes('workspace-provisioning-error'));

    const shellCode = readCode('src/layouts/AppRouteShell.tsx');
    assert.ok(shellCode.includes('useLazyPersonalWorkspaceProvisioning'));
    assert.ok(shellCode.includes('Retry workspace setup'));
    assert.ok(shellCode.includes('<AppLayout />'));
  });
});
