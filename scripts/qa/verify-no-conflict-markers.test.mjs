/**
 * ============================================================
 * FILE: scripts/qa/verify-no-conflict-markers.test.mjs
 * PURPOSE:
 *   Positive control for the conflict-marker gate. Proves the detector fires on a
 *   real marker pair and does NOT fire on Markdown setext underlines or inline mentions,
 *   so a green gate run is evidence rather than an untested scanner.
 *
 * RESPONSIBILITIES:
 *   - Assert START/END markers are detected with correct line numbers
 *   - Assert `=======` alone (setext heading) is ignored
 *   - Assert an inline mention inside prose is ignored
 *   - Assert `--staged` mode reads staged git index blobs, includes renamed (`R`)
 *     files and paths with spaces, ignores unstaged disk edits, and skips binaries
 *
 * ARCHITECTURE ROLE:
 *   Guard for `npm run qa:conflict-markers`; wired into `test:quality`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os, node:path, node:url
 *   - ./verify-no-conflict-markers.mjs
 *
 * DATA FLOW: Input: synthetic strings and temp git repos  Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-11-04: Created with the gate.
 *   - 2026-12-30: Added temporary-git-repo integration tests for `--staged` mode.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  findConflictMarkers,
  gitList,
  runConflictMarkerCheck,
} from './verify-no-conflict-markers.mjs';

const SCRIPT_PATH = fileURLToPath(new URL('./verify-no-conflict-markers.mjs', import.meta.url));
const MARKER_START = `${'<'.repeat(7)} HEAD`;
const MARKER_END = `${'>'.repeat(7)} branch`;
const CONFLICT_CONTENT = ['const a = 1;', MARKER_START, 'const b = 2;', '=======', 'const b = 3;', MARKER_END].join('\n');

function withTempGitRepo(initialFiles, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'conflict-markers-test-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
    for (const [relPath, content] of Object.entries(initialFiles)) {
      const fullPath = join(dir, relPath);
      mkdirSync(dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, content);
    }
    execFileSync('git', ['add', '.'], { cwd: dir });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('detects a START/END conflict marker pair with line numbers', () => {
  const text = ['const a = 1;', '<<<<<<< HEAD', 'const b = 2;', '=======', 'const b = 3;', '>>>>>>> 0a781224 (sync)'].join('\n');
  const hits = findConflictMarkers(text);
  assert.equal(hits.length, 2);
  assert.deepEqual(hits.map((h) => h.line), [2, 6]);
});

test('ignores a Markdown setext heading underline', () => {
  const text = ['Title', '=======', '', 'Body'].join('\n');
  assert.deepEqual(findConflictMarkers(text), []);
});

test('ignores inline mentions inside prose', () => {
  const text = 'Resolve `<<<<<<< HEAD` before committing; see the >>>>>>> docs.';
  assert.deepEqual(findConflictMarkers(text), []);
});

test('detects a lone unterminated START marker', () => {
  const hits = findConflictMarkers('<<<<<<< HEAD\nconst x = 1;');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 1);
});

test('--staged fails with exit 1 when conflict marker is staged even after fixing working tree', () => {
  withTempGitRepo({ 'app.ts': 'export const ok = true;\n' }, (dir) => {
    writeFileSync(join(dir, 'app.ts'), `${CONFLICT_CONTENT}\n`, 'utf8');
    execFileSync('git', ['add', 'app.ts'], { cwd: dir });
    // Fix only working tree; staged blob still has the conflict marker.
    writeFileSync(join(dir, 'app.ts'), 'export const ok = true;\n', 'utf8');

    assert.equal(runConflictMarkerCheck({ staged: true, cwd: dir }), 1);

    const cli = spawnSync(process.execPath, [SCRIPT_PATH, '--staged'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /app\.ts:2/);
  });
});

test('--staged passes with exit 0 when staged blob is clean and working tree has unstaged marker', () => {
  withTempGitRepo({ 'app.ts': 'export const ok = true;\n' }, (dir) => {
    writeFileSync(join(dir, 'app.ts'), 'export const ok = 2;\n', 'utf8');
    execFileSync('git', ['add', 'app.ts'], { cwd: dir });
    // Add an unstaged conflict marker only on disk.
    writeFileSync(join(dir, 'app.ts'), `${CONFLICT_CONTENT}\n`, 'utf8');

    assert.equal(runConflictMarkerCheck({ staged: true, cwd: dir }), 0);
  });
});

test('--staged detects conflict markers in renamed staged files and paths with spaces', () => {
  withTempGitRepo({ 'original.txt': `${CONFLICT_CONTENT}\n` }, (dir) => {
    const renamed = 'dir with spaces/renamed file.txt';
    mkdirSync(join(dir, 'dir with spaces'), { recursive: true });
    renameSync(join(dir, 'original.txt'), join(dir, renamed));
    execFileSync('git', ['add', '-A'], { cwd: dir });

    // Confirm git detects this as a rename (R) and gitList(true) returns the exact path.
    const status = execFileSync('git', ['diff', '--cached', '--name-status'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.match(status, /^R/m);
    assert.deepEqual(gitList(true, { cwd: dir }), [renamed]);

    assert.equal(runConflictMarkerCheck({ staged: true, cwd: dir }), 1);
  });
});

test('--staged skips staged binary files containing NUL bytes', () => {
  withTempGitRepo({ 'readme.md': '# clean\n' }, (dir) => {
    const binPayload = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00]),
      Buffer.from(`\n${CONFLICT_CONTENT}\n`, 'utf8'),
    ]);
    writeFileSync(join(dir, 'asset.bin'), binPayload);
    execFileSync('git', ['add', 'asset.bin'], { cwd: dir });

    assert.equal(runConflictMarkerCheck({ staged: true, cwd: dir }), 0);
  });
});
