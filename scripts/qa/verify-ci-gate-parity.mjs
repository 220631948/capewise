/**
 * ============================================================
 * FILE: scripts/qa/verify-ci-gate-parity.mjs
 * PURPOSE:
 *   Fail-closed parity guardrail between `.github/workflows/ci.yml`,
 *   `package.json` (`scripts.gates` / `scripts.gates:fast`), `.githooks/pre-push`,
 *   `AGENTS.md` (`## Quality gates`), and live agent/contributor instruction
 *   surfaces and templates.
 *
 * RESPONSIBILITIES:
 *   - Parse blocking CI jobs (`jobs.gate.needs`) and extract blocking `npm run`
 *     gates, direct QA/security script invocations, `run-gates` composite usage,
 *     and `npm --prefix functions run build` from `.github/workflows/ci.yml`
 *   - Verify every blocking local-safe CI gate is wired into `package.json` `gates`
 *   - Verify every non-exempt fast blocking CI gate is covered by `.githooks/pre-push`
 *     (expanding multi-level `npm run <alias>` references against `package.json`)
 *     and reject hardcoded `npx eslint` invocations inside `.githooks/pre-push`
 *   - Verify every blocking CI gate is documented in `AGENTS.md` `## Quality gates`
 *   - Fail on banned obsolete command/branch/job patterns (`npx eslint "src/" --quiet`,
 *     `origin main`, and removed `validate` job references) across live instruction
 *     surfaces and templates while preserving archive exemptions
 *
 * ARCHITECTURE ROLE:
 *   Wired into `package.json` (`qa:ci-parity`, `gates:fast`, and `gates`) and
 *   `.github/workflows/ci.yml` (`jobs.security-compliance`). Complements
 *   `scripts/qa/verify-documented-scripts.mjs`.
 *
 * KEY ELEMENTS:
 *   - parseBlockingCiGates(): extracts blocking gates from `.github/workflows/ci.yml`
 *   - checkPackageJsonGatesParity(): verifies `package.json` `scripts.gates` coverage
 *   - checkPrePushHookParity(): verifies `.githooks/pre-push` fast gate coverage
 *   - checkPrePushHardcodedEslint(): rejects hardcoded `npx eslint` in `.githooks/pre-push`
 *   - checkAgentsMdParity(): verifies `AGENTS.md` `## Quality gates` coverage
 *   - checkBannedObsoletePatterns(): scans live instruction surfaces and templates
 *   - verifyCiGateParity(): orchestrates all checks for CLI and unit tests
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url, node:child_process (built-in Node modules only)
 *
 * DATA FLOW:
 *   Input:  `.github/workflows/ci.yml`, `package.json`, `.githooks/pre-push`,
 *           `AGENTS.md`, and live instruction/template files
 *   Output: PASS/FAIL report on stdout/stderr; exit 0 on parity, exit 1 on drift
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to eliminate false-green local gate runs and prevent
 *     future drift between CI, local scripts, and instruction surfaces.
 *   - 2026-12-28: Added `.githooks/pre-push` parity enforcement with multi-level
 *     `npm run <alias>` expansion, explicit `PRE_PUSH_EXEMPT` map for slow gates,
 *     and fail-closed rejection of hardcoded `npx eslint` in `.githooks/pre-push`.
 * ============================================================
 */

import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');

/**
 * Historical archive prefixes exempt from live-instruction obsolete-pattern checks.
 * Matches `scripts/qa/verify-documented-scripts.mjs`.
 */
export const EXEMPT_PATH_PREFIXES = [
  'docs/archive/',
  'docs/engineering/archive/',
  'docs/superpowers/archive/',
];

/**
 * Direct script invocations in `.github/workflows/ci.yml` that correspond to
 * canonical `package.json` script names.
 */
const DIRECT_CI_CMD_TO_SCRIPT = [
  { pattern: /\bnode\s+scripts\/qa\/verify-no-conflict-markers\.mjs\b/, gate: 'npm run qa:conflict-markers' },
  { pattern: /\bnode\s+scripts\/qa\/verify-doc-links\.mjs\b/, gate: 'npm run docs:links' },
  { pattern: /\bbash\s+scripts\/quality\/security-gate\.sh\b/, gate: 'npm run security:gate' },
];

/**
 * Blocking CI gates intentionally omitted from fast local `npm run gates`
 * (still required to be documented in `AGENTS.md`).
 */
