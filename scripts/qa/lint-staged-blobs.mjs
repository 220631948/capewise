#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/lint-staged-blobs.mjs
 * PURPOSE:
 *   Lint staged git index blobs directly with the local ESLint API
 *   (`ESLint.lintText`) so pre-commit Stage 5 certifies the exact staged
 *   snapshot rather than unstaged working-tree files on disk, while loading
 *   `eslint.config.js` only once per commit.
 *
 * RESPONSIBILITIES:
 *   - Read each requested staged path from the git index via `git show :<file>`
 *   - Instantiate `ESLint` once per invocation and lint each blob with its
 *     repo-relative `filePath` so flat-config target globs match identically
 *   - Honour `--quiet` error-only reporting (default) and ESLint exit codes:
 *     0 (pass), 1 (lint error), 2 (git/config/runtime error — fail-closed)
 *
 * ARCHITECTURE ROLE:
 *   Invoked by `.githooks/pre-commit` Stage 5 for staged files inside the
 *   configured ESLint targets. Complements `npm run lint` in CI.
 *
 * KEY ELEMENTS:
 *   - parseCliArgs(argv): parses `--` / `--no-quiet` and file path arguments
 *   - readStagedText(file, { cwd }): reads staged blob UTF-8 via `git show :<file>`
 *   - lintStagedBlobs(files, { cwd, quiet }): runs ESLint once over all staged blobs
 *
 * DEPENDENCIES:
 *   - eslint (local `ESLint` programmatic API)
 *   - git (`git show :<file>`)
 *   - node:child_process, node:path, node:url
 *
 * DATA FLOW:
 *   Input:  list of staged repo-relative file paths
 *   Output: stylish ESLint error report on stdout; exit 0 / 1 / 2
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to move pre-commit Stage 5 from working-tree disk
 *     linting to staged git index blob linting with single-load ESLint config.
 *
 * AI AGENT NOTES:
 *   - All active rules in `eslint.config.js` are single-file syntactic/AST rules.
 *     If type-aware `parserOptions.project` or cross-file import resolvers are
 *     ever enabled, Stage 5 will need a staged workspace snapshot instead.
 *   - Never swallow git or ESLint runtime errors; always exit 2 (fail-closed).
 * ============================================================
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const GIT_MAX_BUFFER = 64 * 1024 * 1024;

export function parseCliArgs(argv) {
  const files = [];
  let quiet = true;
  let afterDoubleDash = false;

  for (const arg of argv) {
    if (!afterDoubleDash && arg === '--') {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && arg === '--no-quiet') {
      quiet = false;
      continue;
    }
    if (!afterDoubleDash && arg === '--quiet') {
      quiet = true;
      continue;
    }
    if (arg) files.push(arg);
  }

  return { files, quiet };
}

export function readStagedText(file, { cwd = process.cwd() } = {}) {
  return execFileSync('git', ['show', `:${file}`], {
    cwd,
    encoding: 'utf8',
    maxBuffer: GIT_MAX_BUFFER,
  });
}

export async function lintStagedBlobs(
  files,
  { cwd = process.cwd(), quiet = true } = {},
) {
  if (!files || files.length === 0) {
    return { exitCode: 0, output: '', errorCount: 0, results: [] };
  }

  try {
    const eslint = new ESLint({ cwd });
    const allResults = [];

    for (const file of files) {
      const absPath = resolve(cwd, file);
      if (await eslint.isPathIgnored(absPath)) continue;

      const code = readStagedText(file, { cwd });
      const fileResults = await eslint.lintText(code, { filePath: absPath });
      allResults.push(...fileResults);
    }

    const reportedResults = quiet ? ESLint.getErrorResults(allResults) : allResults;
    const errorCount = allResults.reduce(
      (sum, result) => sum + result.errorCount + result.fatalErrorCount,
      0,
    );

    const formatter = await eslint.loadFormatter('stylish');
    const output = formatter.format(reportedResults);

    return {
      exitCode: errorCount > 0 ? 1 : 0,
      output,
      errorCount,
      results: allResults,
    };
  } catch (err) {
    return {
      exitCode: 2,
      output: '',
      errorCount: 0,
      results: [],
      error: err,
    };
  }
}

async function main() {
  const { files, quiet } = parseCliArgs(process.argv.slice(2));
  const result = await lintStagedBlobs(files, { cwd: process.cwd(), quiet });

  if (result.output) {
    process.stdout.write(`${result.output}\n`);
  }
  if (result.exitCode === 2 && result.error) {
    console.error(`BLOCKED: staged ESLint failed: ${result.error.message}`);
  }
  process.exit(result.exitCode);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main();
}
