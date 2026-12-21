/**
 * ============================================================
 * FILE: scripts/qa/verify-documented-scripts.mjs
 * PURPOSE:
 *   Guardrail that fails when tracked governance documentation names an
 *   `npm run <script>` that does not exist in package.json. Exists because
 *   AGENTS.md documented `test:security`, `test:cct`, and `test:planning`
 *   as required gates in four places for months while no such script was
 *   ever defined — the same failure class as the §5 rate-hardcoding
 *   incident (a control asserted in prose, running nowhere).
 *
 * RESPONSIBILITIES:
 *   - Extract every `npm run <name>` invocation from tracked doc surfaces
 *   - Resolve each name against package.json scripts
 *   - Exit non-zero listing every phantom script with file:line evidence
 *
 * ARCHITECTURE ROLE:
 *   Documentation-integrity check. Complements the code-quality gate in
 *   `src/services/planning/capewise-quality.regression.test.ts`; that suite
 *   asserts runtime invariants, this one asserts the documented contract
 *   matches the repo. Run locally before push; wire into CI optionally.
 *
 * KEY ELEMENTS:
 *   - DOC_SURFACES: discovered from `git ls-files` — every tracked instruction
 *     surface (root handbook, adapters, `.claude/rules`, `.github/instructions`,
 *     nested `AGENTS.md`) minus vendored skill files
 *   - PHANTOM_IGNORE: opt-out list, each entry requiring a written reason
 *   - exit code 0 = every documented script exists
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:child_process (no third-party deps, no network)
 *   - git binary (surface discovery) + package.json (authoritative script names)
 *
 * DATA FLOW:
 *   Input:  package.json + tracked markdown doc surfaces
 *   Output: per-script PASS/FAIL lines; non-zero exit on any phantom
 *
 * CHANGE NOTES:
 *   - 2026-10-27: surfaces grew from 6 hand-listed files to 67 by walking the live
 *     instruction trees (docs/engineering, docs/planning, .claude/rules,
 *     .github/instructions), with archive paths EXEMPT BY PATH — docs/DOCUMENTATION_MAP.md
 *     §4.5 makes an archive evidence, not instruction, so a retired command quoted there is
 *     correct and must not be "fixed". Immediately found 10 phantom claims the old scope
 *     could not see, including a governance doc recording `test:security` as "exit 0
 *     (40 passing)" for a script that never existed. Also fixed two matcher bugs that
 *     produced false positives: a trailing colon was captured into the script name
 *     (flagging the real `security:scan` as missing), and `deploy:*` globs are now resolved
 *     as a prefix against the real script set.
 *   - Scans only tracked files, so gitignored working-copy state is ignored
 *   - `npm run` without a name (bare invocation) is not a claim and is skipped
 *   - PHANTOM_IGNORE exists so a future intentional rename can be recorded
 *     with its reason instead of silently re-introducing a phantom
 *   - 2026-10-28: surfaces are discovered instead of listed. The static list had
 *     drifted to 6 of 28 surfaces, so `.github/copilot-instructions.md`, most
 *     `.claude/rules`, and all nested `AGENTS.md` were unscanned. When a doc must
 *     *deny* that a script exists, name the script without the `npm run` prefix —
 *     the scanner is literal and matching text is a claim.
 *
 * AI AGENT NOTES:
 *   - A hit here means the DOC is wrong, not that the script must be created;
 *     decide deliberately which side is authoritative before editing
 *   - New adapters and nested files are picked up automatically; do not add a
 *     static list back. Exclude a path only with a written reason.
 *   - Never widen PHANTOM_IGNORE to make this check green
 * ============================================================
 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Tracked instruction surfaces that may legitimately name npm scripts.
 * Discovered from git rather than hardcoded: the previous static list named 6
 * surfaces while 28 existed, so adapters and nested AGENTS.md could name a
 * phantom script and the gate would still pass. Vendored third-party skill
 * files (`.agents/skills/**`) are not repo governance and are excluded.
 * Ordered by AGENTS.md §2 precedence: canonical before adapters.
 *
 * 2026-10-27: widened beyond the six root/adapter files. The guard previously passed
 * while docs/engineering/** still asserted `npm run test:security` as a CI-gating suite
 * and recorded it as "exit 0 (40 passing)" — a phantom the guard exists to catch, invisible
 * because those files were never scanned. Adding a surface here is the only way a new
 * instruction file gets covered; forgetting to is how the class returns.
 */
function discoverSurfaces() {
  const listed = execFileSync('git', ['ls-files', '-z'], { cwd: REPO_ROOT, encoding: 'utf8' });
  return listed
    .split('\0')
    .filter(Boolean)
    .filter(
      (p) =>
        p === 'AGENTS.md' ||
        p === 'CLAUDE.md' ||
        p === 'GEMINI.md' ||
        p === '.github/copilot-instructions.md' ||
        (p.startsWith('.github/instructions/') && p.endsWith('.md')) ||
        (p.startsWith('.claude/rules/') && p.endsWith('.md')) ||
        (p.endsWith('/AGENTS.md') && !p.startsWith('.agents/skills/'))
    )
    .sort();
}

