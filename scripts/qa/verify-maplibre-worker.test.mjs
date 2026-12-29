/**
 * ============================================================
 * FILE: scripts/qa/verify-maplibre-worker.test.mjs
 * PURPOSE:
 *   Unit tests for `scripts/sync-maplibre-worker.mjs` and
 *   `scripts/qa/verify-maplibre-worker.mjs`.
 *
 * RESPONSIBILITIES:
 *   - Verify sync copies worker bytes and removes obsolete shared/map files
 *   - Verify sync is idempotent on repeated invocations
 *   - Verify parity check passes when hashes match and obsolete files are absent
 *   - Verify parity check fails on SHA-256 mismatch, missing worker, or obsolete files
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered QA test suite run by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:os, node:path
 *   - ../sync-maplibre-worker.mjs, ./verify-maplibre-worker.mjs
 *
 * DATA FLOW:
 *   Input:  temporary fixture directories with mock worker files
 *   Output: pass/fail assertions
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  OBSOLETE_PUBLIC_WORKER_FILES,
  SOURCE_WORKER_REL_PATH,
  TARGET_WORKER_REL_PATH,
  syncMaplibreWorker,
} from '../sync-maplibre-worker.mjs';
import { verifyMaplibreWorker } from './verify-maplibre-worker.mjs';

function makeTempFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'capewise-maplibre-worker-'));
  mkdirSync(join(dir, 'node_modules/maplibre-gl/dist'), { recursive: true });
  mkdirSync(join(dir, 'public'), { recursive: true });
  return dir;
}

test('syncMaplibreWorker copies worker, removes obsolete files, and is idempotent', () => {
  const dir = makeTempFixture();
  try {
    const workerContent = 'export const workerVersion = "6.23.1";\n';
    writeFileSync(join(dir, SOURCE_WORKER_REL_PATH), workerContent, 'utf8');
    writeFileSync(join(dir, TARGET_WORKER_REL_PATH), 'stale v6.15.0 worker', 'utf8');
    for (const relPath of OBSOLETE_PUBLIC_WORKER_FILES) {
      writeFileSync(join(dir, relPath), 'obsolete', 'utf8');
    }

    const first = syncMaplibreWorker(dir);
    assert.equal(first.copied, true);
    assert.deepEqual(first.removed, OBSOLETE_PUBLIC_WORKER_FILES);
    assert.equal(readFileSync(join(dir, TARGET_WORKER_REL_PATH), 'utf8'), workerContent);
    for (const relPath of OBSOLETE_PUBLIC_WORKER_FILES) {
      assert.equal(existsSync(join(dir, relPath)), false, `${relPath} should be removed`);
    }

    const second = syncMaplibreWorker(dir);
    assert.equal(second.copied, false, 'second sync should be a no-op when hash matches');
    assert.deepEqual(second.removed, []);

    const parity = verifyMaplibreWorker(dir);
    assert.equal(parity.ok, true);
    assert.equal(parity.sourceHash, parity.targetHash);
    assert.deepEqual(parity.errors, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('verifyMaplibreWorker rejects SHA-256 mismatch, missing target, and obsolete artifacts', () => {
  const dir = makeTempFixture();
  try {
    writeFileSync(join(dir, SOURCE_WORKER_REL_PATH), 'v6.23.1 worker', 'utf8');

    // Missing target worker
    const missingResult = verifyMaplibreWorker(dir);
    assert.equal(missingResult.ok, false);
    assert.ok(missingResult.errors.some((e) => e.includes('Missing synced worker')));

    // Mismatched hash
    writeFileSync(join(dir, TARGET_WORKER_REL_PATH), 'v6.15.0 stale worker', 'utf8');
    const mismatchResult = verifyMaplibreWorker(dir);
    assert.equal(mismatchResult.ok, false);
    assert.ok(mismatchResult.errors.some((e) => e.includes('SHA-256 mismatch')));

    // Matching hash but obsolete file lingers
    syncMaplibreWorker(dir);
    writeFileSync(join(dir, 'public/maplibre-gl-shared.mjs'), 'stale shared', 'utf8');
    const obsoleteResult = verifyMaplibreWorker(dir);
    assert.equal(obsoleteResult.ok, false);
    assert.deepEqual(obsoleteResult.obsoletePresent, ['public/maplibre-gl-shared.mjs']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
