#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-maplibre-worker.mjs
 * PURPOSE:
 *   Fail-closed CI and pre-commit parity gate verifying that
 *   `public/maplibre-gl-worker.mjs` matches
 *   `node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs` by SHA-256
 *   hash and that obsolete `public/maplibre-gl-shared.mjs` and `.map` files
 *   have been removed. Supports both working-tree mode (default) and
 *   `--staged` git index inspection mode.
 *
 * RESPONSIBILITIES:
 *   - Verify `node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs` exists on disk
 *   - Verify `public/maplibre-gl-worker.mjs` exists (on disk, or in git index
 *     when `--staged` is passed) and matches the source worker SHA-256 hash
 *   - Verify obsolete `public/maplibre-gl-shared.mjs`,
 *     `public/maplibre-gl-shared.mjs.map`, and `public/maplibre-gl-worker.mjs.map`
 *     are absent (on disk, or from git index when `--staged` is passed)
 *   - Exit 0 on parity, exit 1 on parity drift, and exit 2 (fail-closed) when
 *     git index inspection fails in `--staged` mode
 *
 * ARCHITECTURE ROLE:
 *   Wired into `npm run qa:maplibre-worker`, `npm run gates`,
 *   `.githooks/pre-push`, `.github/workflows/ci.yml` (`jobs.lint-typecheck-build`),
 *   and `.githooks/pre-commit` Stage 7 (`--staged`).
 *
 * KEY ELEMENTS:
 *   - verifyMaplibreWorker(repoRoot, { staged }): returns structured parity report
 *   - isPathStagedInIndex(repoRoot, relPath): checks stage-0 git index presence
 *   - readStagedBlob(repoRoot, relPath): reads staged bytes via `git show :<path>`
 *
 * DEPENDENCIES:
 *   - node:child_process, node:crypto, node:fs, node:path, node:url (Node built-ins only)
 *   - git (`git ls-files --stage`, `git show :<path>`) in `--staged` mode
 *   - ../sync-maplibre-worker.mjs
 *
 * DATA FLOW:
 *   Input:  repository root containing node_modules/maplibre-gl and public/ (or git index)
 *   Output: PASS/FAIL/BLOCKED report on stdout/stderr; exit 0 on parity,
 *           exit 1 on drift, exit 2 on git index inspection failure
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created as the CI parity guardrail for MapLibre worker sync.
 *   - 2027-01-01: Added `--staged` git index inspection mode (`git ls-files --stage`
 *     and `git show :<path>` with 64 MiB `maxBuffer`) and fail-closed exit 2 for
 *     pre-commit Stage 7 parity verification.
 * ============================================================
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OBSOLETE_PUBLIC_WORKER_FILES,
  SOURCE_WORKER_REL_PATH,
  TARGET_WORKER_REL_PATH,
  sha256File,
} from '../sync-maplibre-worker.mjs';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');
const GIT_MAX_BUFFER = 64 * 1024 * 1024;

