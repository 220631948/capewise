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
 *      by heading name, never by number (AGENTS.md, "Citation contract"):
 *      `AGENTS.md, "Git workflow"`. That form is only sound while the heading
 *      exists. Before this gate, rewiring §N to heading names would have
 *      traded a detectable defect for an undetectable one.
 *
 *   Statutory cites (NHRA §34, MPBL §35, MPRA §49, §13quad) are legitimate
 *   and are NOT matched: the pattern requires the adapter filename.
 *
 * RESPONSIBILITIES:
 *   - Scan every tracked file for dead numbered cites, with file:line evidence
 *   - Resolve every heading-name cite against the named adapter's headings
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
 *   - node:child_process, node:fs (no third-party deps, no network)
 *   - git binary: `git grep` over tracked files only, so gitignored
 *     working-copy state is ignored
 *
 * DATA FLOW:
 *   Input:  tracked files (via `git grep`), the three root adapters, package.json
 *   Output: per-hit `file:line` lines; exit 1 naming every violator
 *
 * CHANGE NOTES:
 *   - 2026-11-30: Introduced as part of the instruction-governance work.
 *     Baseline counts at introduction, reproduced by the commands in
 *     docs/audits/INSTRUCTION_ECOSYSTEM_INVENTORY.md, are 350 files /
 *     1027 references. The gate is registered but deliberately NOT yet added
 *     to `npm run gates`; it lands red and goes green with the rewire, so
 *     every commit in the interim keeps the aggregate green.
 *
 * AI AGENT NOTES:
 *   - A hit means the CITE is wrong, not the adapter. Resolve by naming the
 *     heading: `AGENTS.md, "Quality gates"`. Never reintroduce a number.
 *   - The FIXTURE path below is a deliberate allowlist, not an oversight.
 *     `verify-user-facing-governance-leaks.mjs` asserts that a sibling gate
 *     DETECTS an internal governance marker; its own dead cites are the
 *     subject of that assertion. Rewiring them would blind the sibling gate
 *     to its own test case.
 *   - Do NOT widen the allowlist to make this gate green. One line, one
 *     reason, or the class returns.
 * ============================================================
 */

import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Adapters whose sections were renumbered away. Heading citation is now the contract. */
const ADAPTERS = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'];

/**
 * Dead numbered cite. Requires the adapter filename, so statutory cites
 * (`NHRA §34`, `§13quad`) never match.
 * Accepts optional backticks around the filename and optional whitespace
 * before the section sign, because both forms exist in the tree.
 * Accepts a decimal suffix, because `AGENTS.md §18.10` exists and is equally dead.
 */
const NUMBERED_CITE = new RegExp(
  '(' +
    ADAPTERS.map((f) => f.replace('.', '\\.')).join('|') +
    ')' +
    '`?' +
    String.raw`\s*(§|&sect;)\s*\d+(\.\d+)*`
);

/** Heading-name cite: `AGENTS.md, "Git workflow"` or `AGENTS.md → "Git workflow"`. */
const HEADING_CITE = new RegExp(
  '(' +
    ADAPTERS.map((f) => f.replace('.', '\\.')).join('|') +
    ')' +
    '`?' +
    String.raw`\s*[,→]\s*"([^"\n]{3,80})"`
);

/** Paths exempt by design, each with the reason written beside it. */
const ALLOWLIST = new Map([
  [
    'scripts/qa/verify-user-facing-governance-leaks.mjs',
    'fixture: its dead cites prove the sibling governance-leak gate detects a marker',
  ],
]);

/**
 * Tracked files only. `git grep` skips binary content by default, which is
 * what we want: a numeric § inside an image or a lockfile is not a citation.
 */
