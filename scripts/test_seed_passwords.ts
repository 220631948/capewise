/**
 * ============================================================
 * FILE: scripts/test_seed_passwords.ts
 * PURPOSE:
 *   Unit test suite verifying resolveSeedPasswords and cryptoRandomPassword
 *   functionality, environment variable overrides, and entropy invariants.
 *
 * RESPONSIBILITIES:
 *   - Verify cryptoRandomPassword length, character set, and entropy/uniqueness
 *   - Verify resolveSeedPasswords environment variable overrides
 *   - Verify fallback password generation when env vars are absent or partial
 *   - Ensure clean environment isolation across tests
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed via Node test runner (`npx tsx --test scripts/test_seed_passwords.ts`).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - src/server/functions/seedDatabase
 * ============================================================
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cryptoRandomPassword, resolveSeedPasswords } from '../src/server/functions/seedDatabase';

describe('cryptoRandomPassword', () => {
  test('generates password of specified default length (20)', () => {
    const password = cryptoRandomPassword();
    assert.equal(password.length, 20);
  });

  test('generates password of custom specified length', () => {
    assert.equal(cryptoRandomPassword(12).length, 12);
    assert.equal(cryptoRandomPassword(32).length, 32);
    assert.equal(cryptoRandomPassword(64).length, 64);
  });

  test('contains characters from all required character sets (uppers, lowers, digits, symbols)', () => {
    const password = cryptoRandomPassword(30);
    const hasUpper = /[A-Z]/.test(password);
    const hasLower = /[a-z]/.test(password);
    const hasNumber = /[0-9]/.test(password);
    const hasSymbol = /[!@#$%^&*()_+\-=\[\]{}|;:,.<>?]/.test(password);

    assert.ok(hasUpper, 'Password should contain uppercase characters');
    assert.ok(hasLower, 'Password should contain lowercase characters');
    assert.ok(hasNumber, 'Password should contain numbers');
    assert.ok(hasSymbol, 'Password should contain symbols');
  });

  test('generates unique passwords across multiple calls (high entropy)', () => {
    const passwords = new Set<string>();
    const count = 50;
    for (let i = 0; i < count; i++) {
      passwords.add(cryptoRandomPassword(20));
    }
    assert.equal(passwords.size, count, 'All generated passwords must be unique');
  });
});

describe('resolveSeedPasswords', () => {
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  test('resolves passwords from environment variables when present', () => {
    const mockSuper = 'SuperCustomPassword123!';
    const mockTenant = 'TenantCustomPassword456!';
    const mockUser = 'StandardCustomPassword789!';

    process.env.SUPER_ADMIN_PASSWORD = mockSuper;
    process.env.TENANT_ADMIN_PASSWORD = mockTenant;
    process.env.STANDARD_USER_PASSWORD = mockUser;

    const resolved = resolveSeedPasswords();

    assert.equal(resolved.superAdminPassword, mockSuper);
    assert.equal(resolved.tenantAdminPassword, mockTenant);
    assert.equal(resolved.standardUserPassword, mockUser);
  });

  test('generates secure random fallback passwords when environment variables are omitted', () => {
    delete process.env.SUPER_ADMIN_PASSWORD;
    delete process.env.TENANT_ADMIN_PASSWORD;
    delete process.env.STANDARD_USER_PASSWORD;

    const resolved = resolveSeedPasswords();

    assert.ok(resolved.superAdminPassword, 'superAdminPassword should be defined');
    assert.ok(resolved.tenantAdminPassword, 'tenantAdminPassword should be defined');
    assert.ok(resolved.standardUserPassword, 'standardUserPassword should be defined');

    assert.equal(resolved.superAdminPassword.length, 20);
    assert.equal(resolved.tenantAdminPassword.length, 20);
    assert.equal(resolved.standardUserPassword.length, 20);

    // Assert that generated passwords are distinct from each other
    assert.notEqual(resolved.superAdminPassword, resolved.tenantAdminPassword);
    assert.notEqual(resolved.superAdminPassword, resolved.standardUserPassword);
    assert.notEqual(resolved.tenantAdminPassword, resolved.standardUserPassword);
  });

  test('handles partial environment variable overrides correctly', () => {
    const customSuper = 'CustomSuperSecret99!';
    process.env.SUPER_ADMIN_PASSWORD = customSuper;
    delete process.env.TENANT_ADMIN_PASSWORD;
    delete process.env.STANDARD_USER_PASSWORD;

    const resolved = resolveSeedPasswords();

    assert.equal(resolved.superAdminPassword, customSuper, 'SUPER_ADMIN_PASSWORD should match env var');
    assert.notEqual(resolved.tenantAdminPassword, customSuper, 'tenantAdminPassword should fall back to generated');
    assert.notEqual(resolved.standardUserPassword, customSuper, 'standardUserPassword should fall back to generated');
    assert.equal(resolved.tenantAdminPassword.length, 20);
    assert.equal(resolved.standardUserPassword.length, 20);
  });

  test('falls back to generated password when environment variable is empty string', () => {
    process.env.SUPER_ADMIN_PASSWORD = '';
    delete process.env.TENANT_ADMIN_PASSWORD;
    delete process.env.STANDARD_USER_PASSWORD;

    const resolved = resolveSeedPasswords();

    assert.ok(resolved.superAdminPassword.length === 20, 'Empty env var should trigger random password fallback');
  });
});