const DOC_SURFACES = new Set([
  ...discoverSurfaces(),
  'AGENTS.md',
  'CLAUDE.md',
  'GEMINI.md',
  '.claude/rules/git-and-ci.md',
  '.claude/rules/testing.md',
  '.github/instructions/testing.instructions.md',
  'docs/TESTING.md',
  'docs/DOCUMENTATION_MAP.md',
  'docs/REQUIREMENTS.md',
  'docs/ROADMAP.md',
  'docs/DEPLOYMENT.md',
  'docs/OPERATIONS.md',
  'docs/IMPLEMENTATION_HANDOFF.md',
  'docs/engineering/ENGINEERING-CHECKLIST.md',
  'docs/engineering/AI-AGENT-GOVERNANCE.md',
  'docs/engineering/SECURITY_AND_GIT_GATES.md',
  'docs/engineering/AGENT_LEARNING_SYSTEM.md',
  'docs/engineering/DOCUMENTATION_HYGIENE.md',
  'docs/engineering/domains/git-and-ci.md',
  'docs/engineering/domains/cloud-and-deployment.md',
  'docs/engineering/domains/scripts-and-tooling.md',
  'docs/engineering/dom/testing.md',
  'docs/planning/12-QUALITY-GATES.md',
  'docs/planning/AGENT_TASK_PROTOCOL.md',
]);

/**
 * Paths whose `npm run` claims are historical evidence rather than live instruction.
 * docs/DOCUMENTATION_MAP.md §4.5 and AGENTS.md §17 make an archive inert proof: a retired
 * command named there is correct as a record, so "fixing" it would falsify history.
 * Exemptions are per-path, never per-script — a live file cannot hide a phantom by name.
 */
const EXEMPT_PATH_PREFIXES = [
  'docs/archive/',
  'docs/engineering/archive/',
  'docs/superpowers/archive/',
];

/**
 * Documented scripts deliberately absent from package.json.
 * Each entry MUST carry a reason; an unexplained entry defeats the guardrail.
 */
const PHANTOM_IGNORE = new Map([
  // Reserved. If a test:security suite is ever written, delete this entry.
]);

/**
 * Matches `npm run <name>` and `npm run <name> -- <args>`; not bare `npm run`.
 * The name is colon-SEPARATED segments, so a sentence like "npm run test:x: exit 0"
 * cannot capture the trailing colon as part of the script (it produced phantom
 * "test:security:" claims and flagged the real `security:scan` as missing).
 */
const NPM_RUN = /npm run ((?:[a-zA-Z0-9_-]+)(?::[a-zA-Z0-9_-]+)*(?::\*)?)/g;

/**
 * A name written as a glob (`deploy:*`) claims only the prefix. It passes when at least
 * one real script starts with it, which is what the prose means; a bare unknown prefix fails.
 */
function resolves(script, realScripts) {
  if (script.endsWith('*')) {
    const prefix = script.slice(0, -1);
    return [...realScripts].some((name) => name.startsWith(prefix));
  }
  return realScripts.has(script);
}

/** Read the real script names from package.json. */
function readRealScripts() {
  const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
  return new Set(Object.keys(pkg.scripts ?? {}));
}

/**
 * Live instruction trees walked recursively. A curated file list rots the moment someone
 * adds a doc, so new instruction files under these roots are covered automatically.
 */
const DOC_TREE_ROOTS = [
  'docs/engineering',
  'docs/planning',
  '.claude/rules',
  '.github/instructions',
];

function isExempt(path) {
  return EXEMPT_PATH_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function listMarkdown(relDir) {
  const abs = resolve(REPO_ROOT, relDir);
  if (!existsSync(abs)) return [];
  const out = [];
  const walk = (dir, rel) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const childRel = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(resolve(dir, entry.name), childRel);
      } else if (entry.name.endsWith('.md')) {
        out.push(childRel.replace(/^\.\//, ''));
      }
    }
  };
  walk(abs, relDir);
  return out;
}

function surfaces() {
  const all = new Set(DOC_SURFACES);
  for (const root of DOC_TREE_ROOTS) for (const file of listMarkdown(root)) all.add(file);
  return [...all].filter((surface) => !isExempt(surface));
}

/** Collect documented `npm run <name>` claims with file:line evidence. */
function collectClaims() {
  const claims = [];
  for (const surface of surfaces()) {
    const abs = resolve(REPO_ROOT, surface);
    if (!existsSync(abs)) continue; // optional adapter, absent is fine
    const lines = readFileSync(abs, 'utf8').split('\n');
    lines.forEach((line, i) => {
      // Reset per line so lastIndex never leaks between lines/files.
      for (const match of line.matchAll(NPM_RUN)) {
        claims.push({ script: match[1], file: surface, line: i + 1 });
      }
    });
  }
  return claims;
}

const real = readRealScripts();
const claims = collectClaims();

const scanned = surfaces();
console.log(
  `Scanning ${scanned.length} doc surface(s) for \`npm run\` claims (archives exempt)...`
);
console.log(`  real scripts in package.json: ${real.size}\n`);

const phantoms = [];
const seen = new Set();

for (const claim of claims) {
  const key = `${claim.file}:${claim.line}:${claim.script}`;
  if (seen.has(key)) continue;
  seen.add(key);

  if (resolves(claim.script, real) || PHANTOM_IGNORE.has(claim.script)) continue;
  phantoms.push(claim);
}

if (phantoms.length === 0) {
  console.log(`PASS - all ${claims.length} documented npm script(s) exist in package.json.`);
  process.exit(0);
}

console.log(`FAIL - ${phantoms.length} documented npm script(s) do not exist:\n`);
for (const p of phantoms) {
  console.log(`  ${p.script}  <- ${p.file}:${p.line}`);
}
console.log(
  '\nResolve deliberately: either implement the script or correct the document.' +
    '\nThe document is not automatically the source of truth - see AGENTS.md §2.'
);
process.exit(1);