function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function isPathStagedInIndex(repoRoot, relPath) {
  const stdout = execFileSync('git', ['ls-files', '--stage', '--', relPath], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: GIT_MAX_BUFFER,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (const line of lines) {
    const [meta] = line.split('\t');
    const parts = meta.trim().split(/\s+/);
    const stage = parts[2];
    if (stage !== '0') {
      throw new Error(`Unmerged git index entry (stage ${stage ?? 'unknown'}) for ${relPath}`);
    }
  }

  return lines.length > 0;
}

function readStagedBlob(repoRoot, relPath) {
  return execFileSync('git', ['show', `:${relPath}`], {
    cwd: repoRoot,
    maxBuffer: GIT_MAX_BUFFER,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Verify SHA-256 parity between installed MapLibre worker and synced public worker,
 * and verify obsolete worker/sourcemap files are absent.
 *
 * When `staged` is true, inspects `public/maplibre-gl-worker.mjs` and obsolete
 * worker files in the git index (`git ls-files --stage` / `git show :<path>`)
 * while still reading `node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs`
 * from disk because `node_modules/` is untracked.
 */
export function verifyMaplibreWorker(repoRoot = REPO_ROOT, { staged = false } = {}) {
  const sourcePath = resolve(repoRoot, SOURCE_WORKER_REL_PATH);
  const targetPath = resolve(repoRoot, TARGET_WORKER_REL_PATH);
  const errors = [];

  const sourceExists = existsSync(sourcePath);
  if (!sourceExists) {
    errors.push(`Missing source worker: ${SOURCE_WORKER_REL_PATH}`);
  }

  let sourceHash = null;
  let targetHash = null;
  const obsoletePresent = [];

  if (staged) {
    let targetStaged = false;
    try {
      targetStaged = isPathStagedInIndex(repoRoot, TARGET_WORKER_REL_PATH);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        blocked: true,
        sourceHash,
        targetHash: null,
        obsoletePresent: [],
        errors: [`Git index lookup failed for ${TARGET_WORKER_REL_PATH}: ${detail}`],
      };
    }

    if (!targetStaged) {
      errors.push(
        `Missing synced worker in git index: ${TARGET_WORKER_REL_PATH} (run \`npm run sync:maplibre-worker\` and stage it)`,
      );
    } else if (sourceExists) {
      sourceHash = sha256File(sourcePath);
      try {
        const stagedBytes = readStagedBlob(repoRoot, TARGET_WORKER_REL_PATH);
        targetHash = sha256Buffer(stagedBytes);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return {
          ok: false,
          blocked: true,
          sourceHash,
          targetHash: null,
          obsoletePresent: [],
          errors: [`Git staged blob read failed for ${TARGET_WORKER_REL_PATH}: ${detail}`],
        };
      }

      if (sourceHash !== targetHash) {
        errors.push(
          `SHA-256 mismatch in git index: ${TARGET_WORKER_REL_PATH} (${targetHash}) !== ${SOURCE_WORKER_REL_PATH} (${sourceHash}). Run \`npm run sync:maplibre-worker\` and stage ${TARGET_WORKER_REL_PATH}.`,
        );
      }
    }

    for (const relPath of OBSOLETE_PUBLIC_WORKER_FILES) {
      let isPresent = false;
      try {
        isPresent = isPathStagedInIndex(repoRoot, relPath);
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return {
          ok: false,
          blocked: true,
          sourceHash,
          targetHash,
          obsoletePresent,
          errors: [`Git index lookup failed for ${relPath}: ${detail}`],
        };
      }

      if (isPresent) {
        obsoletePresent.push(relPath);
        errors.push(
          `Obsolete worker artifact present in git index: ${relPath}. Run \`npm run sync:maplibre-worker\` and stage its removal.`,
        );
      }
    }

    return {
      ok: errors.length === 0,
      blocked: false,
      sourceHash,
      targetHash,
      obsoletePresent,
      errors,
    };
  }

  if (!existsSync(targetPath)) {
    errors.push(`Missing synced worker: ${TARGET_WORKER_REL_PATH} (run \`npm run sync:maplibre-worker\`)`);
  }

  if (sourceExists && existsSync(targetPath)) {
    sourceHash = sha256File(sourcePath);
    targetHash = sha256File(targetPath);
    if (sourceHash !== targetHash) {
      errors.push(
        `SHA-256 mismatch: ${TARGET_WORKER_REL_PATH} (${targetHash}) !== ${SOURCE_WORKER_REL_PATH} (${sourceHash}). Run \`npm run sync:maplibre-worker\`.`,
      );
    }
  }

  for (const relPath of OBSOLETE_PUBLIC_WORKER_FILES) {
    if (existsSync(resolve(repoRoot, relPath))) {
      obsoletePresent.push(relPath);
      errors.push(
        `Obsolete worker artifact present: ${relPath}. Run \`npm run sync:maplibre-worker\` to remove it.`,
      );
    }
  }

  return {
    ok: errors.length === 0,
    blocked: false,
    sourceHash,
    targetHash,
    obsoletePresent,
    errors,
  };
}

function main() {
  const staged = process.argv.includes('--staged');
  const repoRoot = staged ? process.cwd() : REPO_ROOT;
  const result = verifyMaplibreWorker(repoRoot, { staged });

  if (result.blocked) {
    console.error('[qa:maplibre-worker] BLOCKED - MapLibre worker staged index check could not run:');
    for (const error of result.errors) {
      console.error(`  - ${error}`);
    }
    process.exit(2);
  }

  if (result.ok) {
    const modeSuffix = staged ? ' (staged git index)' : '';
    console.log(
      `[qa:maplibre-worker] PASS - ${TARGET_WORKER_REL_PATH}${modeSuffix} matches ${SOURCE_WORKER_REL_PATH} (sha256:${result.sourceHash.slice(0, 12)}) with no obsolete worker artifacts.`,
    );
    process.exit(0);
  }

  console.error(
    `[qa:maplibre-worker] FAIL - MapLibre worker parity check failed${staged ? ' (staged git index)' : ''}:`,
  );
  for (const error of result.errors) {
    console.error(`  - ${error}`);
  }
  process.exit(1);
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectRun) {
  main();
}
