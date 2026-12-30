#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-no-conflict-markers.mjs
 * PURPOSE:
 *   Fail when a tracked text file contains unresolved git conflict markers.
 *   Merge 0a781224 reached a default branch with 13 marker-bearing files, and no
 *   existing gate noticed: markers inside comments still compile, so tsc, eslint
 *   and the test suites all stayed green while the repository carried merge debris.
 *
 * RESPONSIBILITIES:
 *   - Scan tracked files (or only staged files with --staged) for `<<<<<<< ` / `>>>>>>> ` lines
 *   - Skip binary files and honour a narrow, reasoned allowlist
 *   - Exit 1 on any marker, exit 2 when the scan itself cannot run
 *
 * ARCHITECTURE ROLE:
 *   Repository-integrity gate. Invoked by .githooks/pre-commit (staged mode) and by
 *   the CI `validate` job (full-tree mode).
 *
 * KEY ELEMENTS:
 *   - findConflictMarkers(text): pure detector, exported for the positive-control test
 *   - ALLOWLIST: documented exceptions only, each with a reason
 *
 * DEPENDENCIES:
 *   - git (ls-files -z / diff --cached --name-only --diff-filter=ACMR -z / show :<file>)
 *   - node:fs
 *
 * DATA FLOW:
 *   Input:  tracked files on disk or staged git index blobs
 *   Output: exit code + per-offender `file:line` report on stderr
 *
 * CHANGE NOTES:
 *   - 2026-11-04: Created after the 0a781224 main->master sync shipped 13
 *     marker-bearing files to a default branch unnoticed.
 *   - 2026-12-30: Updated `--staged` mode to include renamed (`R`) entries via
 *     NUL-delimited `git diff --cached --name-only --diff-filter=ACMR -z` and
 *     read staged index blobs directly via `git show :<file>` instead of disk.
 *   - 2026-12-30: Replaced path-based `statSync` + `readFileSync` in full-tree
 *     mode with descriptor-based `openSync` + `fstatSync` + `readFileSync(fd)`
 *     to eliminate the CodeQL `js/file-system-race` (TOCTOU) alert.
 *
 * AI AGENT NOTES:
 *   - Never widen ALLOWLIST to get a green run. Fix the file instead.
 *   - A `=======` line alone is NOT a marker: Markdown setext headings use it.
 * ============================================================
 */
import { closeSync, fstatSync, openSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const START = /^<<<<<<< /;
const END = /^>>>>>>> /;
const GIT_MAX_BUFFER = 64 * 1024 * 1024;

/**
 * Documented exceptions: files whose *purpose* is to display conflict markers.
 * Keep this list empty unless a file genuinely must contain one, and always add
 * a reason. Paths are repo-relative and exact.
 */
const ALLOWLIST = new Map([
  // ['docs/example.md', 'Quotes a marker to document resolution policy'],
]);

export function findConflictMarkers(text) {
  const hits = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (START.test(lines[i]) || END.test(lines[i])) {
      hits.push({ line: i + 1, text: lines[i].slice(0, 80) });
    }
  }
  return hits;
}

export function gitList(staged, { cwd = process.cwd() } = {}) {
  const args = staged
    ? ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']
    : ['ls-files', '-z'];
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: GIT_MAX_BUFFER })
    .split('\0')
    .filter(Boolean);
}

export function isBinary(buffer) {
  const probe = buffer.subarray(0, 8000);
  return probe.includes(0);
}

function readStagedBlob(file, { cwd = process.cwd() } = {}) {
  return execFileSync('git', ['show', `:${file}`], {
    cwd,
    maxBuffer: GIT_MAX_BUFFER,
  });
}

export function runConflictMarkerCheck({ staged = false, cwd = process.cwd() } = {}) {
  let files;
  try {
    files = gitList(staged, { cwd });
  } catch (err) {
    console.error(`BLOCKED: cannot list files via git: ${err.message}`);
    return 2;
  }

  const offenders = [];
  for (const file of files) {
    if (ALLOWLIST.has(file)) continue;
    let buffer;
    if (staged) {
      try {
        buffer = readStagedBlob(file, { cwd });
      } catch (err) {
        console.error(`BLOCKED: cannot read staged blob ${file} via git: ${err.message}`);
        return 2;
      }
    } else {
      let fd;
      try {
        const absPath = resolve(cwd, file);
        fd = openSync(absPath, 'r');
        if (!fstatSync(fd).isFile()) continue;
        buffer = readFileSync(fd);
      } catch {
        continue; // deleted-in-index or unreadable; nothing to certify
      } finally {
        if (fd !== undefined) {
          try {
            closeSync(fd);
          } catch {
            // ignore close error
          }
        }
      }
    }
    if (isBinary(buffer)) continue;
    const hits = findConflictMarkers(buffer.toString('utf8'));
    for (const hit of hits) offenders.push({ file, ...hit });
  }

  if (offenders.length === 0) {
    console.log(`conflict markers: none in ${files.length} ${staged ? 'staged' : 'tracked'} files`);
    return 0;
  }

  console.error(`FAIL: ${offenders.length} conflict marker(s) in ${new Set(offenders.map((o) => o.file)).size} file(s)`);
  for (const o of offenders) console.error(`  ${o.file}:${o.line}  ${o.text}`);
  console.error('\nResolve the merge and delete the markers before committing.');
  return 1;
}

function main() {
  const staged = process.argv.includes('--staged');
  const exitCode = runConflictMarkerCheck({ staged });
  if (exitCode !== 0) process.exit(exitCode);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main();
}
