/**
 * ============================================================
 * FILE: scripts/qa/verify-dependabot-coverage.test.mjs
 * PURPOSE:
 *   Unit tests for `scripts/qa/verify-dependabot-coverage.mjs`.
 *   Verifies Dependabot YAML parsing (`directory`, inline `directories`,
 *   multiline `directories`), fail-closed detection when a tracked
 *   `package-lock.json` directory is missing, explicit ignore list support,
 *   and live repository coverage.
 *
 * RESPONSIBILITIES:
 *   - Verify `normalizeDependabotDir()` path normalization
 *   - Verify `parseDependabotNpmDirectories()` handles all Dependabot v2 forms
 *   - Verify `verifyDependabotCoverage()` fails when a lockfile directory is omitted
 *   - Verify `verifyDependabotCoverage()` honors explicit `ignoredDirs`
 *   - Verify live `.github/dependabot.yml` covers all tracked lockfile directories
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover`; guards `npm run qa:dependabot-coverage`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - ./verify-dependabot-coverage.mjs
 *
 * DATA FLOW:
 *   Input:  synthetic Dependabot YAML configs, lockfile dir lists, and live repo files
 *   Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created alongside `scripts/qa/verify-dependabot-coverage.mjs`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  normalizeDependabotDir,
  parseDependabotNpmDirectories,
  discoverTrackedLockfileDirs,
  verifyDependabotCoverage,
} from './verify-dependabot-coverage.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const SAMPLE_DEPENDABOT_SINGLE_DIR = `
version: 2
updates:
  - package-ecosystem: "npm"
    directory: "/"
    schedule:
      interval: "weekly"
  - package-ecosystem: "npm"
    directory: "/functions"
    schedule:
      interval: "weekly"
  - package-ecosystem: "github-actions"
    directory: "/actions-only"
    schedule:
      interval: "weekly"
`;

const SAMPLE_DEPENDABOT_INLINE_DIRS = `
version: 2
updates:
  - package-ecosystem: "npm"
    directories: ["/", "/functions", "/services/worker"]
    schedule:
      interval: "weekly"
`;

const SAMPLE_DEPENDABOT_BLOCK_DIRS = `
version: 2
updates:
  - directory: "/ignored-if-not-npm"
    package-ecosystem: "pip"
  - directories:
      - "/"
      - "/functions/"
    package-ecosystem: npm # inline comment
    schedule:
      interval: "weekly"
`;

test('normalizeDependabotDir normalizes root, relative, and trailing-slash paths', () => {
  assert.equal(normalizeDependabotDir('.'), '/');
  assert.equal(normalizeDependabotDir('/'), '/');
  assert.equal(normalizeDependabotDir('functions'), '/functions');
  assert.equal(normalizeDependabotDir('./functions/'), '/functions');
  assert.equal(normalizeDependabotDir('/services/worker/'), '/services/worker');
});

test('parseDependabotNpmDirectories parses separate directory entries and ignores non-npm ecosystems', () => {
  const dirs = parseDependabotNpmDirectories(SAMPLE_DEPENDABOT_SINGLE_DIR);
  assert.deepEqual([...dirs].sort(), ['/', '/functions']);
});

test('parseDependabotNpmDirectories parses inline directories arrays', () => {
  const dirs = parseDependabotNpmDirectories(SAMPLE_DEPENDABOT_INLINE_DIRS);
  assert.deepEqual([...dirs].sort(), ['/', '/functions', '/services/worker']);
});

test('parseDependabotNpmDirectories parses multiline directories lists regardless of key order', () => {
  const dirs = parseDependabotNpmDirectories(SAMPLE_DEPENDABOT_BLOCK_DIRS);
  assert.deepEqual([...dirs].sort(), ['/', '/functions']);
});

test('verifyDependabotCoverage passes when all tracked lockfile directories are covered', () => {
  const result = verifyDependabotCoverage({
    lockfileDirs: ['/', '/functions'],
    dependabotYmlContent: SAMPLE_DEPENDABOT_SINGLE_DIR,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.missingDirs, []);
});

test('verifyDependabotCoverage fails when a tracked package-lock.json directory is missing', () => {
  const result = verifyDependabotCoverage({
    lockfileDirs: ['/', '/functions', '/services/billing'],
    dependabotYmlContent: SAMPLE_DEPENDABOT_SINGLE_DIR,
  });

  assert.equal(result.ok, false);
  assert.deepEqual(result.missingDirs, ['/services/billing']);
});

test('verifyDependabotCoverage honors explicit ignoredDirs for non-deployable fixtures', () => {
  const result = verifyDependabotCoverage({
    lockfileDirs: ['/', '/functions', '/tests/fixtures/sample-pkg'],
    dependabotYmlContent: SAMPLE_DEPENDABOT_SINGLE_DIR,
    ignoredDirs: new Set(['/tests/fixtures/sample-pkg']),
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.missingDirs, []);
});

test('live repository .github/dependabot.yml covers all tracked package-lock.json directories', () => {
  const dependabotYmlContent = readFileSync(resolve(REPO_ROOT, '.github/dependabot.yml'), 'utf8');
  const lockfileDirs = discoverTrackedLockfileDirs(REPO_ROOT);

  assert.ok(lockfileDirs.includes('/'), 'expected root lockfile directory');
  assert.ok(lockfileDirs.includes('/functions'), 'expected /functions lockfile directory');

  const result = verifyDependabotCoverage({
    lockfileDirs,
    dependabotYmlContent,
  });

  assert.equal(
    result.ok,
    true,
    `Expected live .github/dependabot.yml to cover all tracked lockfiles, missing: ${result.missingDirs.join(', ')}`,
  );
});
