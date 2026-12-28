/**
 * ============================================================
 * FILE: scripts/smoke-test-deployment.test.ts
 * PURPOSE:
 *   Automated verification for scripts/smoke-test-deployment.ts against
 *   a local mock HTTP server, proving that the smoke test exits 0 when
 *   healthy and exits non-zero if /api/ready returns 503, hasAdmin is
 *   false, or /api/auth/status fails.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { describe, test } from 'node:test';

interface MockScenario {
  hasAdmin: boolean;
  readyStatus: number;
  authStatus: number;
}

async function runSmokeAgainstMock(scenario: MockScenario): Promise<{
  exitCode: number | null;
  stdout: string;
  stderr: string;
}> {
  const server = http.createServer((req, res) => {
    const url = req.url || '/';

    if (req.method === 'GET' && url === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          timestamp: new Date().toISOString(),
          mode: 'production',
          hasAdmin: scenario.hasAdmin,
        })
      );
      return;
    }

    if (req.method === 'GET' && url === '/api/ready') {
      res.writeHead(scenario.readyStatus, { 'Content-Type': 'application/json' });
      if (scenario.readyStatus === 200) {
        res.end(JSON.stringify({ status: 'ready', checks: { firebaseAdmin: true } }));
      } else {
        res.end(
          JSON.stringify({
            status: 'not_ready',
            reason: 'firebase_admin_not_initialized',
          })
        );
      }
      return;
    }

    if (req.method === 'GET' && url === '/api/auth/status') {
      res.writeHead(scenario.authStatus, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify(
          scenario.authStatus === 200 ? { status: 'ok' } : { error: 'Firestore down' }
        )
      );
      return;
    }

    if (req.method === 'GET' && url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><html><head><title>CapeWise</title></head><body><div id="root"></div></body></html>');
      return;
    }

    if (req.method === 'POST' && url === '/api/places/nearbySearch') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        const parsed = JSON.parse(body || '{}') as {
          center?: [number, number];
          radiusMeters?: number;
        };
        if (parsed.center?.[0] === 0 && parsed.center?.[1] === 0) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ code: 'spatial_threshold_failure' }));
          return;
        }
        if (parsed.radiusMeters === 500) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ code: 'invalid_radius' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            places: [
              {
                id: 'place-1',
                name: 'Cape Town Clinic',
                location: [18.4241, -33.9249],
              },
            ],
          })
        );
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as { port: number }).port;
  const host = `http://127.0.0.1:${port}`;

  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/smoke-test-deployment.ts'], {
        env: {
          ...process.env,
          AZURE_API_HOST: host,
          FIREBASE_SPA_HOST: host,
          SMOKE_MAX_RETRIES: '1',
          SMOKE_INITIAL_DELAY_MS: '10',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d) => {
        stdout += d.toString();
      });
      child.stderr.on('data', (d) => {
        stderr += d.toString();
      });
      child.on('error', reject);
      child.on('close', (exitCode) => resolve({ exitCode, stdout, stderr }));
    });
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('smoke-test-deployment.ts readiness and auth assertions', () => {
  test('exits 0 when /api/health hasAdmin=true, /api/ready=200, and /api/auth/status=200', async () => {
    const res = await runSmokeAgainstMock({
      hasAdmin: true,
      readyStatus: 200,
      authStatus: 200,
    });
    assert.strictEqual(res.exitCode, 0, `Expected exit 0, got ${res.exitCode}\n${res.stdout}\n${res.stderr}`);
  });

  test('exits non-zero when /api/ready returns 503', async () => {
    const res = await runSmokeAgainstMock({
      hasAdmin: true,
      readyStatus: 503,
      authStatus: 200,
    });
    assert.notStrictEqual(res.exitCode, 0);
    assert.ok(res.stderr.includes('/api/ready'), `Expected /api/ready failure in stderr: ${res.stderr}`);
  });

  test('exits non-zero when /api/health reports hasAdmin=false', async () => {
    const res = await runSmokeAgainstMock({
      hasAdmin: false,
      readyStatus: 200,
      authStatus: 200,
    });
    assert.notStrictEqual(res.exitCode, 0);
    assert.ok(res.stderr.includes('hasAdmin'), `Expected hasAdmin failure in stderr: ${res.stderr}`);
  });

  test('exits non-zero when /api/auth/status fails with 500', async () => {
    const res = await runSmokeAgainstMock({
      hasAdmin: true,
      readyStatus: 200,
      authStatus: 500,
    });
    assert.notStrictEqual(res.exitCode, 0);
    assert.ok(res.stderr.includes('/api/auth/status'), `Expected /api/auth/status failure in stderr: ${res.stderr}`);
  });
});
