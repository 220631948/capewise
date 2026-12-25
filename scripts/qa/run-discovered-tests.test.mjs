/**
 * ============================================================
 * FILE: scripts/qa/run-discovered-tests.test.mjs
 * PURPOSE:
 *   Unit contract tests for `scripts/qa/run-discovered-tests.mjs`.
 *   Verifies deterministic ordering, documented exclusion reasons, and
 *   strict-superset coverage over existing package.json test suites
 *   (`test:quality`, `test:authz`, `test:domain`, `test:unit`,
 *   `test:health`, and `test:spatial`).
 *
 * RESPONSIBILITIES:
 *   - Assert discovery output is deterministic and lexicographically sorted
 *   - Assert every excluded test carries a non-empty documented reason
 *   - Assert all tests in existing CI/route suites are covered by discovery
 *   - Assert environment-bound tests (Stripe E2E, GDAL survey) are excluded
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` itself; imports only pure
 *   discovery helpers (never recursively executes the full test suite).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - ./run-discovered-tests.mjs
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created alongside run-discovered-tests.mjs.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverTestFiles, EXCLUDED_TESTS } from './run-discovered-tests.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('discoverTestFiles returns a deterministic, lexicographically sorted list', () => {
  const first = discoverTestFiles(REPO_ROOT);
  const second = discoverTestFiles(REPO_ROOT);

  assert.deepStrictEqual(first.included, second.included);
  assert.deepStrictEqual(first.excluded, second.excluded);

  const sorted = [...first.included].sort();
  assert.deepStrictEqual(first.included, sorted);
  assert.ok(
    first.included.length > 200,
    `Expected >200 discovered tests, got ${first.included.length}`
  );
});

test('every excluded test has a non-empty documented reason', () => {
  assert.ok(EXCLUDED_TESTS.size > 0, 'Expected explicit exclusion list');
  for (const [file, reason] of EXCLUDED_TESTS.entries()) {
    assert.equal(typeof file, 'string');
    assert.equal(typeof reason, 'string');
    assert.ok(reason.trim().length >= 20, `Exclusion reason for ${file} is too brief: "${reason}"`);
  }

  const { included, excluded } = discoverTestFiles(REPO_ROOT);
  const includedSet = new Set(included);
  const excludedFiles = new Set(excluded.map((e) => e.file));

  assert.ok(
    excludedFiles.has('scripts/e2e/stripe-checkout-roundtrip.test.ts'),
    'Live Stripe E2E test must be excluded from stateless CI'
  );
  assert.ok(
    !includedSet.has('scripts/e2e/stripe-checkout-roundtrip.test.ts'),
    'Excluded tests must never appear in included list'
  );
  assert.ok(
    excludedFiles.has('scripts/field/test_survey_pipeline.test.ts'),
    'GDAL survey pipeline test must be excluded from stateless CI'
  );
});

test('discovery is a strict superset of test:quality, test:authz, test:domain, test:unit, test:health, and test:spatial', () => {
  const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
  const { included } = discoverTestFiles(REPO_ROOT);
  const includedSet = new Set(included);

  const lanes = [
    'test:quality',
    'test:authz',
    'test:domain',
    'test:unit',
    'test:health',
    'test:spatial',
  ];

  const missing = [];
  for (const lane of lanes) {
    const script = pkg.scripts[lane];
    assert.ok(script, `Expected package.json script "${lane}" to exist`);
    const files = script
      .split(/\s+/)
      .filter((tok) => tok !== 'tsx' && tok !== '--test' && tok.length > 0);
    for (const file of files) {
      // Skip non-existent legacy probes if any were ever removed from disk
      if (!includedSet.has(file) && !EXCLUDED_TESTS.has(file)) {
        // Only flag files that are actually tracked on disk
        try {
          readFileSync(resolve(REPO_ROOT, file));
          missing.push(`${lane} -> ${file}`);
        } catch {
          // File does not exist on disk
        }
      }
    }
  }

  assert.deepStrictEqual(
    missing,
    [],
    `Discovery missed tracked test files from existing package.json lanes: ${missing.join(', ')}`
  );
});
