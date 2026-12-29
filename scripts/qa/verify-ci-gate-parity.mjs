/**
 * ============================================================
 * FILE: scripts/qa/verify-ci-gate-parity.mjs
 * PURPOSE:
 *   Fail-closed parity guardrail between `.github/workflows/ci.yml`,
 *   `package.json` (`scripts.gates`), `AGENTS.md` (`## Quality gates`),
 *   and live agent/contributor instruction surfaces and templates.
 *
 * RESPONSIBILITIES:
 *   - Parse blocking CI jobs (`jobs.gate.needs`) and extract blocking `npm run`
 *     gates, direct QA/security script invocations, `run-gates` composite usage,
 *     and `npm --prefix functions run build` from `.github/workflows/ci.yml`
 *   - Verify `jobs.gate` fails closed (`if: always()`, checks every job in
 *     `jobs.gate.needs` against `success`, and exits non-zero on non-success)
 *   - Verify every blocking local-safe CI gate is wired into `package.json` `gates`
 *   - Verify every blocking CI gate is documented in `AGENTS.md` `## Quality gates`
 *   - Fail on banned obsolete command/branch/job patterns (`npx eslint "src/" --quiet`,
 *     `origin main`, and removed `validate` job references) across live instruction
 *     surfaces and templates while preserving archive exemptions
 *
 * ARCHITECTURE ROLE:
 *   Wired into `package.json` (`qa:ci-parity` and `gates`) and `.github/workflows/ci.yml`
 *   (`jobs.security-compliance`). Complements `scripts/qa/verify-documented-scripts.mjs`.
 *
 * KEY ELEMENTS:
 *   - parseBlockingCiGates(): extracts blocking gates from `.github/workflows/ci.yml`
 *   - checkCiGateFailClosed(): verifies fail-closed invariants on `jobs.gate`
 *   - checkPackageJsonGatesParity(): verifies `package.json` `scripts.gates` coverage
 *   - checkAgentsMdParity(): verifies `AGENTS.md` `## Quality gates` coverage
 *   - checkBannedObsoletePatterns(): scans live instruction surfaces and templates
 *   - verifyCiGateParity(): orchestrates all checks for CLI and unit tests
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url, node:child_process (built-in Node modules only)
 *
 * DATA FLOW:
 *   Input:  `.github/workflows/ci.yml`, `package.json`, `AGENTS.md`, and live instruction/template files
 *   Output: PASS/FAIL report on stdout/stderr; exit 0 on parity, exit 1 on drift
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to eliminate false-green local gate runs and prevent
 *     future drift between CI, local scripts, and instruction surfaces.
 *   - 2026-12-29: Added fail-closed `jobs.gate` verification (`if: always()`,
 *     per-upstream-job `needs.*.result` checks, and non-zero exit on non-success).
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

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseCiJobBlocks(ciYmlContent) {
  const lines = ciYmlContent.split(/\r?\n/);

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

  return jobBlocks;
}

function parseGateNeeds(gateLines) {
  for (let i = 0; i < gateLines.length; i += 1) {
    const inlineNeeds = /^\s+needs:\s*\[([^\]]+)\]/.exec(gateLines[i]);
    if (inlineNeeds) {
      return inlineNeeds[1]
        .split(',')
        .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
        .filter(Boolean);
    }
    const singleNeeds = /^\s+needs:\s*([a-zA-Z0-9_-]+)\s*$/.exec(gateLines[i]);
    if (singleNeeds) {
      return [singleNeeds[1]];
    }
    if (/^\s+needs:\s*$/.test(gateLines[i])) {
      const list = [];
      for (let j = i + 1; j < gateLines.length; j += 1) {
        const item = /^\s+-\s+([a-zA-Z0-9_-]+)/.exec(gateLines[j]);
        if (!item) break;
        list.push(item[1]);
      }
      return list;
    }
  }
  return null;
}

/**
 * Verify that `jobs.gate` in `.github/workflows/ci.yml` is fail-closed:
 *   1. Declares job-level `if: always()` (so upstream failures do not cause
 *      GitHub to mark the required check `skipped` and treat it as passing).
 *   2. References `needs.<job>.result` for every job in `jobs.gate.needs` and
 *      evaluates each result in a non-echo statement (not echo-only).
 *   3. Checks for non-success outcomes and exits non-zero.
 */
