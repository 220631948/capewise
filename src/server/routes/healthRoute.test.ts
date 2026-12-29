/**
 * ============================================================
 * FILE: src/server/routes/healthRoute.test.ts
 * PURPOSE:
 *   Characterization and unit tests for GET /api/health and
 *   GET /api/health/services handlers without mounting server.ts.
 *
 * RESPONSIBILITIES:
 *   - Assert /api/health payload shape, status, and hasAdmin derivation
 *   - Assert both health routes remain public (no auth dependency)
 *   - Verify Firestore Admin probing (healthy, slow, unavailable, timeout, missing admin, server error)
 *   - Verify CoCT endpoint probing (200 OK, 200 JSON 499/500 degraded, non-2xx offline, network/timeout offline)
 *   - Verify in-memory TTL caching and single-flight coalescing
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/server/routes/healthRoute.ts (run via npm run test:health).
 *
 * KEY ELEMENTS:
 *   - createHealthHandler characterization cases
 *   - createServicesHealthHandler readiness, sanitization, and cache/coalescing cases
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./healthRoute
 *
 * DATA FLOW:
 *   Input: mocked Express req/res and HTTP requests against an ephemeral Express server
 *   Output: assertions over JSON payloads and probe call counts
 *
 * CHANGE NOTES:
 *   - /api/health contract: { status:'ok', timestamp:string, mode:any, hasAdmin:boolean }.
 *   - 2026-12-28: Added GET /api/health/services readiness, error sanitization,
 *     TTL caching, and single-flight coalescing tests.
 *
 * AI AGENT NOTES:
 *   - Keep this test independent of server.ts source-text matching.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createHealthHandler,
  createServicesHealthHandler,
  registerHealthRoute,
  type HealthRouteDependencies,
  type ServicesHealthPayload,
} from './healthRoute.ts';

function makeDeps(hasAdmin = true, overrides: Partial<HealthRouteDependencies> = {}): HealthRouteDependencies {
  return {
    getAdminApp: () => (hasAdmin ? ({ name: 'test', options: {} } as never) : null),
    getDb: () => null,
    ...overrides,
  };
}

function makeMockDb(getImpl: () => Promise<unknown>) {
  return {
    collection: () => ({
      doc: () => ({
        get: getImpl,
      }),
    }),
  } as never;
}

function makeOkFetch(body: unknown = { layers: [] }): typeof fetch {
  return (async () =>
    ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => body,
    }) as unknown as Response) as typeof fetch;
}

function makeRes() {
  const result: { statusCode?: number; body?: unknown; headers: Record<string, string> } = {
    headers: {},
  };
  return {
    result,
    res: {
      setHeader(name: string, value: string) {
        result.headers[name] = value;
      },
      status(code: number) {
        result.statusCode = code;
        return this;
      },
      json(body: unknown) {
        result.body = body;
        return this;
      },
    },
  };
}

test('createHealthHandler returns stable public health payload with admin present', () => {
  const handler = createHealthHandler(makeDeps(true));
  const { res, result } = makeRes();
  handler({} as never, res as never, (() => {}) as never);
  const body = result.body as Record<string, unknown>;
  assert.equal(body.status, 'ok');
  assert.equal(body.hasAdmin, true);
  assert.equal(typeof body.timestamp, 'string');
  assert.ok(!Number.isNaN(Date.parse(body.timestamp as string)), 'timestamp must be ISO-parseable');
  assert.ok(Object.hasOwn(body, 'mode'));
});

test('createHealthHandler reports hasAdmin false when admin app missing', () => {
  const handler = createHealthHandler(makeDeps(false));
  const { res, result } = makeRes();
  handler({} as never, res as never, (() => {}) as never);
  const body = result.body as Record<string, unknown>;
  assert.equal(body.status, 'ok');
  assert.equal(body.hasAdmin, false);
});

test('registerHealthRoute serves GET /api/health publicly (no auth middleware)', async () => {
  const express = (await import('express')).default;
  const app = express();
  registerHealthRoute(app, makeDeps(false));
  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const port = (srv.address() as { port: number }).port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(res.status, 200, 'health must be reachable without any Authorization header');
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.status, 'ok');
    assert.equal(body.hasAdmin, false);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('registerHealthRoute serves GET /api/health/services publicly with per-service readiness', async () => {
  const express = (await import('express')).default;
  const app = express();
  registerHealthRoute(
    app,
    makeDeps(true, {
      getDb: () => makeMockDb(async () => ({ exists: true })),
      fetchImpl: makeOkFetch(),
    }),
  );
  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const port = (srv.address() as { port: number }).port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health/services`);
    assert.equal(res.status, 200, 'readiness must be reachable without any Authorization header');
    const body = (await res.json()) as ServicesHealthPayload;
    assert.equal(body.status, 'operational');
    assert.ok(!Number.isNaN(Date.parse(body.checkedAt)), 'checkedAt must be ISO-parseable');
    assert.equal(body.services.length, 4);
    for (const svc of body.services) {
      assert.equal(svc.status, 'operational');
      assert.ok(!Number.isNaN(Date.parse(svc.lastChecked)));
    }
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('createServicesHealthHandler classifies Firestore unavailable, timeout, missing admin, and server errors as offline with sanitized errorMessage', async () => {
  const cases: Array<{
    name: string;
    deps: Partial<HealthRouteDependencies>;
    expectedMsgSubstring: string;
    forbiddenSubstring?: string;
  }> = [
    {
      name: 'missing admin app',
      deps: { getAdminApp: () => null, getDb: () => null },
      expectedMsgSubstring: 'not initialized',
    },
    {
      name: 'Firestore unavailable string code',
      deps: {
        getDb: () =>
          makeMockDb(async () => {
            const err = new Error('14 UNAVAILABLE: internal-host.corp.local:443 failed') as Error & {
              code?: string;
            };
            err.code = 'unavailable';
            throw err;
          }),
      },
      expectedMsgSubstring: 'unavailable',
      forbiddenSubstring: 'internal-host.corp.local',
    },
    {
      name: 'Firestore unavailable gRPC code 14',
      deps: {
        getDb: () =>
          makeMockDb(async () => {
            const err = new Error('gRPC transport error at 10.0.0.42') as Error & { code?: number };
            err.code = 14;
            throw err;
          }),
      },
      expectedMsgSubstring: 'unavailable',
      forbiddenSubstring: '10.0.0.42',
    },
    {
      name: 'Firestore timeout exceeding probeTimeoutMs',
      deps: {
        probeTimeoutMs: 30,
        getDb: () =>
          makeMockDb(
            () =>
              new Promise((resolve) => {
                setTimeout(() => resolve({ exists: true }), 200);
              }),
          ),
      },
      expectedMsgSubstring: 'timed out',
    },
    {
      name: 'Firestore unexpected server error',
      deps: {
        getDb: () =>
          makeMockDb(async () => {
            throw new Error('Secret credential failure at /srv/app/key.json');
          }),
      },
      expectedMsgSubstring: 'check failed',
      forbiddenSubstring: '/srv/app/key.json',
    },
  ];

  for (const tc of cases) {
    const handler = createServicesHealthHandler(
      makeDeps(true, {
        fetchImpl: makeOkFetch(),
        ...tc.deps,
      }),
    );
    const { res, result } = makeRes();
    await handler({} as never, res as never, (() => {}) as never);
    const body = result.body as ServicesHealthPayload;
    const firestore = body.services.find((s) => s.id === 'firestore');
    assert.ok(firestore, `${tc.name}: firestore entry must exist`);
    assert.equal(firestore.status, 'offline', `${tc.name}: firestore must be offline`);
    assert.equal(body.status, 'offline', `${tc.name}: aggregate status must be offline`);
    assert.ok(
      firestore.errorMessage?.toLowerCase().includes(tc.expectedMsgSubstring),
      `${tc.name}: expected "${tc.expectedMsgSubstring}" in "${firestore.errorMessage}"`,
    );
    if (tc.forbiddenSubstring) {
      assert.ok(
        !firestore.errorMessage?.includes(tc.forbiddenSubstring),
        `${tc.name}: must not leak "${tc.forbiddenSubstring}" in "${firestore.errorMessage}"`,
      );
    }
  }
});

test('createServicesHealthHandler marks slow Firestore response (>2500ms) as degraded', async () => {
  let currentMs = 1_700_000_000_000;
  const handler = createServicesHealthHandler(
    makeDeps(true, {
      now: () => currentMs,
      getDb: () =>
        makeMockDb(async () => {
          currentMs += 2_600;
          return { exists: true };
        }),
      fetchImpl: makeOkFetch(),
    }),
  );

  const { res, result } = makeRes();
  await handler({} as never, res as never, (() => {}) as never);
  const body = result.body as ServicesHealthPayload;
  const firestore = body.services.find((s) => s.id === 'firestore');
  assert.equal(firestore?.status, 'degraded');
  assert.equal(body.status, 'degraded');
});

test('createServicesHealthHandler detects CoCT HTTP 200 JSON errors (499/500) as degraded and non-2xx or network errors as offline', async () => {
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('Property')) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ error: { code: 499, message: 'Token Required' } }),
      } as unknown as Response;
    }
    if (url.includes('Zoning')) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ error: { code: 500, message: 'Service not started' } }),
      } as unknown as Response;
    }
    throw new Error('Unexpected URL');
  }) as typeof fetch;

  const handler = createServicesHealthHandler(
    makeDeps(true, {
      getDb: () => makeMockDb(async () => ({ exists: true })),
      fetchImpl,
    }),
  );

  const { res, result } = makeRes();
  await handler({} as never, res as never, (() => {}) as never);
  const body = result.body as ServicesHealthPayload;
  const parcels = body.services.find((s) => s.id === 'cct-parcels');
  const zoning = body.services.find((s) => s.id === 'cct-zoning');
  assert.equal(parcels?.status, 'degraded');
  assert.equal(parcels?.httpCode, 200);
  assert.ok(parcels?.errorMessage?.includes('499'));
  assert.ok(parcels?.errorMessage?.includes('Token Required'));
  assert.equal(zoning?.status, 'degraded');
  assert.equal(zoning?.httpCode, 200);
  assert.ok(zoning?.errorMessage?.includes('500'));
  assert.ok(zoning?.errorMessage?.includes('Service not started'));

  // Non-2xx and network exceptions map to offline
  const failingFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('Property')) {
      return {
        ok: false,
        status: 503,
        headers: new Headers(),
      } as unknown as Response;
    }
    throw new DOMException('Timed out', 'TimeoutError');
  }) as typeof fetch;

  const offlineHandler = createServicesHealthHandler(
    makeDeps(true, {
      getDb: () => makeMockDb(async () => ({ exists: true })),
      fetchImpl: failingFetch,
    }),
  );

  const { res: res2, result: result2 } = makeRes();
  await offlineHandler({} as never, res2 as never, (() => {}) as never);
  const body2 = result2.body as ServicesHealthPayload;
  const parcels2 = body2.services.find((s) => s.id === 'cct-parcels');
  const zoning2 = body2.services.find((s) => s.id === 'cct-zoning');
  assert.equal(parcels2?.status, 'offline');
  assert.equal(parcels2?.httpCode, 503);
  assert.equal(parcels2?.errorMessage, 'HTTP 503');
  assert.equal(zoning2?.status, 'offline');
  assert.equal(zoning2?.errorMessage, 'Probe timed out');
});

test('createServicesHealthHandler caches within TTL and coalesces concurrent requests into one probe cycle', async () => {
  let currentMs = 1_700_000_000_000;
  let firestoreCalls = 0;
  let fetchCalls = 0;

  const handler = createServicesHealthHandler(
    makeDeps(true, {
      cacheTtlMs: 20_000,
      now: () => currentMs,
      getDb: () =>
        makeMockDb(async () => {
          firestoreCalls += 1;
          await new Promise((resolve) => setTimeout(resolve, 25));
          return { exists: true };
        }),
      fetchImpl: (async () => {
        fetchCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 25));
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({ layers: [] }),
        } as unknown as Response;
      }) as typeof fetch,
    }),
  );

  // Fire 5 concurrent requests simultaneously — single-flight coalescing must trigger 1 cycle
  const concurrent = Array.from({ length: 5 }, () => {
    const { res, result } = makeRes();
    return { promise: handler({} as never, res as never, (() => {}) as never), result };
  });
  await Promise.all(concurrent.map((c) => c.promise));

  assert.equal(firestoreCalls, 1, 'concurrent requests must share a single Firestore probe');
  assert.equal(fetchCalls, 2, 'concurrent requests must share a single upstream fetch per CoCT endpoint');

  // Request within TTL (10s later) must hit cache with 0 new probes
  currentMs += 10_000;
  const cachedAttempt = makeRes();
  await handler({} as never, cachedAttempt.res as never, (() => {}) as never);
  assert.equal(firestoreCalls, 1, 'cached request within TTL must not re-probe Firestore');
  assert.equal(fetchCalls, 2, 'cached request within TTL must not re-probe CoCT endpoints');
  assert.deepEqual(cachedAttempt.result.body, concurrent[0].result.body);

  // Request after TTL expiry (25s after initial) must run a fresh probe cycle
  currentMs += 15_000;
  const expiredAttempt = makeRes();
  await handler({} as never, expiredAttempt.res as never, (() => {}) as never);
  assert.equal(firestoreCalls, 2, 'expired TTL must trigger a fresh Firestore probe');
  assert.equal(fetchCalls, 4, 'expired TTL must trigger fresh CoCT probes');
});