const PACKAGE_GATES_EXEMPT = new Map([
  [
    'npm run build',
    'Full Vite+esbuild production build is intentionally run separately from fast local `npm run gates` (which checks `verify-lazy-chunk-boundaries.mjs --if-built`).',
  ],
]);

/**
 * Slow blocking CI gates intentionally omitted from `.githooks/pre-push` so
 * local pushes stay fast (still enforced in CI and documented in `AGENTS.md`).
 */
export const PRE_PUSH_EXEMPT = new Map([
  [
    'npm run build',
    'Full Vite+esbuild production build is intentionally omitted from `.githooks/pre-push` to keep local pushes fast; enforced in CI `lint-typecheck-build`.',
  ],
  [
    'npm run qa:lazy-chunks',
    'Requires `dist/` output from `npm run build`; intentionally omitted from `.githooks/pre-push` and enforced in CI `lint-typecheck-build`.',
  ],
  [
    'npm run test:discover',
    'Full discovered test suite is slow for local pushes; intentionally omitted from `.githooks/pre-push` and enforced in CI `tests` matrix and local `npm run gates`.',
  ],
]);

const HARDCODED_NPX_ESLINT_RE = /\bnpx\s+(?:-[a-zA-Z0-9-]+\s+)*eslint\b/;

/**
 * Banned obsolete patterns that must never reappear in live instruction
 * surfaces, skills, or PR templates.
 */
export const BANNED_OBSOLETE_PATTERNS = [
  {
    id: 'obsolete-eslint-src-quiet',
    label: 'npx eslint "src/" --quiet',
    regex: /npx\s+eslint\s+["']src\/["']\s+--quiet/,
  },
  {
    id: 'retired-origin-main',
    label: 'origin main',
    regex: /\borigin\s+main\b/,
  },
  {
    id: 'removed-validate-job',
    label: 'removed `validate` CI job',
    regex: /(?:\bvalidate`?\s+job\b|\bjob\s+`?validate\b|\bneeds:\s*validate\b)/i,
  },
];

const NPM_RUN_RE = /\bnpm\s+run\s+([a-zA-Z0-9_-]+(?::[a-zA-Z0-9_-]+)*)/g;
const FUNCTIONS_BUILD_RE = /\bnpm\s+--prefix\s+functions\s+run\s+build\b/;
const RUN_GATES_ACTION_RE = /uses:\s*\.\/\.github\/actions\/run-gates\b/;

/**
 * Parse `.github/workflows/ci.yml` to extract blocking jobs (`jobs.gate.needs`)
 * and all blocking local-safe gate commands invoked inside them.
 */
export function parseBlockingCiGates(ciYmlContent) {
  const lines = ciYmlContent.split(/\r?\n/);

  // Identify top-level jobs and their line ranges under `jobs:`.
  let inJobs = false;
  let currentJob = null;
  const jobBlocks = new Map();

  for (const line of lines) {
    if (/^jobs:\s*$/.test(line)) {
      inJobs = true;
      currentJob = null;
      continue;
    }
    if (inJobs && /^[a-zA-Z0-9_-]+:/.test(line)) {
      inJobs = false;
      currentJob = null;
      continue;
    }
    if (!inJobs) continue;

    const jobMatch = /^ {2}([a-zA-Z0-9_-]+):\s*$/.exec(line);
    if (jobMatch) {
      currentJob = jobMatch[1];
      jobBlocks.set(currentJob, []);
      continue;
    }
    if (currentJob) {
      jobBlocks.get(currentJob).push(line);
    }
  }

  // Determine blocking job names from `jobs.gate.needs` if present; otherwise all non-gate jobs.
  let blockingJobNames = null;
  const gateLines = jobBlocks.get('gate') ?? [];
  for (let i = 0; i < gateLines.length; i += 1) {
    const inlineNeeds = /^\s+needs:\s*\[([^\]]+)\]/.exec(gateLines[i]);
    if (inlineNeeds) {
      blockingJobNames = inlineNeeds[1]
        .split(',')
        .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
        .filter(Boolean);
      break;
    }
    const singleNeeds = /^\s+needs:\s*([a-zA-Z0-9_-]+)\s*$/.exec(gateLines[i]);
    if (singleNeeds) {
      blockingJobNames = [singleNeeds[1]];
      break;
    }
    if (/^\s+needs:\s*$/.test(gateLines[i])) {
      const list = [];
      for (let j = i + 1; j < gateLines.length; j += 1) {
        const item = /^\s+-\s+([a-zA-Z0-9_-]+)/.exec(gateLines[j]);
        if (!item) break;
        list.push(item[1]);
      }
      blockingJobNames = list;
      break;
    }
  }

  if (!blockingJobNames || blockingJobNames.length === 0) {
    blockingJobNames = [...jobBlocks.keys()].filter((name) => name !== 'gate');
  }

  const gates = new Set();

  for (const jobName of blockingJobNames) {
    const blockLines = jobBlocks.get(jobName) ?? [];
    let inRunBlock = false;
    let runBlockIndent = 0;

    for (const rawLine of blockLines) {
      const trimmed = rawLine.trim();
      if (trimmed.startsWith('#') || trimmed === '') {
        continue;
      }

      const indent = rawLine.length - rawLine.trimStart().length;

      if (inRunBlock) {
        if (indent > runBlockIndent) {
          collectCommandsFromText(rawLine, gates);
          continue;
        }
        inRunBlock = false;
      }

      if (RUN_GATES_ACTION_RE.test(rawLine)) {
        gates.add('npm run lint');
        continue;
      }

      const runMatch = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(rawLine);
      if (runMatch) {
        const rhs = runMatch[2].trim();
        if (rhs === '|' || rhs === '|-' || rhs === '>' || rhs === '>-') {
          inRunBlock = true;
          runBlockIndent = indent;
        } else {
          collectCommandsFromText(rhs, gates);
        }
      }
    }
  }

  return [...gates].sort();
}