export function checkCiGateFailClosed(ciYmlContent) {
  const violations = [];
  const jobBlocks = parseCiJobBlocks(ciYmlContent);
  const gateLines = jobBlocks.get('gate');

  if (!gateLines || gateLines.length === 0) {
    violations.push('jobs.gate is missing from .github/workflows/ci.yml');
    return violations;
  }

  const gateNeeds = parseGateNeeds(gateLines) ?? [];
  if (gateNeeds.length === 0) {
    violations.push('jobs.gate must declare a non-empty `needs` list');
  }

  // Split job-level properties (before `steps:`) from step definitions.
  const stepsIdx = gateLines.findIndex((line) => /^\s+steps:\s*$/.test(line));
  const jobHeaderLines = stepsIdx === -1 ? gateLines : gateLines.slice(0, stepsIdx);
  const stepLines = stepsIdx === -1 ? [] : gateLines.slice(stepsIdx + 1);

  const hasJobIfAlways = jobHeaderLines.some((line) =>
    /^\s+if:\s*(?:\$\{\{\s*)?always\(\)(?:\s*\}\})?\s*(?:#.*)?$/.test(line),
  );
  if (!hasJobIfAlways) {
    violations.push('jobs.gate must declare job-level `if: always()` so upstream failures cannot skip the required gate');
  }

  // Extract env bindings (`ENV_VAR: ${{ needs.<job>.result }}`) and `run:` script lines.
  const envBindings = new Map();
  const runScriptLines = [];
  let inRunBlock = false;
  let runBlockIndent = 0;

  for (const rawLine of stepLines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('#') || trimmed === '') {
      continue;
    }

    const indent = rawLine.length - rawLine.trimStart().length;

    if (inRunBlock) {
      if (indent > runBlockIndent) {
        runScriptLines.push(rawLine);
        continue;
      }
      inRunBlock = false;
    }

    const envMatch = /^\s+([A-Z0-9_]+):\s*\$\{\{\s*needs\.([a-zA-Z0-9_-]+)\.result\s*\}\}\s*(?:#.*)?$/.exec(rawLine);
    if (envMatch) {
      envBindings.set(envMatch[2], envMatch[1]);
      continue;
    }

    const runMatch = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(rawLine);
    if (runMatch) {
      const rhs = runMatch[2].trim();
      if (rhs === '|' || rhs === '|-' || rhs === '>' || rhs === '>-') {
        inRunBlock = true;
        runBlockIndent = indent;
      } else if (rhs) {
        runScriptLines.push(rhs);
      }
    }
  }

  const stepText = stepLines.join('\n');
  const runText = runScriptLines.join('\n');
  const nonEchoRunText = runScriptLines
    .filter((line) => !/^\s*(?:echo|printf)\b/.test(line))
    .join('\n');

  for (const jobName of gateNeeds) {
    const resultExprRe = new RegExp(`\\bneeds\\.${escapeRegExp(jobName)}\\.result\\b`);
    if (!resultExprRe.test(stepText)) {
      violations.push(
        `jobs.gate does not reference \`needs.${jobName}.result\` for required upstream job \`${jobName}\``,
      );
      continue;
    }

    const boundEnvVar = envBindings.get(jobName);
    if (boundEnvVar) {
      const envRefRe = new RegExp(`\\$(?:\\{)?${escapeRegExp(boundEnvVar)}\\b`);
      if (!envRefRe.test(nonEchoRunText)) {
        violations.push(
          `jobs.gate binds \`${boundEnvVar}\` for \`${jobName}\` but does not check it in a non-echo statement`,
        );
      }
    } else if (!resultExprRe.test(nonEchoRunText)) {
      violations.push(
        `jobs.gate references \`needs.${jobName}.result\` only in output statements without enforcing its result`,
      );
    }
  }

  const hasNonSuccessCheck =
    /!={1,2}\s*['"]?success['"]?/.test(nonEchoRunText) ||
    /={1,2}\s*['"]?success['"]?/.test(nonEchoRunText);
  if (!hasNonSuccessCheck) {
    violations.push('jobs.gate must explicitly verify upstream job results against `success`');
  }

  const hasNonZeroExit =
    /\bexit\s+[1-9]\d*\b/.test(runText) || /\bprocess\.exit\(\s*[1-9]\d*\s*\)/.test(runText);
  if (!hasNonZeroExit) {
    violations.push('jobs.gate must exit non-zero (e.g., `exit 1`) when any upstream job does not succeed');
  }

  return violations;
}

/**
 * Parse `.github/workflows/ci.yml` to extract blocking jobs (`jobs.gate.needs`)
 * and all blocking local-safe gate commands invoked inside them.
 */
export function parseBlockingCiGates(ciYmlContent) {
  const jobBlocks = parseCiJobBlocks(ciYmlContent);

  // Determine blocking job names from `jobs.gate.needs` if present; otherwise all non-gate jobs.
  const gateLines = jobBlocks.get('gate') ?? [];
  let blockingJobNames = parseGateNeeds(gateLines);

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
 * Expand `scripts.gates` (following one level of `npm run <alias>` indirection
 * such as `test:all -> npm run test:discover`) to check whether a blocking CI
 * gate is covered by `package.json`.
 */
function isGateCoveredByPackageGates(gate, scripts) {
  const gatesCmd = scripts?.gates ?? '';
  if (!gatesCmd) return false;

  if (gatesCmd.includes(gate)) return true;

  // Check alias delegation (e.g., `npm run test:all` -> `npm run test:discover`).
  for (const match of gatesCmd.matchAll(NPM_RUN_RE)) {
    const aliasName = match[1];
    const aliasBody = scripts?.[aliasName] ?? '';
    if (aliasBody.includes(gate)) {
      return true;
    }
  }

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
  const missing = [];
  for (const gate of blockingGates) {
    if (PACKAGE_GATES_EXEMPT.has(gate)) continue;
    if (!isGateCoveredByPackageGates(gate, packageJsonScripts)) {
      missing.push(gate);
    }
  }
  return missing;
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
}) {
  const blockingGates = parseBlockingCiGates(ciYmlContent);
  const gateFailClosedViolations = checkCiGateFailClosed(ciYmlContent);
  const missingInPackageGates = checkPackageJsonGatesParity(blockingGates, packageJsonScripts);
  const missingInAgentsMd = checkAgentsMdParity(blockingGates, agentsMdContent);
  const bannedPatternViolations = checkBannedObsoletePatterns(instructionFiles);

  const ok =
    blockingGates.length > 0 &&
    gateFailClosedViolations.length === 0 &&
    missingInPackageGates.length === 0 &&
    missingInAgentsMd.length === 0 &&
    bannedPatternViolations.length === 0;

  return {
    ok,
    blockingGates,
    gateFailClosedViolations,
    missingInPackageGates,
    missingInAgentsMd,
    bannedPatternViolations,
  };
}

function main() {
  const ciYmlContent = readFileSync(resolve(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
  const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
  const agentsMdContent = readFileSync(resolve(REPO_ROOT, 'AGENTS.md'), 'utf8');
  const instructionFiles = discoverLiveInstructionSurfaces(REPO_ROOT);

  const result = verifyCiGateParity({
    ciYmlContent,
    packageJsonScripts: pkg.scripts ?? {},
    agentsMdContent,
    instructionFiles,
  });

  console.log(
    `[qa:ci-parity] Parsed ${result.blockingGates.length} blocking CI gate(s) from .github/workflows/ci.yml; scanned ${instructionFiles.length} live instruction/template surface(s).`,
  );

  if (result.ok) {
    console.log('[qa:ci-parity] PASS - package.json `gates`, AGENTS.md, and live instruction surfaces match CI.');
    process.exit(0);
  }

  if (result.blockingGates.length === 0) {
    console.error('[qa:ci-parity] FAIL - parsed 0 blocking CI gates from .github/workflows/ci.yml.');
  }

  if (result.gateFailClosedViolations.length > 0) {
    console.error('[qa:ci-parity] FAIL - jobs.gate in .github/workflows/ci.yml is not fail-closed:');
    for (const violation of result.gateFailClosedViolations) {
      console.error(`  - ${violation}`);
    }
  }

  if (result.missingInPackageGates.length > 0) {
    console.error('[qa:ci-parity] FAIL - blocking CI gate(s) missing from package.json `scripts.gates`:');
    for (const gate of result.missingInPackageGates) {
      console.error(`  - ${gate}`);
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
