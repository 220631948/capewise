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
 *   - git (ls-files / diff --cached --name-only)
 *   - node:fs
 *
 * DATA FLOW:
 *   Input:  tracked or staged file paths from git
 *   Output: exit code + per-offender `file:line` report on stderr
 *
 * CHANGE NOTES:
 *   - 2026-11-04: Created after the 0a781224 main->master sync shipped 13
 *     marker-bearing files to a default branch unnoticed.
 *
 * AI AGENT NOTES:
 *   - Never widen ALLOWLIST to get a green run. Fix the file instead.
 *   - A `=======` line alone is NOT a marker: Markdown setext headings use it.
 * ============================================================
 */
import { readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const START = /^<<<<<<< /;
const END = /^>>>>>>> /;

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

function gitList(staged) {
  const args = staged
    ? ['diff', '--cached', '--name-only', '--diff-filter=ACM']
    : ['ls-files'];
  return execFileSync('git', args, { encoding: 'utf8' })
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

function isBinary(buffer) {
  const probe = buffer.subarray(0, 8000);
  return probe.includes(0);
}

function main() {
  const staged = process.argv.includes('--staged');
  let files;
  try {
    files = gitList(staged);
  } catch (err) {
    console.error(`BLOCKED: cannot list files via git: ${err.message}`);
    process.exit(2);
  }

  const offenders = [];
  for (const file of files) {
    if (ALLOWLIST.has(file)) continue;
    let buffer;
    try {
      if (!statSync(file).isFile()) continue;
      buffer = readFileSync(file);
    } catch {
      continue; // deleted-in-index or unreadable; nothing to certify
    }
    if (isBinary(buffer)) continue;
    const hits = findConflictMarkers(buffer.toString('utf8'));
    for (const hit of hits) offenders.push({ file, ...hit });
  }

  if (offenders.length === 0) {
    console.log(`conflict markers: none in ${files.length} ${staged ? 'staged' : 'tracked'} files`);
    return;
  }

  console.error(`FAIL: ${offenders.length} conflict marker(s) in ${new Set(offenders.map((o) => o.file)).size} file(s)`);
  for (const o of offenders) console.error(`  ${o.file}:${o.line}  ${o.text}`);
  console.error('\nResolve the merge and delete the markers before committing.');
  process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main();
}
