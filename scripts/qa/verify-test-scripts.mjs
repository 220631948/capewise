#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-test-scripts.mjs
 * PURPOSE:
 *   Fail closed when any `tsx --test` or `node --test` script in package.json
 *   contains repeated runner tokens (`tsx`, `node`, `--test`), duplicate file
 *   arguments, or test file paths that do not exist as files on disk.
 *   In Node v22, `node --test` exits 0 without warning on missing paths when at
 *   least one valid test file also runs, allowing broken test manifests to pass
 *   CI silently.
 *
 * RESPONSIBILITIES:
 *   - Inspect every script in package.json invoking `tsx --test` or `node --test`
 *   - Skip scripts that do not invoke `tsx --test` or `node --test`
 *   - Preserve valid CLI flags (including value-taking flags) without treating
 *     flag values as test file paths
 *   - Reject repeated runner tokens, duplicate file arguments, and nonexistent
 *     or non-file paths with exit code 1
 *   - Reject legacy `scripts/test_*.ts` and `scripts/test-*.ts` files outside
 *     `scripts/archive/` so CI test discovery cannot be bypassed by naming drift
 *
 * ARCHITECTURE ROLE:
 *   Repository-integrity gate. Invoked by `npm run qa:test-scripts`, `npm run gates`,
 *   and `jobs.security-compliance` in `.github/workflows/ci.yml`.
 *
 * KEY ELEMENTS:
 *   - validateTestScripts(scripts, options): pure validator exported for unit tests
 *   - inspectTestScript(scriptName, command, options): single-script analyzer
 *   - validateScriptTestNaming(files): rejects legacy `scripts/test_*.ts` / `scripts/test-*.ts`
 *   - discoverScriptsFiles(rootDir): enumerates tracked and untracked non-ignored files under `scripts/`
 *
 * DEPENDENCIES:
 *   - node:child_process, node:fs, node:path, node:url (no third-party deps)
 *   - package.json (authoritative script manifest)
 *
 * DATA FLOW:
 *   Input:  package.json `scripts` object + repository root path + `scripts/` file inventory
 *   Output: exit code (0 = clean, 1 = violations, 2 = operational error) +
 *           stderr report listing every offending script or legacy test filename and reason
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created after `test:domain` and `test:unit` accumulated stray
 *     `tsx --test` tokens and 4 nonexistent test paths while CI stayed green.
 *   - 2026-12-27: Added fail-closed naming contract check rejecting tracked or
 *     untracked `scripts/test_*.ts` and `scripts/test-*.ts` files outside
 *     `scripts/archive/`.
 *
 * AI AGENT NOTES:
 *   - Never bypass or suppress missing-file violations; fix package.json instead.
 *   - Keep VALUE_FLAGS updated if new value-taking `node --test` or `tsx` flags
 *     are introduced in package.json scripts.
 * ============================================================
 */

import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const LEGACY_SCRIPT_TEST_RE = /^scripts\/test[_-][^/]+\.ts$/;

const RUNNER_BINARIES = new Set(['tsx', 'node']);
const ENV_ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;

/**
 * CLI flags accepted by `node` / `tsx` / `node --test` that consume the next
 * whitespace-delimited token as their value (when not written as `--flag=val`).
 */
const VALUE_FLAGS = new Set([
  '--test-reporter',
  '--test-reporter-destination',
  '--test-name-pattern',
  '--test-skip-pattern',
  '--test-concurrency',
  '--test-shard',
  '--test-timeout',
  '--test-rerun-failures',
  '--test-global-setup',
  '--import',
  '--require',
  '-r',
  '--loader',
  '--experimental-loader',
  '--conditions',
  '-C',
  '--env-file',
  '--env-file-if-exists',
  '--tsconfig',
]);

/**
 * Split a shell command string into command segments separated by `&&`, `||`, or `;`.
 */
function splitShellSegments(command) {
  return command
    .split(/\s*(?:&&|\|\||;)\s*/)
    .map((segment) => segment.trim())
    .filter(Boolean);
}

/**
 * Tokenize a single shell segment by whitespace, preserving simple quoted strings.
 */
function tokenizeSegment(segment) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = re.exec(segment)) !== null) {
    tokens.push(match[1] ?? match[2] ?? match[3]);
  }
  return tokens;
}

/**
 * Check whether a file path exists as a regular file on disk.
 */
function defaultIsFile(rootDir, filePath) {
  try {
    return statSync(resolve(rootDir, filePath)).isFile();
  } catch {
    return false;
  }
}

/**
 * Normalize a relative file path for duplicate detection.
 */
function normalizeFileKey(filePath) {
  return posix.normalize(filePath.replace(/\\/g, '/'));
}

/**
 * Inspect a single npm script command.
 * Returns `{ checked: boolean, fileCount: number, violations: Array<object> }`.
 */