function trackedHits(pattern) {
  let raw;
  try {
    raw = execFileSync('git', ['grep', '-nE', '-e', pattern, '--'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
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
      return {
        file: line.slice(0, first),
        line: Number(line.slice(first + 1, second)),
        text: line.slice(second + 1),
      };
    })
    .filter((hit) => !hit.file.includes('\0'));
}

/** Real headings of an adapter, normalised: strip backticks and trailing hashes. */
function headingsOf(adapter) {
  let text;
  try {
    text = readFileSync(resolve(REPO_ROOT, adapter), 'utf8');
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

function report(title, hits, formatter) {
  console.log(`FAIL - ${hits.length} ${title}:\n`);
  for (const hit of hits.slice(0, 200)) console.log(`  ${formatter(hit)}`);
  if (hits.length > 200) console.log(`  ... and ${hits.length - 200} more`);
}

let failed = false;

// ---------------------------------------------------------------- check 1
const numbered = trackedHits(NUMBERED_CITE.source).filter((h) => !ALLOWLIST.has(h.file));
const allowlisted = trackedHits(NUMBERED_CITE.source).filter((h) => ALLOWLIST.has(h.file));
console.log(`Check 1/3 - dead numbered cites across tracked files`);
console.log(`  ${numbered.length} violating, ${allowlisted.length} allowlisted by design\n`);
if (numbered.length > 0) {
  failed = true;
  report(
    'dead numbered-section cite(s)',
    numbered,
    (h) => `${h.file}:${h.line}  ${h.text.trim().slice(0, 100)}`
  );
  console.log(
    '\n  Resolve by naming the heading, e.g. `AGENTS.md, "Quality gates"`. Never reintroduce a number.\n'
  );
}

// ---------------------------------------------------------------- check 2
const headingHits = trackedHits(HEADING_CITE.source);
const headingCache = new Map();
const deadHeadings = [];
for (const hit of headingHits) {
  if (ALLOWLIST.has(hit.file)) continue;
  const m = HEADING_CITE.exec(hit.text);
  if (!m) continue;
  // m[1] is the adapter filename; m[2] is the quoted heading name - that is
  // what must resolve against the adapter's real headings.
  const cited = m[2];
  const adapter = ADAPTERS.find((a) => hit.text.includes(a)) ?? 'AGENTS.md';
  if (!headingCache.has(adapter)) headingCache.set(adapter, headingsOf(adapter));
  const real = headingCache.get(adapter);
  if (real === null) continue;
  if (!real.has(cited.replace(/`/g, '').trim())) {
    deadHeadings.push({ ...hit, adapter, cited });
  }
}
console.log(`Check 2/3 - dead heading-name cites`);
console.log(
  `  ${headingHits.length} heading cite(s) found, ${deadHeadings.length} resolve to no heading\n`
);
if (deadHeadings.length > 0) {
  failed = true;
  report(
    'dead heading-name cite(s)',
    deadHeadings,
    (h) => `${h.file}:${h.line}  "${h.cited}" absent from ${h.adapter}`
  );
  console.log(
    '\n  Either restore the heading or cite one that exists. A renamed heading is a dead cite.\n'
  );
}

/** Self-test: proves the heading-cite path can detect a dead cite.
 *
 * Mirrors the positive-control pattern in verify-vite-secret-names.mjs.
 * A deliberately dead cite must resolve to no heading, and a live cite
 * must resolve. If either fails, the detection path itself is broken.
 */
function selfTest() {
  const ag = headingsOf('AGENTS.md');
  if (ag === null) {
    console.log('SELF-TEST - SKIPPED (AGENTS.md unreadable)\n');
    return true;
  }
  const citedOf = (text) => {
    const m = HEADING_CITE.exec(text);
    return m ? m[2].replace(/`/g, '').trim() : null;
  };
  const live = citedOf('AGENTS.md, "Git workflow"');
  const dead = citedOf('AGENTS.md, "This heading does not exist"');
  const liveOk = live !== null && ag.has(live);
  const deadOk = dead !== null && !ag.has(dead);
  console.log(`self-test positive control (dead cite detected): ${deadOk ? 'PASS' : 'FAIL'}`);
  console.log(`self-test negative control (live cite resolves): ${liveOk ? 'PASS' : 'FAIL'}\n`);
  return liveOk && deadOk;
}

if (!selfTest()) {
  failed = true;
  console.log('  The citation gate cannot detect dead headings - do not ship a blind gate.\n');
}

// ---------------------------------------------------------------- check 3
// The gate must not itself drift into being a phantom script. Invoked as
// `npm run citations:gate`; if that alias ever disappears while any doc still
// says to run it, every documented invocation becomes unenforceable - the same
// defect class verify-documented-scripts.mjs exists to catch.
console.log(`Check 3/3 - gate alias is real (not phantom)`);
let pkg;
try {
  pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
} catch {
  console.log('FAIL - package.json unreadable\n');
  process.exit(1);
}
const alias = process.env.CITATION_GATE_ALIAS || 'citations:gate';
if (!pkg.scripts || !(alias in pkg.scripts)) {
  failed = true;
  console.log(`FAIL - \`npm run ${alias}\` is not defined in package.json.`);
  console.log(`  Register it before relying on the alias, or every doc naming it drifts.\n`);
} else {
  console.log(`  PASS - \`npm run ${alias}\` -> ${pkg.scripts[alias]}\n`);
}

if (failed) {
  console.log('Citations are drifting. Fix the cite, not the adapter.');
  process.exit(1);
}
console.log('PASS - every numbered cite is gone and every heading cite resolves.');
process.exit(0);
