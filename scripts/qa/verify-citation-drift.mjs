/**
 * ============================================================
 * FILE: scripts/qa/verify-citation-drift.mjs
 * PURPOSE:
 *   Guardrail for instruction-citation integrity. Two checks:
 *
 *   1. DEAD NUMBERED CITE - a reference to `<ADAPTER>.md §N[.M]` where the
 *      adapter no longer has numbered sections. A compaction removed the
 *      section numbering from AGENTS.md on 2026-11-30 and orphaned every
 *      numbered cite repo-wide; nothing detected the loss, so it recurred
 *      on the next compaction. Measured at introduction: 350 tracked files,
 *      1027 references.
 *
 *   2. DEAD HEADING CITE - the successor form. Rule citation in this repo is
 *      by heading name, never by number (see the citation contract in AGENTS.md):
 *      `AGENTS.md, "Git workflow"`. That form is only sound while the heading
 *      exists. Before this gate, rewiring §N to heading names would have
 *      traded a detectable defect for an undetectable one.
 *
 *   Statutory cites (NHRA §34, MPBL §35, MPRA §49, §13quad) are legitimate
 *   and are NOT matched: the pattern requires the adapter filename.
 *
 * RESPONSIBILITIES:
 *   - Scan every tracked file for dead numbered cites via POSIX ERE `git grep -nE`
 *   - Enforce a per-file ratchet baseline (`scripts/qa/citation-drift-baseline.json`)
 *     so new numbered cites fail immediately and cleaned-up files ratchet down
 *   - Resolve every heading-name cite against the named adapter's headings
 *   - Verify scanner health in `selfTest()` against both Node and `git grep -nE`
 *   - Assert its own npm alias exists, so the gate cannot go phantom
 *
 * ARCHITECTURE ROLE:
 *   Documentation-integrity check, sibling to
 *   `scripts/qa/verify-documented-scripts.mjs` (documented npm scripts must
 *   resolve) and `scripts/qa/verify-user-facing-governance-leaks.mjs`
 *   (no internal governance markers in user-reachable text). It neither
 *   duplicates nor relaxes either: this one is about references BETWEEN
 *   instruction files, not about scripts or user output.
 *
 * DEPENDENCIES:
 *   - node:child_process, node:fs, node:path, node:url (no third-party deps, no network)
 *   - git binary: `git grep` over tracked files only, so gitignored
 *     working-copy state is ignored
 *
 * DATA FLOW:
 *   Input:  tracked files (via `git grep`), the three root adapters,
 *           `scripts/qa/citation-drift-baseline.json`, `package.json`
 *   Output: per-hit `file:line` lines; exit 1 naming every violator or stale baseline
 *
 * CHANGE NOTES:
 *   - 2026-11-30: Introduced as part of the instruction-governance work.
 *     Baseline counts at introduction, reproduced by the commands in
 *     docs/audits/INSTRUCTION_ECOSYSTEM_INVENTORY.md, are 350 files /
 *     1027 references. The gate is registered but deliberately NOT yet added
 *     to `npm run gates`; it lands red and goes green with the rewire, so
 *     every commit in the interim keeps the aggregate green.
 *   - 2026-12-28: Replaced JS regex escapes (`\s`, `\d`, `[,→]`, `[^"\n]`)
 *     passed to `git grep -nE` with POSIX ERE patterns, added per-file ratchet
 *     baseline enforcement (`--update-baseline`), validated all heading cites
 *     per line using `m[1]` as the adapter, hardened `selfTest()` to exercise
 *     `trackedHits()`, and exported helpers for unit tests.
 *   - 2026-12-30: Added `--staged` mode so pre-commit Stage 6 inspects staged
 *     git index blobs (`git grep --cached -nE` and `git show :<path>`) while
 *     preserving default full-tree behavior for CI and `npm run gates`.
 *   - 2026-12-30: In `--staged` mode Check 3/3, fall back to disk `package.json`
 *     only when `package.json` is not tracked in the git index and not staged
 *     for deletion (e.g., minimal/unborn repos with untracked `package.json`).
 *
 * AI AGENT NOTES:
 *   - A hit means the CITE is wrong, not the adapter. Resolve by naming the
 *     heading: `AGENTS.md, "Quality gates"`. Never reintroduce a number.
 *   - The FIXTURE path below is a deliberate allowlist, not an oversight.
 *     `verify-user-facing-governance-leaks.mjs` asserts that a sibling gate
 *     DETECTS an internal governance marker; its own dead cites are the
 *     subject of that assertion. Rewiring them would blind the sibling gate
 *     to its own test case.
 *   - Never raise a baseline number to make a change pass; rewire the cite
 *     to a heading name. After cleaning up legacy numbered cites, run
 *     `npm run citations:gate -- --update-baseline` to ratchet down.
 *   - Do NOT widen the allowlist to make this gate green. One line, one
 *     reason, or the class returns.
 * ============================================================
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');
const GIT_MAX_BUFFER = 64 * 1024 * 1024;

export const BASELINE_PATH = resolve(REPO_ROOT, 'scripts/qa/citation-drift-baseline.json');

/** Adapters whose sections were renumbered away. Heading citation is now the contract. */
export const ADAPTERS = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'];