function collectCommandsFromText(text, gates) {
  if (FUNCTIONS_BUILD_RE.test(text)) {
    gates.add('npm --prefix functions run build');
  }

  for (const match of text.matchAll(NPM_RUN_RE)) {
    gates.add(`npm run ${match[1]}`);
  }

  for (const { pattern, gate } of DIRECT_CI_CMD_TO_SCRIPT) {
    if (pattern.test(text)) {
      gates.add(gate);
    }
  }
}

/**
 * Expand `npm run <alias>` references recursively against `package.json` scripts
 * (supporting multi-level delegation such as `gates -> gates:fast -> lint` and
 * `pre-push -> gates:fast -> lint`) while guarding against cycles.
 */
export function collectExpandedGatesFromText(text, scripts, maxDepth = 5) {
  const covered = new Set();
  const visitedAliases = new Set();

  function visit(commandText, depth) {
    if (!commandText) return;
    collectCommandsFromText(commandText, covered);

    if (depth >= maxDepth) return;
    for (const match of commandText.matchAll(NPM_RUN_RE)) {
      const aliasName = match[1];
      if (visitedAliases.has(aliasName)) continue;
      visitedAliases.add(aliasName);
      const aliasBody = scripts?.[aliasName] ?? '';
      if (aliasBody) {
        visit(aliasBody, depth + 1);
      }
    }
  }

  visit(text, 0);
  return covered;
}

/**
 * Strip full-line shell comments (`# ...`) from a hook script so commented-out
 * commands cannot satisfy parity checks.
 */
function stripShellCommentLines(scriptContent) {
  return scriptContent
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n');
}

/**
 * Expand `scripts.gates` (following multi-level `npm run <alias>` indirection
 * such as `gates -> gates:fast -> lint` and `test:all -> test:discover`) to
 * check whether a blocking CI gate is covered by `package.json`.
 */
function isGateCoveredByPackageGates(gate, scripts, coveredGates) {
  const gatesCmd = scripts?.gates ?? '';
  if (!gatesCmd) return false;

  if (coveredGates.has(gate) || gatesCmd.includes(gate)) return true;

  // `npm run qa:lazy-chunks` is satisfied by `verify-lazy-chunk-boundaries.mjs --if-built`.
  if (gate === 'npm run qa:lazy-chunks' && gatesCmd.includes('verify-lazy-chunk-boundaries.mjs')) {
    return true;
  }

  return false;
}

/**
 * Verify every non-exempt blocking CI gate is present in `package.json` `scripts.gates`.
 */
export function checkPackageJsonGatesParity(blockingGates, packageJsonScripts) {
  const coveredGates = collectExpandedGatesFromText(
    packageJsonScripts?.gates ?? '',
    packageJsonScripts,
  );
  const missing = [];
  for (const gate of blockingGates) {
    if (PACKAGE_GATES_EXEMPT.has(gate)) continue;
    if (!isGateCoveredByPackageGates(gate, packageJsonScripts, coveredGates)) {
      missing.push(gate);
    }
  }
  return missing;
}

/**
 * Verify every non-exempt fast blocking CI gate is covered by `.githooks/pre-push`
 * (expanding `npm run <alias>` references against `package.json` scripts).
 */
