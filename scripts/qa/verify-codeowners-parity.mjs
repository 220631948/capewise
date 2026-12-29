/**
 * ============================================================
 * FILE: scripts/qa/verify-codeowners-parity.mjs
 * PURPOSE:
 *   Fail-closed parity guardrail ensuring `.github/CODEOWNERS` stays
 *   strictly aligned with `.github/sensitive-paths.txt` so every
 *   security-sensitive path requires a GitHub code-owner review under
 *   Ruleset 22940676 (`Protect Default Branch`).
 *
 * RESPONSIBILITIES:
 *   - Parse `.github/sensitive-paths.txt` using the same trimming and
 *     comment rules as `.github/scripts/check-sensitive-paths.sh`
 *   - Parse `.github/CODEOWNERS`, validating owner syntax and applying
 *     GitHub CODEOWNERS gitignore-style glob matching (last match wins)
 *   - Verify `.github/CODEOWNERS` is self-protected and listed in
 *     `.github/sensitive-paths.txt`
 *   - Verify every pattern in `.github/sensitive-paths.txt` has
 *     representative synthetic probe paths owned in `.github/CODEOWNERS`
 *   - Verify every git-tracked file matching `.github/sensitive-paths.txt`
 *     is owned in `.github/CODEOWNERS`
 *
 * ARCHITECTURE ROLE:
 *   Wired into `package.json` (`qa:codeowners-parity` and `gates`),
 *   `.github/workflows/ci.yml` (`jobs.security-compliance`), and
 *   `AGENTS.md` (`## Quality gates`).
 *
 * KEY ELEMENTS:
 *   - parseSensitivePaths(): parses `.github/sensitive-paths.txt`
 *   - parseCodeowners(): parses and validates `.github/CODEOWNERS`
 *   - matchCodeownersPattern(): GitHub CODEOWNERS glob matcher
 *   - getCodeownersForPath(): resolves effective owners (last match wins)
 *   - generateSyntheticProbes(): produces probe paths per sensitive pattern
 *   - verifyCodeownersParity(): orchestrates all parity checks
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url, node:child_process (built-in Node modules only)
 *
 * DATA FLOW:
 *   Input:  `.github/sensitive-paths.txt`, `.github/CODEOWNERS`, tracked file list
 *   Output: PASS/FAIL report on stdout/stderr; exit 0 on parity, exit 1 on drift
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to enforce continuous parity between
 *     `.github/sensitive-paths.txt` and `.github/CODEOWNERS`.
 * ============================================================
 */

import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');

const VALID_OWNER_RE = /^(?:@[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\/[a-zA-Z0-9_.-]+)?|[^\s@]+@[^\s@]+\.[^\s@]+)$/;

/**
 * Parse `.github/sensitive-paths.txt` matching `.github/scripts/check-sensitive-paths.sh`:
 * trim leading/trailing whitespace, ignore blank lines and `#` comments.
 */
export function parseSensitivePaths(content) {
  const patterns = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    patterns.push(line);
  }
  return patterns;
}

/**
 * Escape regex metacharacters in a literal string.
 */
function escapeRegexChar(ch) {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Compile a GitHub CODEOWNERS gitignore-style pattern into a case-sensitive
 * RegExp matching repo-relative POSIX paths (without leading `/`).
 */
export function compileCodeownersPattern(rawPattern) {
  let pattern = rawPattern.replace(/\\ /g, ' ');
  const isDirOnly = pattern.endsWith('/');
  if (isDirOnly) {
    pattern = pattern.slice(0, -1);
  }

  const hasLeadingSlash = pattern.startsWith('/');
  if (hasLeadingSlash) {
    pattern = pattern.slice(1);
  }

  // A pattern with a leading slash or an internal slash is anchored to the repo root;
  // otherwise it matches at any directory depth.
  const isAnchored = hasLeadingSlash || pattern.includes('/');

  let regexBody = '';
  let i = 0;
  while (i < pattern.length) {
    if (pattern[i] === '*' && pattern[i + 1] === '*') {
      if (pattern[i + 2] === '/') {
        regexBody += '(?:[^/]+/)*';
        i += 3;
      } else {
        regexBody += '.*';
        i += 2;
      }
    } else if (pattern[i] === '*') {
      regexBody += '[^/]*';
      i += 1;
    } else if (pattern[i] === '?') {
      regexBody += '[^/]';
      i += 1;
    } else {
      regexBody += escapeRegexChar(pattern[i]);
      i += 1;
    }
  }

  const prefix = isAnchored ? '^' : '(?:^|/)';
  const suffix = isDirOnly ? '/.*$' : '(?:/.*)?$';
  return new RegExp(`${prefix}${regexBody}${suffix}`);
}

/**
 * Split a CODEOWNERS rule line into `[pattern, ...owners]`, preserving escaped spaces
 * inside the pattern.
 */
function tokenizeCodeownersLine(line) {
  const tokens = [];
  let current = '';
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '\\' && line[i + 1] === ' ') {
      current += '\\ ';
      i += 1;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) {
    tokens.push(current);
  }
  return tokens;
}