export function inspectTestScript(scriptName, command, options = {}) {
  const { rootDir = REPO_ROOT, isFile = defaultIsFile } = options;

  if (typeof command !== 'string' || command.trim().length === 0) {
    return { checked: false, fileCount: 0, violations: [] };
  }

  const segments = splitShellSegments(command);
  const violations = [];
  const seenFiles = new Set();
  let checked = false;
  let fileCount = 0;

  for (const segment of segments) {
    const tokens = tokenizeSegment(segment);
    let idx = 0;

    // Skip leading environment variable assignments (e.g. NODE_ENV=test)
    while (idx < tokens.length && ENV_ASSIGNMENT_RE.test(tokens[idx])) {
      idx += 1;
    }

    if (idx >= tokens.length || !RUNNER_BINARIES.has(tokens[idx])) {
      continue;
    }

    // Consume runner binary (`tsx` or `node`)
    idx += 1;

    // Scan pre-`--test` flags to determine whether this segment invokes `--test`
    let foundTestFlag = false;
    while (idx < tokens.length) {
      const token = tokens[idx];
      if (token === '--test') {
        foundTestFlag = true;
        idx += 1;
        break;
      }
      if (VALUE_FLAGS.has(token)) {
        idx += 2;
        continue;
      }
      if (token.startsWith('-')) {
        idx += 1;
        continue;
      }
      // Hit a non-flag argument before `--test` (e.g. `tsx script.ts` or `node script.cjs`)
      break;
    }

    if (!foundTestFlag) {
      continue;
    }

    checked = true;

    // Inspect remaining tokens after `--test`
    for (; idx < tokens.length; idx += 1) {
      const token = tokens[idx];

      if (token === '--test' || RUNNER_BINARIES.has(token)) {
        violations.push({
          script: scriptName,
          kind: 'repeated-runner-token',
          token,
          message: `repeated runner token "${token}"`,
        });
        continue;
      }

      if (VALUE_FLAGS.has(token)) {
        // Consume the flag's value token so it is not treated as a test file path
        idx += 1;
        continue;
      }

      if (token.startsWith('-')) {
        // Boolean flag or `--flag=value`
        continue;
      }

      fileCount += 1;
      const normalized = normalizeFileKey(token);
      if (seenFiles.has(normalized)) {
        violations.push({
          script: scriptName,
          kind: 'duplicate-file',
          token,
          message: `duplicate test file "${token}"`,
        });
      } else {
        seenFiles.add(normalized);
      }

      if (!isFile(rootDir, token)) {
        violations.push({
          script: scriptName,
          kind: 'missing-file',
          token,
          message: `test file does not exist: "${token}"`,
        });
      }
    }
  }

  return { checked, fileCount, violations };
}

/**
 * Validate all `tsx --test` and `node --test` scripts in a package.json scripts map.
 * Returns `{ checkedScripts: string[], totalFiles: number, violations: Array<object> }`.
 */
export function validateTestScripts(scripts, options = {}) {
  const checkedScripts = [];
  const violations = [];
  let totalFiles = 0;

  if (!scripts || typeof scripts !== 'object') {
    return { checkedScripts, totalFiles, violations };
  }

  for (const [scriptName, command] of Object.entries(scripts)) {
    const result = inspectTestScript(scriptName, command, options);
    if (result.checked) {
      checkedScripts.push(scriptName);
      totalFiles += result.fileCount;
      violations.push(...result.violations);
    }
  }

  return { checkedScripts, totalFiles, violations };
}

/**
 * Validate that no tracked or untracked non-ignored `scripts/test_*.ts` or
 * `scripts/test-*.ts` files exist outside `scripts/archive/`.
 * Returns `{ checkedCount: number, violations: Array<object> }`.
 */
export function validateScriptTestNaming(files = []) {
  const violations = [];
  for (const rawFile of files) {
    const normalized = normalizeFileKey(String(rawFile));
    if (normalized.startsWith('scripts/archive/')) {
      continue;
    }
    if (LEGACY_SCRIPT_TEST_RE.test(normalized)) {
      violations.push({
        script: 'scripts-naming-contract',
        kind: 'legacy-script-test-name',
        token: normalized,
        message: `legacy test script path "${normalized}" bypasses CI auto-discovery; rename to "scripts/<name>.test.ts" for CI tests or move manual/browser scripts to "scripts/manual/<name>.ts"`,
      });
    }
  }
  return { checkedCount: files.length, violations };
}

/**
 * Enumerate tracked and untracked (non-gitignored) files under `scripts/`
 * using `git ls-files`.
 */
export function discoverScriptsFiles(rootDir = REPO_ROOT) {
  const raw = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'scripts/'],
    { cwd: rootDir, encoding: 'utf8' },
  );
  return [...new Set(raw.split('\0').filter(Boolean))].sort();
}

function main() {
  const pkgPath = resolve(REPO_ROOT, 'package.json');
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  } catch (err) {
    console.error(`BLOCKED: cannot read or parse package.json: ${err.message}`);
    process.exit(2);
  }

  const { checkedScripts, totalFiles, violations: manifestViolations } = validateTestScripts(
    pkg.scripts ?? {},
    { rootDir: REPO_ROOT },
  );

  let scriptFiles;
  try {
    scriptFiles = discoverScriptsFiles(REPO_ROOT);
  } catch (err) {
    console.error(`BLOCKED: cannot enumerate scripts/ files via git ls-files: ${err.message}`);
    process.exit(2);
  }

  const { violations: namingViolations } = validateScriptTestNaming(scriptFiles);
  const violations = [...manifestViolations, ...namingViolations];

  if (violations.length === 0) {
    console.log(
      `PASS: verified ${checkedScripts.length} test script(s) (${totalFiles} test file reference(s)) in package.json and ${scriptFiles.length} file(s) under scripts/ (0 legacy test_*.ts / test-*.ts paths)`,
    );
    return;
  }

  console.error(
    `FAIL: ${violations.length} test script integrity violation(s) found:`,
  );
  for (const v of violations) {
    console.error(`  [${v.script}] (${v.kind}) ${v.message}`);
  }
  if (manifestViolations.length > 0) {
    console.error('\nClean malformed runner tokens, duplicates, or nonexistent paths in package.json.');
  }
  if (namingViolations.length > 0) {
    console.error(
      '\nRemediation: rename CI-runnable tests to `scripts/<name>.test.ts` (auto-discovered by `npm run test:discover`), or move manual/browser scripts to `scripts/manual/<name>.ts` without a `test-`/`test_` prefix.',
    );
  }
  process.exit(1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main();
}
