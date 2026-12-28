/**
 * ============================================================
 * FILE: src/server/http/fetchWithTimeout.test.ts
 * PURPOSE:
 *   Unit and runtime integration tests for fetchWithTimeout,
 *   UpstreamTimeoutError, and redacted HTTP 504 handling in sendSafeError.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  fetchWithTimeout,
  UpstreamTimeoutError,
  isUpstreamTimeoutError,
  PROVIDER_TIMEOUT_MS,
} from './fetchWithTimeout';
import { sendSafeError } from './sendSafeError';

function createMockRes() {
  const state: { status: number; body: Record<string, unknown> | null } = {
    status: 0,
    body: null,
  };
  const res = {
    status(code: number) {
      state.status = code;
      return this;
    },
    json(payload: Record<string, unknown>) {
      state.body = payload;
      return this;
    },
  };
  return { res: res as unknown as import('express').Response, state };
}

describe('fetchWithTimeout', () => {
  let server: http.Server | null = null;
  const origNodeEnv = process.env.NODE_ENV;

  afterEach(async () => {
    process.env.NODE_ENV = origNodeEnv;
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
      server = null;
    }
  });

  it('resolves normally when upstream responds within timeout budget', async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;

    const response = await fetchWithTimeout(`http://127.0.0.1:${port}/fast`, {
      provider: 'google_maps',
      timeoutMs: 2000,
    });
    assert.strictEqual(response.status, 200);
    const data = await response.json();
    assert.deepStrictEqual(data, { ok: true });
  });

  it('aborts slow upstream requests at timeoutMs and throws UpstreamTimeoutError (504)', async () => {
    server = http.createServer((_req, res) => {
      const timer = setTimeout(() => {
        res.writeHead(200);
        res.end('too late');
      }, 2000);
      timer.unref();
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;

    const started = Date.now();
    await assert.rejects(
      () =>
        fetchWithTimeout(`http://127.0.0.1:${port}/slow`, {
          provider: 'open_meteo',
          timeoutMs: 80,
        }),
      (err: unknown) => {
        assert.ok(err instanceof UpstreamTimeoutError);
        assert.strictEqual(isUpstreamTimeoutError(err), true);
        assert.strictEqual(err.code, 'UPSTREAM_TIMEOUT');
        assert.strictEqual(err.status, 504);
        assert.strictEqual(err.provider, 'open_meteo');
        assert.strictEqual(err.timeoutMs, 80);
        return true;
      }
    );
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 1000, `Expected fast abort near 80ms, got ${elapsed}ms`);
  });

  it('maps UpstreamTimeoutError to redacted HTTP 504 JSON in sendSafeError under production', () => {
    process.env.NODE_ENV = 'production';
    const { res, state } = createMockRes();
    const err = new UpstreamTimeoutError('google_places', 8000);

    sendSafeError(res, err);

    assert.strictEqual(state.status, 504);
    assert.strictEqual(state.body?.code, 'UPSTREAM_TIMEOUT');
    assert.strictEqual(state.body?.error, 'Upstream service timed out. Please try again.');
    assert.ok(!String(state.body?.error).includes('google_places'));
  });

  it('exposes bounded per-provider timeout budgets between 8s and 10s', () => {
    for (const [provider, budget] of Object.entries(PROVIDER_TIMEOUT_MS)) {
      assert.ok(
        budget >= 8_000 && budget <= 10_000,
        `Expected provider ${provider} budget in [8000, 10000], got ${budget}`
      );
    }
  });
});
