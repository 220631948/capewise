/**
 * ============================================================
 * FILE: src/server/__tests__/serverMiddleware.contract.test.ts
 * PURPOSE:
 *   In-process HTTP contract tests exercising the real Express middleware stack
 *   exported by `createApp()` in `server.ts` on an ephemeral loopback port (`0`):
 *   CORS allowlist/rejection, representative `express-rate-limit` 429 responses
 *   with per-app isolation, `413 payload_too_large`, malformed JSON `400 invalid_json`,
 *   `res.headersSent` passthrough, and production `500` error redaction.
 *
 * RESPONSIBILITIES:
 *   - Prove importing `server.ts` triggers zero socket binds, zero Vite startups,
 *     and zero process exits
 *   - Verify CORS preflight and simple requests for allowed prod/dev/custom origins
 *     and rejection of disallowed origins
 *   - Verify HTTP 429 responses on `impersonateLimiter`, `geminiLimiter`,
 *     `adminWriteLimiter`, and `billingLimiter`, plus per-app counter isolation
 *   - Verify `413 payload_too_large`, `400 invalid_json`, `res.headersSent`
 *     passthrough, and production `500` redaction in the global error middleware
 *
 * ARCHITECTURE ROLE:
 *   Fast in-process backend integration suite auto-discovered by
 *   `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - startTestApp(): binds `createApp({ mountFrontend: false, ... })` on `127.0.0.1:0`
 *   - sendRequest(): zero-keep-alive `node:http` client helper
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http
 *   - ../../../server.ts (`createApp`, `isDirectCliExecution`)
 *
 * DATA FLOW:
 *   Input:  Real HTTP requests over loopback to an in-process Express instance
 *   Output: Status codes, response headers, and JSON payloads verified against contracts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial in-process middleware contract test suite enabled by
 *     extracting `createApp()` and guarding the `server.ts` CLI entrypoint.
 *
 * AI AGENT NOTES:
 *   - Always call `close()` in `finally` / `after` so `tsx --test` exits promptly.
 *   - Keep `mountFrontend: false` and `runStartupChecks: false` so tests never
 *     start Vite or schedule Firestore health timers.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp, isDirectCliExecution, type CreateAppOptions } from '../../../server.ts';

interface HttpResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

async function startTestApp(options: CreateAppOptions = {}) {
  const created = await createApp({
    mountFrontend: false,
    runStartupChecks: false,
    enableSessionCachePruning: false,
    ...options,
  });

  await new Promise<void>((resolve, reject) => {
    created.httpServer.once('error', reject);
    created.httpServer.listen(0, '127.0.0.1', () => {
      created.httpServer.off('error', reject);
      resolve();
    });
  });

  const addr = created.httpServer.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    ...created,
    port: addr.port,
    baseUrl,
  };
}

function sendRequest(
  baseUrl: string,
  path: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {}
): Promise<HttpResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      `${baseUrl}${path}`,
      {
        method: options.method ?? 'GET',
        headers: options.headers,
        agent: false,
        timeout: 15000,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body,
          });
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`Request timed out: ${path}`)));
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

describe('server.ts createApp() lifecycle & entrypoint guard', () => {
  test('importing server.ts does not treat test runner as CLI entrypoint and createApp does not bind a port', async () => {
    assert.equal(isDirectCliExecution(), false, 'test runner must not be treated as direct CLI execution');

    const created = await createApp({ mountFrontend: false });
    try {
      assert.equal(created.httpServer.listening, false, 'createApp() must not call httpServer.listen()');
    } finally {
      await created.close();
    }
  });
});

describe('server.ts CORS middleware contract', () => {
  test('allows production Hosting origin with credentials on preflight and GET', async () => {
    const srv = await startTestApp({ nodeEnv: 'production' });
    try {
      const origin = 'https://capewise-fd-dev.web.app';
      const preflight = await sendRequest(srv.baseUrl, '/api/health', {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'GET',
        },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers['access-control-allow-origin'], origin);
      assert.equal(preflight.headers['access-control-allow-credentials'], 'true');

      const getRes = await sendRequest(srv.baseUrl, '/api/health', {
        method: 'GET',
        headers: { Origin: origin },
      });
      assert.equal(getRes.status, 200);
      assert.equal(getRes.headers['access-control-allow-origin'], origin);
      assert.equal(getRes.headers['access-control-allow-credentials'], 'true');
    } finally {
      await srv.close();
    }
  });

  test('allows loopback dev origin in development without credentials and rejects it in production', async () => {
    const devOrigin = 'http://localhost:5173';

    const devSrv = await startTestApp({ nodeEnv: 'development' });
    try {
      const res = await sendRequest(devSrv.baseUrl, '/api/health', {
        headers: { Origin: devOrigin },
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers['access-control-allow-origin'], devOrigin);
      assert.equal(res.headers['access-control-allow-credentials'], undefined);
    } finally {
      await devSrv.close();
    }

    const prodSrv = await startTestApp({ nodeEnv: 'production' });
    try {
      const res = await sendRequest(prodSrv.baseUrl, '/api/health', {
        headers: { Origin: devOrigin },
      });
      assert.equal(res.status, 500);
      assert.equal(res.headers['access-control-allow-origin'], undefined);
      assert.equal(res.headers['access-control-allow-credentials'], undefined);
      const payload = JSON.parse(res.body) as { error?: string };
      assert.equal(payload.error, 'Internal server error');
    } finally {
      await prodSrv.close();
    }
  });

  test('allows explicit corsOriginsEnv with credentials and rejects unlisted origins', async () => {
    const srv = await startTestApp({
      nodeEnv: 'production',
      corsOriginsEnv: 'https://partner.example.com',
    });
    try {
      const allowed = await sendRequest(srv.baseUrl, '/api/health', {
        headers: { Origin: 'https://partner.example.com' },
      });
      assert.equal(allowed.status, 200);
      assert.equal(allowed.headers['access-control-allow-origin'], 'https://partner.example.com');
      assert.equal(allowed.headers['access-control-allow-credentials'], 'true');

      const blocked = await sendRequest(srv.baseUrl, '/api/health', {
        headers: { Origin: 'https://evil.example.com' },
      });
      assert.equal(blocked.status, 500);
      assert.equal(blocked.headers['access-control-allow-origin'], undefined);
      assert.equal(blocked.headers['access-control-allow-credentials'], undefined);
    } finally {
      await srv.close();
    }
  });
});

describe('server.ts express-rate-limit 429 contracts & per-app isolation', () => {
  test('adminWriteLimiter returns 429 after 10 requests and does not leak to a fresh app instance', async () => {
    const srv1 = await startTestApp({ nodeEnv: 'production' });
    try {
      for (let i = 0; i < 10; i++) {
        const res = await sendRequest(srv1.baseUrl, '/api/tenants/branding', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        assert.notEqual(res.status, 429, `request ${i + 1} should not be rate-limited yet`);
      }

      const limited = await sendRequest(srv1.baseUrl, '/api/tenants/branding', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(limited.status, 429);
      const payload = JSON.parse(limited.body) as { success?: boolean; code?: string; error?: string };
      assert.equal(payload.success, false);
      assert.equal(payload.code, 'RATE_LIMITED');
      assert.match(payload.error ?? '', /admin write/i);
    } finally {
      await srv1.close();
    }

    // Fresh app instance must have isolated counters
    const srv2 = await startTestApp({ nodeEnv: 'production' });
    try {
      const first = await sendRequest(srv2.baseUrl, '/api/tenants/branding', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.notEqual(first.status, 429, 'fresh createApp() must not inherit rate-limit counts');
    } finally {
      await srv2.close();
    }
  });

  test('geminiLimiter returns 429 with isQuotaExceeded after 60 requests', async () => {
    const srv = await startTestApp({ nodeEnv: 'production' });
    try {
      for (let i = 0; i < 60; i++) {
        const res = await sendRequest(srv.baseUrl, '/api/agent/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        assert.notEqual(res.status, 429, `request ${i + 1} should not be rate-limited yet`);
      }

      const limited = await sendRequest(srv.baseUrl, '/api/agent/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(limited.status, 429);
      const payload = JSON.parse(limited.body) as { error?: string; isQuotaExceeded?: boolean };
      assert.equal(payload.isQuotaExceeded, true);
      assert.match(payload.error ?? '', /Gemini AI/i);
    } finally {
      await srv.close();
    }
  });

  test('billingLimiter returns 429 after 60 requests', async () => {
    const srv = await startTestApp({ nodeEnv: 'production' });
    try {
      for (let i = 0; i < 60; i++) {
        const res = await sendRequest(srv.baseUrl, '/api/billing/subscription', {
          method: 'GET',
        });
        assert.notEqual(res.status, 429, `request ${i + 1} should not be rate-limited yet`);
      }

      const limited = await sendRequest(srv.baseUrl, '/api/billing/subscription', {
        method: 'GET',
      });
      assert.equal(limited.status, 429);
      const payload = JSON.parse(limited.body) as { success?: boolean; code?: string; error?: string };
      assert.equal(payload.success, false);
      assert.equal(payload.code, 'RATE_LIMITED');
      assert.match(payload.error ?? '', /billing/i);
    } finally {
      await srv.close();
    }
  });

  test('impersonateLimiter returns 429 after 200 requests', async () => {
    const srv = await startTestApp({ nodeEnv: 'production' });
    try {
      for (let i = 0; i < 200; i++) {
        const res = await sendRequest(srv.baseUrl, '/api/impersonate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        assert.notEqual(res.status, 429, `request ${i + 1} should not be rate-limited yet`);
      }

      const limited = await sendRequest(srv.baseUrl, '/api/impersonate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(limited.status, 429);
      const payload = JSON.parse(limited.body) as { error?: string };
      assert.match(payload.error ?? '', /impersonation/i);
    } finally {
      await srv.close();
    }
  });
});

describe('server.ts global error handler contracts', () => {
  test('returns 413 payload_too_large for oversized JSON bodies and 400 invalid_json for malformed JSON', async () => {
    const srv = await startTestApp({ nodeEnv: 'production' });
    try {
      const oversizedPayload = JSON.stringify({ data: 'x'.repeat(150 * 1024) });
      const tooLarge = await sendRequest(srv.baseUrl, '/api/places/nearbySearch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: oversizedPayload,
      });
      assert.equal(tooLarge.status, 413);
      assert.deepEqual(JSON.parse(tooLarge.body), {
        error: 'payload_too_large',
        detail: 'Request body exceeds the size limit.',
      });

      const malformed = await sendRequest(srv.baseUrl, '/api/places/nearbySearch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{not valid json',
      });
      assert.equal(malformed.status, 400);
      assert.deepEqual(JSON.parse(malformed.body), {
        error: 'invalid_json',
        detail: 'Request body is not valid JSON.',
      });
    } finally {
      await srv.close();
    }
  });

  test('redacts internal 500 error messages in production while preserving detail in development', async () => {
    const secretDetail = 'internal-upstream-diagnostic-detail';

    const prodSrv = await startTestApp({
      nodeEnv: 'production',
      onBeforeErrorHandlers: (app) => {
        app.get('/__test/boom', (_req, _res, next) => {
          next(new Error(secretDetail));
        });
      },
    });
    try {
      const res = await sendRequest(prodSrv.baseUrl, '/__test/boom');
      assert.equal(res.status, 500);
      assert.deepEqual(JSON.parse(res.body), { error: 'Internal server error' });
      assert.equal(res.body.includes(secretDetail), false);
    } finally {
      await prodSrv.close();
    }

    const devSrv = await startTestApp({
      nodeEnv: 'development',
      onBeforeErrorHandlers: (app) => {
        app.get('/__test/boom', (_req, _res, next) => {
          next(new Error(secretDetail));
        });
      },
    });
    try {
      const res = await sendRequest(devSrv.baseUrl, '/__test/boom');
      assert.equal(res.status, 500);
      assert.deepEqual(JSON.parse(res.body), { error: secretDetail });
    } finally {
      await devSrv.close();
    }
  });

  test('delegates via next(err) when res.headersSent is already true without crashing', async () => {
    const srv = await startTestApp({
      nodeEnv: 'production',
      onBeforeErrorHandlers: (app) => {
        app.get('/__test/headers-sent', (_req, res, next) => {
          res.status(202);
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.end('already-sent');
          next(new Error('late-failure-after-headers-sent'));
        });
      },
    });
    try {
      const res = await sendRequest(srv.baseUrl, '/__test/headers-sent');
      assert.equal(res.status, 202);
      assert.equal(res.body, 'already-sent');
      assert.equal(res.body.includes('Internal server error'), false);

      // Verify server remains healthy after headersSent error passthrough
      const health = await sendRequest(srv.baseUrl, '/api/health');
      assert.equal(health.status, 200);
    } finally {
      await srv.close();
    }
  });
});
