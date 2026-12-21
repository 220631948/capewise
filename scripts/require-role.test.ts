/**
 * ============================================================
 * FILE: scripts/require-role.test.ts
 * PURPOSE: Regression matrix for privileged client route role decisions.
 * RESPONSIBILITIES: Reject missing, malformed, standard-user and email-only
 *   authority; retain canonical privileged claims and their existing aliases.
 * ARCHITECTURE ROLE: Focused authorization regression; browser tests remain required.
 * KEY ELEMENTS: node:test role matrix.
 * DEPENDENCIES: node:test, node:assert, RequireRole role resolver.
 * DATA FLOW: Input: adversarial and authorized claims. Output: asserted decisions.
 * CHANGE NOTES: 2026-10-17: Initial denial and permitted-role matrix.
 * AI AGENT NOTES: Do not infer API or tenant isolation from client policy tests.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasAllowedRouteRole } from '../src/components/RequireRole';

test('platform administration rejects absent, malformed, standard and tenant roles', () => {
  for (const claims of [
    null,
    undefined,
    {},
    { role: 'standard_user' },
    { role: 'tenant_admin' },
    { role: 'owner' },
    { role: ['super_admin'] },
    { superadmin: 'true' },
    { email: 'admin@example.invalid' },
  ]) {
    assert.equal(hasAllowedRouteRole(claims, ['super_admin']), false);
  }
});
test('tenant administration admits tenant and super administrators only', () => {
  assert.equal(
    hasAllowedRouteRole({ role: 'tenant_admin' }, ['tenant_admin', 'super_admin']),
    true
  );
  assert.equal(hasAllowedRouteRole({ role: 'super_admin' }, ['tenant_admin', 'super_admin']), true);
  assert.equal(
    hasAllowedRouteRole({ role: 'standard_user' }, ['tenant_admin', 'super_admin']),
    false
  );
});
test('existing trusted super-admin aliases remain permitted', () => {
  for (const claims of [{ role: 'super_admin' }, { role: 'superadmin' }, { superadmin: true }]) {
    assert.equal(hasAllowedRouteRole(claims, ['super_admin']), true);
  }
});