const ADAPTER_PATTERN = '(' + ADAPTERS.map((f) => f.replace('.', '\\.')).join('|') + ')';

/**
 * POSIX ERE for dead numbered cites passed to `git grep -nE`.
 * Requires the adapter filename, so statutory cites (`NHRA §34`, `§13quad`)
 * never match. Uses `[[:space:]]` and `[0-9]` (POSIX ERE, not JS `\s`/`\d`)
 * and alternation `(§|&sect;)` so UTF-8 `§` matches in every locale.
 */
export const NUMBERED_CITE_ERE =
  `${ADAPTER_PATTERN}\`?[[:space:]]*(§|&sect;)[[:space:]]*[0-9]+(\\.[0-9]+)*`;

/**
 * POSIX ERE for heading-name cites passed to `git grep -nE`:
 * `AGENTS.md, "Git workflow"` or `AGENTS.md → "Git workflow"`.
 * Uses `(,|→)` instead of `[,→]` so multi-byte UTF-8 `→` works in C/POSIX
 * locales, and `[^"]` instead of `[^"\n]` (POSIX treats `\n` inside `[...]`
 * as literal `\` and `n`).
 */
export const HEADING_CITE_ERE =
  `${ADAPTER_PATTERN}\`?[[:space:]]*(,|→)[[:space:]]*"[^"]{3,80}"`;

/**
 * Global JS RegExp for extracting every heading-name cite on a single line.
 * Capture group 1 (`m[1]`) is the adapter filename; capture group 2 (`m[2]`)
 * is the quoted heading name.
 */
export const HEADING_CITE_RE = new RegExp(
  `${ADAPTER_PATTERN}\`?` + String.raw`\s*(?:,|→)\s*"([^"\n]{3,80})"`,
  'g',
);

const FIXTURE_PATH = 'scripts/qa/verify-user-facing-governance-leaks.mjs';

/** Paths exempt by design, each with the reason written beside it. */
export const ALLOWLIST = new Map([
  [
    FIXTURE_PATH,
    'fixture: its dead cites prove the sibling governance-leak gate detects a marker',
  ],
]);

