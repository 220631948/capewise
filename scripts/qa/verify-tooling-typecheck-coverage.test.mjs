/**
 * ============================================================
 * FILE: scripts/qa/verify-tooling-typecheck-coverage.test.mjs
 * PURPOSE:
 *   Guardrail test ensuring every active non-test `tsx scripts/*.ts` (and
 *   `scripts/**\/*.ts`) operational CLI registered in `package.json` is covered
 *   by a CI-enforced TypeScript project (`tsconfig.json`,
 *   `scripts/learning/tsconfig.json`, `bin/tsconfig.json`, or
 *   `tsconfig.tooling.json`). Prevents future operational scripts from
 *   silently bypassing `npm run typecheck`.
 *
 * RESPONSIBILITIES:
 *   - Parse `package.json` `scripts` entries (handling shell chaining,
 *     leading `ENV=val` assignments, and CLI flags) while skipping `tsx --test`
 *     and `*.test.ts(x)` test invocations
 *   - Evaluate TypeScript `include`/`files`/`exclude` globs relative to each
 *     CI-enforced tsconfig directory
 *   - Assert the live repository `package.json` has zero uncovered active
 *     `scripts/**\/*.ts` entrypoints
 *   - Unit-test covered scripts, uncovered scripts, excluded paths, and shell
 *     command parsing edge cases
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` (`scripts/qa/run-discovered-tests.mjs`)
 *   and executed in CI `jobs.tests` to enforce `tsconfig.tooling.json` coverage.
 *
 * KEY ELEMENTS:
 *   - CI_TSCONFIG_PATHS: authoritative list of CI-enforced tsconfig files
 *   - extractActiveTsxScripts(): extracts active non-test `scripts/**\/*.ts(x)` paths
 *   - isFileCoveredByTsconfig(): matches a path against tsconfig `include`/`files`/`exclude`
 *   - findUncoveredTsxScripts(): reports active scripts lacking CI typecheck coverage
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url (built-in Node modules only)
 *   - package.json, tsconfig.json, scripts/learning/tsconfig.json, bin/tsconfig.json, tsconfig.tooling.json
 *
 * DATA FLOW:
 *   Input:
 *     `package.json` `scripts` map and CI-enforced `tsconfig*.json` files (or synthetic fixtures)
 *   Output:
 *     `node:test` pass/fail assertions listing any uncovered script paths and registering npm scripts
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created after `scripts/verify-open-data-catalog.ts` and
 *     `scripts/seed-lexical-rag.ts` were added to `tsconfig.tooling.json`.
 *
 * AI AGENT NOTES:
 *   - Never weaken this test or exempt an active `package.json` operational
 *     script; add the script to `tsconfig.tooling.json` (or a dedicated strict
 *     tsconfig chained into `npm run typecheck`) instead.
 *   - Keep `CI_TSCONFIG_PATHS` synchronized with `package.json` `scripts.typecheck`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const CI_TSCONFIG_PATHS = [
  'tsconfig.json',
  'scripts/learning/tsconfig.json',
  'bin/tsconfig.json',
  'tsconfig.tooling.json',
];

const ENV_ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;

/**
 * CLI flags accepted by `tsx` / `node` that consume the following whitespace-delimited
 * token as their value (when not written as `--flag=value`).
 */
const VALUE_FLAGS = new Set([
  '--tsconfig',
  '--import',
  '--require',
  '-r',
  '--loader',
  '--experimental-loader',
  '--conditions',
  '-C',
  '--env-file',
  '--env-file-if-exists',
]);

function splitShellSegments(command) {
  return command
    .split(/\s*(?:&&|\|\||;)\s*/)
    .map((segment) => segment.trim())
    .filter(Boolean);
}

function tokenizeSegment(segment) {
  const tokens = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = re.exec(segment)) !== null) {
    tokens.push(match[1] ?? match[2] ?? match[3]);
  }
  return tokens;
}

