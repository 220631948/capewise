/**
 * ============================================================
 * FILE: scripts/qa/verify-citation-drift.test.mjs
 * PURPOSE:
 *   Unit and integration tests for `scripts/qa/verify-citation-drift.mjs`.
 *   Verifies that the POSIX ERE patterns passed to `git grep -nE` match
 *   numbered citations, comma and multi-byte UTF-8 arrow (`→`) heading
 *   citations containing `n` across `LC_ALL=C` and `LC_ALL=C.UTF-8` locales,
 *   ignore statutory citations, validate multiple citations on one line
 *   using each citation's own adapter, and enforce the ratchet baseline.
 *
 * RESPONSIBILITIES:
 *   - Exercise real `git grep -nE` via `trackedHits()` in temporary git repos
 *   - Verify `LC_ALL=C` and `LC_ALL=C.UTF-8` locale parity for UTF-8 `§` and `→`
 *   - Verify statutory citations (`NHRA §34`, `MPBL §35`, `MPRA §49`, `§13quad`)
 *     never match `NUMBERED_CITE_ERE`
 *   - Verify `extractHeadingCites()` and `checkHeadingHits()` handle multiple
 *     heading citations on a single line with distinct adapters (`m[1]`)
 *   - Verify `evaluateBaseline()` detects regressions and stale baseline entries
 *   - Verify `selfTest()` passes on the real repository
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `scripts/qa/run-discovered-tests.mjs` (`npm run test:discover`).
 *   Guards `npm run citations:gate` against regex/locale regressions.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:fs, node:os, node:path
 *   - ./verify-citation-drift.mjs
 *
 * DATA FLOW:
 *   Input:  temporary git repositories and synthetic citation strings
 *   Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside the POSIX ERE scanner fix and ratchet baseline.
 *   - 2026-12-30: Added `--staged` git-index integration tests covering `trackedHits()`,
 *     `headingsOf()`, `loadBaseline()`, `selfTest()`, and `runCitationGate()`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  NUMBERED_CITE_ERE,
  HEADING_CITE_ERE,
  trackedHits,
  headingsOf,
  loadBaseline,
  extractHeadingCites,
  countHitsByFile,
  evaluateBaseline,
  checkHeadingHits,
  selfTest,
  runCitationGate,
} from './verify-citation-drift.mjs';

// Construct adapter filenames dynamically so the live citation gate scanning
// tracked files never flags synthetic test fixtures inside this test file.
const AGENTS = ['AGENTS', 'md'].join('.');
const CLAUDE = ['CLAUDE', 'md'].join('.');
const GEMINI = ['GEMINI', 'md'].join('.');

function withTempGitRepo(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'citation-drift-test-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
    for (const [name, content] of Object.entries(files)) {
      const fullPath = join(dir, name);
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

for (const locale of ['C', 'C.UTF-8']) {
  test(`trackedHits(NUMBERED_CITE_ERE) detects dead numbered cites under LC_ALL=${locale} and ignores statutory cites`, () => {
    const content = [
      `Follow ${AGENTS} §11 before merging.`,
      `Check \`${AGENTS}\` §18.10 for details.`,
      `See ${CLAUDE} &sect;3 and ${GEMINI} §2.`,
      'Statutory cites stay valid: NHRA §34, MPBL §35, MPRA §49, §13quad.',
    ].join('\n');

    withTempGitRepo({ 'sample.md': content }, (dir) => {
      const hits = trackedHits(NUMBERED_CITE_ERE, {
        cwd: dir,
        env: { ...process.env, LC_ALL: locale },
      });
      assert.deepEqual(
        hits.map((h) => ({ file: h.file, line: h.line })),
        [
          { file: 'sample.md', line: 1 },
          { file: 'sample.md', line: 2 },
          { file: 'sample.md', line: 3 },
        ],
      );
    });
  });

  test(`trackedHits(HEADING_CITE_ERE) detects comma and arrow headings containing 'n' under LC_ALL=${locale}`, () => {
    const content = [
      `See ${AGENTS}, "Design System & Token Contract" for colours.`,
      `See ${AGENTS} → "File Documentation Headers" for headers.`,
      `See \`${CLAUDE}\` → "No Governance Markers in User Output".`,
    ].join('\n');

    withTempGitRepo({ 'headings.md': content }, (dir) => {
      const hits = trackedHits(HEADING_CITE_ERE, {
        cwd: dir,
        env: { ...process.env, LC_ALL: locale },
      });
      assert.deepEqual(
        hits.map((h) => ({ file: h.file, line: h.line })),
        [
          { file: 'headings.md', line: 1 },
          { file: 'headings.md', line: 2 },
          { file: 'headings.md', line: 3 },
        ],
      );
    });
  });
}

test('extractHeadingCites and checkHeadingHits validate multiple citations on one line using m[1] as adapter', () => {
  const line = `First ${AGENTS}, "Quality gates" then ${CLAUDE} → "Missing heading" and ${AGENTS} → "Also missing"`;
  const cites = extractHeadingCites(line);
  assert.deepEqual(cites, [
    { adapter: AGENTS, cited: 'Quality gates' },
    { adapter: CLAUDE, cited: 'Missing heading' },
    { adapter: AGENTS, cited: 'Also missing' },
  ]);

  withTempGitRepo(
    {
      [AGENTS]: '# Agents\n\n## Quality gates\n',
      [CLAUDE]: '# Claude\n\n## Existing heading\n',
    },
    (dir) => {
      const { totalCites, deadHeadings } = checkHeadingHits(
        [{ file: 'doc.md', line: 7, text: line }],
        { repoRoot: dir, allowlist: new Map() },
      );
      assert.equal(totalCites, 3);
      assert.deepEqual(
        deadHeadings.map((d) => ({ adapter: d.adapter, cited: d.cited })),
        [
          { adapter: CLAUDE, cited: 'Missing heading' },
          { adapter: AGENTS, cited: 'Also missing' },
        ],
      );
    },
  );
});

test('evaluateBaseline passes on exact match, fails on regressions, and fails on stale entries', () => {
  const baseline = { 'a.md': 2, 'b.md': 1 };

  // Exact match
  const exact = evaluateBaseline({ 'a.md': 2, 'b.md': 1 }, baseline);
  assert.deepEqual(exact, { added: [], stale: [] });

  // Regression: existing file increased + new file introduced
  const regressed = evaluateBaseline({ 'a.md': 3, 'b.md': 1, 'c.md': 1 }, baseline);
  assert.deepEqual(regressed.added, [
    { file: 'a.md', count: 3, allowed: 2 },
    { file: 'c.md', count: 1, allowed: 0 },
  ]);
  assert.deepEqual(regressed.stale, []);

  // Stale: existing file lowered + another file cleaned completely
  const improved = evaluateBaseline({ 'a.md': 1 }, baseline);
  assert.deepEqual(improved.added, []);
  assert.deepEqual(improved.stale, [
    { file: 'a.md', count: 1, allowed: 2 },
    { file: 'b.md', count: 0, allowed: 1 },
  ]);
});

test('countHitsByFile aggregates hits per file with deterministic lexicographic key order', () => {
  const counts = countHitsByFile([
    { file: 'z.md', line: 1, text: '' },
    { file: 'a.md', line: 2, text: '' },
    { file: 'z.md', line: 5, text: '' },
  ]);
  assert.deepEqual(Object.keys(counts), ['a.md', 'z.md']);
  assert.deepEqual(counts, { 'a.md': 1, 'z.md': 2 });
});

test('selfTest passes against the real repository under default and C locales', () => {
  assert.equal(selfTest(), true);
  assert.equal(selfTest({ env: { ...process.env, LC_ALL: 'C' } }), true);
  assert.equal(selfTest({ staged: true }), true);
});

function buildMinimalGateFiles() {
  return {
    [AGENTS]: '# Agents\n\n## Git workflow\n\n## Quality gates\n\n## Non-negotiable constraints\n',
    'docs/guide.md': `Follow ${AGENTS} → "Non-negotiable constraints" and ${AGENTS}, "Quality gates".\n`,
    'scripts/qa/verify-user-facing-governance-leaks.mjs': `// fixture: ${AGENTS} §18.10\n`,
    'scripts/qa/citation-drift-baseline.json': `${JSON.stringify({ note: 'test baseline', counts: {} }, null, 2)}\n`,
    'package.json': `${JSON.stringify({ scripts: { 'citations:gate': 'node scripts/qa/verify-citation-drift.mjs' } }, null, 2)}\n`,
  };
}

test('--staged fails when a dead numbered citation is staged even after fixing the working tree', () => {
  withTempGitRepo(buildMinimalGateFiles(), (dir) => {
    writeFileSync(join(dir, 'docs/guide.md'), `Follow ${AGENTS} §11 and ${AGENTS} → "Non-negotiable constraints".\n`, 'utf8');
    execFileSync('git', ['add', 'docs/guide.md'], { cwd: dir });
    // Fix only working tree on disk; staged blob still contains the dead numbered cite.
    writeFileSync(join(dir, 'docs/guide.md'), `Follow ${AGENTS} → "Non-negotiable constraints".\n`, 'utf8');

    const rc = runCitationGate({
      argv: ['--staged'],
      repoRoot: dir,
      baselinePath: join(dir, 'scripts/qa/citation-drift-baseline.json'),
    });
    assert.equal(rc, 1);
  });
});

test('--staged fails when a dead heading citation is staged even after fixing the working tree', () => {
  withTempGitRepo(buildMinimalGateFiles(), (dir) => {
    writeFileSync(
      join(dir, 'docs/guide.md'),
      `Follow ${AGENTS} → "Non-negotiable constraints" and ${AGENTS}, "Missing staged heading".\n`,
      'utf8',
    );
    execFileSync('git', ['add', 'docs/guide.md'], { cwd: dir });
    // Fix only working tree on disk; staged blob still contains the dead heading cite.
    writeFileSync(join(dir, 'docs/guide.md'), `Follow ${AGENTS} → "Non-negotiable constraints".\n`, 'utf8');

    const rc = runCitationGate({
      argv: ['--staged'],
      repoRoot: dir,
      baselinePath: join(dir, 'scripts/qa/citation-drift-baseline.json'),
    });
    assert.equal(rc, 1);
  });
});

test('--staged passes when staged Markdown/adapter is clean despite unstaged dead citations on disk', () => {
  withTempGitRepo(buildMinimalGateFiles(), (dir) => {
    writeFileSync(join(dir, 'docs/guide.md'), `Follow ${AGENTS} → "Non-negotiable constraints".\n`, 'utf8');
    execFileSync('git', ['add', 'docs/guide.md'], { cwd: dir });
    // Introduce unstaged dead numbered and heading citations on disk only.
    writeFileSync(
      join(dir, 'docs/guide.md'),
      `Follow ${AGENTS} §99 and ${AGENTS}, "Unstaged dead heading".\n`,
      'utf8',
    );
    // Also corrupt package.json and baseline only on disk (unstaged).
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: {} }), 'utf8');
    writeFileSync(
      join(dir, 'scripts/qa/citation-drift-baseline.json'),
      JSON.stringify({ counts: { 'docs/guide.md': 5 } }),
      'utf8',
    );

    const rc = runCitationGate({
      argv: ['--staged'],
      repoRoot: dir,
      baselinePath: join(dir, 'scripts/qa/citation-drift-baseline.json'),
    });
    assert.equal(rc, 0);
  });
});

test('--staged reads adapter headings, baseline, and package.json from the git index', () => {
  withTempGitRepo(buildMinimalGateFiles(), (dir) => {
    // Stage removal of "Quality gates" from AGENTS.md, then restore it only on disk.
    writeFileSync(join(dir, AGENTS), '# Agents\n\n## Git workflow\n\n## Non-negotiable constraints\n', 'utf8');
    execFileSync('git', ['add', AGENTS], { cwd: dir });
    writeFileSync(
      join(dir, AGENTS),
      '# Agents\n\n## Git workflow\n\n## Quality gates\n\n## Non-negotiable constraints\n',
      'utf8',
    );

    const stagedHeadings = headingsOf(AGENTS, dir, { staged: true });
    assert.equal(stagedHeadings.has('Quality gates'), false);
    const diskHeadings = headingsOf(AGENTS, dir, { staged: false });
    assert.equal(diskHeadings.has('Quality gates'), true);

    const rc = runCitationGate({
      argv: ['--staged'],
      repoRoot: dir,
      baselinePath: join(dir, 'scripts/qa/citation-drift-baseline.json'),
    });
    assert.equal(rc, 1);

    // Stage a baseline change, then revert on disk: loadBaseline({ staged: true }) reads index.
    const baselinePath = join(dir, 'scripts/qa/citation-drift-baseline.json');
    writeFileSync(baselinePath, JSON.stringify({ counts: { 'legacy.md': 2 } }), 'utf8');
    execFileSync('git', ['add', 'scripts/qa/citation-drift-baseline.json'], { cwd: dir });
    writeFileSync(baselinePath, JSON.stringify({ counts: {} }), 'utf8');

    assert.deepEqual(loadBaseline(baselinePath, { staged: true, repoRoot: dir }), { 'legacy.md': 2 });
    assert.deepEqual(loadBaseline(baselinePath, { staged: false, repoRoot: dir }), {});
  });
});

test('--staged falls back to untracked package.json on disk in minimal repos but fails closed on staged deletion', () => {
  // Minimal/unborn repo where package.json exists on disk (untracked) and only a doc file is staged.
  const dir = mkdtempSync(join(tmpdir(), 'citation-drift-minimal-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir });
    mkdirSync(join(dir, 'docs'), { recursive: true });
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ scripts: { 'citations:gate': 'node scripts/qa/verify-citation-drift.mjs' } }),
      'utf8',
    );
    writeFileSync(join(dir, 'docs/example.md'), '# Doc\n', 'utf8');
    execFileSync('git', ['add', 'docs/example.md'], { cwd: dir });

    const rc = runCitationGate({
      argv: ['--staged'],
      repoRoot: dir,
      baselinePath: join(dir, 'scripts/qa/citation-drift-baseline.json'),
    });
    assert.equal(rc, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // Tracked repo where package.json is staged for deletion (`git rm --cached`) must fail closed.
  withTempGitRepo(buildMinimalGateFiles(), (repoDir) => {
    execFileSync('git', ['rm', '--cached', '-q', 'package.json'], { cwd: repoDir });
    const rc = runCitationGate({
      argv: ['--staged'],
      repoRoot: repoDir,
      baselinePath: join(repoDir, 'scripts/qa/citation-drift-baseline.json'),
    });
    assert.equal(rc, 1);
  });
});
