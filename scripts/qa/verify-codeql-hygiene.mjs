#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-codeql-hygiene.mjs
 * PURPOSE:
 *   Fail-closed CI guardrail verifying `.github/codeql/codeql-config.yml`
 *   integrity (valid YAML, wired in `.github/workflows/codeql.yml`, no
 *   exclusion of production roots `src/`, `server.ts`, or `functions/src/`)
 *   and rejecting tracked generated HTML reports under `artifacts/` or
 *   `docs/performance/`.
 *
 * RESPONSIBILITIES:
 *   - Parse and validate `.github/codeql/codeql-config.yml` without external deps
 *   - Confirm `.github/workflows/codeql.yml` wires `config-file` to the config
 *   - Fail if any `paths-ignore` rule excludes production roots (`src/`,
 *     `server.ts`, `functions/src/`)
 *   - Scan git-tracked files under `artifacts/` and `docs/performance/` and
 *     reject tracked `.html`/`.htm` files outside the documented allowlist
 *
 * ARCHITECTURE ROLE:
 *   Wired into `package.json` (`qa:codeql-hygiene` and `gates`),
 *   `.github/workflows/ci.yml` (`jobs.security-compliance`), and `AGENTS.md`.
 *
 * KEY ELEMENTS:
 *   - parseCodeqlConfigYaml(): strict zero-dependency YAML parser for CodeQL config
 *   - globMatchesPath(): glob matcher for CodeQL `paths-ignore` patterns
 *   - validateCodeqlConfig(): validates syntax, workflow wiring, and production scope
 *   - findDisallowedTrackedHtml(): detects tracked HTML reports under artifact dirs
 *   - verifyCodeqlHygiene(): orchestrates all checks for CLI and unit tests
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url, node:child_process (built-in Node modules only)
 *   - git binary (`git ls-files`)
 *
 * DATA FLOW:
 *   Input:  `.github/codeql/codeql-config.yml`, `.github/workflows/codeql.yml`,
 *           and tracked files under `artifacts/` and `docs/performance/`
 *   Output: PASS/FAIL report on stdout/stderr; exit 0 on pass, exit 1 on failure
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to enforce CodeQL exclusion safety and prevent
 *     generated Lighthouse HTML reports from being re-committed.
 *
 * AI AGENT NOTES:
 *   - Never widen TRACKED_HTML_ALLOWLIST to silence a generated report.
 *     Untrack the report (`git rm --cached <path>`) instead.
 *   - Never relax PROTECTED_PRODUCTION_PROBES.
 * ============================================================
 */

import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');

export const CODEQL_CONFIG_REL_PATH = '.github/codeql/codeql-config.yml';
export const CODEQL_WORKFLOW_REL_PATH = '.github/workflows/codeql.yml';

/**
 * Narrow, documented allowlist of non-generated HTML fixtures intentionally
 * tracked under `docs/performance/`. Never add generated reports here.
 */
export const TRACKED_HTML_ALLOWLIST = new Map([
  [
    'docs/performance/artifacts/a11y-map/control-fixtures.html',
    'Hand-authored WCAG 2.5.3 positive/negative control fixture (40 lines, no scripts) referenced by A11Y-010 audit docs.',
  ],
]);

/**
 * Production code roots that MUST remain within CodeQL scan scope.
 */
export const PROTECTED_PRODUCTION_PROBES = [
  { root: 'src/', samplePaths: ['src/App.tsx', 'src/main.tsx', 'src/server/index.ts'] },
  { root: 'server.ts', samplePaths: ['server.ts'] },
  { root: 'functions/src/', samplePaths: ['functions/src/index.ts'] },
];

const DISALLOWED_HTML_RE = /^(?:artifacts|docs\/performance)\/.+\.html?$/i;
const WORKFLOW_CONFIG_FILE_RE = /^\s*config-file:\s*['"]?(?:\.\/)?\.github\/codeql\/codeql-config\.yml['"]?\s*(?:#.*)?$/m;

/**
 * Strip an inline `# comment` outside single/double quotes.
 */
function stripInlineComment(raw) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && raw[i - 1] !== '\\') {
      inDouble = !inDouble;
    } else if (ch === '#' && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(raw[i - 1])) {
        return raw.slice(0, i).trimEnd();
      }
    }
  }
  return raw.trimEnd();
}