function normalizeRelPath(filePath) {
  return posix.normalize(filePath.replace(/\\/g, '/')).replace(/^\.\//, '');
}

/**
 * Extract active non-test `tsx scripts/**\/*.ts(x)` entries from a `package.json` `scripts` map.
 * Returns a sorted array of `{ file: string, scripts: string[] }`.
 */
export function extractActiveTsxScripts(scripts) {
  const byFile = new Map();

  if (!scripts || typeof scripts !== 'object') {
    return [];
  }

  for (const [scriptName, command] of Object.entries(scripts)) {
    if (typeof command !== 'string' || command.trim().length === 0) {
      continue;
    }

    for (const segment of splitShellSegments(command)) {
      const tokens = tokenizeSegment(segment);
      let idx = 0;

      // Skip leading environment variable assignments (e.g. NODE_ENV=production)
      while (idx < tokens.length && ENV_ASSIGNMENT_RE.test(tokens[idx])) {
        idx += 1;
      }

      // Support optional `npx` wrapper before `tsx`
      if (tokens[idx] === 'npx') {
        idx += 1;
        while (idx < tokens.length && tokens[idx].startsWith('-')) {
          idx += 1;
        }
      }

      if (idx >= tokens.length || tokens[idx] !== 'tsx') {
        continue;
      }

      idx += 1;

      // Scan flags before the positional script path; skip `tsx --test` invocations
      let isTestRunner = false;
      let targetPath = null;
      while (idx < tokens.length) {
        const token = tokens[idx];
        if (token === '--test') {
          isTestRunner = true;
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
        targetPath = token;
        break;
      }

      if (isTestRunner || !targetPath) {
        continue;
      }

      const normalized = normalizeRelPath(targetPath);
      if (!normalized.startsWith('scripts/')) {
        continue;
      }
      if (!/\.tsx?$/.test(normalized) || /\.test\.tsx?$/.test(normalized)) {
        continue;
      }

      if (!byFile.has(normalized)) {
        byFile.set(normalized, new Set());
      }
      byFile.get(normalized).add(scriptName);
    }
  }

  return [...byFile.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([file, scriptSet]) => ({ file, scripts: [...scriptSet].sort() }));
}

function escapeRegExpChar(ch) {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Convert a TypeScript `include`/`exclude` glob pattern (already resolved relative to repo root)
 * into a RegExp.
 */
function tsconfigPatternToRegExp(pattern, { isExclude = false } = {}) {
  const normalized = normalizeRelPath(pattern);
  const hasWildcard = /[*?]/.test(normalized);

  if (!hasWildcard) {
    const escaped = escapeRegExpChar(normalized);
    // In tsconfig, a bare directory name like `node_modules` or `dist` matches files inside it.
    return isExclude ? new RegExp(`^${escaped}(?:/.*)?$`) : new RegExp(`^${escaped}$`);
  }

  let regexStr = '^';
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          regexStr += '(?:[^/]+/)*';
          i += 2;
        } else {
          regexStr += '.*';
          i += 1;
        }
      } else {
        regexStr += '[^/]*';
      }
    } else if (ch === '?') {
      regexStr += '[^/]';
    } else {
      regexStr += escapeRegExpChar(ch);
    }
  }
  regexStr += '$';
  return new RegExp(regexStr);
}

function resolvePatternFromConfigDir(pattern, configDir) {
  const cleanDir = configDir && configDir !== '.' ? normalizeRelPath(configDir) : '';
  const cleanPattern = normalizeRelPath(pattern);
  return cleanDir ? posix.normalize(`${cleanDir}/${cleanPattern}`) : cleanPattern;
}

/**
 * Return true iff `filePath` (repo-relative) is covered by `config` located in `configDir`.
 */
export function isFileCoveredByTsconfig(filePath, config, configDir = '.') {
  const normalizedFile = normalizeRelPath(filePath);
  const files = Array.isArray(config?.files) ? config.files : [];
  const include = Array.isArray(config?.include) ? config.include : [];
  const exclude = Array.isArray(config?.exclude) ? config.exclude : [];

  const inFiles = files.some(
    (entry) => resolvePatternFromConfigDir(entry, configDir) === normalizedFile,
  );
  if (inFiles) {
    return true;
  }

  const included = include.some((pattern) => {
    const resolved = resolvePatternFromConfigDir(pattern, configDir);
    return tsconfigPatternToRegExp(resolved, { isExclude: false }).test(normalizedFile);
  });

  if (!included) {
    return false;
  }

  const excluded = exclude.some((pattern) => {
    const resolved = resolvePatternFromConfigDir(pattern, configDir);
    return tsconfigPatternToRegExp(resolved, { isExclude: true }).test(normalizedFile);
  });

  return !excluded;
}

/**
 * Check all active `tsx scripts/**\/*.ts` entries against a list of `{ path, config }` tsconfigs.
 */
export function findUncoveredTsxScripts(scripts, tsconfigs) {
  const activeScripts = extractActiveTsxScripts(scripts);
  const covered = [];
  const uncovered = [];

  for (const entry of activeScripts) {
    const matchingConfigs = tsconfigs
      .filter(({ path: cfgPath, config }) => {
        const cfgDir = posix.dirname(normalizeRelPath(cfgPath));
        return isFileCoveredByTsconfig(entry.file, config, cfgDir);
      })
      .map(({ path: cfgPath }) => cfgPath);

    if (matchingConfigs.length > 0) {
      covered.push({ ...entry, configs: matchingConfigs });
    } else {
      uncovered.push(entry);
    }
  }

  return { activeScripts, covered, uncovered };
}

