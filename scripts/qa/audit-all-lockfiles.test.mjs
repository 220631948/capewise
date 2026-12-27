/**
 * ============================================================
 * FILE: scripts/qa/audit-all-lockfiles.test.mjs
 * PURPOSE:
 *   Unit tests for `scripts/qa/audit-all-lockfiles.mjs`.
 *   Verifies tracked `package-lock.json` discovery, `node_modules` exclusion,
 *   non-short-circuiting execution across all packages when an earlier audit
 *   fails, and live discovery of both root and `functions/`.
 *
 * RESPONSIBILITIES:
 *   - Verify `extractLockfileDirectories()` filtering and deterministic ordering
 *   - Verify `auditLockfiles()` executes every package even when root fails
 *   - Verify fail-closed behavior when zero lockfiles are discovered
 *   - Verify `discoverLockfileDirectories()` finds `.` and `functions` in this repo
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover`; guards `scripts/qa/audit-all-lockfiles.mjs`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:path, node:url
 *   - ./audit-all-lockfiles.mjs
 *
 * DATA FLOW:
 *   Input:  synthetic `git ls-files -z` payloads and stubbed audit runners
 *   Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created alongside `scripts/qa/audit-all-lockfiles.mjs`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractLockfileDirectories,
  discoverLockfileDirectories,
  auditLockfiles,
} from './audit-all-lockfiles.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('extractLockfileDirectories discovers root and nested lockfiles while excluding node_modules', () => {
  const sample = [
    'package.json',
    'package-lock.json',
    'functions/package-lock.json',
    'services/worker/package-lock.json',
    'node_modules/foo/package-lock.json',
    'functions/node_modules/bar/package-lock.json',
    'docs/my-package-lock.json',
    'README.md',
  ].join('\0');

  const dirs = extractLockfileDirectories(sample);
  assert.deepEqual(dirs, ['.', 'functions', 'services/worker']);
});

test('auditLockfiles runs all package audits even when the root package fails', () => {
  const executed = [];
  const result = auditLockfiles({
    repoRoot: '/tmp/fake-repo',
    lockfileDirs: ['.', 'functions', 'services/worker'],
    auditLevel: 'high',
    log: () => {},
    runAudit: (cwd, auditLevel, dir) => {
      executed.push({ cwd, auditLevel, dir });
      if (dir === '.') {
        return { ok: false, exitCode: 1, error: null };
      }
      if (dir === 'services/worker') {
        return { ok: false, exitCode: 1, error: 'high advisory' };
      }
      return { ok: true, exitCode: 0, error: null };
    },
  });

  assert.equal(result.ok, false);
  assert.deepEqual(
    executed.map((e) => e.dir),
    ['.', 'functions', 'services/worker'],
  );
  assert.equal(executed.every((e) => e.auditLevel === 'high'), true);
  assert.equal(result.results.length, 3);
  assert.equal(result.results[0].ok, false);
  assert.equal(result.results[1].ok, true);
  assert.equal(result.results[2].ok, false);
});

test('auditLockfiles succeeds when every discovered package passes', () => {
  const result = auditLockfiles({
    repoRoot: '/tmp/fake-repo',
    lockfileDirs: ['.', 'functions'],
    log: () => {},
    runAudit: () => ({ ok: true, exitCode: 0, error: null }),
  });

  assert.equal(result.ok, true);
  assert.equal(result.results.length, 2);
  assert.equal(result.results.every((r) => r.ok), true);
});

test('auditLockfiles fails closed when zero lockfiles are discovered', () => {
  const result = auditLockfiles({
    repoRoot: '/tmp/fake-repo',
    lockfileDirs: [],
    log: () => {},
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /No tracked package-lock\.json/);
});

test('discoverLockfileDirectories finds both root and functions in this repository', () => {
  const dirs = discoverLockfileDirectories(REPO_ROOT);
  assert.ok(dirs.includes('.'), 'expected root package-lock.json to be discovered');
  assert.ok(dirs.includes('functions'), 'expected functions/package-lock.json to be discovered');
});