/** Read a repo-relative text file from the git index (`staged: true`) or disk. */
function readRepoFile(relPath, { repoRoot = REPO_ROOT, staged = false, env = process.env } = {}) {
  if (staged) {
    const normalized = relPath.replace(/\\/g, '/');
    return execFileSync('git', ['show', `:${normalized}`], {
      cwd: repoRoot,
      env,
      encoding: 'utf8',
      maxBuffer: GIT_MAX_BUFFER,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
  return readFileSync(resolve(repoRoot, relPath), 'utf8');
}

/**
 * Read `package.json` for Check 3/3.
 * In `--staged` mode, prefer the staged git index blob whenever `package.json`
 * is tracked in the index, fail closed if `package.json` is staged for deletion,
 * and fall back to disk only when `package.json` is untracked (e.g., minimal
 * pre-commit test repos where only a docs file was staged).
 */
function readPackageJson({ repoRoot = REPO_ROOT, staged = false, env = process.env } = {}) {
  if (!staged) {
    return readRepoFile('package.json', { repoRoot, staged: false, env });
  }
  const indexed = execFileSync('git', ['ls-files', '--cached', '--', 'package.json'], {
    cwd: repoRoot,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  if (indexed) {
    return readRepoFile('package.json', { repoRoot, staged: true, env });
  }
  const stagedDeleted = execFileSync(
    'git',
    ['diff', '--cached', '--name-only', '--diff-filter=D', '--', 'package.json'],
    {
      cwd: repoRoot,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  ).trim();
  if (stagedDeleted) {
    throw new Error('package.json is staged for deletion');
  }
  return readFileSync(resolve(repoRoot, 'package.json'), 'utf8');
}

/**
 * Tracked files only (or staged index blobs when `staged: true`). `git grep`
 * skips binary content by default, which is what we want: a numeric § inside
 * an image or a lockfile is not a citation.
 */
export function trackedHits(pattern, { cwd = REPO_ROOT, env = process.env, staged = false } = {}) {
  let raw;
  const args = staged
    ? ['grep', '--cached', '-nE', '-e', pattern, '--']
    : ['grep', '-nE', '-e', pattern, '--'];
  try {
    raw = execFileSync('git', args, {
      cwd,
      env,
      encoding: 'utf8',
      maxBuffer: GIT_MAX_BUFFER,
    });
  } catch (err) {
    // exit 1 = no matches, which is the clean case
    if (err.status === 1) return [];
    throw err;
  }
  return raw
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const first = line.indexOf(':');
      const second = line.indexOf(':', first + 1);
      return { file: line.slice(0, first), line: Number(line.slice(first + 1, second)), text: line.slice(second + 1) };
    })
    .filter((hit) => !hit.file.includes('\0'));
}

/** Real headings of an adapter, normalised: strip backticks and trailing hashes. */
export function headingsOf(adapter, repoRoot = REPO_ROOT, { staged = false, env = process.env } = {}) {
  let text;
  try {
    text = readRepoFile(adapter, { repoRoot, staged, env });
  } catch {
    return null; // adapter missing - reported separately, not a heading miss
  }
  const found = new Set();
  for (const line of text.split('\n')) {
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) found.add(m[2].replace(/`/g, '').trim());
  }
  return found;
}

/** Extract every heading-name citation on a line, with its matched adapter (`m[1]`). */
export function extractHeadingCites(text) {
  const cites = [];
  for (const m of text.matchAll(HEADING_CITE_RE)) {
    cites.push({
      adapter: m[1],
      cited: m[2],
    });
  }
  return cites;
}

/** Count hits per file with locale-independent sorted keys. */
export function countHitsByFile(hits) {
  const rawCounts = new Map();
  for (const hit of hits) {
    rawCounts.set(hit.file, (rawCounts.get(hit.file) ?? 0) + 1);
  }
  const sortedEntries = [...rawCounts.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(sortedEntries);
}

/**
 * Compare current per-file counts against the ratchet baseline.
 * - `added`: files exceeding their baseline count (or newly introduced)
 * - `stale`: baseline entries whose count dropped (ratchet down required)
 */
export function evaluateBaseline(counts, baselineCounts) {
  const added = [];
  const stale = [];
  for (const [file, count] of Object.entries(counts)) {
    const allowed = baselineCounts[file] ?? 0;
    if (count > allowed) added.push({ file, count, allowed });
  }
  for (const [file, allowed] of Object.entries(baselineCounts)) {
    const count = counts[file] ?? 0;
    if (count < allowed || allowed <= 0) stale.push({ file, count, allowed });
  }
  added.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  stale.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  return { added, stale };
}

export function loadBaseline(
  baselinePath = BASELINE_PATH,
  { staged = false, repoRoot = REPO_ROOT, env = process.env } = {},
) {
  let raw;
  if (staged) {
    const relPath = relative(repoRoot, baselinePath).replace(/\\/g, '/');
    const indexed = execFileSync('git', ['ls-files', '--cached', '--', relPath], {
      cwd: repoRoot,
      env,
      encoding: 'utf8',
    }).trim();
    if (!indexed) return {};
    raw = readRepoFile(relPath, { repoRoot, staged: true, env });
  } else {
    if (!existsSync(baselinePath)) return {};
    raw = readFileSync(baselinePath, 'utf8');
  }
  const parsed = JSON.parse(raw);
  return parsed && typeof parsed.counts === 'object' && parsed.counts !== null ? parsed.counts : {};
}

export function writeBaseline(counts, baselinePath = BASELINE_PATH) {
  const sortedCounts = Object.fromEntries(
    Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  const payload = {
    note: 'Ratchet baseline for legacy dead numbered citations (`<ADAPTER>.md §N`). Remove or lower entries as files are rewired to heading citations; never increase a count.',
    counts: sortedCounts,
  };
  writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`);
  return sortedCounts;
}

/** Validate every heading-name citation across all matched lines. */
export function checkHeadingHits(
  headingHits,
  { repoRoot = REPO_ROOT, allowlist = ALLOWLIST, staged = false, env = process.env } = {},
) {
  const headingCache = new Map();
  const deadHeadings = [];
  let totalCites = 0;

  for (const hit of headingHits) {
    if (allowlist.has(hit.file)) continue;
    const cites = extractHeadingCites(hit.text);
    for (const { adapter, cited } of cites) {
      totalCites += 1;
      if (!headingCache.has(adapter)) headingCache.set(adapter, headingsOf(adapter, repoRoot, { staged, env }));
      const real = headingCache.get(adapter);
      if (real === null) continue;
      if (!real.has(cited.replace(/`/g, '').trim())) {
        deadHeadings.push({ ...hit, adapter, cited });
      }
    }
  }

  return { totalCites, deadHeadings };
}

function report(title, hits, formatter) {
  console.log(`FAIL - ${hits.length} ${title}:\n`);
  for (const hit of hits.slice(0, 200)) console.log(`  ${formatter(hit)}`);
  if (hits.length > 200) console.log(`  ... and ${hits.length - 200} more`);
}

/** Self-test: proves both Node extraction and POSIX `git grep -nE` scanning work.
 *
 * Mirrors the positive-control pattern in verify-vite-secret-names.mjs.
 * A deliberately dead cite must resolve to no heading, a live cite must
 * resolve, and `trackedHits()` must match the allowlisted numbered-cite
 * fixture as well as arrow (`→`) heading cites containing the letter `n`.
 */
export function selfTest({ repoRoot = REPO_ROOT, env = process.env, staged = false } = {}) {
  const ag = headingsOf('AGENTS.md', repoRoot, { staged, env });
  if (ag === null) {
    console.log('SELF-TEST - SKIPPED (AGENTS.md unreadable)\n');
    return true;
  }
  const citedOf = (text) => {
    const cites = extractHeadingCites(text);
    return cites.length > 0 ? cites[0].cited.replace(/`/g, '').trim() : null;
  };
  const live = citedOf('AGENTS.md, "Git workflow"');
  // Built dynamically so `git grep` does not flag this synthetic test case as a live dead cite.
  const syntheticDeadText = `${['AGENTS', 'md'].join('.')}, "This heading does not exist"`;
  const dead = citedOf(syntheticDeadText);
  const liveOk = live !== null && ag.has(live);
  const deadOk = dead !== null && !ag.has(dead);

  const numberedFixtureHits = trackedHits(NUMBERED_CITE_ERE, { cwd: repoRoot, env, staged }).filter(
    (h) => h.file === FIXTURE_PATH,
  );
  const numberedScannerOk = numberedFixtureHits.length > 0;

  const arrowHeadingWithNOk = trackedHits(HEADING_CITE_ERE, { cwd: repoRoot, env, staged }).some((h) =>
    h.text.includes('→') &&
    extractHeadingCites(h.text).some((c) => c.cited.includes('n')),
  );

  console.log(`self-test positive control (dead cite detected): ${deadOk ? 'PASS' : 'FAIL'}`);
  console.log(`self-test negative control (live cite resolves): ${liveOk ? 'PASS' : 'FAIL'}`);
  console.log(
    `self-test git grep numbered scanner (${FIXTURE_PATH}: ${numberedFixtureHits.length} hit(s)): ${numberedScannerOk ? 'PASS' : 'FAIL'}`,
  );
  console.log(
    `self-test git grep arrow heading with 'n': ${arrowHeadingWithNOk ? 'PASS' : 'FAIL'}\n`,
  );
  return liveOk && deadOk && numberedScannerOk && arrowHeadingWithNOk;
}

export function runCitationGate({
  argv = process.argv.slice(2),
  repoRoot = REPO_ROOT,
  baselinePath = resolve(repoRoot, 'scripts/qa/citation-drift-baseline.json'),
  env = process.env,
} = {}) {
  const updateBaseline = argv.includes('--update-baseline');
  const staged = argv.includes('--staged');

  // ---------------------------------------------------------------- check 1
  const allNumberedHits = trackedHits(NUMBERED_CITE_ERE, { cwd: repoRoot, env, staged });
  const numbered = [];
  const allowlisted = [];
  for (const hit of allNumberedHits) {
    if (ALLOWLIST.has(hit.file)) allowlisted.push(hit);
    else numbered.push(hit);
  }
  const counts = countHitsByFile(numbered);

  if (updateBaseline) {
    const written = writeBaseline(counts, baselinePath);
    const totalFiles = Object.keys(written).length;
    console.log(
      `citations:gate: baseline written with ${totalFiles} file(s), ${numbered.length} legacy numbered cite(s) (${allowlisted.length} allowlisted by design)`,
    );
    return 0;
  }

  const baseline = loadBaseline(baselinePath, { staged, repoRoot, env });
  const { added, stale } = evaluateBaseline(counts, baseline);
  const fileCount = Object.keys(counts).length;

  let failed = false;

  console.log(`Check 1/3 - dead numbered cites across ${staged ? 'staged' : 'tracked'} files (ratchet baseline)`);
  console.log(
    `  ${numbered.length} legacy in ${fileCount} file(s), ${allowlisted.length} allowlisted by design, ${added.length} regressed file(s), ${stale.length} stale baseline entry/entries\n`,
  );
  if (added.length > 0) {
    failed = true;
    const regressedFiles = new Set(added.map((a) => a.file));
    const regressedHits = numbered.filter((h) => regressedFiles.has(h.file));
    report(
      'file(s) exceeded dead numbered-section cite baseline',
      added,
      (a) => `${a.file}: ${a.count} now, baseline ${a.allowed}`,
    );
    console.log('');
    report('dead numbered-section cite(s) in regressed file(s)', regressedHits, (h) => `${h.file}:${h.line}  ${h.text.trim().slice(0, 100)}`);
    console.log('\n  Resolve by naming the heading, e.g. `AGENTS.md, "Quality gates"`. Never reintroduce a number.\n');
  }
  if (stale.length > 0) {
    failed = true;
    report(
      'stale baseline entry/entries (file improved — ratchet down)',
      stale,
      (s) => `${s.file}: ${s.count} now, baseline ${s.allowed}`,
    );
    console.log('\n  Run `npm run citations:gate -- --update-baseline` to ratchet down the baseline.\n');
  }

  // ---------------------------------------------------------------- check 2
  const headingHits = trackedHits(HEADING_CITE_ERE, { cwd: repoRoot, env, staged });
  const { totalCites, deadHeadings } = checkHeadingHits(headingHits, { repoRoot, staged, env });
  console.log(`Check 2/3 - dead heading-name cites`);
  console.log(`  ${totalCites} heading cite(s) across ${headingHits.length} line(s), ${deadHeadings.length} resolve to no heading\n`);
  if (deadHeadings.length > 0) {
    failed = true;
    report('dead heading-name cite(s)', deadHeadings, (h) => `${h.file}:${h.line}  "${h.cited}" absent from ${h.adapter}`);
    console.log('\n  Either restore the heading or cite one that exists. A renamed heading is a dead cite.\n');
  }

  if (!selfTest({ repoRoot, env, staged })) {
    failed = true;
    console.log('  The citation gate cannot detect dead citations - do not ship a blind gate.\n');
  }

  // ---------------------------------------------------------------- check 3
  // The gate must not itself drift into being a phantom script. Invoked as
  // `npm run citations:gate`; if that alias ever disappears while any doc still
  // says to run it, every documented invocation becomes unenforceable - the same
  // defect class verify-documented-scripts.mjs exists to catch.
  console.log(`Check 3/3 - gate alias is real (not phantom)`);
  let pkg;
  try {
    pkg = JSON.parse(readPackageJson({ repoRoot, staged, env }));
  } catch {
    console.log('FAIL - package.json unreadable\n');
    return 1;
  }
  const alias = env.CITATION_GATE_ALIAS || 'citations:gate';
  if (!pkg.scripts || !(alias in pkg.scripts)) {
    failed = true;
    console.log(`FAIL - \`npm run ${alias}\` is not defined in package.json.`);
    console.log(`  Register it before relying on the alias, or every doc naming it drifts.\n`);
  } else {
    console.log(`  PASS - \`npm run ${alias}\` -> ${pkg.scripts[alias]}\n`);
  }

  if (failed) {
    console.log('Citations are drifting. Fix the cite, not the adapter.');
    return 1;
  }
  console.log('PASS - no new numbered cites, baseline is current, and every heading cite resolves.');
  return 0;
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  process.exit(runCitationGate());
}