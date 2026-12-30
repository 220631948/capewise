/**
 * ============================================================
 * FILE: scripts/qa/storage-rules-emulator-runner.mjs
 * PURPOSE:
 *   Isolated Firebase Storage Emulator runner for `storage.rules` tests.
 *   Allocates an ephemeral localhost port (or reuses an externally provided
 *   `FIREBASE_STORAGE_EMULATOR_HOST`), writes a temporary Storage-only
 *   Firebase config under `os.tmpdir()`, executes `scripts/qa/storage-rules-suite.mjs`
 *   via `firebase emulators:exec --only storage`, and guarantees clean teardown
 *   without conflicting with Firestore rules tests (`npm run test:rules`).
 *
 * RESPONSIBILITIES:
 *   - Reuse `FIREBASE_STORAGE_EMULATOR_HOST` when already configured
 *   - Allocate an ephemeral `127.0.0.1` port via `node:net` for isolated runs
 *   - Write a temporary Storage-only config in `os.tmpdir()` and clean it up
 *     on exit, SIGINT, and SIGTERM
 *   - Locate `firebase` on PATH (or fall back to `npx --yes firebase-tools`)
 *   - Propagate exact child exit code (fail-closed on spawn or emulator errors)
 *
 * ARCHITECTURE ROLE:
 *   Entrypoint for `npm run test:storage-rules` and the blocking `storage-rules`
 *   job in `.github/workflows/ci.yml`.
 *
 * KEY ELEMENTS:
 *   - `allocateEphemeralPort()`: binds `127.0.0.1:0` to obtain a free port
 *   - `resolveFirebaseCommand()`: detects `firebase` CLI or falls back to `npx`
 *   - `runSuiteDirect()` / `runWithIsolatedEmulator()`: execution modes
 *
 * DEPENDENCIES:
 *   - node:child_process, node:fs, node:net, node:os, node:path, node:url
 *   - Firebase CLI (`firebase` on PATH or `npx --yes firebase-tools`) + JDK
 *   - scripts/qa/storage-rules-suite.mjs
 *
 * DATA FLOW:
 *   Input:  `.firebaserc`, `storage.rules`, optional `FIREBASE_STORAGE_EMULATOR_HOST`
 *   Output: TAP test output from `node --test scripts/qa/storage-rules-suite.mjs`;
 *           exit 0 on pass, non-zero on failure or emulator startup error
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial isolated runner for Firebase Storage security rules tests.
 *
 * AI AGENT NOTES:
 *   - Keep the temporary Firebase config outside the repository working tree
 *     (`os.tmpdir()`) so interrupted runs never leave untracked files behind.
 *   - Never use `shell: true` when spawning `firebase` or `node`.
 * ============================================================
 */

import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');
const STORAGE_RULES_PATH = resolve(REPO_ROOT, 'storage.rules');
const SUITE_RELATIVE_PATH = 'scripts/qa/storage-rules-suite.mjs';
const SUITE_ABSOLUTE_PATH = resolve(REPO_ROOT, SUITE_RELATIVE_PATH);

function readProjectId() {
  try {
    const raw = readFileSync(resolve(REPO_ROOT, '.firebaserc'), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed?.projects?.default || 'capewise-fd-dev';
  } catch {
    return 'capewise-fd-dev';
  }
}

function allocateEphemeralPort() {
  return new Promise((resolvePort, rejectPort) => {
    const server = net.createServer();
    server.unref();
    server.on('error', rejectPort);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close((closeErr) => {
        if (closeErr) rejectPort(closeErr);
        else resolvePort(port);
      });
    });
  });
}

function resolveFirebaseCommand() {
  const customBin = process.env.FIREBASE_CLI_BIN?.trim();
  if (customBin) {
    return { command: customBin, prefixArgs: [] };
  }

  const probe = spawnSync('firebase', ['--version'], {
    stdio: 'ignore',
    shell: false,
  });
  if (!probe.error && probe.status === 0) {
    return { command: 'firebase', prefixArgs: [] };
  }

  return { command: 'npx', prefixArgs: ['--yes', 'firebase-tools@15.40.0'] };
}

function runSuiteDirect() {
  return new Promise((resolveExit) => {
    const child = spawn(process.execPath, ['--test', SUITE_ABSOLUTE_PATH], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      shell: false,
    });
    child.on('error', (err) => {
      console.error(`[test:storage-rules] Failed to run test suite: ${err.message}`);
      resolveExit(1);
    });
    child.on('close', (code, signal) => {
      if (signal) {
        console.error(`[test:storage-rules] Test suite terminated by signal ${signal}`);
        resolveExit(1);
        return;
      }
      resolveExit(code ?? 1);
    });
  });
}

async function runWithIsolatedEmulator() {
  const projectId = readProjectId();
  const port = await allocateEphemeralPort();
  const tempDir = mkdtempSync(join(tmpdir(), 'capewise-storage-rules-'));
  const tempConfigPath = join(tempDir, 'firebase.storage-only.json');

  const cleanup = () => {
    try {
      rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup of temp directory
    }
  };

  const tempRulesPath = join(tempDir, 'storage.rules');
  copyFileSync(STORAGE_RULES_PATH, tempRulesPath);

  const config = {
    storage: {
      rules: 'storage.rules',
    },
    emulators: {
      storage: {
        host: '127.0.0.1',
        port,
      },
      ui: {
        enabled: false,
      },
      singleProjectMode: true,
    },
  };

  writeFileSync(tempConfigPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');

  const { command, prefixArgs } = resolveFirebaseCommand();
  const suiteCommand = `node --test ${SUITE_RELATIVE_PATH}`;
  const args = [
    ...prefixArgs,
    'emulators:exec',
    '--config',
    tempConfigPath,
    '--only',
    'storage',
    '--project',
    projectId,
    suiteCommand,
  ];

  console.log(
    `[test:storage-rules] Starting isolated Storage Emulator on 127.0.0.1:${port} (project: ${projectId})...`,
  );

  return new Promise((resolveExit) => {
    const child = spawn(command, args, {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      shell: false,
    });

    const handleSignal = (sig) => {
      if (!child.killed) {
        child.kill(sig);
      }
      cleanup();
      process.exit(128 + (sig === 'SIGINT' ? 2 : 15));
    };

    process.once('SIGINT', handleSignal);
    process.once('SIGTERM', handleSignal);

    child.on('error', (err) => {
      process.removeListener('SIGINT', handleSignal);
      process.removeListener('SIGTERM', handleSignal);
      cleanup();
      console.error(`[test:storage-rules] Failed to spawn Firebase CLI (${command}): ${err.message}`);
      resolveExit(1);
    });

    child.on('close', (code, signal) => {
      process.removeListener('SIGINT', handleSignal);
      process.removeListener('SIGTERM', handleSignal);
      cleanup();
      if (signal) {
        console.error(`[test:storage-rules] Emulator process terminated by signal ${signal}`);
        resolveExit(1);
        return;
      }
      resolveExit(code ?? 1);
    });
  });
}

async function main() {
  if (process.env.FIREBASE_STORAGE_EMULATOR_HOST?.trim()) {
    console.log(
      `[test:storage-rules] Using existing FIREBASE_STORAGE_EMULATOR_HOST=${process.env.FIREBASE_STORAGE_EMULATOR_HOST}`,
    );
    const code = await runSuiteDirect();
    process.exit(code);
  }

  const code = await runWithIsolatedEmulator();
  process.exit(code);
}

main().catch((err) => {
  console.error(`[test:storage-rules] Unexpected error: ${err?.message || err}`);
  process.exit(1);
});
