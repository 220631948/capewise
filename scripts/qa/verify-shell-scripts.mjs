#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-shell-scripts.mjs
 * PURPOSE:
 *   Unified fail-closed shell script verifier enforcing `bash -n`
 *   (syntax check) and `shellcheck -S warning` across tracked or
 *   staged shell scripts (`*.sh` and `.githooks/*`).
 *
 * RESPONSIBILITIES:
 *   - Discover tracked shell scripts via `git ls-files '*.sh' '.githooks/*'`
 *     in full mode, or staged shell scripts via
 *     `git diff --cached --name-only --diff-filter=ACMR` in `--staged` mode
 *   - Fail closed (exit 2) when `bash`, `shellcheck`, or `git` cannot run
 *   - Exit 3 when `--staged` matches zero shell scripts so non-shell commits
 *     skip cleanly without unnecessary hook latency
 *   - Run `bash -n` and `shellcheck -S warning` on every discovered script
 *     and exit 1 with exact diagnostics on any finding
 *
 * ARCHITECTURE ROLE:
 *   Shared shell-linting gate invoked by `npm run qa:shell`, `npm run gates`,
 *   `.github/workflows/ci.yml` (`jobs.security-compliance`),
 *   `.githooks/pre-commit` (`--staged`), and `.githooks/pre-push`.
 *
 * KEY ELEMENTS:
 *   - isShellScriptPath(relPath): matches `*.sh` and `.githooks/*`
 *   - discoverShellScripts({ staged, repoRoot, spawn }): git file discovery
 *   - checkRequiredTools({ repoRoot, spawn }): fail-closed binary probe
 *   - verifyShellScripts(options): core verifier exported for unit tests
 *
 * DEPENDENCIES:
 *   - node:child_process, node:fs, node:path, node:url (built-in Node modules only)
 *   - External binaries: `git`, `bash`, `shellcheck`
 *
 * DATA FLOW:
 *   Input:  tracked or staged shell script paths from git
 *   Output: exit code (0 = pass, 1 = lint/syntax findings, 2 = tool/git error,
 *           3 = no staged shell scripts) + diagnostics on stdout/stderr
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created as the unified `qa:shell` gate across CI, git hooks,
 *     and `package.json` `scripts.gates`.
 *
 * AI AGENT NOTES:
 *   - Never treat a missing `shellcheck` or `bash` binary as a pass; always
 *     return exit code 2 (fail-closed).
 * ============================================================
 */

import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');

export const EXIT_PASS = 0;
export const EXIT_FINDINGS = 1;
export const EXIT_TOOL_ERROR = 2;
export const EXIT_NO_STAGED_FILES = 3;

/**
 * Match repo-relative shell script paths (`*.sh` or `.githooks/*`).
 */
export function isShellScriptPath(relPath) {
  if (typeof relPath !== 'string' || relPath.length === 0) {
    return false;
  }
  const normalized = relPath.replaceAll('\\', '/');
  return normalized.endsWith('.sh') || normalized.startsWith('.githooks/');
}

function defaultIsFile(repoRoot, relPath) {
  try {
    return statSync(resolve(repoRoot, relPath)).isFile();
  } catch {
    return false;
  }
}

function defaultSpawn(command, args, options = {}) {
  return spawnSync(command, args, {
    encoding: 'utf8',
    ...options,
  });
}

/**
 * Discover tracked or staged shell scripts using git.
 */
export function discoverShellScripts({
  staged = false,
  repoRoot = REPO_ROOT,
  spawn = defaultSpawn,
  isFile = defaultIsFile,
} = {}) {
  const args = staged
    ? ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']
    : ['ls-files', '-z', '--', '*.sh', '.githooks/*'];

  const res = spawn('git', args, { cwd: repoRoot });
  if (res.error || res.status !== 0) {
    const detail = res.error?.message ?? res.stderr?.trim() ?? `exit ${res.status}`;
    return {
      ok: false,
      error: `Unable to list ${staged ? 'staged' : 'tracked'} shell scripts via git: ${detail}`,
      files: [],
    };
  }

  const seen = new Set();
  const files = [];
  for (const raw of (res.stdout ?? '').split('\0')) {
    const relPath = raw.trim();
    if (!relPath || seen.has(relPath)) continue;
    if (!isShellScriptPath(relPath)) continue;
    if (!isFile(repoRoot, relPath)) continue;
    seen.add(relPath);
    files.push(relPath);
  }

  files.sort();
  return { ok: true, files };
}

/**
 * Verify that both `bash` and `shellcheck` binaries are available on PATH.
 */
