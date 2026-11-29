/**
 * ============================================================
 * FILE: scripts/hooks/backfill-file-headers.mjs
 * PURPOSE:
 *   One-shot backfill of the FILE: documentation header block across
 *   tracked source files that lack one, per AGENTS.md §8 and the
 *   broadened paths: contract in .claude/rules/documentation-headers.md.
 *
 * RESPONSIBILITIES:
 *   - Enumerate tracked files under the governed globs, minus the
 *     explicit exclusions (public/**, functions/lib, node_modules, dist)
 *   - Skip files that already carry FILE: within the first 15 lines (idempotent)
 *   - Insert the full 9-section skeleton below any pragma block so pragmas
 *     (shebang, /// <reference, // @ts-, 'use strict') stay above the header
 *   - Fill only FILE: with the real path; leave every other section TODO
 *     so the backfill fabricates no behavioural claims
 *
 * ARCHITECTURE ROLE:
 *   Companion to scripts/hooks/file-header-guard.sh. The guard gates NEW
 *   files; this script retires the legacy debt so the gate can later flip
 *   from new-files-only to all-files.
 *
 * KEY ELEMENTS:
 *   - pragmaBoundary() — last line index of the leading pragma block
 *   - headerBlock() — the canonical 9-section skeleton
 *   - main() — dry-run by default; --write to apply
 *
 * DEPENDENCIES:
 *   - node:child_process (git ls-files)
 *   - node:fs, node:path
 *
 * DATA FLOW:
 *   Input:
 *     argv: --write (apply) | --list (print targets only)
 *     repo: git index
 *   Output:
 *     stdout: per-file plan + summary; files rewritten when --write
 *
 * CHANGE NOTES:
 *   - 2026-11-28: created. 27 legacy files identified by audit; 2 excluded
 *     (vendored public/maplibre-gl-*.mjs) after licence review.
 *
 * AI AGENT NOTES:
 *   - Run `node scripts/hooks/backfill-file-headers.mjs --list` first and
 *     review the targets before `--write`.
 *   - Never hand-edit a backfilled section to guess at behaviour; use the
 *     docs-writer agent for a truthful header pass instead.
 * ============================================================
 */

import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const WRITE = process.argv.includes('--write');
const LIST = process.argv.includes('--list');

/** Leading directives that must stay ABOVE the header block. */
const PRAGMA = [
  /^#!/, // shebang
  /^\/\/\/\s*<reference/, // /// <reference types="..." />
  /^\/\/\/\s*<amd-dependency/,
  /^\/\/\s*@ts-(ignore|expect-error|noUnusedLocals|noUnusedParameters|check|nocheck)/,
  /^\/\s*jshint\s/,
  /^\/\*\s*jshint\s/,
  /^'use strict';?$/,
];

/** Explicit exclusions, mirroring the rule's never-document list. */
const EXCLUDE = [/^public\//, /^functions\/lib\//, /^node_modules\//, /^dist\//, /^build\//];

/** Governed globs, mirroring the broadened paths: frontmatter. */
const GLOB = [
  /^src\/.*\.(ts|tsx|js|jsx|mjs)$/,
  /^server\.(ts|js)$/,
  /^scripts\/.*\.(ts|tsx|js|jsx|mjs)$/,
  /^e2e-verification\/.*\.(ts|tsx|js|jsx|mjs)$/,
];

/** Canonical 9-section skeleton. Only FILE: is filled; rest are TODO. */
function headerBlock(relPath) {
  return [
    '/**',
    ' * ============================================================',
    ` * FILE: ${relPath}`,
    ' * PURPOSE:',
    ' *   TODO',
    ' *',
    ' * RESPONSIBILITIES:',
    ' *   - TODO',
    ' *',
    ' * ARCHITECTURE ROLE:',
    ' *   TODO',
    ' *',
    ' * KEY ELEMENTS:',
    ' *   - TODO',
    ' *',
    ' * DEPENDENCIES:',
    ' *   - TODO',
    ' *',
    ' * DATA FLOW:',
    ' *   Input:',
    ' *     TODO',
    ' *   Output:',
    ' *     TODO',
    ' *',
    ' * CHANGE NOTES:',
    ' *   - TODO',
    ' *',
    ' * AI AGENT NOTES:',
    ' *   - TODO',
    ' * ============================================================',
    ' */',
    '',
  ].join('\n');
}

/**
 * Index of the first line that must stay ABOVE the header block.
 *
 * Skips, in order: pragmas, then any leading prose banner (blank-terminated
 * `//` runs and `/* ... *\/` blocks). A prose banner is a real comment, and the
 * rule requires the FILE: header to be the FIRST code comment — so inserting at
 * 0 on a file like scripts/qa/axe-diag.mjs (three `//` usage lines) or
 * e2e-verification/qa-map-focused.spec.ts (a `/** ... *\/` description block)
 * would strand the existing banner above the header. Returns 0 when the file
 * opens with code, which is the case for 33 of the 35 targets.
 *
 * An unterminated /* block is NOT skipped (returns the line it opened on), so a
 * malformed file can never have its whole body pushed below the header.
 */
function insertionPoint(lines) {
  let i = 0;

  if (lines[0] === '#!/usr/bin/env node' || lines[0]?.startsWith('#!')) i += 1;

  while (i < lines.length && PRAGMA.some((re) => re.test(lines[i]))) i += 1;

  const t = (n) => (lines[n] === undefined ? '' : lines[n].trim());

  while (i < lines.length) {
    if (t(i) === '') break;
    if (t(i).startsWith('/*')) {
      let end = i;
      while (end < lines.length && !lines[end].includes('*/')) end += 1;
      if (end >= lines.length) return i; // unterminated: do not skip
      i = end + 1;
      continue;
    }
    if (t(i).startsWith('//')) {
      i += 1;
      continue;
    }
    break;
  }

  return i;
}

function hasHeader(lines) {
  return lines.slice(0, 15).some((l) => l.includes('FILE:'));
}

function main() {
  const tracked = execSync('git ls-files', { encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);

  const targets = tracked.filter((f) => GLOB.some((re) => re.test(f)) && !EXCLUDE.some((re) => re.test(f)));

  const missing = [];
  const already = [];
  for (const rel of targets) {
    const lines = readFileSync(rel, 'utf8').split('\n');
    (hasHeader(lines) ? already : missing).push(rel);
  }

  if (LIST) {
    missing.forEach((f) => console.log(f));
    console.error(`\n${missing.length} need a header; ${already.length} already have one.`);
    return;
  }

  if (missing.length === 0) {
    console.log('Nothing to backfill.');
    return;
  }

  console.log(`${WRITE ? 'Writing' : 'Dry run — would write'} ${missing.length} file(s):\n`);
  let changed = 0;
  let belowBanner = 0;
  for (const rel of missing) {
    const src = readFileSync(rel, 'utf8');
    const lines = src.split('\n');
    const at = insertionPoint(lines);
    const out = [...lines.slice(0, at), headerBlock(rel), ...lines.slice(at)].join('\n');
    const note = at > 0 ? ` (header inserted below ${at} existing line(s))` : '';
    if (at > 0) belowBanner += 1;
    console.log(`  ${rel}${note}`);
    if (WRITE) {
      writeFileSync(rel, out);
      changed += 1;
    }
  }
  console.log(
    `\n${WRITE ? `Rewrote ${changed} file(s).` : 'Re-run with --write to apply.'}` +
      `\n${belowBanner} file(s) had an existing leading comment/pragma banner the header was inserted below.`
  );
}

main();