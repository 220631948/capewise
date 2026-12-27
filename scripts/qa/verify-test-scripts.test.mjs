/**
 * ============================================================
 * FILE: scripts/qa/verify-test-scripts.test.mjs
 * PURPOSE:
 *   Positive-control unit tests for `scripts/qa/verify-test-scripts.mjs`.
 *   Proves the test-script manifest gate rejects missing files, repeated
 *   `tsx --test` / `node --test` runner tokens, and duplicate file arguments,
 *   while accepting valid scripts with CLI flags and skipping non-test scripts.
 *
 * RESPONSIBILITIES:
 *   - Verify missing-file detection
 *   - Verify repeated runner-token detection (`tsx`, `node`, `--test`)
 *   - Verify duplicate file-entry detection
 *   - Verify valid scripts (with and without CLI flags) pass cleanly
 *   - Verify non-`--test` scripts (`test:hooks`, `test:rules`, etc.) are skipped
 *
 * ARCHITECTURE ROLE:
 *   Guard for `npm run qa:test-scripts`; wired into `test:quality`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./verify-test-scripts.mjs
 *
 * DATA FLOW:
 *   Input:  synthetic package.json `scripts` maps + mock file existence predicates
 *   Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created alongside `scripts/qa/verify-test-scripts.mjs`.
 *   - 2026-12-27: Added positive-control unit tests for `validateScriptTestNaming`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateScriptTestNaming, validateTestScripts } from './verify-test-scripts.mjs';

function makeFileChecker(existingFiles) {
  const set = new Set(existingFiles);
  return (_rootDir, filePath) => set.has(filePath);
}

test('accepts valid tsx --test and node --test scripts when all files exist', () => {
  const scripts = {
    'test:domain': 'tsx --test scripts/a.test.ts scripts/b.test.ts',
    'test:node': 'node --test scripts/c.test.mjs',
  };
  const result = validateTestScripts(scripts, {
    isFile: makeFileChecker(['scripts/a.test.ts', 'scripts/b.test.ts', 'scripts/c.test.mjs']),
  });
  assert.deepEqual(result.checkedScripts, ['test:domain', 'test:node']);
  assert.equal(result.totalFiles, 3);
  assert.deepEqual(result.violations, []);
});

test('detects missing test files', () => {
  const scripts = {
    'test:unit': 'tsx --test scripts/exists.test.ts scripts/__probe.test.ts',
  };
  const result = validateTestScripts(scripts, {
    isFile: makeFileChecker(['scripts/exists.test.ts']),
  });
  assert.equal(result.violations.length, 1);
  assert.equal(result.violations[0].script, 'test:unit');
  assert.equal(result.violations[0].kind, 'missing-file');
  assert.equal(result.violations[0].token, 'scripts/__probe.test.ts');
});

test('detects repeated tsx --test and node --test runner tokens', () => {
  const scripts = {
    'test:domain': 'tsx --test scripts/a.test.ts tsx --test scripts/b.test.ts',
    'test:node': 'node --test scripts/c.test.mjs node --test scripts/d.test.mjs',
  };
  const result = validateTestScripts(scripts, {
    isFile: makeFileChecker([
      'scripts/a.test.ts',
      'scripts/b.test.ts',
      'scripts/c.test.mjs',
      'scripts/d.test.mjs',
    ]),
  });
  assert.equal(result.violations.length, 4);
  assert.deepEqual(
    result.violations.map((v) => [v.script, v.kind, v.token]),
    [
      ['test:domain', 'repeated-runner-token', 'tsx'],
      ['test:domain', 'repeated-runner-token', '--test'],
      ['test:node', 'repeated-runner-token', 'node'],
      ['test:node', 'repeated-runner-token', '--test'],
    ],
  );
});

test('detects duplicate file entries in the same script', () => {
  const scripts = {
    'test:unit': 'tsx --test scripts/a.test.ts ./scripts/a.test.ts scripts/b.test.ts',
  };
  const result = validateTestScripts(scripts, {
    isFile: makeFileChecker(['scripts/a.test.ts', './scripts/a.test.ts', 'scripts/b.test.ts']),
  });
  assert.equal(result.violations.length, 1);
  assert.equal(result.violations[0].kind, 'duplicate-file');
  assert.equal(result.violations[0].token, './scripts/a.test.ts');
});

test('preserves valid CLI flags before and after --test without treating flag arguments as file paths', () => {
  const scripts = {
    'test:flags':
      'NODE_ENV=test node --import tsx --test --test-reporter spec --test-reporter-destination stdout --test-timeout=5000 --test-only scripts/a.test.ts',
    'test:tsx-flags': 'tsx --test --test-name-pattern smoke scripts/b.test.ts',
  };
  const result = validateTestScripts(scripts, {
    isFile: makeFileChecker(['scripts/a.test.ts', 'scripts/b.test.ts']),
  });
  assert.deepEqual(result.checkedScripts, ['test:flags', 'test:tsx-flags']);
  assert.equal(result.totalFiles, 2);
  assert.deepEqual(result.violations, []);
});

test('skips scripts that do not invoke tsx --test or node --test', () => {
  const scripts = {
    'test:hooks': 'tsx src/hooks/__tests__/useProjectEvidence.test.ts',
    'test:rules': 'node scripts/qa/rules-emulator-harness.cjs',
    'test:all': 'npm run test:quality && npm run test:unit',
    build: 'vite build',
  };
  const result = validateTestScripts(scripts, {
    isFile: makeFileChecker([]),
  });
  assert.deepEqual(result.checkedScripts, []);
  assert.equal(result.totalFiles, 0);
  assert.deepEqual(result.violations, []);
});

test('validateScriptTestNaming accepts canonical *.test.ts, scripts/manual/, and scripts/archive/ paths', () => {
  const result = validateScriptTestNaming([
    'scripts/bigquery-security.test.ts',
    'scripts/manual/browser-fetch.ts',
    'scripts/archive/test_legacy_probe.ts',
    'scripts/archive/test-old-probe.ts',
    'scripts/field/test_survey_pipeline.test.ts',
    'scripts/qa/run-discovered-tests.test.mjs',
  ]);
  assert.equal(result.checkedCount, 6);
  assert.deepEqual(result.violations, []);
});

test('validateScriptTestNaming rejects top-level scripts/test_*.ts and scripts/test-*.ts files', () => {
  const result = validateScriptTestNaming([
    'scripts/test_example.ts',
    'scripts/test-example.ts',
    'scripts/valid.test.ts',
  ]);
  assert.equal(result.violations.length, 2);
  assert.deepEqual(
    result.violations.map((v) => [v.kind, v.token]),
    [
      ['legacy-script-test-name', 'scripts/test_example.ts'],
      ['legacy-script-test-name', 'scripts/test-example.ts'],
    ],
  );
  assert.match(result.violations[0].message, /scripts\/<name>\.test\.ts/);
  assert.match(result.violations[0].message, /scripts\/manual\/<name>\.ts/);
});
