/**
 * ============================================================
 * FILE: scripts/qa/verify-codeowners-parity.test.mjs
 * PURPOSE:
 *   Unit and live-repository integration tests for
 *   `scripts/qa/verify-codeowners-parity.mjs`, ensuring
 *   `.github/CODEOWNERS` stays strictly aligned with
 *   `.github/sensitive-paths.txt`.
 *
 * RESPONSIBILITIES:
 *   - Verify GitHub CODEOWNERS glob compilation and precedence rules
 *   - Verify drift detection when a new sensitive path is added without
 *     a matching CODEOWNERS rule
 *   - Verify syntax validation rejects missing owners or unsupported
 *     negation patterns
 *   - Verify the live repository's `.github/CODEOWNERS` covers every
 *     pattern in `.github/sensitive-paths.txt` and every tracked
 *     sensitive file
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` (`jobs.tests` in CI).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url, node:child_process
 *   - scripts/qa/verify-codeowners-parity.mjs
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial test suite for CODEOWNERS parity guardrail.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  parseSensitivePaths,
  parseCodeowners,
  matchCodeownersPattern,
  getCodeownersForPath,
  verifyCodeownersParity,
} from './verify-codeowners-parity.mjs';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');

test('matchCodeownersPattern handles anchored, unanchored, directory, and globstar patterns', () => {
  assert.equal(matchCodeownersPattern('/.github/workflows/', '.github/workflows/ci.yml'), true);
  assert.equal(matchCodeownersPattern('/.github/workflows/', 'nested/.github/workflows/ci.yml'), false);
  assert.equal(matchCodeownersPattern('**/auth/', 'src/components/auth/RBACGuard.tsx'), true);
  assert.equal(matchCodeownersPattern('**/auth/', 'auth/login.ts'), true);
  assert.equal(matchCodeownersPattern('**/auth/', 'src/author/profile.ts'), false);
  assert.equal(matchCodeownersPattern('*.env*', '.env.example'), true);
  assert.equal(matchCodeownersPattern('*.env*', 'config/.env.production'), true);
  assert.equal(matchCodeownersPattern('*secrets*', 'scripts/test_tenant_settings_secrets.ts'), true);
  assert.equal(matchCodeownersPattern('*SECRETS*', 'docs/security/SECRETS_MANAGEMENT.md'), true);
  assert.equal(matchCodeownersPattern('package.json', 'package.json'), true);
  assert.equal(matchCodeownersPattern('package.json', 'functions/package.json'), true);
});

test('getCodeownersForPath applies last-matching-rule precedence', () => {
  const { rules, syntaxErrors } = parseCodeowners([
    '/.github/workflows/ @owner-a',
    '/.github/workflows/ci.yml @owner-b @org/security',
  ].join('\n'));
  assert.deepEqual(syntaxErrors, []);
  assert.deepEqual(getCodeownersForPath(rules, '.github/workflows/pr-labeler.yml'), ['@owner-a']);
  assert.deepEqual(getCodeownersForPath(rules, '.github/workflows/ci.yml'), ['@owner-b', '@org/security']);
});

test('parseCodeowners flags missing owners and unsupported negation patterns', () => {
  const { syntaxErrors } = parseCodeowners([
    '/.github/workflows/',
    '!/.github/workflows/ci.yml @220631948',
    'firestore.rules not-an-owner',
  ].join('\n'));
  assert.equal(syntaxErrors.length, 3);
});

test('verifyCodeownersParity fails closed when a new sensitive path is missing from CODEOWNERS', () => {
  const sensitivePathsContent = [
    '.github/CODEOWNERS',
    '.github/workflows/',
    'src/payments/',
  ].join('\n');
  const codeownersContent = [
    '/.github/CODEOWNERS @220631948',
    '/.github/workflows/ @220631948',
  ].join('\n');

  const result = verifyCodeownersParity({
    sensitivePathsContent,
    codeownersContent,
    trackedFiles: ['.github/CODEOWNERS', '.github/workflows/ci.yml', 'src/payments/stripe.ts'],
  });

  assert.equal(result.ok, false);
  assert.equal(result.uncoveredPatterns.length, 1);
  assert.equal(result.uncoveredPatterns[0].pattern, 'src/payments/');
  assert.equal(result.uncoveredTrackedFiles.length, 1);
  assert.equal(result.uncoveredTrackedFiles[0].filePath, 'src/payments/stripe.ts');
});

test('verifyCodeownersParity passes on live repository .github/CODEOWNERS and .github/sensitive-paths.txt', () => {
  const sensitivePathsContent = readFileSync(resolve(REPO_ROOT, '.github/sensitive-paths.txt'), 'utf8');
  const codeownersContent = readFileSync(resolve(REPO_ROOT, '.github/CODEOWNERS'), 'utf8');
  const trackedFiles = execFileSync('git', ['ls-files', '-z'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean);

  const patterns = parseSensitivePaths(sensitivePathsContent);
  assert.ok(patterns.length >= 27, 'Expected canonical sensitive-paths.txt patterns to be loaded');

  const result = verifyCodeownersParity({
    sensitivePathsContent,
    codeownersContent,
    trackedFiles,
  });

  assert.deepEqual(result.syntaxErrors, []);
  assert.deepEqual(result.missingSelfProtection, []);
  assert.deepEqual(result.uncoveredPatterns, []);
  assert.deepEqual(result.uncoveredTrackedFiles, []);
  assert.equal(result.ok, true);
});
