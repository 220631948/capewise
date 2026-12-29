/**
 * ============================================================
 * FILE: scripts/qa/storage-rules-emulator-runner.mjs
 * PURPOSE:
 *   Self-contained runner for the Firebase Storage security rules test suite
 *   (`scripts/qa/storage-rules-suite.mjs`). Boots an isolated Firebase Storage
 *   emulator on an ephemeral port using a minimal temporary config containing
 *   only `storage.rules`, executes `node --test`, and cleans up cleanly.
 *
 * RESPONSIBILITIES:
 *   - Reuse an already-running Storage emulator when `FIREBASE_STORAGE_EMULATOR_HOST`
 *     is set in the environment
 *   - Allocate a free local TCP port to avoid port 9199 collisions locally or in CI
 *   - Generate and remove a minimal temporary Firebase config pointing to `storage.rules`
 *   - Invoke `firebase emulators:exec --only storage` (falling back to `npx --yes firebase-tools@13`)
 *   - Propagate exact test exit codes fail-closed
 *
 * ARCHITECTURE ROLE:
 *   Entry point for `npm run test:storage-rules` and CI job `jobs.storage-rules`.
 *   Kept independent from `scripts/qa/rules-emulator-harness.mjs` (Firestore-only)
 *   so Storage rules tests remain fast, modular, and free of Firestore/Auth overhead.
 *
 * KEY ELEMENTS:
 *   - `allocateFreePort()`: binds ephemeral `127.0.0.1:0` port
 *   - `resolveFirebaseCommand()`: uses `firebase` on PATH or `npx --yes firebase-tools@13`
 *   - `main()`: runs inner suite directly or under `emulators:exec --only storage`
 *
 * DEPENDENCIES:
 *   - `node:child_process`, `node:fs`, `node:net`, `node:path`, `node:url`
 *   - `firebase` CLI (or `npx`) + Java runtime for the Firebase Storage emulator
 *
 * DATA FLOW:
 *   Input:  `storage.rules` + `.firebaserc` (optional project fallback)
 *   Output: Test output from `scripts/qa/storage-rules-suite.mjs`; exit 0 on pass, non-zero on failure
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to run `storage.rules` emulator tests cleanly both
 *     locally and in GitHub Actions CI.
 * ============================================================
 */

import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');
const SUITE_PATH = resolve(dirname(__filename), 'storage-rules-suite.mjs');
const TMP_CONFIG = resolve(REPO_ROOT, `.storage-rules-emulator.${process.pid}.firebase.json`);

function resolveProjectId() {
  try {
    const rc = JSON.parse(readFileSync(resolve(REPO_ROOT, '.firebaserc'), 'utf8'));
    return rc?.projects?.default || 'capewise-fd-dev';
  } catch {
    return 'capewise-fd-dev';
  }
}

function allocateFreePort() {
  return new Promise((res, rej) => {
    const srv = net.createServer();
    srv.on('error', rej);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      srv.close(() => res(port));
    });
  });
}

function resolveFirebaseCommand() {
  const probe = spawnSync('firebase', ['--version'], { stdio: 'ignore' });
  if (probe.status === 0) {
    return { bin: 'firebase', prefixArgs: [] };
  }
  return { bin: 'npx', prefixArgs: ['--yes', 'firebase-tools@15'] };
}

function runSuiteDirect() {
  const result = spawnSync(process.execPath, ['--test', SUITE_PATH], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
  if (result.error) {
    console.error(`[test:storage-rules] Failed to run test suite: ${result.error.message}`);
    return 1;
  }
  if (result.signal) {
    console.error(`[test:storage-rules] Terminated by signal ${result.signal}`);
    return 1;
  }
  return result.status ?? 1;
}

function cleanupTempConfig() {
  try {
    rmSync(TMP_CONFIG, { force: true });
  } catch {
    // Best-effort cleanup
  }
}

async function main() {
  // Reuse an already-running Storage emulator if provided by the caller.
  if (process.env.FIREBASE_STORAGE_EMULATOR_HOST) {
    process.exit(runSuiteDirect());
  }

  let port;
  try {
    port = await allocateFreePort();
  } catch (err) {
    console.error(`[test:storage-rules] Could not allocate a free port: ${err.message}`);
    process.exit(2);
  }

  const config = {
    storage: { rules: 'storage.rules' },
    emulators: {
      storage: { host: '127.0.0.1', port },
      ui: { enabled: false },
      singleProjectMode: true,
    },
  };

  try {
    writeFileSync(TMP_CONFIG, JSON.stringify(config, null, 2));
  } catch (err) {
    console.error(`[test:storage-rules] Could not write temporary config: ${err.message}`);
    process.exit(2);
  }

  process.on('SIGINT', () => {
    cleanupTempConfig();
    process.exit(130);
  });
  process.on('SIGTERM', () => {
    cleanupTempConfig();
    process.exit(143);
  });

  const projectId = resolveProjectId();
  const { bin, prefixArgs } = resolveFirebaseCommand();
  const testCmd = `"${process.execPath}" --test "${SUITE_PATH}"`;
  const args = [
    ...prefixArgs,
    'emulators:exec',
    '-c',
    TMP_CONFIG,
    '--only',
    'storage',
    '--project',
    projectId,
    testCmd,
  ];

  const exitCode = await new Promise((res) => {
    const child = spawn(bin, args, {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
    child.on('error', (err) => {
      console.error(`[test:storage-rules] Failed to spawn ${bin}: ${err.message}`);
      res(2);
    });
    child.on('close', (code, signal) => {
      if (signal) {
        console.error(`[test:storage-rules] Emulator process terminated by signal ${signal}`);
        res(1);
        return;
      }
      res(code ?? 1);
    });
  });

  cleanupTempConfig();
  process.exit(exitCode);
}

main();
