#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/sync-maplibre-worker.mjs
 * PURPOSE:
 *   Deterministically synchronize `public/maplibre-gl-worker.mjs` from the
 *   installed `maplibre-gl` package and remove obsolete vendored worker
 *   artifacts (`public/maplibre-gl-shared.mjs` and `.map` files).
 *
 * RESPONSIBILITIES:
 *   - Copy `node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs` to
 *     `public/maplibre-gl-worker.mjs` when missing or SHA-256 hash differs
 *   - Remove obsolete `public/maplibre-gl-shared.mjs`,
 *     `public/maplibre-gl-shared.mjs.map`, and `public/maplibre-gl-worker.mjs.map`
 *   - Fail loudly if `node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs` is missing
 *
 * ARCHITECTURE ROLE:
 *   Build-pipeline pre-step invoked before `npm run dev` and `npm run build`
 *   so the static `/maplibre-gl-worker.mjs` endpoint always matches the
 *   installed `maplibre-gl` main bundle version.
 *
 * KEY ELEMENTS:
 *   - sha256File(filePath): computes hex SHA-256 digest of a file
 *   - syncMaplibreWorker(repoRoot): idempotent sync + obsolete cleanup helper
 *   - OBSOLETE_PUBLIC_WORKER_FILES: list of retired public worker files to prune
 *
 * DEPENDENCIES:
 *   - node:crypto, node:fs, node:path, node:url (Node built-ins only)
 *
 * DATA FLOW:
 *   Input:  node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs
 *   Output: synced public/maplibre-gl-worker.mjs + removal of obsolete files
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to eliminate silent worker version drift between
 *     `maplibre-gl` in node_modules and `public/maplibre-gl-worker.mjs`.
 * ============================================================
 */

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..');

export const SOURCE_WORKER_REL_PATH = 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs';
export const TARGET_WORKER_REL_PATH = 'public/maplibre-gl-worker.mjs';
export const OBSOLETE_PUBLIC_WORKER_FILES = [
  'public/maplibre-gl-shared.mjs',
  'public/maplibre-gl-shared.mjs.map',
  'public/maplibre-gl-worker.mjs.map',
];

/**
 * Compute the lowercase hex SHA-256 digest for a file on disk.
 */
export function sha256File(filePath) {
  const buf = readFileSync(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * Synchronize `public/maplibre-gl-worker.mjs` from `node_modules/maplibre-gl/dist/`
 * and prune obsolete shared/sourcemap files in `public/`.
 */
export function syncMaplibreWorker(repoRoot = REPO_ROOT) {
  const sourcePath = resolve(repoRoot, SOURCE_WORKER_REL_PATH);
  const targetPath = resolve(repoRoot, TARGET_WORKER_REL_PATH);

  if (!existsSync(sourcePath)) {
    throw new Error(
      `Missing MapLibre worker source at ${SOURCE_WORKER_REL_PATH}. Run npm install / npm ci first.`,
    );
  }

  const sourceHash = sha256File(sourcePath);
  const targetExists = existsSync(targetPath);
  const targetHash = targetExists ? sha256File(targetPath) : null;

  let copied = false;
  if (!targetExists || targetHash !== sourceHash) {
    mkdirSync(dirname(targetPath), { recursive: true });
    copyFileSync(sourcePath, targetPath);
    copied = true;
  }

  const removed = [];
  for (const relPath of OBSOLETE_PUBLIC_WORKER_FILES) {
    const absPath = resolve(repoRoot, relPath);
    if (existsSync(absPath)) {
      unlinkSync(absPath);
      removed.push(relPath);
    }
  }

  return {
    copied,
    sourceHash,
    targetHash: sourceHash,
    removed,
  };
}

function main() {
  const result = syncMaplibreWorker(REPO_ROOT);
  const action = result.copied ? 'Synced' : 'Up-to-date';
  const removedSuffix =
    result.removed.length > 0 ? `; removed obsolete: ${result.removed.join(', ')}` : '';
  console.log(
    `[sync-maplibre-worker] ${action} ${TARGET_WORKER_REL_PATH} (sha256:${result.sourceHash.slice(0, 12)})${removedSuffix}`,
  );
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === resolve(__filename);

if (isDirectRun) {
  try {
    main();
  } catch (error) {
    console.error(`[sync-maplibre-worker] FAIL - ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