export function checkPrePushHookParity(blockingGates, prePushContent, packageJsonScripts) {
  const activeScript = stripShellCommentLines(prePushContent ?? '');
  const coveredGates = collectExpandedGatesFromText(activeScript, packageJsonScripts);
  const missing = [];

  for (const gate of blockingGates) {
    if (PRE_PUSH_EXEMPT.has(gate)) continue;
    if (!coveredGates.has(gate)) {
      missing.push(gate);
    }
  }

  return missing;
}

/**
 * Reject hardcoded `npx eslint` invocations inside `.githooks/pre-push` so lint
 * targets and warning ceilings remain centralized in `package.json` `scripts.lint`.
 */
export function checkPrePushHardcodedEslint(prePushContent) {
  const violations = [];
  const lines = (prePushContent ?? '').split(/\r?\n/);

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    if (HARDCODED_NPX_ESLINT_RE.test(line)) {
      violations.push({
        file: '.githooks/pre-push',
        line: idx + 1,
        ruleId: 'hardcoded-pre-push-eslint',
        label: 'hardcoded npx eslint in .githooks/pre-push (delegate to npm run gates:fast / npm run lint)',
        text: trimmed,
      });
    }
  });

  return violations;
}

/**
 * Extract the `## Quality gates` section from `AGENTS.md` (or full text if
 * the heading is absent, which will naturally fail if gates are missing).
 */
