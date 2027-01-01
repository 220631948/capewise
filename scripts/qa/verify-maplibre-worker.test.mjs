/**
 * ============================================================
 * FILE: scripts/qa/verify-maplibre-worker.test.mjs
 * PURPOSE:
 *   Unit tests for `scripts/sync-maplibre-worker.mjs` and
 *   `scripts/qa/verify-maplibre-worker.mjs`.
 *
 * RESPONSIBILITIES:
 *   - Verify sync copies worker bytes and removes obsolete shared/map files
 *   - Verify sync is idempotent on repeated invocations
 *   - Verify parity check passes when hashes match and obsolete files are absent
 *   - Verify parity check fails on SHA-256 mismatch, missing worker, or obsolete files
 *   - Verify `--staged` mode inspects the git index snapshot (false-pass prevention,
 *     false-fail prevention, staged deletion, and fail-closed exit 2 outside git repos)
 *   - Verify `.github/workflows/ci.yml` runs `npm run qa:maplibre-worker` before
 *     `npm run build` in `jobs.lint-typecheck-build`
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered QA test suite run by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os, node:path, node:url
 *   - ../sync-maplibre-worker.mjs, ./verify-maplibre-worker.mjs
 *
 * DATA FLOW:
 *   Input:  temporary fixture directories and temporary git repos with mock worker files
 *   Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created working-tree parity and CI workflow order tests.
 *   - 2027-01-01: Added temporary-git-repo tests for `--staged` git index parity mode.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OBSOLETE_PUBLIC_WORKER_FILES,
  SOURCE_WORKER_REL_PATH,
  TARGET_WORKER_REL_PATH,
  syncMaplibreWorker,
} from '../sync-maplibre-worker.mjs';
import { verifyMaplibreWorker } from './verify-maplibre-worker.mjs';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');
const SCRIPT_PATH = fileURLToPath(new URL('./verify-maplibre-worker.mjs', import.meta.url));

/**
 * Extract ordered `run:` commands from a specific job in `.github/workflows/ci.yml`.
 */
function extractJobRunCommands(ciYmlContent, jobName) {
  const lines = ciYmlContent.split(/\r?\n/);
  let inJobs = false;
  let inTargetJob = false;
  let inRunBlock = false;
  let runBlockIndent = 0;
  let currentBlockLines = [];
  const commands = [];

  const flushBlock = () => {
    if (inRunBlock) {
      commands.push(currentBlockLines.join('\n'));
      currentBlockLines = [];
      inRunBlock = false;
    }
  };

  for (const rawLine of lines) {
    if (/^jobs:\s*$/.test(rawLine)) {
      inJobs = true;
      continue;
    }
    if (inJobs && /^[a-zA-Z0-9_-]+:/.test(rawLine)) {
      flushBlock();
      inJobs = false;
      inTargetJob = false;
      continue;
    }
    if (!inJobs) continue;

    const jobMatch = /^ {2}([a-zA-Z0-9_-]+):\s*$/.exec(rawLine);
    if (jobMatch) {
      flushBlock();
      inTargetJob = jobMatch[1] === jobName;
      continue;
    }
    if (!inTargetJob) continue;

    const trimmed = rawLine.trim();
    if (trimmed === '' || trimmed.startsWith('#')) {
      continue;
    }

    const indent = rawLine.length - rawLine.trimStart().length;
    if (inRunBlock) {
      if (indent > runBlockIndent) {
        currentBlockLines.push(trimmed);
        continue;
      }
      flushBlock();
    }

    const runMatch = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(rawLine);
    if (runMatch) {
      const rhs = runMatch[2].trim();
      if (rhs === '|' || rhs === '|-' || rhs === '>' || rhs === '>-') {
        inRunBlock = true;
        runBlockIndent = indent;
        currentBlockLines = [];
      } else {
        commands.push(rhs);
      }
    }
  }

  flushBlock();
  return commands;
}

function assertWorkerGateBeforeBuild(ciYmlContent) {
  const runCommands = extractJobRunCommands(ciYmlContent, 'lint-typecheck-build');
  const workerIdx = runCommands.findIndex((cmd) => /\bnpm\s+run\s+qa:maplibre-worker\b/.test(cmd));
  const buildIdx = runCommands.findIndex((cmd) => /\bnpm\s+run\s+build\b/.test(cmd));

  assert.notEqual(
    workerIdx,
    -1,
    'jobs.lint-typecheck-build must include `npm run qa:maplibre-worker`',
  );
  assert.notEqual(
    buildIdx,
    -1,
    'jobs.lint-typecheck-build must include `npm run build`',
  );
  assert.ok(
    workerIdx < buildIdx,
    `jobs.lint-typecheck-build must run \`npm run qa:maplibre-worker\` (step index ${workerIdx}) before \`npm run build\` (step index ${buildIdx}) so build-time sync cannot mask worker drift`,
  );
}

function makeTempFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'capewise-maplibre-worker-'));
  mkdirSync(join(dir, 'node_modules/maplibre-gl/dist'), { recursive: true });
  mkdirSync(join(dir, 'public'), { recursive: true });
  return dir;
}

function withTempGitRepo(initialFiles, fn) {
  const dir = makeTempFixture();
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
    writeFileSync(join(dir, '.gitignore'), 'node_modules/\n', 'utf8');
    for (const [relPath, content] of Object.entries(initialFiles)) {
      const fullPath = join(dir, relPath);
      mkdirSync(dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, content, 'utf8');
    }
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('syncMaplibreWorker copies worker, removes obsolete files, and is idempotent', () => {
  const dir = makeTempFixture();
  try {
    const workerContent = 'export const workerVersion = "6.23.1";\n';
    writeFileSync(join(dir, SOURCE_WORKER_REL_PATH), workerContent, 'utf8');
    writeFileSync(join(dir, TARGET_WORKER_REL_PATH), 'stale v6.15.0 worker', 'utf8');
    for (const relPath of OBSOLETE_PUBLIC_WORKER_FILES) {
      writeFileSync(join(dir, relPath), 'obsolete', 'utf8');
    }

    const first = syncMaplibreWorker(dir);
    assert.equal(first.copied, true);
    assert.deepEqual(first.removed, OBSOLETE_PUBLIC_WORKER_FILES);
    assert.equal(readFileSync(join(dir, TARGET_WORKER_REL_PATH), 'utf8'), workerContent);
    for (const relPath of OBSOLETE_PUBLIC_WORKER_FILES) {
      assert.equal(existsSync(join(dir, relPath)), false, `${relPath} should be removed`);
    }

    const second = syncMaplibreWorker(dir);
    assert.equal(second.copied, false, 'second sync should be a no-op when hash matches');
    assert.deepEqual(second.removed, []);

    const parity = verifyMaplibreWorker(dir);
    assert.equal(parity.ok, true);
    assert.equal(parity.sourceHash, parity.targetHash);
    assert.deepEqual(parity.errors, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('verifyMaplibreWorker rejects SHA-256 mismatch, missing target, and obsolete artifacts', () => {
  const dir = makeTempFixture();
  try {
    writeFileSync(join(dir, SOURCE_WORKER_REL_PATH), 'v6.23.1 worker', 'utf8');

    // Missing target worker
    const missingResult = verifyMaplibreWorker(dir);
    assert.equal(missingResult.ok, false);
    assert.ok(missingResult.errors.some((e) => e.includes('Missing synced worker')));

    // Mismatched hash
    writeFileSync(join(dir, TARGET_WORKER_REL_PATH), 'v6.15.0 stale worker', 'utf8');
    const mismatchResult = verifyMaplibreWorker(dir);
    assert.equal(mismatchResult.ok, false);
    assert.ok(mismatchResult.errors.some((e) => e.includes('SHA-256 mismatch')));

    // Matching hash but obsolete file lingers
    syncMaplibreWorker(dir);
    writeFileSync(join(dir, 'public/maplibre-gl-shared.mjs'), 'stale shared', 'utf8');
    const obsoleteResult = verifyMaplibreWorker(dir);
    assert.equal(obsoleteResult.ok, false);
    assert.deepEqual(obsoleteResult.obsoletePresent, ['public/maplibre-gl-shared.mjs']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ci.yml runs npm run qa:maplibre-worker before npm run build in jobs.lint-typecheck-build', () => {
  const ciYmlPath = resolve(REPO_ROOT, '.github/workflows/ci.yml');
  const ciYmlContent = readFileSync(ciYmlPath, 'utf8');
  assertWorkerGateBeforeBuild(ciYmlContent);

  const invertedCiYml = [
    'jobs:',
    '  lint-typecheck-build:',
    '    steps:',
    '      - name: Run Production Build',
    '        run: npm run build',
    '      - name: Verify MapLibre worker parity',
    '        run: npm run qa:maplibre-worker',
  ].join('\n');
  assert.throws(
    () => assertWorkerGateBeforeBuild(invertedCiYml),
    /must run `npm run qa:maplibre-worker`.*before `npm run build`/,
  );
});

test('--staged rejects stale staged worker even when working-tree worker on disk is synced', () => {
  const syncedWorker = 'export const workerVersion = "6.23.1";\n';
  const staleWorker = 'export const workerVersion = "6.15.0";\n';
  withTempGitRepo({ [TARGET_WORKER_REL_PATH]: staleWorker }, (dir) => {
    writeFileSync(join(dir, SOURCE_WORKER_REL_PATH), syncedWorker, 'utf8');
    // Sync only on disk without staging public/maplibre-gl-worker.mjs.
    writeFileSync(join(dir, TARGET_WORKER_REL_PATH), syncedWorker, 'utf8');

    const result = verifyMaplibreWorker(dir, { staged: true });
    assert.equal(result.ok, false);
    assert.equal(result.blocked, false);
    assert.ok(result.errors.some((e) => e.includes('SHA-256 mismatch')));

    const cli = spawnSync(process.execPath, [SCRIPT_PATH, '--staged'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /SHA-256 mismatch/);
  });
});

test('--staged rejects obsolete worker file still in git index even after disk deletion', () => {
  const syncedWorker = 'export const workerVersion = "6.23.1";\n';
  const obsoleteFile = OBSOLETE_PUBLIC_WORKER_FILES[0];
  withTempGitRepo(
    {
      [TARGET_WORKER_REL_PATH]: syncedWorker,
      [obsoleteFile]: 'obsolete shared chunk\n',
    },
    (dir) => {
      writeFileSync(join(dir, SOURCE_WORKER_REL_PATH), syncedWorker, 'utf8');
      // Delete only on disk; git index still contains the obsolete file.
      unlinkSync(join(dir, obsoleteFile));

      const result = verifyMaplibreWorker(dir, { staged: true });
      assert.equal(result.ok, false);
      assert.equal(result.blocked, false);
      assert.deepEqual(result.obsoletePresent, [obsoleteFile]);

      const cli = spawnSync(process.execPath, [SCRIPT_PATH, '--staged'], {
        cwd: dir,
        encoding: 'utf8',
      });
      assert.equal(cli.status, 1);
      assert.match(cli.stderr, /Obsolete worker artifact present in git index/);
    },
  );
});

test('--staged passes when staged worker is synced despite corrupted disk worker and untracked obsolete file', () => {
  const syncedWorker = 'export const workerVersion = "6.23.1";\n';
  const obsoleteFile = OBSOLETE_PUBLIC_WORKER_FILES[0];
  withTempGitRepo({ [TARGET_WORKER_REL_PATH]: 'old worker\n' }, (dir) => {
    writeFileSync(join(dir, SOURCE_WORKER_REL_PATH), syncedWorker, 'utf8');
    writeFileSync(join(dir, TARGET_WORKER_REL_PATH), syncedWorker, 'utf8');
    execFileSync('git', ['add', TARGET_WORKER_REL_PATH], { cwd: dir });

    // Corrupt working-tree worker and leave an untracked obsolete artifact on disk.
    writeFileSync(join(dir, TARGET_WORKER_REL_PATH), 'corrupted unstaged bytes\n', 'utf8');
    writeFileSync(join(dir, obsoleteFile), 'untracked obsolete artifact\n', 'utf8');

    const result = verifyMaplibreWorker(dir, { staged: true });
    assert.equal(result.ok, true);
    assert.equal(result.blocked, false);
    assert.equal(result.sourceHash, result.targetHash);
    assert.deepEqual(result.obsoletePresent, []);
    assert.deepEqual(result.errors, []);

    const cli = spawnSync(process.execPath, [SCRIPT_PATH, '--staged'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(cli.status, 0);
    assert.match(cli.stdout, /PASS/);
  });
});

test('--staged rejects staged deletion of public/maplibre-gl-worker.mjs', () => {
  const syncedWorker = 'export const workerVersion = "6.23.1";\n';
  withTempGitRepo({ [TARGET_WORKER_REL_PATH]: syncedWorker }, (dir) => {
    writeFileSync(join(dir, SOURCE_WORKER_REL_PATH), syncedWorker, 'utf8');
    execFileSync('git', ['rm', '-q', TARGET_WORKER_REL_PATH], { cwd: dir });
    // Even if recreated on disk without staging, git index still has it deleted.
    mkdirSync(join(dir, 'public'), { recursive: true });
    writeFileSync(join(dir, TARGET_WORKER_REL_PATH), syncedWorker, 'utf8');

    const result = verifyMaplibreWorker(dir, { staged: true });
    assert.equal(result.ok, false);
    assert.equal(result.blocked, false);
    assert.ok(result.errors.some((e) => e.includes('Missing synced worker in git index')));

    const cli = spawnSync(process.execPath, [SCRIPT_PATH, '--staged'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /Missing synced worker in git index/);
  });
});

test('--staged fails closed with exit 2 in a non-git directory', () => {
  const dir = makeTempFixture();
  try {
    const syncedWorker = 'export const workerVersion = "6.23.1";\n';
    writeFileSync(join(dir, SOURCE_WORKER_REL_PATH), syncedWorker, 'utf8');
    writeFileSync(join(dir, TARGET_WORKER_REL_PATH), syncedWorker, 'utf8');

    const result = verifyMaplibreWorker(dir, { staged: true });
    assert.equal(result.ok, false);
    assert.equal(result.blocked, true);
    assert.ok(result.errors.some((e) => e.includes('Git index lookup failed')));

    const cli = spawnSync(process.execPath, [SCRIPT_PATH, '--staged'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(cli.status, 2);
    assert.match(cli.stderr, /BLOCKED/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
