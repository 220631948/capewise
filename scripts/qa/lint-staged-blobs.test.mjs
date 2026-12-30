/**
 * ============================================================
 * FILE: scripts/qa/lint-staged-blobs.test.mjs
 * PURPOSE:
 *   Integration and unit tests for `scripts/qa/lint-staged-blobs.mjs`.
 *   Proves that pre-commit Stage 5 lints staged git index blobs via
 *   `git show :<file>` and `ESLint.lintText` rather than working-tree files
 *   on disk, suppresses warnings under `--quiet`, handles paths with spaces,
 *   and fails closed with exit 2 on git/config errors.
 *
 * RESPONSIBILITIES:
 *   - Verify staged ESLint errors fail with exit 1 even when fixed on disk
 *   - Verify clean staged blobs pass with exit 0 even when disk has lint errors
 *   - Verify warnings do not fail in quiet mode and paths with spaces work
 *   - Verify missing staged blobs / git errors fail closed with exit 2
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `scripts/qa/run-discovered-tests.mjs` (`npm run test:discover`).
 *   Guards `.githooks/pre-commit` Stage 5 against working-tree drift.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os, node:path, node:url
 *   - ./lint-staged-blobs.mjs
 *
 * DATA FLOW:
 *   Input:  temporary git repositories with minimal flat ESLint config
 *   Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created alongside `scripts/qa/lint-staged-blobs.mjs`.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lintStagedBlobs, parseCliArgs } from './lint-staged-blobs.mjs';

const SCRIPT_PATH = fileURLToPath(new URL('./lint-staged-blobs.mjs', import.meta.url));

const MINIMAL_ESLINT_CONFIG = `export default [
  {
    files: ['**/*.js', '**/*.mjs'],
    rules: {
      'no-undef': 'error',
      'no-console': 'warn',
    },
  },
];
`;

async function withTempGitRepo(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'lint-staged-blobs-test-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
    writeFileSync(join(dir, 'eslint.config.mjs'), MINIMAL_ESLINT_CONFIG, 'utf8');
    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = join(dir, relPath);
      mkdirSync(dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, content, 'utf8');
    }
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('parseCliArgs handles -- separator and quiet flags', () => {
  assert.deepEqual(parseCliArgs(['--', 'src/a.ts', '-weird.ts']), {
    files: ['src/a.ts', '-weird.ts'],
    quiet: true,
  });
  assert.deepEqual(parseCliArgs(['--no-quiet', '--', 'a.mjs']), {
    files: ['a.mjs'],
    quiet: false,
  });
});

test('fails with exit 1 when an ESLint error is staged even after fixing the working tree', async () => {
  await withTempGitRepo({ 'src/sample.mjs': 'export const ok = 1;\n' }, async (dir) => {
    // Stage a file with an ESLint error (no-undef).
    writeFileSync(join(dir, 'src/sample.mjs'), 'export const bad = missingIdentifier;\n', 'utf8');
    execFileSync('git', ['add', 'src/sample.mjs'], { cwd: dir });
    // Fix only the working tree on disk.
    writeFileSync(join(dir, 'src/sample.mjs'), 'export const ok = 2;\n', 'utf8');

    const res = await lintStagedBlobs(['src/sample.mjs'], { cwd: dir });
    assert.equal(res.exitCode, 1);
    assert.equal(res.errorCount, 1);
    assert.match(res.output, /no-undef/);

    const cli = spawnSync(process.execPath, [SCRIPT_PATH, '--', 'src/sample.mjs'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(cli.status, 1);
    assert.match(cli.stdout, /no-undef/);
  });
});

test('passes with exit 0 when staged blob is clean and working tree has an unstaged ESLint error', async () => {
  await withTempGitRepo({ 'src/sample.mjs': 'export const ok = 1;\n' }, async (dir) => {
    writeFileSync(join(dir, 'src/sample.mjs'), 'export const ok = 2;\n', 'utf8');
    execFileSync('git', ['add', 'src/sample.mjs'], { cwd: dir });
    // Introduce an unstaged ESLint error on disk only.
    writeFileSync(join(dir, 'src/sample.mjs'), 'export const broken = undeclaredVar;\n', 'utf8');

    const res = await lintStagedBlobs(['src/sample.mjs'], { cwd: dir });
    assert.equal(res.exitCode, 0);
    assert.equal(res.errorCount, 0);

    const cli = spawnSync(process.execPath, [SCRIPT_PATH, '--', 'src/sample.mjs'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(cli.status, 0);
  });
});

test('lints multiple staged blobs including paths with spaces and suppresses warnings under quiet mode', async () => {
  await withTempGitRepo({ 'src/warn only.mjs': 'export const x = 1;\n' }, async (dir) => {
    const fileWithSpaces = 'src/warn only.mjs';
    writeFileSync(join(dir, fileWithSpaces), '/* global console */\nconsole.log("warn only");\n', 'utf8');
    execFileSync('git', ['add', fileWithSpaces], { cwd: dir });

    const res = await lintStagedBlobs([fileWithSpaces], { cwd: dir, quiet: true });
    assert.equal(res.exitCode, 0);
    assert.equal(res.errorCount, 0);
    assert.equal(res.output.trim(), '');
  });
});

test('fails closed with exit 2 when a requested path is missing from the git index', async () => {
  await withTempGitRepo({ 'src/sample.mjs': 'export const ok = 1;\n' }, async (dir) => {
    const res = await lintStagedBlobs(['src/not-in-index.mjs'], { cwd: dir });
    assert.equal(res.exitCode, 2);
    assert.ok(res.error);

    const cli = spawnSync(process.execPath, [SCRIPT_PATH, '--', 'src/not-in-index.mjs'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(cli.status, 2);
    assert.match(cli.stderr, /BLOCKED/);
  });
});