/**
 * Parse `.github/CODEOWNERS` into `{ rules, syntaxErrors }`.
 */
export function parseCodeowners(content) {
  const rules = [];
  const syntaxErrors = [];
  const lines = content.split(/\r?\n/);

  lines.forEach((rawLine, idx) => {
    const lineNum = idx + 1;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) return;

    const tokens = tokenizeCodeownersLine(trimmed);
    const [pattern, ...owners] = tokens;
    if (!pattern) return;

    if (pattern.startsWith('!')) {
      syntaxErrors.push({
        line: lineNum,
        message: `Negation pattern '${pattern}' is not supported in GitHub CODEOWNERS`,
      });
      return;
    }

    if (owners.length === 0) {
      syntaxErrors.push({
        line: lineNum,
        message: `Rule '${pattern}' has no owners assigned`,
      });
      return;
    }

    const invalidOwners = owners.filter((o) => !VALID_OWNER_RE.test(o));
    if (invalidOwners.length > 0) {
      syntaxErrors.push({
        line: lineNum,
        message: `Invalid owner identifier(s) for '${pattern}': ${invalidOwners.join(', ')}`,
      });
      return;
    }

    rules.push({
      line: lineNum,
      pattern,
      owners,
      regex: compileCodeownersPattern(pattern),
    });
  });

  return { rules, syntaxErrors };
}

/**
 * Test whether a compiled CODEOWNERS rule matches a repo-relative path.
 */
export function matchCodeownersPattern(pattern, filePath) {
  const normalized = filePath.replace(/^\/+/, '');
  return compileCodeownersPattern(pattern).test(normalized);
}

/**
 * Return the effective owners for `filePath` according to GitHub CODEOWNERS
 * precedence (the last matching rule wins).
 */
export function getCodeownersForPath(rules, filePath) {
  const normalized = filePath.replace(/^\/+/, '');
  let matchedOwners = [];
  for (const rule of rules) {
    if (rule.regex.test(normalized)) {
      matchedOwners = rule.owners;
    }
  }
  return matchedOwners;
}

/**
 * Generate representative repo-relative probe paths for a fixed-string substring
 * pattern from `.github/sensitive-paths.txt`.
 */
export function generateSyntheticProbes(pattern) {
  if (pattern.startsWith('/') && pattern.endsWith('/')) {
    return [
      `src${pattern}sample.ts`,
      `src/components${pattern}nested/sample.ts`,
    ];
  }

  if (pattern.endsWith('/')) {
    return [
      `${pattern}sample.ts`,
      `${pattern}nested/sample.ts`,
    ];
  }

  if (pattern.includes('/')) {
    const baseName = pattern.split('/').pop() ?? '';
    const looksLikeExactFile = baseName.includes('.') || baseName === 'CODEOWNERS';
    if (looksLikeExactFile) {
      return [pattern];
    }
    return [
      `${pattern}.ts`,
      `${pattern}-extra.ts`,
      `${pattern}/sample.ts`,
    ];
  }

  // Bare filename or substring token without slashes
  const hasFileExt = /^[^.].+\.[a-zA-Z0-9]+$/.test(pattern) && !pattern.endsWith('.config');
  if (hasFileExt) {
    return [pattern, `packages/sub/${pattern}`];
  }

  return [
    pattern,
    `${pattern}.local`,
    `config/${pattern}.json`,
    `src/${pattern}/sample.ts`,
  ];
}

/**
 * Check whether a file path matches any sensitive-path pattern using the exact
 * same case-insensitive fixed-string substring semantics as
 * `.github/scripts/check-sensitive-paths.sh`.
 */
export function matchSensitivePath(patterns, filePath) {
  const lowerPath = filePath.toLowerCase();
  for (const pattern of patterns) {
    if (lowerPath.includes(pattern.toLowerCase())) {
      return pattern;
    }
  }
  return null;
}

/**
 * Run all CODEOWNERS <-> sensitive-paths.txt parity checks.
 */
