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

import { readFileSync, existsSync } from 'node:fs';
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
        (p.endsWith('/AGENTS.md') && !p.startsWith('.agents/skills/')),
    )
    .sort();
}

const DOC_SURFACES = discoverSurfaces();

/**
 * Documented scripts deliberately absent from package.json.
 * Each entry MUST carry a reason; an unexplained entry defeats the guardrail.
 */
const PHANTOM_IGNORE = new Map([
  // Reserved. If a test:security suite is ever written, delete this entry.
]);

/** Matches `npm run <name>` and `npm run <name> -- <args>`; not bare `npm run`. */
const NPM_RUN = /npm run ([a-zA-Z0-9:_-]+)/g;

/** Read the real script names from package.json. */
function readRealScripts() {
  const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
  return new Set(Object.keys(pkg.scripts ?? {}));
}

/** Collect documented `npm run <name>` claims with file:line evidence. */
function collectClaims() {
  const claims = [];
  for (const surface of DOC_SURFACES) {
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

console.log(`Scanning ${DOC_SURFACES.length} doc surface(s) for \`npm run\` claims...`);
console.log(`  real scripts in package.json: ${real.size}\n`);

const phantoms = [];
const seen = new Set();

for (const claim of claims) {
  const key = `${claim.file}:${claim.line}:${claim.script}`;
  if (seen.has(key)) continue;
  seen.add(key);

  if (real.has(claim.script) || PHANTOM_IGNORE.has(claim.script)) continue;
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
    '\nThe document is not automatically the source of truth - see AGENTS.md §2.',
);
process.exit(1);
