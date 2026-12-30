#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-maplibre-worker.mjs
 * PURPOSE:
 *   Fail-closed CI parity gate verifying that `public/maplibre-gl-worker.mjs`
 *   matches `node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs` by SHA-256
 *   hash and that obsolete `public/maplibre-gl-shared.mjs` and `.map` files
 *   have been removed.
 *
 * RESPONSIBILITIES:
 *   - Verify `node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs` exists
 *   - Verify `public/maplibre-gl-worker.mjs` exists and matches SHA-256 hash
 *   - Verify obsolete `public/maplibre-gl-shared.mjs`,
 *     `public/maplibre-gl-shared.mjs.map`, and `public/maplibre-gl-worker.mjs.map`
 *     are absent
 *
 * ARCHITECTURE ROLE:
 *   Wired into `npm run qa:maplibre-worker`, `npm run gates`, and
 *   `.github/workflows/ci.yml` (`jobs.lint-typecheck-build`).
 *
 * KEY ELEMENTS:
 *   - verifyMaplibreWorker(repoRoot): returns structured parity report
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url (Node built-ins only)
 *   - ../sync-maplibre-worker.mjs
 *
 * DATA FLOW:
 *   Input:  repository root containing node_modules/maplibre-gl and public/
 *   Output: PASS/FAIL report on stdout/stderr; exit 0 on parity, exit 1 on drift
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created as the CI parity guardrail for MapLibre worker sync.
 * ============================================================
 */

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

/**
 * Verify SHA-256 parity between installed MapLibre worker and synced public worker,
 * and verify obsolete worker/sourcemap files are absent.
 */
export function verifyMaplibreWorker(repoRoot = REPO_ROOT) {
  const sourcePath = resolve(repoRoot, SOURCE_WORKER_REL_PATH);
  const targetPath = resolve(repoRoot, TARGET_WORKER_REL_PATH);
  const errors = [];

  if (!existsSync(sourcePath)) {
    errors.push(`Missing source worker: ${SOURCE_WORKER_REL_PATH}`);
  }

  if (!existsSync(targetPath)) {
    errors.push(`Missing synced worker: ${TARGET_WORKER_REL_PATH} (run \`npm run sync:maplibre-worker\`)`);
  }

  let sourceHash = null;
  let targetHash = null;

  if (existsSync(sourcePath) && existsSync(targetPath)) {
    sourceHash = sha256File(sourcePath);
    targetHash = sha256File(targetPath);
    if (sourceHash !== targetHash) {
      errors.push(
        `SHA-256 mismatch: ${TARGET_WORKER_REL_PATH} (${targetHash}) !== ${SOURCE_WORKER_REL_PATH} (${sourceHash}). Run \`npm run sync:maplibre-worker\`.`,
      );
    }
  }

  const obsoletePresent = [];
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
    sourceHash,
    targetHash,
    obsoletePresent,
    errors,
  };
}

function main() {
  const result = verifyMaplibreWorker(REPO_ROOT);

  if (result.ok) {
    console.log(
      `[qa:maplibre-worker] PASS - ${TARGET_WORKER_REL_PATH} matches ${SOURCE_WORKER_REL_PATH} (sha256:${result.sourceHash.slice(0, 12)}) with no obsolete worker artifacts.`,
    );
    process.exit(0);
  }

  console.error('[qa:maplibre-worker] FAIL - MapLibre worker parity check failed:');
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
