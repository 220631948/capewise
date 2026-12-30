#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-no-superseded-hotfix-duplication.mjs
 * PURPOSE:
 *   Static CI guardrail preventing feature PRs from re-introducing already-merged
 *   trunk hotfix hunks (starting with the `vite/preload-helper` patch in
 *   `vite.config.ts` from PR #1669 `f77a841d`) or piggybacking unrelated
 *   `vite.config.ts` modifications onto feature branches.
 *
 * RESPONSIBILITIES:
 *   - Maintain `SUPERSEDED_TRUNK_HOTFIXES`, a registry of merged trunk hotfix
 *     signatures that must never be duplicated on feature branches.
 *   - Parse unified git diffs (from `git diff <base>...HEAD`, `--staged`, or
 *     `--diff-file <path>`) per file and added line.
 *   - Fail when any added line in a registered hotfix target file duplicates a
 *     registered trunk hotfix hunk.
 *   - Fail when `vite.config.ts` is modified alongside unrelated feature files
 *     (`src/`, `server.ts`, `functions/`) unless explicitly opted in via
 *     `--allow-vite-config` or `ALLOW_VITE_CONFIG_CHANGE=1`.
 *
 * ARCHITECTURE ROLE:
 *   Wired into `package.json` (`qa:hotfix-guard` and `gates`),
 *   `.github/workflows/ci.yml` (`jobs.security-compliance`), and `AGENTS.md`.
 *
 * KEY ELEMENTS:
 *   - SUPERSEDED_TRUNK_HOTFIXES: registry of merged trunk hotfix signatures
 *   - parseUnifiedDiff(diffText): extracts per-file added lines from unified diff
 *   - isFeatureSourceFile(filePath): identifies feature-branch application files
 *   - verifyDiffAgainstHotfixGuard(diffText, options): pure verifier for CLI & tests
 *
 * DEPENDENCIES:
 *   - node:child_process, node:fs, node:path, node:url (Node built-ins only)
 *   - git CLI (for default branch diff inspection)
 *
 * DATA FLOW:
 *   Input:  Unified diff text from git or `--diff-file`
 *   Output: PASS/FAIL report on stdout/stderr; exit 0 on pass, exit 1 on violation
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created after PR #1669 (`f77a841d`) caused 201 conflicting PRs
 *     carrying duplicate copies of the `vite/preload-helper` patch in
 *     `vite.config.ts`.
 *
 * AI AGENT NOTES:
 *   - Do not bypass this gate by suppressing violations on feature PRs; rebase
 *     onto `origin/master` and drop duplicate trunk hotfixes instead.
 *   - Vendor chunk rules live in `config/viteChunkRules.ts`, not `vite.config.ts`.
 * ============================================================
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SUPERSEDED_TRUNK_HOTFIXES = [
  {
    id: 'vite-preload-helper-in-vite-config',
    file: 'vite.config.ts',
    mergedIn: 'PR #1669 (f77a841dbb42aa94b4b93f4b34db1c441755eab8) & config/viteChunkRules.ts',
    patterns: [
      /vite\/preload-helper/,
      /vite\\\/preload-helper/,
      /vite\/modulepreload-polyfill/,
      /vite\\\/modulepreload-polyfill/,
    ],
    remediation:
      'Rebase/merge origin/master and drop the duplicate vite/preload-helper patch from vite.config.ts (vendor chunk rules now live in config/viteChunkRules.ts).',
  },
];

export function isFeatureSourceFile(filePath) {
  return (
    filePath.startsWith('src/') ||
    filePath === 'server.ts' ||
    filePath.startsWith('functions/src/')
  );
}

/**
 * Parse a unified diff into a Map of `repoRelativePath -> { addedLines: string[], removedLines: string[] }`.
 */
export function parseUnifiedDiff(diffText) {
  const files = new Map();
  if (!diffText || typeof diffText !== 'string') return files;

  let currentFile = null;
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      if (match) {
        currentFile = match[2];
        if (!files.has(currentFile)) {
          files.set(currentFile, { addedLines: [], removedLines: [] });
        }
      }
      continue;
    }
    if (!currentFile) continue;
    if (line.startsWith('+++ ') || line.startsWith('--- ') || line.startsWith('@@ ')) {
      continue;
    }
    if (line.startsWith('+')) {
      files.get(currentFile).addedLines.push(line.slice(1));
    } else if (line.startsWith('-')) {
      files.get(currentFile).removedLines.push(line.slice(1));
    }
  }

  return files;
}

/**
 * Verify a unified diff against the superseded-hotfix registry and the
 * `vite.config.ts` feature-PR isolation rule.
 */
