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
 *   - DOC_SURFACES: tracked governance/adapter markdown that may name scripts
 *   - PHANTOM_IGNORE: opt-out list, each entry requiring a written reason
 *   - exit code 0 = every documented script exists
 *
 * DEPENDENCIES:
 *   - node:fs, node:path (no dependencies, no network)
 *   - package.json (authoritative source of real script names)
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
 *
 * AI AGENT NOTES:
 *   - A hit here means the DOC is wrong, not that the script must be created;
 *     decide deliberately which side is authoritative before editing
 *   - Keep DOC_SURFACES in sync with the instruction-precedence order in
 *     AGENTS.md §2 — upstream first, adapters only compress it
 *   - Never widen PHANTOM_IGNORE to make this check green
 * ============================================================
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Tracked governance surfaces that may legitimately name npm scripts.
 * Ordered by AGENTS.md §2 precedence: canonical before adapters.
 */
const DOC_SURFACES = [
  'AGENTS.md',
  'CLAUDE.md',
  'GEMINI.md',
  '.claude/rules/git-and-ci.md',
  '.claude/rules/testing.md',
  '.github/instructions/testing.instructions.md',
];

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