/**
 * Unquote a YAML scalar string and detect unclosed quotes.
 */
function parseYamlScalar(raw) {
  const trimmed = stripInlineComment(raw).trim();
  if (trimmed.length === 0) {
    return { ok: true, value: '' };
  }
  if (trimmed.startsWith('"')) {
    if (trimmed.length < 2 || !trimmed.endsWith('"') || trimmed.endsWith('\\"')) {
      return { ok: false, error: `Unclosed double-quoted string: ${trimmed}` };
    }
    return { ok: true, value: trimmed.slice(1, -1) };
  }
  if (trimmed.startsWith("'")) {
    if (trimmed.length < 2 || !trimmed.endsWith("'")) {
      return { ok: false, error: `Unclosed single-quoted string: ${trimmed}` };
    }
    return { ok: true, value: trimmed.slice(1, -1).replace(/''/g, "'") };
  }
  if (trimmed.includes('"') || trimmed.includes("'")) {
    return { ok: false, error: `Unexpected quote inside unquoted scalar: ${trimmed}` };
  }
  return { ok: true, value: trimmed };
}

/**
 * Parse a YAML inline flow sequence like `["a/**", "b/**"]`.
 */
function parseInlineSequence(raw) {
  const inner = raw.slice(1, -1).trim();
  if (inner === '') return { ok: true, items: [] };
  const parts = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && inner[i - 1] !== '\\') inDouble = !inDouble;
    if (ch === ',' && !inSingle && !inDouble) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (inSingle || inDouble) {
    return { ok: false, error: `Unclosed quote in inline list: ${raw}` };
  }
  parts.push(current.trim());

  const items = [];
  for (const part of parts) {
    const scalar = parseYamlScalar(part);
    if (!scalar.ok) return { ok: false, error: scalar.error };
    items.push(scalar.value);
  }
  return { ok: true, items };
}

/**
 * Strict, zero-dependency YAML parser for `.github/codeql/codeql-config.yml`.
 */
export function parseCodeqlConfigYaml(content) {
  const errors = [];
  const config = {
    name: null,
    pathsIgnore: null,
    keys: new Set(),
  };

  if (typeof content !== 'string' || content.trim().length === 0) {
    return { ok: false, errors: ['CodeQL config file is empty.'], config };
  }

  const lines = content.split(/\r?\n/);
  let activeKey = null;

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (trimmed === '' || trimmed.startsWith('#')) {
      continue;
    }

    const leadingWs = rawLine.slice(0, rawLine.length - rawLine.trimStart().length);
    if (leadingWs.includes('\t')) {
      errors.push(`Line ${lineNo}: YAML indentation must not use tab characters.`);
      continue;
    }

    if (leadingWs.length === 0) {
      if (trimmed.startsWith('-')) {
        errors.push(`Line ${lineNo}: unexpected top-level sequence item outside a mapping key.`);
        continue;
      }
      const keyMatch = /^([a-zA-Z0-9_-]+):\s*(.*)$/.exec(trimmed);
      if (!keyMatch) {
        errors.push(`Line ${lineNo}: invalid YAML mapping syntax: ${trimmed}`);
        continue;
      }

      const [, key, rawVal] = keyMatch;
      config.keys.add(key);
      const val = stripInlineComment(rawVal).trim();

      if (val === '') {
        activeKey = key;
        if (key === 'paths-ignore' && config.pathsIgnore === null) {
          config.pathsIgnore = [];
        }
        continue;
      }

      activeKey = null;
      if (val.startsWith('[')) {
        if (!val.endsWith(']')) {
          errors.push(`Line ${lineNo}: unclosed inline YAML list for \`${key}\`.`);
          continue;
        }
        const parsedSeq = parseInlineSequence(val);
        if (!parsedSeq.ok) {
          errors.push(`Line ${lineNo}: ${parsedSeq.error}`);
          continue;
        }
        if (key === 'paths-ignore') {
          config.pathsIgnore = parsedSeq.items;
        }
        continue;
      }

      const scalar = parseYamlScalar(val);
      if (!scalar.ok) {
        errors.push(`Line ${lineNo}: ${scalar.error}`);
        continue;
      }
      if (key === 'name') {
        config.name = scalar.value;
      } else if (key === 'paths-ignore') {
        errors.push(`Line ${lineNo}: \`paths-ignore\` must be a YAML list, got scalar \`${scalar.value}\`.`);
      }
      continue;
    }

    // Indented line under an active top-level key
    if (!activeKey) {
      errors.push(`Line ${lineNo}: unexpected indented content with no active parent key.`);
      continue;
    }

    if (activeKey === 'paths-ignore') {
      const itemMatch = /^-\s+(.+)$/.exec(trimmed);
      if (!itemMatch) {
        errors.push(`Line ${lineNo}: invalid \`paths-ignore\` list entry: ${trimmed}`);
        continue;
      }
      const scalar = parseYamlScalar(itemMatch[1]);
      if (!scalar.ok) {
        errors.push(`Line ${lineNo}: ${scalar.error}`);
        continue;
      }
      config.pathsIgnore.push(scalar.value);
    }
  }

  return { ok: errors.length === 0, errors, config };
}

