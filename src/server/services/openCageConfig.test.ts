/**
 * ============================================================
 * FILE: src/server/services/openCageConfig.test.ts
 * PURPOSE:
 *   Co-located unit tests for OpenCage API key resolution and
 *   placeholder rejection in src/server/services/openCageConfig.ts.
 * RESPONSIBILITIES:
 *   - Verify OPENCAGE_API_KEY precedence and GEOCODING_API_KEY fallback
 *   - Verify whitespace trimming and minimum length enforcement
 *   - Verify placeholder/dummy token rejection (case-insensitive)
 *   - Verify isOpenCageKeyValid boolean contract
 * ARCHITECTURE ROLE:
 *   Co-located unit test suite for src/server/services/openCageConfig.ts.
 * KEY ELEMENTS:
 *   - getOpenCageKey, isOpenCageKeyValid
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./openCageConfig.ts
 * DATA FLOW:
 *   Input: Controlled process.env mutations restored in afterEach/finally
 *   Output: Resolved key string/null and validity flag assertions
 * CHANGE NOTES:
 *   - Initial co-located unit test suite for openCageConfig.ts.
 * AI AGENT NOTES:
 *   - Always restores OPENCAGE_API_KEY and GEOCODING_API_KEY after each test.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { getOpenCageKey, isOpenCageKeyValid } from './openCageConfig.ts';

const ORIGINAL_OPENCAGE = process.env.OPENCAGE_API_KEY;
const ORIGINAL_GEOCODING = process.env.GEOCODING_API_KEY;

function restoreEnv(): void {
  if (ORIGINAL_OPENCAGE === undefined) {
    delete process.env.OPENCAGE_API_KEY;
  } else {
    process.env.OPENCAGE_API_KEY = ORIGINAL_OPENCAGE;
  }
  if (ORIGINAL_GEOCODING === undefined) {
    delete process.env.GEOCODING_API_KEY;
  } else {
    process.env.GEOCODING_API_KEY = ORIGINAL_GEOCODING;
  }
}

describe('openCageConfig', () => {
  afterEach(() => {
    restoreEnv();
  });

  test('returns null and false when neither environment variable is set', () => {
    delete process.env.OPENCAGE_API_KEY;
    delete process.env.GEOCODING_API_KEY;
    assert.equal(getOpenCageKey(), null);
    assert.equal(isOpenCageKeyValid(), false);
  });

  test('prefers OPENCAGE_API_KEY over GEOCODING_API_KEY and trims whitespace', () => {
    process.env.OPENCAGE_API_KEY = '   opencage-test-key-0001   ';
    process.env.GEOCODING_API_KEY = 'fallback-geocoding-key-0002';
    assert.equal(getOpenCageKey(), 'opencage-test-key-0001');
    assert.equal(isOpenCageKeyValid(), true);
  });

  test('falls back to GEOCODING_API_KEY when OPENCAGE_API_KEY is unset', () => {
    delete process.env.OPENCAGE_API_KEY;
    process.env.GEOCODING_API_KEY = 'fallback-geocoding-key-0002';
    assert.equal(getOpenCageKey(), 'fallback-geocoding-key-0002');
    assert.equal(isOpenCageKeyValid(), true);
  });

  test('rejects keys with length <= 10 after trimming', () => {
    delete process.env.GEOCODING_API_KEY;
    process.env.OPENCAGE_API_KEY = '  1234567890  ';
    assert.equal(getOpenCageKey(), null);
    assert.equal(isOpenCageKeyValid(), false);
  });

  test('rejects known placeholder and dummy keys case-insensitively', () => {
    delete process.env.GEOCODING_API_KEY;
    for (const candidate of [
      'YOUR_OPENCAGE_KEY_HERE',
      'my-placeholder-key-value',
      'DUMMY_KEY_FOR_TESTING',
    ]) {
      process.env.OPENCAGE_API_KEY = candidate;
      assert.equal(getOpenCageKey(), null, `should reject ${candidate}`);
      assert.equal(isOpenCageKeyValid(), false, `should mark ${candidate} invalid`);
    }
  });
});
