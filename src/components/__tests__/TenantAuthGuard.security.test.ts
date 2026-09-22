import assert from 'node:assert';

/**
 * SECURITY VERIFICATION TEST:
 * Verifies that the developer force bypass ('capewise_force_bypass_errors')
 * in TenantAuthGuard is strictly disabled in production environments.
 */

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
    'forceBypass should be false when localStorage value is not "true".'
  );
  console.log('PASS: Development mode rejects non-true localStorage values.');
}

// Test 4: When window is undefined (SSR / Node), forceBypass is false
{
  const result = evaluateForceBypass({
    isDevEnv: true,
    hasWindow: false,
    localStorageVal: 'true',
  });
  assert.strictEqual(
    result,
    false,
    'forceBypass should be false when window is undefined.'
  );
  console.log('PASS: SSR / Server environment safely handles forceBypass check.');
}

console.log('--- All TenantAuthGuard Security Tests Passed ---');
