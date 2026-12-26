/**
 * ============================================================
 * FILE: src/lib/__tests__/firestoreUtils.unit.test.ts
 * PURPOSE:
 *   Pure Node unit tests for getFirestoreTimestampMillis and
 *   compareByUpdatedAtDesc in src/lib/firestoreUtils.ts, plus verification
 *   that firestoreUtils remains free of external imports to preserve lazy
 *   Firebase loading boundaries.
 *
 * RESPONSIBILITIES:
 *   - Verify Firestore Timestamp-like toMillis(), seconds, Date, and numeric ms normalization
 *   - Verify null/undefined/sentinel/invalid values safely fall back to 0
 *   - Verify descending updatedAt sorting order across mixed timestamp shapes
 *   - Verify src/lib/firestoreUtils.ts has zero static import statements
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by `npm run test:unit` via tsx + node:test.
 *
 * KEY ELEMENTS:
 *   - getFirestoreTimestampMillis test suite
 *   - compareByUpdatedAtDesc test suite
 *   - zero-import boundary assertion for firestoreUtils.ts
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - ../firestoreUtils
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getFirestoreTimestampMillis,
  getFirestoreTimestampMillisOrNull,
  toFirestoreTimestampMillis,
  toFirestoreDate,
  compareByUpdatedAtDesc,
  compareByCreatedAtDesc,
  getFirestoreTimestampCacheKey,
} from '../firestoreUtils';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

describe('getFirestoreTimestampMillis', () => {
  test('uses toMillis() when present on a Firestore Timestamp-like object', () => {
    const ts = { toMillis: () => 1700005000123 };
    assert.strictEqual(getFirestoreTimestampMillis(ts), 1700005000123);
  });

  test('prefers toMillis() over seconds when both are present', () => {
    const ts = { toMillis: () => 0, seconds: 9999 };
    assert.strictEqual(getFirestoreTimestampMillis(ts), 0);
  });

  test('converts plain { seconds } objects to milliseconds', () => {
    assert.strictEqual(getFirestoreTimestampMillis({ seconds: 1700000000 }), 1700000000000);
  });

  test('accepts Date instances and finite numeric epoch milliseconds', () => {
    assert.strictEqual(getFirestoreTimestampMillis(new Date(1700001234000)), 1700001234000);
    assert.strictEqual(getFirestoreTimestampMillis(1700009999000), 1700009999000);
  });

  test('returns 0 for null, undefined, sentinel objects, invalid dates, non-finite numbers, and strings', () => {
    assert.strictEqual(getFirestoreTimestampMillis(null), 0);
    assert.strictEqual(getFirestoreTimestampMillis(undefined), 0);
    assert.strictEqual(getFirestoreTimestampMillis({}), 0);
    assert.strictEqual(getFirestoreTimestampMillis(new Date('invalid')), 0);
    assert.strictEqual(getFirestoreTimestampMillis(Number.NaN), 0);
    assert.strictEqual(getFirestoreTimestampMillis(Number.POSITIVE_INFINITY), 0);
    assert.strictEqual(getFirestoreTimestampMillis({ toMillis: () => Number.NaN }), 0);
    assert.strictEqual(getFirestoreTimestampMillis({ seconds: Number.NaN }), 0);
    assert.strictEqual(getFirestoreTimestampMillis('2026-01-01T00:00:00Z'), 0);
  });

  test('supports toDate(), nanoseconds, and {_seconds, _nanoseconds} shapes', () => {
    assert.strictEqual(
      getFirestoreTimestampMillis({ toDate: () => new Date(1700001234567) }),
      1700001234567,
    );
    assert.strictEqual(
      getFirestoreTimestampMillis({ seconds: 1700000000, nanoseconds: 500_000_000 }),
      1700000000500,
    );
    assert.strictEqual(
      getFirestoreTimestampMillis({ _seconds: 1700000000, _nanoseconds: 250_000_000 }),
      1700000000250,
    );
    assert.strictEqual(
      getFirestoreTimestampMillis({ _seconds: 1700000000 }),
      1700000000000,
    );
  });
});

describe('toFirestoreTimestampMillis', () => {
  test('converts all supported timestamp shapes to epoch milliseconds', () => {
    assert.strictEqual(toFirestoreTimestampMillis({ toMillis: () => 1700005000123 }), 1700005000123);
    assert.strictEqual(toFirestoreTimestampMillis({ toMillis: () => 0, seconds: 9999 }), 0);
    assert.strictEqual(
      toFirestoreTimestampMillis({ toDate: () => new Date(1700001234567) }),
      1700001234567,
    );
    assert.strictEqual(
      toFirestoreTimestampMillis({ seconds: 1700000000, nanoseconds: 750_000_000 }),
      1700000000750,
    );
    assert.strictEqual(
      toFirestoreTimestampMillis({ _seconds: 1700000000, _nanoseconds: 125_000_000 }),
      1700000000125,
    );
    assert.strictEqual(toFirestoreTimestampMillis(new Date(1700001234000)), 1700001234000);
    assert.strictEqual(toFirestoreTimestampMillis(1700009999000), 1700009999000);
    assert.strictEqual(toFirestoreTimestampMillis(0), 0);
  });

  test('ignores strings by default and parses date strings only when allowString is true', () => {
    const iso = '2026-01-15T12:30:00.000Z';
    assert.strictEqual(toFirestoreTimestampMillis(iso), null);
    assert.strictEqual(toFirestoreTimestampMillis(iso, { allowString: true }), Date.parse(iso));
    assert.strictEqual(toFirestoreTimestampMillis('not-a-date', { allowString: true }), null);
    assert.strictEqual(toFirestoreTimestampMillis('', { allowString: true }), null);
  });

  test('returns null for missing, empty, or invalid inputs', () => {
    assert.strictEqual(toFirestoreTimestampMillis(null), null);
    assert.strictEqual(toFirestoreTimestampMillis(undefined), null);
    assert.strictEqual(toFirestoreTimestampMillis({}), null);
    assert.strictEqual(toFirestoreTimestampMillis(new Date('invalid')), null);
    assert.strictEqual(toFirestoreTimestampMillis(Number.NaN), null);
    assert.strictEqual(toFirestoreTimestampMillis(Number.POSITIVE_INFINITY), null);
    assert.strictEqual(toFirestoreTimestampMillis({ toMillis: () => Number.NaN }), null);
    assert.strictEqual(toFirestoreTimestampMillis({ toDate: () => new Date('invalid') }), null);
    assert.strictEqual(toFirestoreTimestampMillis({ seconds: Number.NaN }), null);
    assert.strictEqual(toFirestoreTimestampMillis({ _seconds: Number.NaN }), null);
  });
});

describe('toFirestoreDate', () => {
  test('returns a valid Date across supported timestamp shapes and respects allowString', () => {
    assert.strictEqual(
      toFirestoreDate({ toDate: () => new Date('2026-02-01T00:00:00.000Z') })?.toISOString(),
      '2026-02-01T00:00:00.000Z',
    );
    assert.strictEqual(
      toFirestoreDate({ toMillis: () => Date.UTC(2026, 1, 2) })?.toISOString(),
      '2026-02-02T00:00:00.000Z',
    );
    assert.strictEqual(
      toFirestoreDate({ seconds: 1700000000, nanoseconds: 500_000_000 })?.getTime(),
      1700000000500,
    );
    assert.strictEqual(
      toFirestoreDate({ _seconds: 1700000000, _nanoseconds: 250_000_000 })?.getTime(),
      1700000000250,
    );
    assert.strictEqual(toFirestoreDate('2026-03-01T00:00:00.000Z'), null);
    assert.strictEqual(
      toFirestoreDate('2026-03-01T00:00:00.000Z', { allowString: true })?.toISOString(),
      '2026-03-01T00:00:00.000Z',
    );
  });

  test('returns null for invalid or out-of-range timestamps', () => {
    assert.strictEqual(toFirestoreDate(null), null);
    assert.strictEqual(toFirestoreDate(undefined), null);
    assert.strictEqual(toFirestoreDate({}), null);
    assert.strictEqual(toFirestoreDate(new Date('invalid')), null);
    assert.strictEqual(toFirestoreDate(1e20), null);
  });
});

describe('getFirestoreTimestampCacheKey', () => {
  test('preserves arbitrary strings, nanosecond precision, and converts supported shapes', () => {
    assert.strictEqual(getFirestoreTimestampCacheKey('v42-custom'), 'v42-custom');
    assert.strictEqual(getFirestoreTimestampCacheKey('2026-01-01T00:00:00Z'), '2026-01-01T00:00:00Z');
    assert.strictEqual(getFirestoreTimestampCacheKey(1700009999000), '1700009999000');
    assert.strictEqual(getFirestoreTimestampCacheKey(new Date(1700001234000)), '1700001234000');
    assert.strictEqual(getFirestoreTimestampCacheKey({ toMillis: () => 1700005000123 }), '1700005000123');
    assert.strictEqual(
      getFirestoreTimestampCacheKey({ seconds: 1700000000, nanoseconds: 123456789 }),
      '1700000000.123456789',
    );
    assert.strictEqual(getFirestoreTimestampCacheKey({ seconds: 1700000000 }), '1700000000.0');
    assert.strictEqual(
      getFirestoreTimestampCacheKey({ _seconds: 1700000000, _nanoseconds: 987654321 }),
      '1700000000.987654321',
    );
    assert.strictEqual(
      getFirestoreTimestampCacheKey({ toDate: () => new Date(1700001234000) }),
      '1700001234000',
    );
  });

  test('returns null for missing or invalid cache key inputs', () => {
    assert.strictEqual(getFirestoreTimestampCacheKey(null), null);
    assert.strictEqual(getFirestoreTimestampCacheKey(undefined), null);
    assert.strictEqual(getFirestoreTimestampCacheKey({}), null);
    assert.strictEqual(getFirestoreTimestampCacheKey(Number.NaN), null);
    assert.strictEqual(getFirestoreTimestampCacheKey(new Date('invalid')), null);
  });
});

describe('compareByCreatedAtDesc', () => {
  test('orders newer createdAt records first across mixed timestamp shapes', () => {
    const items = [
      { id: 'missing' },
      { id: 'older-seconds', createdAt: { seconds: 1700000000 } },
      { id: 'newest-underscore', createdAt: { _seconds: 1700006000, _nanoseconds: 500_000_000 } },
      { id: 'middle-todate', createdAt: { toDate: () => new Date(1700002000000) } },
    ];

    const sorted = [...items].sort(compareByCreatedAtDesc);
    assert.deepStrictEqual(
      sorted.map((item) => item.id),
      ['newest-underscore', 'middle-todate', 'older-seconds', 'missing'],
    );
  });

  test('returns 0 for equal or missing createdAt timestamps', () => {
    assert.strictEqual(
      compareByCreatedAtDesc(
        { createdAt: { seconds: 1700000000 } },
        { createdAt: { toMillis: () => 1700000000000 } },
      ),
      0,
    );
    assert.strictEqual(compareByCreatedAtDesc({}, { createdAt: null }), 0);
  });
});

describe('compareByUpdatedAtDesc', () => {
  test('orders newer records before older records across mixed timestamp shapes', () => {
    const items = [
      { id: 'missing' },
      { id: 'older-seconds', updatedAt: { seconds: 1700000000 } },
      { id: 'newest-tomillis', updatedAt: { toMillis: () => 1700005000500 } },
      { id: 'middle-seconds', updatedAt: { seconds: 1700002000 } },
    ];

    const sorted = [...items].sort(compareByUpdatedAtDesc);
    assert.deepStrictEqual(
      sorted.map((item) => item.id),
      ['newest-tomillis', 'middle-seconds', 'older-seconds', 'missing']
    );
  });

  test('returns 0 for equal timestamps or two missing timestamps', () => {
    assert.strictEqual(
      compareByUpdatedAtDesc(
        { updatedAt: { seconds: 1700000000 } },
        { updatedAt: { toMillis: () => 1700000000000 } }
      ),
      0
    );
    assert.strictEqual(compareByUpdatedAtDesc({}, { updatedAt: null }), 0);
  });
});

describe('getFirestoreTimestampMillisOrNull', () => {
  test('supports toDate(), nanoseconds, and _seconds/_nanoseconds shapes', () => {
    assert.strictEqual(
      getFirestoreTimestampMillisOrNull({ toDate: () => new Date(1700005000456) }),
      1700005000456,
    );
    assert.strictEqual(
      getFirestoreTimestampMillisOrNull({ seconds: 1700000000, nanoseconds: 500_000_000 }),
      1700000000500,
    );
    assert.strictEqual(
      getFirestoreTimestampMillisOrNull({ _seconds: 1700000000, _nanoseconds: 250_000_000 }),
      1700000000250,
    );
    assert.strictEqual(getFirestoreTimestampMillisOrNull({ seconds: 0 }), 0);
  });

  test('parses ISO strings only when parseStrings is enabled', () => {
    const iso = '2026-01-15T12:30:00.000Z';
    assert.strictEqual(getFirestoreTimestampMillisOrNull(iso), null);
    assert.strictEqual(
      getFirestoreTimestampMillisOrNull(iso, { parseStrings: true }),
      Date.parse(iso),
    );
    assert.strictEqual(
      getFirestoreTimestampMillisOrNull('not-a-date', { parseStrings: true }),
      null,
    );
  });

  test('returns null for missing or invalid values', () => {
    assert.strictEqual(getFirestoreTimestampMillisOrNull(null), null);
    assert.strictEqual(getFirestoreTimestampMillisOrNull(undefined), null);
    assert.strictEqual(getFirestoreTimestampMillisOrNull({}), null);
    assert.strictEqual(getFirestoreTimestampMillisOrNull({ toDate: () => new Date('invalid') }), null);
    assert.strictEqual(getFirestoreTimestampMillisOrNull(Number.NaN), null);
  });
});

describe('toFirestoreDate', () => {
  test('converts valid timestamp shapes into Date instances and rejects out-of-range epochs', () => {
    const fromSeconds = toFirestoreDate({ seconds: 1700000000 });
    assert.ok(fromSeconds instanceof Date);
    assert.strictEqual(fromSeconds.getTime(), 1700000000000);

    const fromIso = toFirestoreDate('2026-02-01T00:00:00.000Z', { parseStrings: true });
    assert.ok(fromIso instanceof Date);
    assert.strictEqual(fromIso.toISOString(), '2026-02-01T00:00:00.000Z');

    assert.strictEqual(toFirestoreDate('2026-02-01T00:00:00.000Z'), null);
    assert.strictEqual(toFirestoreDate(1e20), null);
    assert.strictEqual(toFirestoreDate(null), null);
  });
});

describe('compareByCreatedAtDesc', () => {
  test('orders newer records before older records across mixed timestamp shapes', () => {
    const items = [
      { id: 'missing' },
      { id: 'older-seconds', createdAt: { seconds: 1700000000 } },
      { id: 'newest-tomillis', createdAt: { toMillis: () => 1700005000500 } },
      { id: 'middle-todate', createdAt: { toDate: () => new Date(1700002000000) } },
    ];

    const sorted = [...items].sort(compareByCreatedAtDesc);
    assert.deepStrictEqual(
      sorted.map((item) => item.id),
      ['newest-tomillis', 'middle-todate', 'older-seconds', 'missing'],
    );
  });
});

describe('getFirestoreTimestampCacheKey', () => {
  test('preserves null, raw strings, finite numbers, Date, toMillis, and seconds.nanoseconds', () => {
    assert.strictEqual(getFirestoreTimestampCacheKey(null), null);
    assert.strictEqual(getFirestoreTimestampCacheKey(undefined), null);
    assert.strictEqual(getFirestoreTimestampCacheKey('2026-01-01T00:00:00Z'), '2026-01-01T00:00:00Z');
    assert.strictEqual(getFirestoreTimestampCacheKey(1700000000000), '1700000000000');
    assert.strictEqual(getFirestoreTimestampCacheKey(new Date(1700001234000)), '1700001234000');
    assert.strictEqual(getFirestoreTimestampCacheKey({ toMillis: () => 1700005000123 }), '1700005000123');
    assert.strictEqual(
      getFirestoreTimestampCacheKey({ seconds: 1700000000, nanoseconds: 123000000 }),
      '1700000000.123000000',
    );
    assert.strictEqual(getFirestoreTimestampCacheKey({ seconds: 1700000000 }), '1700000000.0');
    assert.strictEqual(
      getFirestoreTimestampCacheKey({ _seconds: 1700000000, _nanoseconds: 456 }),
      '1700000000.456',
    );
    assert.strictEqual(
      getFirestoreTimestampCacheKey({ toDate: () => new Date(1700009999000) }),
      '1700009999000',
    );
    assert.strictEqual(getFirestoreTimestampCacheKey({}), null);
  });
});

describe('firestoreUtils module boundary', () => {
  test('contains zero external imports so lazy Firebase hooks remain isolated', () => {
    const source = readFileSync(resolve(__dirname, '../firestoreUtils.ts'), 'utf8');
    const withoutBlockComments = source.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.strictEqual(
      /^\s*import\s+/m.test(withoutBlockComments),
      false,
      'src/lib/firestoreUtils.ts must not contain any import statements',
    );
  });
});
