/**
 * ============================================================
 * FILE: src/server/services/openCageConfig.test.ts
 * PURPOSE:
 *   Offline unit tests for server-only OpenCage API key resolution
 *   and placeholder filtering in src/server/services/openCageConfig.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify OPENCAGE_API_KEY and GEOCODING_API_KEY fallback & precedence
 *   - Verify trimming and rejection of short (<= 10 chars) keys
 *   - Verify case-insensitive rejection of placeholder/dummy/your_ tokens
 *   - Restore process.env cleanly after every test
 *
 * ARCHITECTURE ROLE:
 *   Co-located unit test suite for openCageConfig.ts (100% offline).
 *
 * KEY ELEMENTS:
 *   - getOpenCageKey()
 *   - isOpenCageKeyValid()
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./openCageConfig.ts
 * ============================================================
 */

import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getOpenCageKey, isOpenCageKeyValid } from './openCageConfig.ts';

describe('openCageConfig', () => {
  let savedOpenCageKey: string | undefined;
  let savedGeocodingKey: string | undefined;

  beforeEach(() => {
    savedOpenCageKey = process.env.OPENCAGE_API_KEY;
    savedGeocodingKey = process.env.GEOCODING_API_KEY;
    delete process.env.OPENCAGE_API_KEY;
    delete process.env.GEOCODING_API_KEY;
  });

  afterEach(() => {
    if (savedOpenCageKey === undefined) {
      delete process.env.OPENCAGE_API_KEY;
    } else {
      process.env.OPENCAGE_API_KEY = savedOpenCageKey;
    }
    if (savedGeocodingKey === undefined) {
      delete process.env.GEOCODING_API_KEY;
    } else {
      process.env.GEOCODING_API_KEY = savedGeocodingKey;
    }
  });

  it('returns null and false when neither env variable is set', () => {
    assert.equal(getOpenCageKey(), null);
    assert.equal(isOpenCageKeyValid(), false);
  });

  it('returns trimmed OPENCAGE_API_KEY when valid', () => {
    const sample = `test_${'a'.repeat(12)}`;
    process.env.OPENCAGE_API_KEY = `  ${sample}  `;
    assert.equal(getOpenCageKey(), sample);
    assert.equal(isOpenCageKeyValid(), true);
  });

  it('falls back to GEOCODING_API_KEY when OPENCAGE_API_KEY is unset', () => {
    const sample = `test_${'b'.repeat(12)}`;
    process.env.GEOCODING_API_KEY = sample;
    assert.equal(getOpenCageKey(), sample);
    assert.equal(isOpenCageKeyValid(), true);
  });

  it('prefers OPENCAGE_API_KEY over GEOCODING_API_KEY when both are set', () => {
    const primary = `test_${'p'.repeat(12)}`;
    const secondary = `test_${'s'.repeat(12)}`;
    process.env.OPENCAGE_API_KEY = primary;
    process.env.GEOCODING_API_KEY = secondary;
    assert.equal(getOpenCageKey(), primary);
  });

  it('rejects keys with length <= 10 after trimming', () => {
    process.env.OPENCAGE_API_KEY = '   1234567890   ';
    assert.equal(getOpenCageKey(), null);
    assert.equal(isOpenCageKeyValid(), false);

    process.env.OPENCAGE_API_KEY = '12345678901';
    assert.equal(getOpenCageKey(), '12345678901');
    assert.equal(isOpenCageKeyValid(), true);
  });

  it('rejects placeholder, dummy, and your_ tokens case-insensitively', () => {
    for (const invalid of [
      'YOUR_OPENCAGE_KEY_HERE',
      'my_your_secret_key_value',
      'some_PLACEHOLDER_value_123',
      'test_DuMmY_api_key_999',
    ]) {
      process.env.OPENCAGE_API_KEY = invalid;
      assert.equal(getOpenCageKey(), null, `Expected ${invalid} to be rejected`);
      assert.equal(isOpenCageKeyValid(), false);
    }
  });
});
