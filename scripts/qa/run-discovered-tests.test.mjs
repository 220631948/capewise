/**
 * ============================================================
 * FILE: scripts/qa/run-discovered-tests.test.mjs
 * PURPOSE:
 *   Unit tests for `scripts/qa/run-discovered-tests.mjs` verifying
 *   deterministic test discovery, exclusion-list documentation hygiene,
 *   and zero regression against previously CI-wired test suites.
 *
 * RESPONSIBILITIES:
 *   - Verify `discoverTestFiles()` returns sorted, unique paths
 *   - Verify every `EXCLUDED_TESTS` entry has a non-empty reason and
 *     exists in the repository
 *   - Verify `test:health` and `test:spatial` suites are discovered
 *   - Verify every existing tracked test file wired in `test:quality`,
 *     `test:authz`, `test:domain`, and `test:unit` is covered
 *
 * ARCHITECTURE ROLE:
 *   Self-testing guardrail automatically discovered and executed by
 *   `npm run test:discover` in CI.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ./run-discovered-tests.mjs
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial unit test suite for automated test discovery.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  EXCLUDED_TESTS,
  LEGACY_INCLUDED_TESTS,
  REPO_ROOT,
  discoverTestFiles,
} from './run-discovered-tests.mjs';

test('discoverTestFiles returns a deterministic, sorted, deduplicated list', () => {
  const first = discoverTestFiles(REPO_ROOT);
  const second = discoverTestFiles(REPO_ROOT);

  assert.deepEqual(first.files, second.files);
  assert.ok(first.files.length > 200, `Expected >200 discovered tests, got ${first.files.length}`);
  assert.equal(new Set(first.files).size, first.files.length, 'Discovered test list must not contain duplicates');

  const sorted = [...first.files].sort();
  assert.deepEqual(first.files, sorted, 'Discovered test list must be sorted deterministically');
});

test('every excluded test has a non-empty documented reason and is omitted from runnable files', () => {
  const { files, excluded } = discoverTestFiles(REPO_ROOT);
  const runnableSet = new Set(files);

  assert.ok(EXCLUDED_TESTS.size > 0, 'Expected at least one environment-bound exclusion');
  assert.ok(
    EXCLUDED_TESTS.has('scripts/e2e/stripe-checkout-roundtrip.test.ts'),
    'Live Stripe E2E test must remain explicitly excluded',
  );

  for (const [file, reason] of EXCLUDED_TESTS.entries()) {
    assert.equal(typeof reason, 'string', `Exclusion reason for ${file} must be a string`);
    assert.ok(reason.trim().length >= 20, `Exclusion reason for ${file} must explain why it cannot run in CI`);
    assert.ok(existsSync(resolve(REPO_ROOT, file)), `Excluded test ${file} should exist on disk (remove stale exclusions)`);
    assert.ok(!runnableSet.has(file), `Excluded test ${file} must not appear in runnable files`);
  }

  assert.equal(excluded.length, EXCLUDED_TESTS.size, 'All excluded entries should be accounted for in discovery report');
});

test('discovery covers test:health, test:spatial, and all existing CI-wired test files', () => {
  const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
  const { files } = discoverTestFiles(REPO_ROOT);
  const runnableSet = new Set(files);

  const requiredScripts = ['test:health', 'test:spatial', 'test:quality', 'test:authz', 'test:domain', 'test:unit'];
  const missing = [];

  for (const scriptName of requiredScripts) {
    const cmd = pkg.scripts[scriptName] || '';
    for (const token of cmd.split(/\s+/)) {
      if ((token.startsWith('src/') || token.startsWith('scripts/')) && existsSync(resolve(REPO_ROOT, token))) {
        if (!runnableSet.has(token) && !EXCLUDED_TESTS.has(token)) {
          missing.push(`${scriptName}: ${token}`);
        }
      }
    }
  }

  assert.deepEqual(missing, [], `Previously wired or health/spatial tests missing from discovery: ${missing.join(', ')}`);

  for (const legacy of LEGACY_INCLUDED_TESTS) {
    assert.ok(runnableSet.has(legacy), `Legacy test ${legacy} must remain included in discovery`);
  }
});