test('all active package.json tsx scripts under scripts/ are covered by CI typecheck configs', () => {
  const pkg = JSON.parse(readFileSync(resolve(REPO_ROOT, 'package.json'), 'utf8'));
  const tsconfigs = CI_TSCONFIG_PATHS.map((cfgPath) => ({
    path: cfgPath,
    config: JSON.parse(readFileSync(resolve(REPO_ROOT, cfgPath), 'utf8')),
  }));

  const { activeScripts, uncovered } = findUncoveredTsxScripts(pkg.scripts ?? {}, tsconfigs);

  assert.ok(activeScripts.length >= 6, `expected at least 6 active scripts, found ${activeScripts.length}`);

  const discoveredFiles = new Set(activeScripts.map((entry) => entry.file));
  assert.ok(
    discoveredFiles.has('scripts/verify-open-data-catalog.ts'),
    'expected scripts/verify-open-data-catalog.ts to be discovered from package.json',
  );
  assert.ok(
    discoveredFiles.has('scripts/seed-lexical-rag.ts'),
    'expected scripts/seed-lexical-rag.ts to be discovered from package.json',
  );

  assert.deepEqual(
    uncovered,
    [],
    `Found active package.json tsx script(s) bypassing CI typecheck: ${uncovered
      .map((entry) => `${entry.file} (${entry.scripts.join(', ')})`)
      .join('; ')}. Add them to tsconfig.tooling.json or another tsconfig chained in npm run typecheck.`,
  );
});

test('passes when active scripts are covered via exact path, subdir wildcard, or recursive glob', () => {
  const scripts = {
    seed: 'tsx scripts/seed.ts',
    'learn:check': 'tsx scripts/learning/recall.ts check',
    'qa:run': 'tsx scripts/qa/nested/check.ts --strict',
  };
  const tsconfigs = [
    {
      path: 'tsconfig.tooling.json',
      config: {
        include: ['scripts/seed.ts', 'scripts/qa/**/*.ts'],
        exclude: ['node_modules', 'dist'],
      },
    },
    {
      path: 'scripts/learning/tsconfig.json',
      config: {
        include: ['*.ts'],
      },
    },
  ];

  const result = findUncoveredTsxScripts(scripts, tsconfigs);
  assert.equal(result.covered.length, 3);
  assert.deepEqual(result.uncovered, []);
});

test('flags uncovered scripts not matched by any CI-enforced tsconfig', () => {
  const scripts = {
    seed: 'tsx scripts/seed.ts',
    'ops:sync': 'tsx scripts/sync-new-catalog.ts --dry-run',
  };
  const tsconfigs = [
    {
      path: 'tsconfig.tooling.json',
      config: {
        include: ['scripts/seed.ts'],
        exclude: ['node_modules'],
      },
    },
  ];

  const result = findUncoveredTsxScripts(scripts, tsconfigs);
  assert.deepEqual(result.uncovered, [
    { file: 'scripts/sync-new-catalog.ts', scripts: ['ops:sync'] },
  ]);
});

test('treats scripts matched by exclude as uncovered even when matched by include', () => {
  const scripts = {
    'ops:excluded': 'tsx scripts/legacy/run-migration.ts',
  };
  const tsconfigs = [
    {
      path: 'tsconfig.json',
      config: {
        include: ['src/**/*', 'scripts/**/*'],
        exclude: ['scripts/**/*'],
      },
    },
    {
      path: 'tsconfig.tooling.json',
      config: {
        include: ['scripts/legacy/**/*.ts'],
        exclude: ['scripts/legacy/run-migration.ts'],
      },
    },
  ];

  const result = findUncoveredTsxScripts(scripts, tsconfigs);
  assert.deepEqual(result.uncovered, [
    { file: 'scripts/legacy/run-migration.ts', scripts: ['ops:excluded'] },
  ]);
});

test('skips tsx --test, *.test.ts, and non-scripts entries while handling env prefixes and chained commands', () => {
  const scripts = {
    dev: 'node scripts/sync-maplibre-worker.mjs && tsx server.ts',
    'test:unit': 'tsx --test scripts/a.test.ts scripts/b.test.ts',
    'test:direct': 'tsx scripts/direct.test.ts',
    'ops:chained':
      'NODE_ENV=production node scripts/prep.mjs && FOO=bar tsx --tsconfig tsconfig.tooling.json ./scripts/verify-open-data-catalog.ts --write-snapshot',
  };

  const extracted = extractActiveTsxScripts(scripts);
  assert.deepEqual(extracted, [
    { file: 'scripts/verify-open-data-catalog.ts', scripts: ['ops:chained'] },
  ]);
});