/**
 * Convert a CodeQL `paths-ignore` glob pattern to a RegExp and test a repo-relative path.
 */
export function globMatchesPath(pattern, targetPath) {
  const normalizedTarget = targetPath.replace(/^\.?\//, '');
  let normalized = pattern.trim().replace(/^\.?\//, '');
  if (!normalized) return false;

  // CodeQL treats trailing slash or bare directory names (no glob metacharacters and no file
  // extension) as matching everything inside that directory.
  const hasGlobMeta = /[*?[\]{}]/.test(normalized);
  if (normalized.endsWith('/')) {
    normalized = `${normalized}**`;
  } else if (!hasGlobMeta && !normalized.split('/').pop().includes('.')) {
    if (normalizedTarget === normalized || normalizedTarget.startsWith(`${normalized}/`)) {
      return true;
    }
  }

  // Convert glob syntax to RegExp.
  let regexStr = '^';
  let i = 0;
  while (i < normalized.length) {
    if (normalized.startsWith('/**', i) && i + 3 === normalized.length) {
      regexStr += '(?:/.*)?';
      i += 3;
    } else if (normalized.startsWith('**/', i)) {
      regexStr += '(?:.*/)?';
      i += 3;
    } else if (normalized.startsWith('**', i)) {
      regexStr += '.*';
      i += 2;
    } else if (normalized[i] === '*') {
      regexStr += '[^/]*';
      i += 1;
    } else if (normalized[i] === '?') {
      regexStr += '[^/]';
      i += 1;
    } else {
      regexStr += normalized[i].replace(/[.+^${}()|[\]\\]/g, '\\$&');
      i += 1;
    }
  }
  regexStr += '$';

  return new RegExp(regexStr).test(normalizedTarget);
}

/**
 * Validate `.github/codeql/codeql-config.yml` and (optionally) `.github/workflows/codeql.yml`.
 */
export function validateCodeqlConfig(configContent, workflowContent = null) {
  const parsed = parseCodeqlConfigYaml(configContent);
  const errors = [...parsed.errors];
  const pathsIgnore = parsed.config.pathsIgnore ?? [];

  if (parsed.ok) {
    if (!parsed.config.keys.has('paths-ignore') || !Array.isArray(parsed.config.pathsIgnore)) {
      errors.push('CodeQL config must define a `paths-ignore` list.');
    } else if (pathsIgnore.length === 0) {
      errors.push('CodeQL config `paths-ignore` list must not be empty.');
    }
  }

  for (const pattern of pathsIgnore) {
    if (typeof pattern !== 'string' || pattern.trim().length === 0) {
      errors.push('CodeQL config `paths-ignore` contains an empty pattern.');
      continue;
    }

    for (const probe of PROTECTED_PRODUCTION_PROBES) {
      const matchedSample = probe.samplePaths.find((sample) => globMatchesPath(pattern, sample));
      if (matchedSample) {
        errors.push(
          `CodeQL \`paths-ignore\` pattern "${pattern}" excludes protected production root \`${probe.root}\` (matched \`${matchedSample}\`). Remove or narrow this exclusion.`,
        );
      }
    }
  }

  if (workflowContent !== null) {
    if (!WORKFLOW_CONFIG_FILE_RE.test(workflowContent)) {
      errors.push(
        `\`${CODEQL_WORKFLOW_REL_PATH}\` must wire \`config-file: ./${CODEQL_CONFIG_REL_PATH}\` into the CodeQL init step.`,
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    pathsIgnore,
  };
}

/**
 * Identify tracked `.html` / `.htm` files under `artifacts/` or `docs/performance/`
 * outside the narrow documented allowlist.
 */
export function findDisallowedTrackedHtml(trackedFiles) {
  const disallowed = [];
  for (const rawPath of trackedFiles) {
    const relPath = rawPath.replace(/\\/g, '/').replace(/^\.?\//, '');
    if (!DISALLOWED_HTML_RE.test(relPath)) continue;
    if (TRACKED_HTML_ALLOWLIST.has(relPath)) continue;
    disallowed.push(relPath);
  }
  return disallowed.sort();
}

/**
 * List tracked files under `artifacts/` and `docs/performance/` via git.
 */
export function listTrackedArtifactFiles(repoRoot = REPO_ROOT) {
  const output = execFileSync(
    'git',
    ['ls-files', '-z', '--', 'artifacts', 'docs/performance'],
    { cwd: repoRoot, encoding: 'utf8' },
  );
  return output.split('\0').filter(Boolean);
}

/**
 * Run all CodeQL config and artifact hygiene checks against supplied inputs.
 */
export function verifyCodeqlHygiene({ configContent, workflowContent, trackedFiles }) {
  const configResult = validateCodeqlConfig(configContent, workflowContent);
  const disallowedHtml = findDisallowedTrackedHtml(trackedFiles);
  const errors = [...configResult.errors];

  for (const file of disallowedHtml) {
    errors.push(
      `Tracked generated HTML report detected: \`${file}\`. Remove it from git tracking (\`git rm ${file}\`) — generated HTML reports under \`artifacts/\` or \`docs/performance/\` must not be committed.`,
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    pathsIgnore: configResult.pathsIgnore,
    disallowedHtml,
  };
}

function main() {
  const configPath = resolve(REPO_ROOT, CODEQL_CONFIG_REL_PATH);
  const workflowPath = resolve(REPO_ROOT, CODEQL_WORKFLOW_REL_PATH);

  if (!existsSync(configPath)) {
    console.error(`[qa:codeql-hygiene] FAIL - missing required file: ${CODEQL_CONFIG_REL_PATH}`);
    process.exit(1);
  }
  if (!existsSync(workflowPath)) {
    console.error(`[qa:codeql-hygiene] FAIL - missing required file: ${CODEQL_WORKFLOW_REL_PATH}`);
    process.exit(1);
  }

  const configContent = readFileSync(configPath, 'utf8');
  const workflowContent = readFileSync(workflowPath, 'utf8');
  let trackedFiles;
  try {
    trackedFiles = listTrackedArtifactFiles(REPO_ROOT);
  } catch (err) {
    console.error(`[qa:codeql-hygiene] BLOCKED - cannot enumerate tracked files via git: ${err.message}`);
    process.exit(2);
  }

  const result = verifyCodeqlHygiene({ configContent, workflowContent, trackedFiles });

  if (result.ok) {
    console.log(
      `[qa:codeql-hygiene] PASS - validated ${result.pathsIgnore.length} CodeQL paths-ignore rule(s) (production roots protected) and scanned ${trackedFiles.length} tracked artifact file(s) with 0 disallowed HTML reports.`,
    );
    process.exit(0);
  }

  console.error(`[qa:codeql-hygiene] FAIL - ${result.errors.length} hygiene violation(s) found:`);
  for (const err of result.errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectRun) {
  main();
}
