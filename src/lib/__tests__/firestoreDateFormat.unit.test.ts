/**
 * ============================================================
 * FILE: src/lib/__tests__/firestoreDateFormat.unit.test.ts
 * PURPOSE:
 *   Pure Node unit tests for the shared UI date formatters in
 *   src/lib/firestoreDateFormat.ts, plus a boundary test verifying
 *   that server routes and hooks never import the UI formatting module.
 *
 * RESPONSIBILITIES:
 *   - Verify formatFirestoreCardDate across mixed timestamp shapes and fallbacks
 *   - Verify formatFirestoreAuditTimestamp across mixed shapes and current-time fallback
 *   - Verify formatFirestoreLocaleDate across mixed shapes, 'N/A' fallback, and parseStrings
 *   - Verify formatFirestoreIsoDate across mixed shapes and caller-supplied fallback
 *   - Verify bundle isolation (src/server/ and src/hooks/ never import firestoreDateFormat)
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by `npm run test:unit` via tsx + node:test.
 *
 * KEY ELEMENTS:
 *   - formatFirestoreCardDate test suite
 *   - formatFirestoreAuditTimestamp test suite
 *   - formatFirestoreLocaleDate test suite
 *   - formatFirestoreIsoDate test suite
 *   - bundle-isolation assertion
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - date-fns (format)
 *   - ../firestoreDateFormat
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format } from 'date-fns';
import {
  formatFirestoreCardDate,
  formatFirestoreAuditTimestamp,
  formatFirestoreLocaleDate,
  formatFirestoreIsoDate,
} from '../firestoreDateFormat';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const SAMPLE_MS = Date.UTC(2026, 2, 15, 10, 30, 0); // 2026-03-15T10:30:00.000Z
const SAMPLE_DATE = new Date(SAMPLE_MS);

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      if (entry === '__tests__') continue;
      results.push(...collectTsFiles(fullPath));
    } else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.(ts|tsx)$/.test(entry)) {
      results.push(fullPath);
    }
  }
  return results;
}

describe('formatFirestoreCardDate', () => {
  test('formats mixed Firestore timestamp shapes with MMM d, yyyy', () => {
    const expected = format(SAMPLE_DATE, 'MMM d, yyyy');
    assert.strictEqual(formatFirestoreCardDate({ toMillis: () => SAMPLE_MS }), expected);
    assert.strictEqual(formatFirestoreCardDate({ toDate: () => SAMPLE_DATE }), expected);
    assert.strictEqual(formatFirestoreCardDate({ seconds: SAMPLE_MS / 1000 }), expected);
    assert.strictEqual(formatFirestoreCardDate({ _seconds: SAMPLE_MS / 1000 }), expected);
    assert.strictEqual(formatFirestoreCardDate(SAMPLE_DATE), expected);
    assert.strictEqual(formatFirestoreCardDate(SAMPLE_MS), expected);
  });

  test('returns Recently by default or custom fallback for invalid/missing values', () => {
    assert.strictEqual(formatFirestoreCardDate(null), 'Recently');
    assert.strictEqual(formatFirestoreCardDate(undefined), 'Recently');
    assert.strictEqual(formatFirestoreCardDate({}), 'Recently');
    assert.strictEqual(formatFirestoreCardDate('2026-03-15T10:30:00.000Z'), 'Recently');
    assert.strictEqual(formatFirestoreCardDate(1e20), 'Recently');
    assert.strictEqual(formatFirestoreCardDate(null, 'Just now'), 'Just now');
  });
});

describe('formatFirestoreAuditTimestamp', () => {
  test('formats mixed timestamp shapes with toLocaleString()', () => {
    const expected = SAMPLE_DATE.toLocaleString();
    assert.strictEqual(formatFirestoreAuditTimestamp({ toDate: () => SAMPLE_DATE }), expected);
    assert.strictEqual(formatFirestoreAuditTimestamp({ toMillis: () => SAMPLE_MS }), expected);
    assert.strictEqual(formatFirestoreAuditTimestamp({ seconds: SAMPLE_MS / 1000 }), expected);
    assert.strictEqual(formatFirestoreAuditTimestamp(SAMPLE_DATE), expected);
  });

  test('falls back to fallbackDate or current time toLocaleString()', () => {
    const fallback = new Date(Date.UTC(2025, 0, 1, 0, 0, 0));
    assert.strictEqual(formatFirestoreAuditTimestamp(null, fallback), fallback.toLocaleString());
    assert.strictEqual(formatFirestoreAuditTimestamp({}, fallback), fallback.toLocaleString());

    const defaultResult = formatFirestoreAuditTimestamp(undefined);
    assert.strictEqual(typeof defaultResult, 'string');
    assert.ok(defaultResult.length > 0);
  });
});

describe('formatFirestoreLocaleDate', () => {
  test('formats mixed timestamp shapes with toLocaleDateString() and N/A fallback', () => {
    const expected = SAMPLE_DATE.toLocaleDateString();
    assert.strictEqual(formatFirestoreLocaleDate({ toDate: () => SAMPLE_DATE }), expected);
    assert.strictEqual(formatFirestoreLocaleDate({ toMillis: () => SAMPLE_MS }), expected);
    assert.strictEqual(formatFirestoreLocaleDate({ seconds: SAMPLE_MS / 1000 }), expected);
    assert.strictEqual(formatFirestoreLocaleDate(SAMPLE_DATE), expected);
    assert.strictEqual(formatFirestoreLocaleDate(null), 'N/A');
    assert.strictEqual(formatFirestoreLocaleDate(undefined), 'N/A');
    assert.strictEqual(formatFirestoreLocaleDate({}, { fallback: 'Unknown' }), 'Unknown');
  });

  test('supports opt-in string parsing without breaking default behavior', () => {
    const iso = '2026-03-15T10:30:00.000Z';
    assert.strictEqual(formatFirestoreLocaleDate(iso), 'N/A');
    assert.strictEqual(
      formatFirestoreLocaleDate(iso, { parseStrings: true }),
      new Date(Date.parse(iso)).toLocaleDateString(),
    );
    assert.strictEqual(
      formatFirestoreLocaleDate('invalid-date-string', { parseStrings: true }),
      'N/A',
    );
  });
});

describe('formatFirestoreIsoDate', () => {
  test('formats mixed timestamp shapes with toISOString() and caller-supplied fallback', () => {
    const expected = '2026-03-15T10:30:00.000Z';
    assert.strictEqual(formatFirestoreIsoDate({ toDate: () => SAMPLE_DATE }, '2025-01-01'), expected);
    assert.strictEqual(formatFirestoreIsoDate({ toMillis: () => SAMPLE_MS }, '2025-01-01'), expected);
    assert.strictEqual(formatFirestoreIsoDate({ seconds: SAMPLE_MS / 1000 }, '2025-01-01'), expected);
    assert.strictEqual(formatFirestoreIsoDate(null, '2025-01-01'), '2025-01-01');
    assert.strictEqual(formatFirestoreIsoDate(undefined, '2025-01-01'), '2025-01-01');
    assert.strictEqual(formatFirestoreIsoDate({}, '2025-01-01'), '2025-01-01');
  });
});

describe('firestoreDateFormat bundle isolation boundary', () => {
  test('no production file in src/server/ or src/hooks/ imports firestoreDateFormat', () => {
    const srcDir = resolve(__dirname, '../..');
    const serverFiles = collectTsFiles(join(srcDir, 'server'));
    const hookFiles = collectTsFiles(join(srcDir, 'hooks'));

    for (const file of [...serverFiles, ...hookFiles]) {
      const content = readFileSync(file, 'utf8');
      assert.strictEqual(
        /firestoreDateFormat/.test(content),
        false,
        `${file} must not import src/lib/firestoreDateFormat.ts; use src/lib/firestoreUtils.ts directly`,
      );
    }
  });
});