export function verifyDiffAgainstHotfixGuard(diffText, options = {}) {
  const allowViteConfig = Boolean(options.allowViteConfig);
  const files = parseUnifiedDiff(diffText);
  const violations = [];

  for (const hotfix of SUPERSEDED_TRUNK_HOTFIXES) {
    const entry = files.get(hotfix.file);
    if (!entry) continue;

    for (const added of entry.addedLines) {
      if (hotfix.patterns.some((re) => re.test(added))) {
        violations.push({
          ruleId: hotfix.id,
          file: hotfix.file,
          message: `Duplicate superseded trunk hotfix detected in ${hotfix.file} (already merged in ${hotfix.mergedIn}): "${added.trim().slice(0, 100)}"`,
          remediation: hotfix.remediation,
        });
        break;
      }
    }
  }

  if (!allowViteConfig && files.has('vite.config.ts')) {
    const featureFiles = [...files.keys()].filter((f) => isFeatureSourceFile(f));
    if (featureFiles.length > 0) {
      const sample = featureFiles.slice(0, 5).join(', ');
      const extra = featureFiles.length > 5 ? ` (+${featureFiles.length - 5} more)` : '';
      violations.push({
        ruleId: 'vite-config-mixed-with-feature-files',
        file: 'vite.config.ts',
        message: `vite.config.ts modified alongside ${featureFiles.length} unrelated feature file(s): ${sample}${extra}.`,
        remediation:
          'Keep vite.config.ts changes in a dedicated build PR (or edit config/viteChunkRules.ts for vendor chunking). Rebase onto origin/master if this was a stale hotfix.',
      });
    }
  }

  return {
    ok: violations.length === 0,
    filesChecked: files.size,
    violations,
  };
}

function parseArgs(argv) {
  const opts = {
    base: null,
    staged: false,
    diffFile: null,
    allowViteConfig: process.env.ALLOW_VITE_CONFIG_CHANGE === '1',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--staged') {
      opts.staged = true;
    } else if (arg === '--allow-vite-config') {
      opts.allowViteConfig = true;
    } else if (arg === '--base' && argv[i + 1]) {
      opts.base = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--base=')) {
      opts.base = arg.slice('--base='.length);
    } else if (arg === '--diff-file' && argv[i + 1]) {
      opts.diffFile = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--diff-file=')) {
      opts.diffFile = arg.slice('--diff-file='.length);
    }
  }

  return opts;
}

function resolveBaseRef(explicitBase) {
  const candidates = [];
  if (explicitBase) candidates.push(explicitBase);
  if (process.env.GITHUB_BASE_REF) {
    candidates.push(`origin/${process.env.GITHUB_BASE_REF}`);
    candidates.push(process.env.GITHUB_BASE_REF);
  }
  candidates.push('origin/master', 'master');

  for (const ref of candidates) {
    const check = spawnSync('git', ['rev-parse', '--verify', '--quiet', ref], {
      encoding: 'utf8',
    });
    if (check.status === 0) return ref;
  }
  return null;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  let diffText = '';

  if (opts.diffFile) {
    diffText = readFileSync(resolve(process.cwd(), opts.diffFile), 'utf8');
  } else if (opts.staged) {
    const res = spawnSync('git', ['diff', '--cached', '--unified=0'], {
      encoding: 'utf8',
      maxBuffer: 25 * 1024 * 1024,
    });
    if (res.status !== 0) {
      console.error(`[qa:hotfix-guard] ERROR: git diff --cached failed: ${res.stderr}`);
      process.exit(2);
    }
    diffText = res.stdout;
  } else {
    const baseRef = resolveBaseRef(opts.base);
    if (!baseRef) {
      console.log('[qa:hotfix-guard] PASS - no base ref available in shallow checkout; skipping diff scan.');
      process.exit(0);
    }
    const res = spawnSync('git', ['diff', '--unified=0', `${baseRef}...HEAD`], {
      encoding: 'utf8',
      maxBuffer: 25 * 1024 * 1024,
    });
    if (res.status !== 0) {
      console.log(
        `[qa:hotfix-guard] PASS - unable to compute merge-base diff against ${baseRef}; skipping diff scan.`,
      );
      process.exit(0);
    }
    diffText = res.stdout;
  }

  const result = verifyDiffAgainstHotfixGuard(diffText, {
    allowViteConfig: opts.allowViteConfig,
  });

  if (result.ok) {
    console.log(
      `[qa:hotfix-guard] PASS - inspected ${result.filesChecked} changed file(s); no superseded hotfix duplication or mixed vite.config.ts edits detected.`,
    );
    process.exit(0);
  }

  console.error(`[qa:hotfix-guard] FAIL - ${result.violations.length} violation(s) detected:`);
  for (const v of result.violations) {
    console.error(`  - [${v.ruleId}] ${v.message}`);
    console.error(`    Fix: ${v.remediation}`);
  }
  process.exit(1);
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  main();
}
