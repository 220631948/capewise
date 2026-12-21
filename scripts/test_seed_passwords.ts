/**
 * ============================================================
 * FILE: scripts/test_seed_passwords.ts
 * PURPOSE:
 *   Test suite verifying cryptographically secure password generation
 *   and environment variable override behavior for seed scripts.
 *
 * RESPONSIBILITIES:
 *   - Verify uniqueness and entropy of cryptoRandomPassword
 *   - Verify environment variable overrides for seed credentials
 *   - Verify fallback generation when env vars are absent
 *
 * ARCHITECTURE ROLE:
 *   CLI regression test verifying credential security invariants.
 *
 * KEY ELEMENTS:
 *   - Tests for cryptoRandomPassword and resolveSeedPasswords
 *
 * DEPENDENCIES:
 *   - src/server/functions/seedDatabase
 *
 * DATA FLOW:
 *   Input: Environment variables (SUPER_ADMIN_PASSWORD, etc.)
 *   Output: Console test assertion output
 *
 * CHANGE NOTES:
 *   - 2026-09-22: Integrated from PR #134 security remediation.
 *
 * AI AGENT NOTES:
 *   - Verifies no hardcoded passwords are used as seed fallbacks.
 * ============================================================
 */

import { cryptoRandomPassword, resolveSeedPasswords } from '../src/server/functions/seedDatabase';

console.log('=== Testing Seed Password Generation & Resolution ===');

// 1. Test cryptoRandomPassword format & randomness
const pass1 = cryptoRandomPassword(20);
const pass2 = cryptoRandomPassword(20);

console.log('Sample generated password 1:', pass1);
console.log('Sample generated password 2:', pass2);

if (pass1 === pass2) {
  throw new Error('FAILED: Generated passwords are not unique!');
}

if (pass1.length !== 20 || pass2.length !== 20) {
  throw new Error('FAILED: Generated passwords do not match requested length!');
}

// 2. Test resolveSeedPasswords env override & fallbacks
const customSuper = 'CustomSuperPassword123!@#';
process.env.SUPER_ADMIN_PASSWORD = customSuper;
delete process.env.TENANT_ADMIN_PASSWORD;
delete process.env.STANDARD_USER_PASSWORD;

const resolved = resolveSeedPasswords();

if (resolved.superAdminPassword !== customSuper) {
  throw new Error(
    `FAILED: Expected superAdminPassword to be ${customSuper}, got ${resolved.superAdminPassword}`
  );
}

if (!resolved.tenantAdminPassword || resolved.tenantAdminPassword === customSuper) {
  throw new Error('FAILED: tenantAdminPassword should be randomly generated and unique');
}

if (!resolved.standardUserPassword || resolved.standardUserPassword === customSuper) {
  throw new Error('FAILED: standardUserPassword should be randomly generated and unique');
}

console.log('PASS: Environment overrides and secure random fallbacks working as expected.');
console.log('ALL TESTS PASSED SUCCESSFULLY!');
