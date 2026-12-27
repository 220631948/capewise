/**
 * ============================================================
 * FILE: scripts/qa/verify-dependabot-coverage.mjs
 * PURPOSE:
 *   Fail-closed CI guardrail ensuring every git-tracked `package-lock.json`
 *   directory (outside `node_modules` and any explicit non-deployable fixture
 *   ignore list) has a matching `package-ecosystem: "npm"` entry in
 *   `.github/dependabot.yml`.
 *
 * RESPONSIBILITIES:
 *   - Discover tracked `package-lock.json` directories via `git ls-files -z`
 *   - Parse `.github/dependabot.yml` `updates:` entries for `npm` directories
 *     (supporting both `directory:` and inline/multiline `directories:`)
 *   - Fail closed if any tracked lockfile directory is omitted from Dependabot
 *     or if zero lockfiles are discovered
 *
 * ARCHITECTURE ROLE:
 *   Wired into `package.json` (`qa:dependabot-coverage` and `gates`),
 *   `.github/workflows/ci.yml` (`jobs.security-compliance`), and `AGENTS.md`.
 *
 * KEY ELEMENTS:
 *   - IGNORED_LOCKFILE_DIRS: explicit ignore set for non-deployable fixture lockfiles
 *   - normalizeDependabotDir(): normalizes paths to Dependabot's `/...` format
 *   - parseDependabotNpmDirectories(): parses `npm` directories from `.github/dependabot.yml`
 *   - discoverTrackedLockfileDirs(): enumerates tracked lockfiles via git
 *   - verifyDependabotCoverage(): orchestrates coverage verification
 *
 * DEPENDENCIES:
 *   - node:child_process, node:fs, node:path, node:url (built-in Node modules only)
 *
 * DATA FLOW:
 *   Input:  git index (`git ls-files -z`) and `.github/dependabot.yml`
 *   Output: PASS/FAIL report on stdout/stderr; exit 0 on full coverage, exit 1 on gap
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to prevent new nested npm packages (and `functions/`)
 *     from drifting without Dependabot security/update coverage.
 * ============================================================
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');

/**
 * Explicit ignore list for non-deployable test fixture lockfile directories
 * (normalized Dependabot format, e.g. `'/tests/fixtures/sample-pkg'`).
 * Keep empty unless a non-deployable fixture lockfile is intentionally tracked.
 */
export const IGNORED_LOCKFILE_DIRS = new Set([]);

/**
 * Normalize a directory path to Dependabot's canonical format:
 * leading `/`, no trailing `/` (except root `'/'`).
 */
export function normalizeDependabotDir(rawDir) {
  let dir = String(rawDir ?? '').trim().replace(/\\/g, '/');
  if (dir === '' || dir === '.' || dir === './' || dir === '/') {
    return '/';
  }
  while (dir.startsWith('./')) {
    dir = dir.slice(2);
  }
  if (!dir.startsWith('/')) {
    dir = `/${dir}`;
  }
  dir = dir.replace(/\/+/g, '/');
  if (dir.length > 1 && dir.endsWith('/')) {
    dir = dir.slice(0, -1);
  }
  return dir;
}

/**
 * Strip YAML inline comments outside single/double quotes and unquote scalar strings.
 */
function parseYamlScalar(rawValue) {
  let value = rawValue.trim();
  if (!value) return '';

  const quote = value[0];
  if (quote === '"' || quote === "'") {
    let endIdx = -1;
    for (let i = 1; i < value.length; i += 1) {
      if (quote === '"' && value[i] === '\\') {
        i += 1;
        continue;
      }
      if (value[i] === quote) {
        endIdx = i;
        break;
      }
    }
    if (endIdx !== -1) {
      return value.slice(1, endIdx);
    }
    return value.slice(1);
  }

  const commentIdx = value.indexOf(' #');
  if (commentIdx !== -1) {
    value = value.slice(0, commentIdx).trim();
  }
  return value;
}

/**
 * Parse an inline YAML array such as `["/", "/functions"]`.
 */
function parseInlineYamlArray(rawValue) {
  const trimmed = rawValue.trim();
  const openIdx = trimmed.indexOf('[');
  const closeIdx = trimmed.lastIndexOf(']');
  if (openIdx === -1 || closeIdx === -1 || closeIdx <= openIdx) {
    return [];
  }
  const inner = trimmed.slice(openIdx + 1, closeIdx).trim();
  if (!inner) return [];
  return inner
    .split(',')
    .map((item) => parseYamlScalar(item))
    .filter(Boolean);
}

/**
 * Parse `.github/dependabot.yml` and return a Set of normalized directories
 * covered by `package-ecosystem: "npm"` entries (supporting both `directory:`
 * and inline or multiline `directories:`).
 */
