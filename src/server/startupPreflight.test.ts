/**
 * ============================================================
 * FILE: src/server/startupPreflight.test.ts
 * PURPOSE:
 *   End-to-end startup preflight regression tests verifying that
 *   `server.ts` fails fast before binding `PORT` in production when
 *   required secrets or Firebase credentials are missing or invalid.
 *
 * RESPONSIBILITIES:
 *   - Verify `startServer` exits non-zero before binding `PORT` when
 *     `AUDIT_IP_SALT` is unset or set to the weak default salt
 *   - Verify `startServer` exits non-zero before binding `PORT` when
 *     `MAPS_MEDIA_SIGNING_SECRET` is unset
 *   - Verify `startServer` exits non-zero before binding `PORT` when
 *     `FIREBASE_SERVICE_ACCOUNT_KEY` is malformed
 *
 * ARCHITECTURE ROLE:
 *   Node test runner (`tsx --test`) regression suite for production
 *   startup fail-fast checks in `server.ts`.
 *
 * KEY ELEMENTS:
 *   - spawnProductionServer — launches `server.ts` with isolated env and
 *     asserts non-zero exit without ever printing the listening banner
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:net
 *
 * DATA FLOW:
 *   Input: Isolated production env dictionaries with specific missing/invalid vars
 *   Output: Child process exit code and captured stdout/stderr assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to verify production startup preflight fail-fast behavior.
 *
 * AI AGENT NOTES:
 *   - Never use real secrets or external hosts in test fixtures.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve())),
  );
  return address.port;
}

async function runServerExpectFailure(
  envOverrides: Record<string, string | null>,
): Promise<{ exitCode: number | null; output: string }> {
  const port = await freePort();
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: 'production',
    PORT: String(port),
    AUDIT_IP_SALT: 'test-audit-ip-salt-preflight',
    MAPS_MEDIA_SIGNING_SECRET: 'test-maps-media-signing-secret-preflight',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:1',
    GCE_METADATA_HOST: '127.0.0.1:1',
  };
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === null) {
      delete env[k];
    } else {
      env[k] = v;
    }
  }

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
      cwd: process.cwd(),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout?.on('data', (chunk) => {
      output += chunk.toString();
    });
    child.stderr?.on('data', (chunk) => {
      output += chunk.toString();
    });

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Server did not abort within timeout. Output:\n${output}`));
    }, 30_000);

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, output });
    });
  });
}

describe('server.ts production startup preflight', () => {
  test('aborts before binding PORT when AUDIT_IP_SALT is missing', { timeout: 35_000 }, async () => {
    const result = await runServerExpectFailure({ AUDIT_IP_SALT: null });
    assert.notEqual(result.exitCode, 0, `expected non-zero exit code; output:\n${result.output}`);
    assert.match(result.output, /AUDIT_IP_SALT/);
    assert.equal(result.output.includes('Server running on http://localhost:'), false);
  });

  test('aborts before binding PORT when AUDIT_IP_SALT is the default weak salt', { timeout: 35_000 }, async () => {
    const result = await runServerExpectFailure({ AUDIT_IP_SALT: 'capewise-audit-salt-v1' });
    assert.notEqual(result.exitCode, 0, `expected non-zero exit code; output:\n${result.output}`);
    assert.match(result.output, /AUDIT_IP_SALT/);
    assert.equal(result.output.includes('Server running on http://localhost:'), false);
  });

  test('aborts before binding PORT when MAPS_MEDIA_SIGNING_SECRET is unset', { timeout: 35_000 }, async () => {
    const result = await runServerExpectFailure({ MAPS_MEDIA_SIGNING_SECRET: null });
    assert.notEqual(result.exitCode, 0, `expected non-zero exit code; output:\n${result.output}`);
    assert.match(result.output, /MAPS_MEDIA_SIGNING_SECRET/);
    assert.equal(result.output.includes('Server running on http://localhost:'), false);
  });

  test('aborts before binding PORT when FIREBASE_SERVICE_ACCOUNT_KEY is malformed', { timeout: 35_000 }, async () => {
    const result = await runServerExpectFailure({
      FIREBASE_SERVICE_ACCOUNT_KEY: '{not-valid-json',
    });
    assert.notEqual(result.exitCode, 0, `expected non-zero exit code; output:\n${result.output}`);
    assert.match(result.output, /FIREBASE_SERVICE_ACCOUNT_KEY/);
    assert.equal(result.output.includes('Server running on http://localhost:'), false);
  });
});
