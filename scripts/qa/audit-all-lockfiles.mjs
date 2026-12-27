/**
 * ============================================================
 * FILE: scripts/qa/audit-all-lockfiles.mjs
 * PURPOSE:
 *   Dynamically discover every git-tracked `package-lock.json` outside
 *   `node_modules` and run `npm audit --audit-level=high` in each package
 *   directory so nested standalone packages (such as `functions/`) are
 *   never silently skipped by root-only security scans.
 *
 * RESPONSIBILITIES:
 *   - Enumerate tracked `package-lock.json` files via `git ls-files -z`
 *   - Exclude any path containing a `node_modules` segment
 *   - Execute `npm audit --audit-level=high` for every discovered package
 *     directory without short-circuiting on earlier failures
 *   - Print a consolidated per-package PASS/FAIL summary and exit non-zero
 *     if any package fails or if zero lockfiles are discovered
 *
 * ARCHITECTURE ROLE:
 *   Invoked by `.github/workflows/security-scan.yml` (`jobs.weekly-audit`)
 *   and `npm run qa:audit-lockfiles`.
 *
 * KEY ELEMENTS:
 *   - extractLockfileDirectories(): pure parser for `git ls-files -z` output
 *   - discoverLockfileDirectories(): runs `git ls-files -z` against repo root
 *   - runNpmAuditInDirectory(): executes `npm audit` via `spawnSync`
 *   - auditLockfiles(): runs every package audit and aggregates results
 *
 * DEPENDENCIES:
 *   - node:child_process, node:path, node:url (built-in Node modules only)
 *
 * DATA FLOW:
 *   Input:  git index (`git ls-files -z`) + npm registry audit endpoint
 *   Output: Per-package audit output and consolidated summary; exit 0 iff all pass
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to close the `functions/package-lock.json` weekly
 *     audit blind spot and automatically cover future nested npm packages.
 * ============================================================
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');

/**
 * Extract sorted, deduplicated package directories from `git ls-files -z` output.
 * Root `package-lock.json` is represented as `'.'`; nested lockfiles use their
 * repo-relative POSIX directory (e.g. `'functions'`).
 */
export function extractLockfileDirectories(gitLsFilesNullSeparated) {
  const dirs = new Set();

  for (const rawPath of gitLsFilesNullSeparated.split('\0')) {
    if (!rawPath) continue;
    const normalized = rawPath.replace(/\\/g, '/');
    const segments = normalized.split('/');
    if (segments.includes('node_modules')) continue;
    if (segments[segments.length - 1] !== 'package-lock.json') continue;

    const dir = posix.dirname(normalized);
    dirs.add(dir === '' ? '.' : dir);
  }

  return [...dirs].sort((a, b) => {
    if (a === '.') return -1;
    if (b === '.') return 1;
    return a.localeCompare(b);
  });
}

/**
 * Discover every git-tracked `package-lock.json` directory outside `node_modules`.
 */
export function discoverLockfileDirectories(repoRoot = REPO_ROOT) {
  const listed = execFileSync('git', ['ls-files', '-z'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  return extractLockfileDirectories(listed);
}

/**
 * Format a package directory for human-readable logging.
 */
export function formatPackageLabel(dir) {
  return dir === '.' ? '/ (package-lock.json)' : `/${dir} (${dir}/package-lock.json)`;
}

/**
 * Run `npm audit --audit-level=<level>` inside a single package directory.
 */
export function runNpmAuditInDirectory(cwd, auditLevel = 'high') {
  const result = spawnSync('npm', ['audit', `--audit-level=${auditLevel}`], {
    cwd,
    stdio: 'inherit',
  });

  if (result.error) {
    return {
      ok: false,
      exitCode: 1,
      error: result.error.message,
    };
  }

  if (result.signal) {
    return {
      ok: false,
      exitCode: 1,
      error: `Terminated by signal ${result.signal}`,
    };
  }

  const exitCode = result.status ?? 1;
  return {
    ok: exitCode === 0,
    exitCode,
    error: null,
  };
}

/**
 * Audit all discovered lockfile directories without short-circuiting so a failure
 * in one package never hides advisories in another package.
 */
export function auditLockfiles({
  repoRoot = REPO_ROOT,
  lockfileDirs,
  auditLevel = 'high',
  runAudit = runNpmAuditInDirectory,
  log = console.log,
} = {}) {
  const dirs = lockfileDirs ?? discoverLockfileDirectories(repoRoot);

  if (dirs.length === 0) {
    return {
      ok: false,
      results: [],
      error: 'No tracked package-lock.json files discovered.',
    };
  }

  const results = [];

  for (const dir of dirs) {
    const cwd = dir === '.' ? repoRoot : resolve(repoRoot, dir);
    const label = formatPackageLabel(dir);
    log(`\n[qa:audit-lockfiles] === Auditing ${label} ===`);
    const outcome = runAudit(cwd, auditLevel, dir);
    results.push({
      dir,
      label,
      cwd,
      ok: Boolean(outcome.ok),
      exitCode: outcome.exitCode ?? (outcome.ok ? 0 : 1),
      error: outcome.error ?? null,
    });
  }

  const ok = results.every((r) => r.ok);
  return {
    ok,
    results,
    error: null,
  };
}

function main() {
  const result = auditLockfiles({ repoRoot: REPO_ROOT, auditLevel: 'high' });

  if (result.error) {
    console.error(`[qa:audit-lockfiles] FAIL - ${result.error}`);
    process.exit(1);
  }

  console.log(`\n[qa:audit-lockfiles] Summary (${result.results.length} package(s)):`);
  for (const entry of result.results) {
    if (entry.ok) {
      console.log(`  - PASS: ${entry.label}`);
    } else {
      const detail = entry.error ? ` (${entry.error})` : ` (exit ${entry.exitCode})`;
      console.error(`  - FAIL: ${entry.label}${detail}`);
    }
  }

  process.exit(result.ok ? 0 : 1);
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectRun) {
  main();
}