export function parseDependabotNpmDirectories(dependabotYmlContent) {
  const lines = dependabotYmlContent.split(/\r?\n/);

  let inUpdates = false;
  let itemIndent = null;
  const entries = [];
  let currentEntry = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const indent = rawLine.length - rawLine.trimStart().length;

    if (!inUpdates) {
      if (indent === 0 && /^updates:\s*(?:#.*)?$/.test(trimmed)) {
        inUpdates = true;
      }
      continue;
    }

    // Another top-level key terminates `updates:`.
    if (indent === 0 && !trimmed.startsWith('-')) {
      break;
    }

    const listStartMatch = /^(\s*)-\s+(.*)$/.exec(rawLine);
    if (listStartMatch && (itemIndent === null || indent === itemIndent)) {
      itemIndent = indent;
      currentEntry = { lines: [listStartMatch[2]], baseIndent: indent + 2 };
      entries.push(currentEntry);
      continue;
    }

    if (currentEntry) {
      currentEntry.lines.push(rawLine);
    }
  }

  const npmDirs = new Set();

  for (const entry of entries) {
    let ecosystem = null;
    const dirs = [];
    let inDirectoriesList = false;
    let directoriesIndent = -1;

    for (const line of entry.lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      const indent = line.length - line.trimStart().length;

      if (inDirectoriesList) {
        const listItemMatch = /^-\s+(.*)$/.exec(trimmed);
        if (listItemMatch && indent >= directoriesIndent) {
          const parsed = parseYamlScalar(listItemMatch[1]);
          if (parsed) dirs.push(parsed);
          continue;
        }
        inDirectoriesList = false;
      }

      const ecoMatch = /^package-ecosystem:\s*(.*)$/.exec(trimmed);
      if (ecoMatch) {
        ecosystem = parseYamlScalar(ecoMatch[1]).toLowerCase();
        continue;
      }

      const dirMatch = /^directory:\s*(.*)$/.exec(trimmed);
      if (dirMatch) {
        const parsed = parseYamlScalar(dirMatch[1]);
        if (parsed) dirs.push(parsed);
        continue;
      }

      const dirsMatch = /^directories:\s*(.*)$/.exec(trimmed);
      if (dirsMatch) {
        const rhs = dirsMatch[1].trim();
        if (rhs.startsWith('[')) {
          dirs.push(...parseInlineYamlArray(rhs));
        } else if (rhs === '' || rhs.startsWith('#')) {
          inDirectoriesList = true;
          directoriesIndent = indent;
        }
      }
    }

    if (ecosystem === 'npm') {
      for (const d of dirs) {
        npmDirs.add(normalizeDependabotDir(d));
      }
    }
  }

  return npmDirs;
}

/**
 * Discover normalized Dependabot directory paths for all git-tracked
 * `package-lock.json` files outside `node_modules`.
 */
export function discoverTrackedLockfileDirs(repoRoot = REPO_ROOT) {
  const listed = execFileSync('git', ['ls-files', '-z'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });

  const dirs = new Set();
  for (const rawPath of listed.split('\0')) {
    if (!rawPath) continue;
    const normalized = rawPath.replace(/\\/g, '/');
    const segments = normalized.split('/');
    if (segments.includes('node_modules')) continue;
    if (segments[segments.length - 1] !== 'package-lock.json') continue;

    const dir = posix.dirname(normalized);
    dirs.add(normalizeDependabotDir(dir));
  }

  return [...dirs].sort();
}

/**
 * Verify every non-ignored tracked `package-lock.json` directory is covered by
 * an `npm` entry in `.github/dependabot.yml`.
 */
export function verifyDependabotCoverage({
  lockfileDirs,
  dependabotYmlContent,
  ignoredDirs = IGNORED_LOCKFILE_DIRS,
}) {
  const normalizedIgnored = new Set([...ignoredDirs].map((d) => normalizeDependabotDir(d)));
  const normalizedLockfileDirs = [...new Set(lockfileDirs.map((d) => normalizeDependabotDir(d)))].sort();
  const requiredDirs = normalizedLockfileDirs.filter((d) => !normalizedIgnored.has(d));
  const coveredDirs = parseDependabotNpmDirectories(dependabotYmlContent);
  const missingDirs = requiredDirs.filter((d) => !coveredDirs.has(d));

  const ok = requiredDirs.length > 0 && missingDirs.length === 0;

  return {
    ok,
    requiredDirs,
    ignoredDirs: [...normalizedIgnored].sort(),
    coveredDirs: [...coveredDirs].sort(),
    missingDirs,
  };
}

function main() {
  const dependabotPath = resolve(REPO_ROOT, '.github/dependabot.yml');
  if (!existsSync(dependabotPath)) {
    console.error('[qa:dependabot-coverage] FAIL - .github/dependabot.yml does not exist.');
    process.exit(1);
  }

  const dependabotYmlContent = readFileSync(dependabotPath, 'utf8');
  const lockfileDirs = discoverTrackedLockfileDirs(REPO_ROOT);

  const result = verifyDependabotCoverage({
    lockfileDirs,
    dependabotYmlContent,
    ignoredDirs: IGNORED_LOCKFILE_DIRS,
  });

  console.log(
    `[qa:dependabot-coverage] Checked ${result.requiredDirs.length} tracked package-lock.json directory(ies) against ${result.coveredDirs.length} Dependabot npm entry(ies).`,
  );

  if (result.ok) {
    console.log(
      `[qa:dependabot-coverage] PASS - all tracked lockfile directories are covered by .github/dependabot.yml: ${result.requiredDirs.join(', ')}`,
    );
    process.exit(0);
  }

  if (result.requiredDirs.length === 0) {
    console.error('[qa:dependabot-coverage] FAIL - discovered 0 tracked package-lock.json directories.');
  }

  if (result.missingDirs.length > 0) {
    console.error(
      '[qa:dependabot-coverage] FAIL - tracked package-lock.json directory(ies) missing from .github/dependabot.yml (package-ecosystem: "npm"):',
    );
    for (const dir of result.missingDirs) {
      console.error(`  - ${dir}`);
    }
    console.error(
      'Add an `npm` entry (directory or directories) in .github/dependabot.yml for each listed directory.',
    );
  }

  process.exit(1);
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectRun) {
  main();
}