export function verifyCodeownersParity({
  sensitivePathsContent,
  codeownersContent,
  trackedFiles = [],
}) {
  const sensitivePatterns = parseSensitivePaths(sensitivePathsContent);
  const { rules, syntaxErrors } = parseCodeowners(codeownersContent);

  const missingSelfProtection = [];
  if (!sensitivePatterns.some((p) => p.toLowerCase() === '.github/codeowners')) {
    missingSelfProtection.push('.github/CODEOWNERS is missing from .github/sensitive-paths.txt');
  }
  if (getCodeownersForPath(rules, '.github/CODEOWNERS').length === 0) {
    missingSelfProtection.push('.github/CODEOWNERS is not owned by any rule in .github/CODEOWNERS');
  }

  const uncoveredPatterns = [];
  for (const pattern of sensitivePatterns) {
    const probes = generateSyntheticProbes(pattern);
    const missingProbes = probes.filter((probe) => getCodeownersForPath(rules, probe).length === 0);
    if (missingProbes.length > 0) {
      uncoveredPatterns.push({ pattern, missingProbes });
    }
  }

  const uncoveredTrackedFiles = [];
  for (const filePath of trackedFiles) {
    const matchedPattern = matchSensitivePath(sensitivePatterns, filePath);
    if (!matchedPattern) continue;
    if (getCodeownersForPath(rules, filePath).length === 0) {
      uncoveredTrackedFiles.push({ filePath, matchedPattern });
    }
  }

  const ok =
    sensitivePatterns.length > 0 &&
    rules.length > 0 &&
    syntaxErrors.length === 0 &&
    missingSelfProtection.length === 0 &&
    uncoveredPatterns.length === 0 &&
    uncoveredTrackedFiles.length === 0;

  return {
    ok,
    sensitivePatternCount: sensitivePatterns.length,
    codeownersRuleCount: rules.length,
    syntaxErrors,
    missingSelfProtection,
    uncoveredPatterns,
    uncoveredTrackedFiles,
  };
}

function listTrackedFiles(repoRoot = REPO_ROOT) {
  const out = execFileSync('git', ['ls-files', '-z'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  return out.split('\0').filter(Boolean);
}

function main() {
  const sensitivePath = resolve(REPO_ROOT, '.github/sensitive-paths.txt');
  const codeownersPath = resolve(REPO_ROOT, '.github/CODEOWNERS');

  if (!existsSync(sensitivePath)) {
    console.error('[qa:codeowners-parity] FAIL - .github/sensitive-paths.txt not found.');
    process.exit(1);
  }
  if (!existsSync(codeownersPath)) {
    console.error('[qa:codeowners-parity] FAIL - .github/CODEOWNERS not found.');
    process.exit(1);
  }

  const sensitivePathsContent = readFileSync(sensitivePath, 'utf8');
  const codeownersContent = readFileSync(codeownersPath, 'utf8');
  const trackedFiles = listTrackedFiles(REPO_ROOT);

  const result = verifyCodeownersParity({
    sensitivePathsContent,
    codeownersContent,
    trackedFiles,
  });

  console.log(
    `[qa:codeowners-parity] Checked ${result.sensitivePatternCount} sensitive pattern(s), ${result.codeownersRuleCount} CODEOWNERS rule(s), and ${trackedFiles.length} tracked file(s).`,
  );

  if (result.ok) {
    console.log('[qa:codeowners-parity] PASS - .github/CODEOWNERS covers every sensitive-paths.txt pattern and tracked sensitive file.');
    process.exit(0);
  }

  for (const err of result.syntaxErrors) {
    console.error(`[qa:codeowners-parity] FAIL - CODEOWNERS syntax error at line ${err.line}: ${err.message}`);
  }
  for (const msg of result.missingSelfProtection) {
    console.error(`[qa:codeowners-parity] FAIL - self-protection gap: ${msg}`);
  }
  for (const item of result.uncoveredPatterns) {
    console.error(
      `[qa:codeowners-parity] FAIL - sensitive pattern '${item.pattern}' not covered by .github/CODEOWNERS (unmatched probes: ${item.missingProbes.join(', ')})`,
    );
  }
  for (const item of result.uncoveredTrackedFiles) {
    console.error(
      `[qa:codeowners-parity] FAIL - tracked sensitive file '${item.filePath}' (matches '${item.matchedPattern}') has no owner in .github/CODEOWNERS`,
    );
  }

  process.exit(1);
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectRun) {
  main();
}
