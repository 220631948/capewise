/**
 * ============================================================
 * FILE: src/server/corsConfig.test.ts
 * PURPOSE:
 *   Regression tests for `src/server/corsConfig.ts` verifying production
 *   rejection of localhost dev origins, credentialed acceptance of trusted
 *   production and `CORS_ORIGINS` origins, non-credentialed dev-origin access
 *   outside production, and no-Origin passthrough.
 *
 * RESPONSIBILITIES:
 *   - Unit-test `parseExtraCorsOrigins`, `getDevCorsOrigins`, and
 *     `createApiCorsOptionsDelegate` across production and development modes
 *   - HTTP-test the delegate wired into `express` + `cors` middleware on an
 *     ephemeral loopback server for both `OPTIONS` preflight and `GET` requests
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test security regression suite included in `npm run test:quality`.
 *
 * KEY ELEMENTS:
 *   - Production rejection of `http://localhost:3000` and all dev origins
 *   - Production credentialed acceptance of Firebase Hosting origins and
 *     explicit `CORS_ORIGINS` overrides
 *   - Development non-credentialed acceptance of `devOrigins`
 *   - No-Origin request passthrough
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http
 *   - express, cors
 *   - ./corsConfig.ts
 *
 * DATA FLOW:
 *   Input:  Simulated HTTP requests with varying `Origin` headers and env configs
 *   Output: Verified HTTP status codes and CORS response headers
 *
 * CHANGE NOTES:
 *   - Added as regression coverage for gating dev CORS origins and per-origin
 *     credentials enforcement.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic and offline (ephemeral localhost port 0 only).
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import cors from 'cors';
import type { CorsOptions } from 'cors';
import {
  CORS_ALLOWED_HEADERS,
  CORS_ALLOWED_METHODS,
  CORS_EXPOSED_HEADERS,
  CORS_MAX_AGE_SECONDS,
  CORS_ORIGIN_BLOCKED_CODE,
  CorsOriginBlockedError,
  PRODUCTION_CORS_ORIGINS,
  createApiCorsOptionsDelegate,
  getDevCorsOrigins,
  isCorsOriginBlockedError,
  parseExtraCorsOrigins,
} from './corsConfig.ts';

function evaluateDelegate(
  delegate: ReturnType<typeof createApiCorsOptionsDelegate>,
  origin?: string,
): Promise<{ err: Error | null; options?: CorsOptions }> {
  return new Promise((resolve) => {
    const req = {
      method: 'OPTIONS',
      headers: origin !== undefined ? { origin } : {},
    };
    delegate(req, (err, options) => {
      resolve({ err, options });
    });
  });
}

async function withCorsTestServer(
  config: Parameters<typeof createApiCorsOptionsDelegate>[0],
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use('/api', cors(createApiCorsOptionsDelegate(config)));
  app.get('/api/health', (_req, res) => {
    res.status(200).json({ status: 'ok', mode: config.nodeEnv ?? 'development' });
  });
  app.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (isCorsOriginBlockedError(err)) {
        res.status(403).json({
          error: 'Forbidden: CORS origin not allowed',
          code: err.code,
        });
        return;
      }
      const status =
        (err as { status?: number; statusCode?: number }).status ||
        (err as { status?: number; statusCode?: number }).statusCode ||
        500;
      res.status(status).json({ error: err.message });
    },
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test('parseExtraCorsOrigins trims whitespace, ignores empty entries, and drops wildcard *', () => {
  assert.deepEqual(parseExtraCorsOrigins(undefined), []);
  assert.deepEqual(parseExtraCorsOrigins('   ,  , '), []);
  assert.deepEqual(
    parseExtraCorsOrigins(' https://staging.capewise.co.za , , * , https://preview.capewise.co.za '),
    ['https://staging.capewise.co.za', 'https://preview.capewise.co.za'],
  );
});

test('NODE_ENV=production rejects http://localhost:3000 and all devOrigins on OPTIONS and GET', async () => {
  const devOrigins = getDevCorsOrigins(3000);
  assert.ok(devOrigins.includes('http://localhost:3000'));

  await withCorsTestServer({ nodeEnv: 'production', port: 3000 }, async (baseUrl) => {
    for (const origin of devOrigins) {
      const preflight = await fetch(`${baseUrl}/api/health`, {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'GET',
        },
      });
      assert.equal(
        preflight.status,
        403,
        `production OPTIONS must return 403 for ${origin}`,
      );
      assert.equal(
        preflight.headers.get('access-control-allow-origin'),
        null,
        `production OPTIONS must omit ACAO for ${origin}`,
      );
      assert.equal(
        preflight.headers.get('access-control-allow-credentials'),
        null,
        `production OPTIONS must omit ACAC for ${origin}`,
      );

      const getRes = await fetch(`${baseUrl}/api/health`, {
        method: 'GET',
        headers: { Origin: origin },
      });
      assert.equal(
        getRes.status,
        403,
        `production GET must return 403 for ${origin}`,
      );
      assert.equal(
        getRes.headers.get('access-control-allow-origin'),
        null,
        `production GET must omit ACAO for ${origin}`,
      );
      assert.equal(
        getRes.headers.get('access-control-allow-credentials'),
        null,
        `production GET must omit ACAC for ${origin}`,
      );
    }
  });
});

test('NODE_ENV=production accepts exact productionOrigins with credentials: true and preserves CORS headers', async () => {
  await withCorsTestServer({ nodeEnv: 'production', port: 3000 }, async (baseUrl) => {
    for (const origin of PRODUCTION_CORS_ORIGINS) {
      const preflight = await fetch(`${baseUrl}/api/health`, {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'GET',
        },
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
      assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
      assert.equal(
        preflight.headers.get('access-control-allow-methods'),
        CORS_ALLOWED_METHODS.join(','),
      );
      assert.equal(
        preflight.headers.get('access-control-allow-headers'),
        CORS_ALLOWED_HEADERS.join(','),
      );
      assert.equal(
        preflight.headers.get('access-control-max-age'),
        String(CORS_MAX_AGE_SECONDS),
      );

      const getRes = await fetch(`${baseUrl}/api/health`, {
        method: 'GET',
        headers: { Origin: origin },
      });
      assert.equal(getRes.status, 200);
      assert.equal(getRes.headers.get('access-control-allow-origin'), origin);
      assert.equal(getRes.headers.get('access-control-allow-credentials'), 'true');
      assert.equal(
        getRes.headers.get('access-control-expose-headers'),
        CORS_EXPOSED_HEADERS.join(','),
      );
    }
  });
});

test('NODE_ENV=production accepts explicit CORS_ORIGINS with credentials: true and rejects lookalikes', async () => {
  await withCorsTestServer(
    {
      nodeEnv: 'production',
      port: 3000,
      corsOriginsEnv: ' https://preview.capewise.co.za , , * ',
    },
    async (baseUrl) => {
      const allowed = await fetch(`${baseUrl}/api/health`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://preview.capewise.co.za',
          'Access-Control-Request-Method': 'GET',
        },
      });
      assert.equal(allowed.status, 204);
      assert.equal(
        allowed.headers.get('access-control-allow-origin'),
        'https://preview.capewise.co.za',
      );
      assert.equal(allowed.headers.get('access-control-allow-credentials'), 'true');

      for (const badOrigin of [
        'https://capewise-fd-dev.web.app.evil.com',
        'https://preview.capewise.co.za.evil.com',
        'http://localhost.evil.com:3000',
        '*',
      ]) {
        const rejected = await fetch(`${baseUrl}/api/health`, {
          method: 'OPTIONS',
          headers: {
            Origin: badOrigin,
            'Access-Control-Request-Method': 'GET',
          },
        });
        assert.equal(rejected.status, 403);
        assert.equal(rejected.headers.get('access-control-allow-origin'), null);
        assert.equal(rejected.headers.get('access-control-allow-credentials'), null);
      }
    },
  );
});

test('non-production mode allows devOrigins without Access-Control-Allow-Credentials: true', async () => {
  for (const nodeEnv of ['development', undefined]) {
    await withCorsTestServer({ nodeEnv, port: 3456 }, async (baseUrl) => {
      for (const devOrigin of ['http://localhost:3000', 'http://127.0.0.1:3456', 'http://localhost:5173']) {
        const preflight = await fetch(`${baseUrl}/api/health`, {
          method: 'OPTIONS',
          headers: {
            Origin: devOrigin,
            'Access-Control-Request-Method': 'GET',
          },
        });
        assert.equal(preflight.status, 204);
        assert.equal(preflight.headers.get('access-control-allow-origin'), devOrigin);
        assert.equal(preflight.headers.get('access-control-allow-credentials'), null);

        const getRes = await fetch(`${baseUrl}/api/health`, {
          method: 'GET',
          headers: { Origin: devOrigin },
        });
        assert.equal(getRes.status, 200);
        assert.equal(getRes.headers.get('access-control-allow-origin'), devOrigin);
        assert.equal(getRes.headers.get('access-control-allow-credentials'), null);
      }

      // Production origins still receive credentials: true in non-production mode
      const prodRes = await fetch(`${baseUrl}/api/health`, {
        method: 'OPTIONS',
        headers: {
          Origin: PRODUCTION_CORS_ORIGINS[0],
          'Access-Control-Request-Method': 'GET',
        },
      });
      assert.equal(prodRes.status, 204);
      assert.equal(
        prodRes.headers.get('access-control-allow-origin'),
        PRODUCTION_CORS_ORIGINS[0],
      );
      assert.equal(prodRes.headers.get('access-control-allow-credentials'), 'true');

      // Untrusted origins remain rejected in non-production mode
      const untrusted = await fetch(`${baseUrl}/api/health`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://untrusted.example',
          'Access-Control-Request-Method': 'GET',
        },
      });
      assert.equal(untrusted.status, 403);
      assert.equal(untrusted.headers.get('access-control-allow-origin'), null);
      assert.equal(untrusted.headers.get('access-control-allow-credentials'), null);
    });
  }
});

test('requests without an Origin header are allowed in both production and development modes', async () => {
  for (const nodeEnv of ['production', 'development']) {
    const delegate = createApiCorsOptionsDelegate({ nodeEnv, port: 3000 });
    const { err, options } = await evaluateDelegate(delegate, undefined);
    assert.equal(err, null);
    assert.equal(options?.origin, true);
    assert.equal(options?.credentials, false);

    await withCorsTestServer({ nodeEnv, port: 3000 }, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('access-control-allow-origin'), null);
      assert.equal(res.headers.get('access-control-allow-credentials'), null);
    });
  }
});

test('CORS allows and exposes MCP headers for allowed origins and rejects disallowed origins with typed 403 error', async () => {
  assert.ok(CORS_ALLOWED_HEADERS.includes('mcp-session-id'));
  assert.ok(CORS_ALLOWED_HEADERS.includes('mcp-protocol-version'));
  assert.ok(CORS_ALLOWED_HEADERS.includes('x-capewise-api-key'));
  assert.deepEqual(CORS_EXPOSED_HEADERS, ['mcp-session-id', 'mcp-protocol-version']);

  const delegate = createApiCorsOptionsDelegate({ nodeEnv: 'production', port: 3000 });
  const blocked = await evaluateDelegate(delegate, 'https://evil.example');
  assert.ok(blocked.err instanceof CorsOriginBlockedError);
  assert.equal(blocked.err.status, 403);
  assert.equal(blocked.err.statusCode, 403);
  assert.equal(blocked.err.code, CORS_ORIGIN_BLOCKED_CODE);
  assert.equal(isCorsOriginBlockedError(blocked.err), true);

  await withCorsTestServer({ nodeEnv: 'production', port: 3000 }, async (baseUrl) => {
    const allowedOrigin = PRODUCTION_CORS_ORIGINS[0];
    const preflight = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: allowedOrigin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type,mcp-session-id,mcp-protocol-version,x-capewise-api-key',
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), allowedOrigin);
    const allowedHeadersHeader = preflight.headers.get('access-control-allow-headers') ?? '';
    assert.ok(allowedHeadersHeader.includes('mcp-session-id'));
    assert.ok(allowedHeadersHeader.includes('mcp-protocol-version'));
    assert.ok(allowedHeadersHeader.includes('x-capewise-api-key'));

    const allowedGet = await fetch(`${baseUrl}/api/health`, {
      method: 'GET',
      headers: { Origin: allowedOrigin },
    });
    assert.equal(allowedGet.status, 200);
    const exposedHeaders = allowedGet.headers.get('access-control-expose-headers') ?? '';
    assert.ok(exposedHeaders.includes('mcp-session-id'));
    assert.ok(exposedHeaders.includes('mcp-protocol-version'));

    const disallowed = await fetch(`${baseUrl}/api/health`, {
      method: 'GET',
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(disallowed.status, 403);
    assert.equal(disallowed.headers.get('access-control-allow-origin'), null);
    assert.equal(disallowed.headers.get('access-control-allow-credentials'), null);
    assert.equal(disallowed.headers.get('access-control-expose-headers'), null);
    const body = (await disallowed.json()) as { code?: string };
    assert.equal(body.code, CORS_ORIGIN_BLOCKED_CODE);
  });
});