export function checkRequiredTools({
  repoRoot = REPO_ROOT,
  spawn = defaultSpawn,
} = {}) {
  const missing = [];
  for (const tool of ['bash', 'shellcheck']) {
    const res = spawn(tool, ['--version'], { cwd: repoRoot });
    if (res.error || res.status !== 0) {
      missing.push(tool);
    }
  }
  return {
    ok: missing.length === 0,
    missing,
  };
}

/**
 * Run `bash -n` and `shellcheck -S warning` over discovered (or supplied) shell scripts.
 */
export function verifyShellScripts({
  staged = false,
  repoRoot = REPO_ROOT,
  files = null,
  spawn = defaultSpawn,
  isFile = defaultIsFile,
} = {}) {
  let targetFiles = files;

  if (!Array.isArray(targetFiles)) {
    const discovered = discoverShellScripts({ staged, repoRoot, spawn, isFile });
    if (!discovered.ok) {
      return {
        exitCode: EXIT_TOOL_ERROR,
        files: [],
        failures: [],
        error: discovered.error,
      };
    }
    targetFiles = discovered.files;
  }

  if (staged && targetFiles.length === 0) {
    return {
      exitCode: EXIT_NO_STAGED_FILES,
      files: [],
      failures: [],
      error: null,
    };
  }

  const tools = checkRequiredTools({ repoRoot, spawn });
  if (!tools.ok) {
    return {
      exitCode: EXIT_TOOL_ERROR,
      files: targetFiles,
      failures: [],
      error: `Required tool(s) unavailable on PATH: ${tools.missing.join(', ')}`,
    };
  }

  const failures = [];

  for (const file of targetFiles) {
    const syntaxRes = spawn('bash', ['-n', file], { cwd: repoRoot });
    if (syntaxRes.error) {
      return {
        exitCode: EXIT_TOOL_ERROR,
        files: targetFiles,
        failures,
        error: `Failed to execute bash on ${file}: ${syntaxRes.error.message}`,
      };
    }
    if (syntaxRes.status !== 0) {
      const output = [syntaxRes.stderr, syntaxRes.stdout].filter(Boolean).join('\n').trim();
      failures.push({
        file,
        tool: 'bash -n',
        exitCode: syntaxRes.status ?? 1,
        output,
      });
    }

    const scRes = spawn('shellcheck', ['-S', 'warning', file], { cwd: repoRoot });
    if (scRes.error) {
      return {
        exitCode: EXIT_TOOL_ERROR,
        files: targetFiles,
        failures,
        error: `Failed to execute shellcheck on ${file}: ${scRes.error.message}`,
      };
    }
    if (scRes.status !== 0) {
      const output = [scRes.stdout, scRes.stderr].filter(Boolean).join('\n').trim();
      failures.push({
        file,
        tool: 'shellcheck -S warning',
        exitCode: scRes.status ?? 1,
        output,
      });
    }
  }

  return {
    exitCode: failures.length === 0 ? EXIT_PASS : EXIT_FINDINGS,
    files: targetFiles,
    failures,
    error: null,
  };
}

function main() {
  const args = process.argv.slice(2);
  const staged = args.includes('--staged');
  const unknownArgs = args.filter((arg) => arg !== '--staged');
  if (unknownArgs.length > 0) {
    console.error(`[qa:shell] BLOCKED - unknown argument(s): ${unknownArgs.join(', ')}`);
    console.error('Usage: node scripts/qa/verify-shell-scripts.mjs [--staged]');
    process.exit(EXIT_TOOL_ERROR);
  }

  const result = verifyShellScripts({ staged, repoRoot: REPO_ROOT });

  if (result.exitCode === EXIT_NO_STAGED_FILES) {
    console.log('[qa:shell] No staged shell scripts (*.sh or .githooks/*) - skipping.');
    process.exit(EXIT_NO_STAGED_FILES);
  }

  if (result.exitCode === EXIT_TOOL_ERROR) {
    console.error(`[qa:shell] BLOCKED - ${result.error}`);
    process.exit(EXIT_TOOL_ERROR);
  }

  if (result.exitCode === EXIT_PASS) {
    console.log(
      `[qa:shell] PASS - ${result.files.length} ${staged ? 'staged' : 'tracked'} shell script(s) passed bash -n and shellcheck -S warning.`,
    );
    process.exit(EXIT_PASS);
  }

  const failingFiles = new Set(result.failures.map((f) => f.file));
  console.error(
    `[qa:shell] FAIL - ${result.failures.length} check failure(s) across ${failingFiles.size} of ${result.files.length} shell script(s):`,
  );
  for (const failure of result.failures) {
    console.error(`\n--- ${failure.file} (${failure.tool}, exit ${failure.exitCode}) ---`);
    if (failure.output) {
      console.error(failure.output);
    }
  }
  process.exit(EXIT_FINDINGS);
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectRun) {
  main();
}
