/**
 * ============================================================
 * FILE: src/lib/__tests__/firestoreUtils.unit.test.ts
 * PURPOSE:
 *   Unit tests for getFirestoreTimestampMillis and compareByUpdatedAtDesc in
 *   src/lib/firestoreUtils.ts, plus verification that firestoreUtils remains
 *   free of external imports to preserve lazy Firebase loading boundaries.
 *
 * RESPONSIBILITIES:
 *   - Verify getFirestoreTimestampMillis handles toMillis(), seconds, precedence,
 *     and missing/invalid values
 *   - Verify compareByUpdatedAtDesc sorts mixed timestamp formats newest-first
 *   - Verify src/lib/firestoreUtils.ts has zero static import statements
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executing in `npm run test:unit` and `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - getFirestoreTimestampMillis tests
 *   - compareByUpdatedAtDesc tests
 *   - zero-import boundary assertion for firestoreUtils.ts
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - ../firestoreUtils
 *
 * DATA FLOW:
 *   Input: synthetic timestamp objects and record arrays
 *   Output: assertions on millisecond conversion and descending sort order
 *
 * CHANGE NOTES:
 *   - Created alongside extraction of shared timestamp comparator helpers.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/lib/__tests__/firestoreUtils.unit.test.ts`.
 * ============================================================
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getFirestoreTimestampMillis,
  compareByUpdatedAtDesc,
} from '../firestoreUtils';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

describe('getFirestoreTimestampMillis', () => {
  test('uses toMillis() when present on a Timestamp-like object', () => {
    const ts = { toMillis: () => 1_700_000_123_456 };
    assert.equal(getFirestoreTimestampMillis(ts), 1_700_000_123_456);
  });

  test('prefers toMillis() over seconds when both are present', () => {
    const ts = {
      toMillis: () => 1_700_000_500_000,
      seconds: 1_600_000_000,
    };
    assert.equal(getFirestoreTimestampMillis(ts), 1_700_000_500_000);
  });

  test('falls back to seconds * 1000 when toMillis is absent', () => {
    assert.equal(getFirestoreTimestampMillis({ seconds: 1_700_000_000 }), 1_700_000_000_000);
    assert.equal(getFirestoreTimestampMillis({ seconds: 0 }), 0);
  });

  test('returns 0 for missing, null, undefined, or non-timestamp values', () => {
    assert.equal(getFirestoreTimestampMillis(undefined), 0);
    assert.equal(getFirestoreTimestampMillis(null), 0);
    assert.equal(getFirestoreTimestampMillis({}), 0);
    assert.equal(getFirestoreTimestampMillis('2026-01-01'), 0);
    assert.equal(getFirestoreTimestampMillis(12345), 0);
  });
});

describe('compareByUpdatedAtDesc', () => {
  test('sorts mixed toMillis, seconds, and missing updatedAt values newest-first', () => {
    const items = [
      { id: 'missing' },
      { id: 'older-seconds', updatedAt: { seconds: 1_700_000_000 } },
      { id: 'newest-toMillis', updatedAt: { toMillis: () => 1_700_010_000_000 } },
      { id: 'middle-seconds', updatedAt: { seconds: 1_700_005_000 } },
      { id: 'null-ts', updatedAt: null },
    ];

    const sorted = [...items].sort(compareByUpdatedAtDesc);
    assert.deepEqual(
      sorted.map((item) => item.id),
      ['newest-toMillis', 'middle-seconds', 'older-seconds', 'missing', 'null-ts'],
    );
  });

  test('returns 0 when both records have equal timestamps or missing timestamps', () => {
    assert.equal(compareByUpdatedAtDesc({}, {}), 0);
    assert.equal(
      compareByUpdatedAtDesc(
        { updatedAt: { toMillis: () => 5_000 } },
        { updatedAt: { seconds: 5 } },
      ),
      0,
    );
  });
});

describe('firestoreUtils module boundary', () => {
  test('contains zero external imports so lazy Firebase hooks remain isolated', () => {
    const source = readFileSync(resolve(__dirname, '../firestoreUtils.ts'), 'utf8');
    const withoutBlockComments = source.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.equal(
      /^\s*import\s+/m.test(withoutBlockComments),
      false,
      'src/lib/firestoreUtils.ts must not contain any import statements',
    );
  });
});