function extractQualityGatesSection(agentsMdContent) {
  const lines = agentsMdContent.split(/\r?\n/);
  const startIdx = lines.findIndex((line) => /^##\s+Quality gates\s*$/i.test(line.trim()));
  if (startIdx === -1) return '';
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  return lines.slice(startIdx, endIdx).join('\n');
}

/**
 * Verify every blocking CI gate is documented in `AGENTS.md` `## Quality gates`.
 */
export function checkAgentsMdParity(blockingGates, agentsMdContent) {
  const section = extractQualityGatesSection(agentsMdContent);
  const missing = [];

  for (const gate of blockingGates) {
    if (gate === 'npm run lint') {
      // Covered by either `npm run lint` or explicit `eslint` + `npm run typecheck`.
      const hasExplicitLint =
        section.includes('npm run lint') ||
        (section.includes('npx eslint') && section.includes('npm run typecheck'));
      if (!hasExplicitLint) {
        missing.push(gate);
      }
      continue;
    }

    if (!section.includes(gate)) {
      missing.push(gate);
    }
  }

  return missing;
}

/**
 * Check whether a repo-relative path is under an exempt archive prefix.
 */
export function isExemptPath(relPath) {
  return EXEMPT_PATH_PREFIXES.some((prefix) => relPath.startsWith(prefix));
}

/**
 * Scan live instruction surfaces and templates for banned obsolete patterns.
 * Accepts a map/array of `{ path, content }` objects.
 */
export function checkBannedObsoletePatterns(files) {
  const violations = [];

  for (const { path: relPath, content } of files) {
    if (isExemptPath(relPath)) continue;
    const lines = content.split(/\r?\n/);
    lines.forEach((line, idx) => {
      for (const rule of BANNED_OBSOLETE_PATTERNS) {
        if (rule.regex.test(line)) {
          violations.push({
            file: relPath,
            line: idx + 1,
            ruleId: rule.id,
            label: rule.label,
            text: line.trim(),
          });
        }
      }
    });
  }

  return violations;
}

/**
 * Discover live instruction surfaces, skills, and PR templates from git.
 */
export function discoverLiveInstructionSurfaces(repoRoot = REPO_ROOT) {
  const listed = execFileSync('git', ['ls-files', '-z'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });

  const paths = listed
    .split('\0')
    .filter(Boolean)
    .filter(
      (p) =>
        p === 'AGENTS.md' ||
        p === 'CLAUDE.md' ||
        p === 'GEMINI.md' ||
        p === '.github/copilot-instructions.md' ||
        (p.startsWith('.github/instructions/') && p.endsWith('.md')) ||
        (p.startsWith('.github/PULL_REQUEST_TEMPLATE/') && p.endsWith('.md')) ||
        p === '.github/PULL_REQUEST_TEMPLATE.md' ||
        p === '.github/pull_request_template.md' ||
        p === '.agents/skills/quality-gates/SKILL.md' ||
        (p.startsWith('.claude/rules/') && p.endsWith('.md')) ||
        (p.endsWith('/AGENTS.md') && !p.startsWith('.agents/skills/')),
    )
    .filter((p) => !isExemptPath(p))
    .sort();

  return paths.map((relPath) => ({
    path: relPath,
    content: existsSync(resolve(repoRoot, relPath))
      ? readFileSync(resolve(repoRoot, relPath), 'utf8')
      : '',
  }));
}

/**
 * Run all parity checks against supplied inputs.
 */
export function verifyCiGateParity({
  ciYmlContent,
  packageJsonScripts,
  agentsMdContent,
  instructionFiles,
  prePushContent = '',
}) {
  const blockingGates = parseBlockingCiGates(ciYmlContent);
  const missingInPackageGates = checkPackageJsonGatesParity(blockingGates, packageJsonScripts);
  const missingInPrePush = checkPrePushHookParity(blockingGates, prePushContent, packageJsonScripts);
  const prePushViolations = checkPrePushHardcodedEslint(prePushContent);
  const missingInAgentsMd = checkAgentsMdParity(blockingGates, agentsMdContent);
  const bannedPatternViolations = checkBannedObsoletePatterns(instructionFiles);

  const ok =
    blockingGates.length > 0 &&
    missingInPackageGates.length === 0 &&
    missingInPrePush.length === 0 &&
    prePushViolations.length === 0 &&
    missingInAgentsMd.length === 0 &&
    bannedPatternViolations.length === 0;

  return {
    ok,
    blockingGates,
    missingInPackageGates,
    missingInPrePush,
    prePushViolations,
    missingInAgentsMd,
    bannedPatternViolations,
  };
}

function main() {
  const ciYmlContent = readFileSync(resolve(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
  const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
  const agentsMdContent = readFileSync(resolve(REPO_ROOT, 'AGENTS.md'), 'utf8');
  const prePushPath = resolve(REPO_ROOT, '.githooks/pre-push');
  const prePushContent = existsSync(prePushPath) ? readFileSync(prePushPath, 'utf8') : '';
  const instructionFiles = discoverLiveInstructionSurfaces(REPO_ROOT);

  const result = verifyCiGateParity({
    ciYmlContent,
    packageJsonScripts: pkg.scripts ?? {},
    agentsMdContent,
    instructionFiles,
    prePushContent,
  });

  console.log(
    `[qa:ci-parity] Parsed ${result.blockingGates.length} blocking CI gate(s) from .github/workflows/ci.yml; scanned .githooks/pre-push and ${instructionFiles.length} live instruction/template surface(s).`,
  );

  if (result.ok) {
    console.log(
      '[qa:ci-parity] PASS - package.json `gates`, .githooks/pre-push, AGENTS.md, and live instruction surfaces match CI.',
    );
    process.exit(0);
  }

  if (result.blockingGates.length === 0) {
    console.error('[qa:ci-parity] FAIL - parsed 0 blocking CI gates from .github/workflows/ci.yml.');
  }

  if (result.missingInPackageGates.length > 0) {
    console.error('[qa:ci-parity] FAIL - blocking CI gate(s) missing from package.json `scripts.gates`:');
    for (const gate of result.missingInPackageGates) {
      console.error(`  - ${gate}`);
    }
  }

  if (result.missingInPrePush.length > 0) {
    console.error('[qa:ci-parity] FAIL - fast blocking CI gate(s) missing from .githooks/pre-push:');
    for (const gate of result.missingInPrePush) {
      console.error(`  - ${gate}`);
    }
  }

  if (result.prePushViolations.length > 0) {
    console.error('[qa:ci-parity] FAIL - disallowed pattern(s) found in .githooks/pre-push:');
    for (const v of result.prePushViolations) {
      console.error(`  - ${v.file}:${v.line} [${v.ruleId}] (${v.label}): ${v.text}`);
    }
  }

  if (result.missingInAgentsMd.length > 0) {
    console.error('[qa:ci-parity] FAIL - blocking CI gate(s) missing from AGENTS.md `## Quality gates`:');
    for (const gate of result.missingInAgentsMd) {
      console.error(`  - ${gate}`);
    }
  }

  if (result.bannedPatternViolations.length > 0) {
    console.error('[qa:ci-parity] FAIL - banned obsolete pattern(s) found in live instruction surfaces:');
    for (const v of result.bannedPatternViolations) {
      console.error(`  - ${v.file}:${v.line} [${v.ruleId}] (${v.label}): ${v.text}`);
    }
  }

  process.exit(1);
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectRun) {
  main();
}
