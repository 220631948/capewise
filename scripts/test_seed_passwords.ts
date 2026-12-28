/**
 * ============================================================
 * FILE: scripts/test_seed_passwords.ts
 * PURPOSE:
 *   Test suite verifying cryptographically secure password generation
 *   and environment variable override behavior for seed scripts.
 *
 * RESPONSIBILITIES:
 *   - Verify uniqueness, length, and required character classes of cryptoRandomPassword
 *   - Verify invalid lengths (< 4 or non-integer) are rejected with RangeError
 *   - Verify cryptoRandomPassword uses unbiased crypto.randomInt instead of modulo randomBytes
 *   - Verify environment variable overrides and random fallbacks for resolveSeedPasswords
 *
 * ARCHITECTURE ROLE:
 *   CLI regression test verifying credential security invariants.
 *
 * KEY ELEMENTS:
 *   - Unit tests for cryptoRandomPassword and resolveSeedPasswords
 *
 * DEPENDENCIES:
 *   - node:assert/strict, node:fs, node:path, node:test, node:url
 *   - src/server/functions/seedDatabase
 *
 * DATA FLOW:
 *   Input: Environment variables (SUPER_ADMIN_PASSWORD, etc.) and source inspection
 *   Output: Node test runner assertion output
 *
 * CHANGE NOTES:
 *   - 2026-09-22: Integrated from PR #134 security remediation.
 *   - 2026-12-28: Added character-class, RangeError, and crypto.randomInt checks.
 *
 * AI AGENT NOTES:
 *   - Verifies no hardcoded passwords are used as seed fallbacks.
 * ============================================================
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cryptoRandomPassword, resolveSeedPasswords } from '../src/server/functions/seedDatabase';

const UPPERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWERS = 'abcdefghijkmnopqrstuvwxyz';
const NUMBERS = '23456789';
const SYMBOLS = '!@#$%^&*()_+-=[]{}|;:,.<>?';
const ALL_CHARS = new Set((UPPERS + LOWERS + NUMBERS + SYMBOLS).split(''));

function assertPasswordPolicy(password: string, expectedLength: number): void {
  assert.equal(password.length, expectedLength, `expected password length ${expectedLength}`);
  const chars = password.split('');
  assert.ok(chars.some((ch) => UPPERS.includes(ch)), 'password must include an uppercase character');
  assert.ok(chars.some((ch) => LOWERS.includes(ch)), 'password must include a lowercase character');
  assert.ok(chars.some((ch) => NUMBERS.includes(ch)), 'password must include a numeric character');
  assert.ok(chars.some((ch) => SYMBOLS.includes(ch)), 'password must include a symbol character');
  assert.ok(chars.every((ch) => ALL_CHARS.has(ch)), 'password must only contain allowed charset characters');
}

describe('cryptoRandomPassword', () => {
  it('generates unique 20-character passwords by default with all required character classes', () => {
    const pass1 = cryptoRandomPassword();
    const pass2 = cryptoRandomPassword();

    assertPasswordPolicy(pass1, 20);
    assertPasswordPolicy(pass2, 20);
    assert.notEqual(pass1, pass2, 'generated passwords should be unique');
  });

  it('supports explicit lengths >= 4 including minimum boundary 4', () => {
    for (const length of [4, 12, 20, 32]) {
      const password = cryptoRandomPassword(length);
      assertPasswordPolicy(password, length);
    }
  });

  it('rejects lengths below 4 and non-integer lengths with RangeError', () => {
    for (const invalidLength of [3, 0, -1, 4.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(
        () => cryptoRandomPassword(invalidLength),
        RangeError,
        `expected RangeError for length=${String(invalidLength)}`,
      );
    }
  });

  it('uses crypto.randomInt rather than modulo-reduced crypto.randomBytes', () => {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    const sourcePath = path.resolve(currentDir, '../src/server/functions/seedDatabase.ts');
    const source = fs.readFileSync(sourcePath, 'utf8');
    const fnMatch = source.match(/export function cryptoRandomPassword[\s\S]*?\n\}/);

    assert.ok(fnMatch, 'expected cryptoRandomPassword function definition in seedDatabase.ts');
    const fnBody = fnMatch[0];
    assert.match(fnBody, /crypto\.randomInt\(/, 'cryptoRandomPassword must use crypto.randomInt');
    assert.doesNotMatch(fnBody, /crypto\.randomBytes\(/, 'cryptoRandomPassword must not use crypto.randomBytes');
    assert.doesNotMatch(fnBody, /%\s*(charset\.length|allChars\.length|\(i \+ 1\))/, 'cryptoRandomPassword must not reduce random values with modulo');
  });
});

describe('resolveSeedPasswords', () => {
  it('preserves environment variable overrides and generates valid random fallbacks when unset', () => {
    const prevSuper = process.env.SUPER_ADMIN_PASSWORD;
    const prevTenant = process.env.TENANT_ADMIN_PASSWORD;
    const prevStandard = process.env.STANDARD_USER_PASSWORD;

    try {
      const customSuper = 'CustomSuperPassword123!@#';
      process.env.SUPER_ADMIN_PASSWORD = customSuper;
      delete process.env.TENANT_ADMIN_PASSWORD;
      delete process.env.STANDARD_USER_PASSWORD;

      const resolved = resolveSeedPasswords();
      assert.equal(resolved.superAdminPassword, customSuper);
      assertPasswordPolicy(resolved.tenantAdminPassword, 20);
      assertPasswordPolicy(resolved.standardUserPassword, 20);
      assert.notEqual(resolved.tenantAdminPassword, customSuper);
      assert.notEqual(resolved.standardUserPassword, customSuper);
      assert.notEqual(resolved.tenantAdminPassword, resolved.standardUserPassword);

      const customTenant = 'CustomTenantPassword456!@#';
      const customStandard = 'CustomStandardPassword789!@#';
      process.env.TENANT_ADMIN_PASSWORD = customTenant;
      process.env.STANDARD_USER_PASSWORD = customStandard;

      const allOverridden = resolveSeedPasswords();
      assert.equal(allOverridden.superAdminPassword, customSuper);
      assert.equal(allOverridden.tenantAdminPassword, customTenant);
      assert.equal(allOverridden.standardUserPassword, customStandard);
    } finally {
      if (prevSuper === undefined) delete process.env.SUPER_ADMIN_PASSWORD;
      else process.env.SUPER_ADMIN_PASSWORD = prevSuper;

      if (prevTenant === undefined) delete process.env.TENANT_ADMIN_PASSWORD;
      else process.env.TENANT_ADMIN_PASSWORD = prevTenant;

      if (prevStandard === undefined) delete process.env.STANDARD_USER_PASSWORD;
      else process.env.STANDARD_USER_PASSWORD = prevStandard;
    }
  });
});
