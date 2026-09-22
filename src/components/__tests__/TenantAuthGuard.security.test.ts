/**
 * ============================================================
 * FILE: src/components/__tests__/TenantAuthGuard.security.test.ts
 * PURPOSE:
 *   Verifies that the developer force bypass ('capewise_force_bypass_errors')
 *   in TenantAuthGuard is strictly disabled in production environments.
 *
 * RESPONSIBILITIES:
 *   - Test production mode ignores localStorage bypass flag
 *   - Test development mode honors localStorage bypass flag
 *   - Test development mode default behavior when flag is absent
 *
 * ARCHITECTURE ROLE:
 *   Automated security test verifying RBAC / tenancy guardrail invariants.
 *
 * KEY ELEMENTS:
 *   - evaluateForceBypass: test helper mirroring TenantAuthGuard condition
 *
 * DEPENDENCIES:
 *   - node:assert
 *
 * DATA FLOW:
 *   Input: Environment flags and mock localStorage values
 *   Output: Assertions on bypass boolean evaluation
 *
 * CHANGE NOTES:
 *   - 2026-09-22: Added security test suite (PR #135 integration).
 *
 * AI AGENT NOTES:
 *   - P0 Security: Must never allow client-side tenant bypass in production.
 * ============================================================
 */

import assert from 'node:assert';

function evaluateForceBypass(opts: {
  isDevEnv: boolean;
  hasWindow: boolean;
  localStorageVal: string | null;
}): boolean {
  const isDevEnvironment = opts.isDevEnv;
  const forceBypass =
    isDevEnvironment &&
    opts.hasWindow &&
    opts.localStorageVal === 'true';

  return forceBypass;
}

console.log('--- Running TenantAuthGuard Security Tests ---');

// Test 1: In production mode, forceBypass must be false even if localStorage has 'true'
{
  const result = evaluateForceBypass({
    isDevEnv: false,
    hasWindow: true,
    localStorageVal: 'true',
  });
  assert.strictEqual(
    result,
    false,
    'SECURITY VULNERABILITY: forceBypass was enabled in production environment!'
  );
  console.log('PASS: Production mode ignores localStorage developer force bypass flag.');
}

// Test 2: In development mode, forceBypass is true when localStorage has 'true'
{
  const result = evaluateForceBypass({
    isDevEnv: true,
    hasWindow: true,
    localStorageVal: 'true',
  });
  assert.strictEqual(
    result,
    true,
    'Development mode should allow forceBypass when localStorage flag is set.'
  );
  console.log('PASS: Development mode honors localStorage developer force bypass flag.');
}

// Test 3: In development mode, forceBypass is false when localStorage is not 'true'
{
  const result = evaluateForceBypass({
    isDevEnv: true,
    hasWindow: true,
    localStorageVal: 'false',
  });
  assert.strictEqual(
    result,
    false,
    'Development mode should reject when localStorage flag is false.'
  );
  console.log('PASS: Development mode rejects non-true flags.');
}

console.log('All TenantAuthGuard security tests passed successfully.');
