/**
 * ============================================================
 * FILE: src/server/routes/cctCadastreProxyRoute.test.ts
 * PURPOSE:
 *   Security and regression tests for /api/cct-cadastre proxy handler.
 *
 * RESPONSIBILITIES:
 *   - Verify dot-segment traversal, backslashes, protocol-relative paths, and
 *     sibling prefix escapes return 400 without invoking upstream fetch
 *   - Verify non-GET/HEAD methods are rejected
 *   - Verify upstream 3xx redirects are not followed and return 400 JSON
 *   - Verify upstream text/html and image/svg+xml responses are rejected with
 *     an application/json fallback rather than reflected verbatim
 *   - Verify upstream network/timeout errors return sanitized generic messages
 *   - Verify valid ArcGIS JSON and GeoJSON queries across parcels, zoning, and
 *     provincial upstreams preserve query params and return parsed JSON
 *   - Verify bounded TTL caching, single-flight coalescing, HEAD cache reuse,
 *     per-waiter abort isolation, pre-limiter bypass, Cache-Control headers,
 *     and raw UTF-8 Buffer passthrough with zero JSON.stringify on hits
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/server/routes/cctCadastreProxyRoute.ts.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added cache, TTL expiry, single-flight coalescing, HEAD reuse,
 *     pre-limiter bypass, fallback no-store, and 100-feature GeoJSON raw Buffer
 *     passthrough benchmark tests.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { Request, RequestHandler, Response as ExpressResponse } from 'express';
import {
  ProxyLruCache,
  SingleFlightProxyCoordinator,
} from '../http/proxyCoordinator.ts';
import {
  CCT_UPSTREAMS,
  DEFAULT_CCT_CADASTRE_CACHE_CONTROL,
  createCctCadastreProxyHandler,
  createCctCadastreProxyHandlers,
  resolveCctCadastreTargetUrl,
  type CctCadastreFetchOutcome,
  type CctCadastreProxyDeps,
} from './cctCadastreProxyRoute.ts';

async function withTestServer(
  fetchImpl: typeof fetch,
  fn: (baseUrl: string) => Promise<void>,
  timeoutMs = 500,
  extraDeps: Omit<CctCadastreProxyDeps, 'fetchImpl' | 'timeoutMs'> = {}
): Promise<void> {
  const app = express();
  app.get(
    ['/api/cct-cadastre', '/api/cct-cadastre/*splat'],
    createCctCadastreProxyHandler({ fetchImpl, timeoutMs, ...extraDeps })
  );
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

describe('resolveCctCadastreTargetUrl', () => {
  test('rejects raw, encoded, and double-encoded dot-segment traversal and backslashes', () => {
    const maliciousPaths = [
      '/api/cct-cadastre/../1',
      '/api/cct-cadastre/query/../../other',
      '/api/cct-cadastre/%2e%2e/1',
      '/api/cct-cadastre/%2E%2E/%2E%2E/secret',
      '/api/cct-cadastre/%252e%252e/1',
      '/api/cct-cadastre/query%5c..%5csecret',
      '/api/cct-cadastre/query\\..\\secret',
      '/api/cct-cadastre//evil.example/query',
      '/api/cct-cadastre/%2f%2fevil.example/query',
      '/api/cct-cadastre/https://evil.example/query',
      '/api/cct-cadastre/%E0%A4%A', // malformed URI encoding
    ];

    for (const url of maliciousPaths) {
      const result = resolveCctCadastreTargetUrl(url, 'parcels');
      assert.equal(result.ok, false, `Expected rejection for ${url}`);
      if (!result.ok) {
        assert.equal(result.status, 400);
      }
    }
  });

  test('rejects unknown and prototype-property upstream keys', () => {
    for (const key of ['unknown', 'constructor', 'toString', '__proto__']) {
      const result = resolveCctCadastreTargetUrl('/api/cct-cadastre/query?f=json', key);
      assert.equal(result.ok, false, `Expected rejection for upstream=${key}`);
      if (!result.ok) {
        assert.equal(result.status, 400);
      }
    }
  });

  test('preserves valid ArcGIS query parameters and strips upstream across all allowlisted upstreams', () => {
    const parcels = resolveCctCadastreTargetUrl(
      '/api/cct-cadastre/query?upstream=parcels&where=ERF_NO%3D123&outFields=*&geometry=18.4,-33.9&f=json',
      'parcels'
    );
    assert.equal(parcels.ok, true);
    if (parcels.ok) {
      const parsed = new URL(parcels.targetUrl);
      assert.equal(parsed.origin, new URL(CCT_UPSTREAMS.parcels).origin);
      assert.equal(
        parsed.pathname,
        '/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0/query'
      );
      assert.equal(parsed.searchParams.get('upstream'), null);
      assert.equal(parsed.searchParams.get('where'), 'ERF_NO=123');
      assert.equal(parsed.searchParams.get('outFields'), '*');
      assert.equal(parsed.searchParams.get('geometry'), '18.4,-33.9');
      assert.equal(parsed.searchParams.get('f'), 'json');
    }

    const zoning = resolveCctCadastreTargetUrl(
      '/api/cct-cadastre/query?upstream=zoning&where=1%3D1&f=geojson',
      'zoning'
    );
    assert.equal(zoning.ok, true);
    if (zoning.ok) {
      assert.ok(zoning.targetUrl.startsWith(`${CCT_UPSTREAMS.zoning}/query?`));
      assert.equal(new URL(zoning.targetUrl).searchParams.get('f'), 'geojson');
    }

    const provincial = resolveCctCadastreTargetUrl(
      '/api/cct-cadastre/Cadastral/MapServer/0/query?upstream=provincial&where=1%3D1',
      'provincial'
    );
    assert.equal(provincial.ok, true);
    if (provincial.ok) {
      assert.ok(
        provincial.targetUrl.startsWith(`${CCT_UPSTREAMS.provincial}/Cadastral/MapServer/0/query?`)
      );
      assert.equal(new URL(provincial.targetUrl).searchParams.get('f'), 'json');
    }
  });

  test('rejects non-JSON format parameters such as f=html', () => {
    const htmlFormat = resolveCctCadastreTargetUrl('/api/cct-cadastre/query?f=html', 'parcels');
    assert.equal(htmlFormat.ok, false);
    if (!htmlFormat.ok) {
      assert.equal(htmlFormat.status, 400);
    }

    const duplicateMixed = resolveCctCadastreTargetUrl(
      '/api/cct-cadastre/query?f=json&f=html',
      'parcels'
    );
    assert.equal(duplicateMixed.ok, false);
  });

  test('preserves valid percent-encoded path segments and base-only requests without changing origin', () => {
    const encoded = resolveCctCadastreTargetUrl(
      '/api/cct-cadastre/My%20Layer/MapServer/0/query?upstream=provincial&f=json',
      'provincial'
    );
    assert.equal(encoded.ok, true);
    if (encoded.ok) {
      assert.equal(
        encoded.targetUrl,
        `${CCT_UPSTREAMS.provincial}/My%20Layer/MapServer/0/query?f=json`
      );
    }

    const baseOnly = resolveCctCadastreTargetUrl('/api/cct-cadastre?upstream=parcels', 'parcels');
    assert.equal(baseOnly.ok, true);
    if (baseOnly.ok) {
      assert.equal(baseOnly.targetUrl, `${CCT_UPSTREAMS.parcels}?f=json`);
    }
  });
});

async function rawHttpGet(
  baseUrl: string,
  rawPath: string
): Promise<{ status: number; contentType: string; body: string }> {
  const { hostname, port } = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname,
        port: Number(port),
        path: rawPath,
        method: 'GET',
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            contentType: String(res.headers['content-type'] || ''),
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

describe('/api/cct-cadastre HTTP route hardening', () => {
  test('returns 400 on raw and encoded dot-segment traversal without calling upstream fetch', async () => {
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response('{}', { headers: { 'content-type': 'application/json' } });
    };

    await withTestServer(mockFetch, async (baseUrl) => {
      for (const path of [
        '/api/cct-cadastre/%2e%2e/%2e%2e/other?f=json',
        '/api/cct-cadastre/query/../../other?f=json',
        '/api/cct-cadastre/query%5c..%5csecret?f=json',
      ]) {
        const res = await rawHttpGet(baseUrl, path);
        assert.equal(res.status, 400, `Expected 400 for ${path}`);
        assert.match(res.contentType, /^application\/json/i);
        const body = JSON.parse(res.body) as { fallback: boolean; features: unknown[] };
        assert.equal(body.fallback, true);
        assert.deepEqual(body.features, []);
      }
      assert.equal(fetchCalls, 0);
    });
  });

  test('does not follow upstream 3xx redirects and returns 400 JSON fallback', async () => {
    let capturedRedirect: RequestRedirect | undefined;
    const mockFetch: typeof fetch = async (_input, init) => {
      capturedRedirect = init?.redirect;
      return new Response(null, {
        status: 302,
        headers: { location: 'https://evil.example/xss.html' },
      });
    };

    await withTestServer(mockFetch, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/cct-cadastre/query?where=1%3D1&f=json`);
      assert.equal(capturedRedirect, 'manual');
      assert.equal(res.status, 400);
      assert.match(res.headers.get('content-type') || '', /^application\/json/i);
      const body = (await res.json()) as { error: string; fallback: boolean; features: unknown[] };
      assert.equal(body.error, 'Upstream redirect not followed');
      assert.equal(body.fallback, true);
      assert.deepEqual(body.features, []);
    });
  });

  test('rejects upstream text/html and image/svg+xml responses with 502 JSON fallback', async () => {
    for (const badType of ['text/html; charset=utf-8', 'image/svg+xml']) {
      const mockFetch: typeof fetch = async () =>
        new Response('<script>alert(1)</script>', {
          status: 200,
          headers: { 'content-type': badType },
        });

      await withTestServer(mockFetch, async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/cct-cadastre/query?where=1%3D1&f=json`);
        assert.equal(res.status, 502);
        const ct = res.headers.get('content-type') || '';
        assert.match(ct, /^application\/json/i);
        assert.doesNotMatch(ct, /html|svg/i);
        const body = (await res.json()) as { error: string; fallback: boolean; features: unknown[] };
        assert.equal(body.fallback, true);
        assert.deepEqual(body.features, []);
        assert.match(body.error, /Expected JSON/i);
      });
    }
  });

  test('rejects POST requests on the GET-only route', async () => {
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response('{}', { headers: { 'content-type': 'application/json' } });
    };

    await withTestServer(mockFetch, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/cct-cadastre/query`, { method: 'POST' });
      assert.ok(res.status === 404 || res.status === 405);
      assert.equal(fetchCalls, 0);
    });
  });

  test('sanitizes upstream network errors with 503 instead of leaking raw err.message', async () => {
    const capturedExceptions: Array<{ err: unknown; context: unknown }> = [];
    const mockFetch: typeof fetch = async () => {
      throw new Error('connect ECONNREFUSED 10.0.0.42:443 internal-host.corp');
    };

    await withTestServer(
      mockFetch,
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/cct-cadastre/query?where=1%3D1&f=json`);
        assert.equal(res.status, 503);
        const body = (await res.json()) as { error: string; fallback: boolean };
        assert.equal(body.fallback, true);
        assert.equal(body.error, 'Upstream cadastre service unavailable');
        assert.doesNotMatch(body.error, /10\.0\.0\.42|internal-host/);
        assert.equal(capturedExceptions.length, 1);
      },
      500,
      {
        captureException: ((err: unknown, context?: unknown) => {
          capturedExceptions.push({ err, context });
          return 'event-id';
        }) as CctCadastreProxyDeps['captureException'],
      }
    );
  });

  test('maps both TimeoutError and AbortError to 504 CoCT MapServer timeout fallback', async () => {
    for (const errorName of ['TimeoutError', 'AbortError'] as const) {
      const capturedExceptions: unknown[] = [];
      const mockFetch: typeof fetch = async () => {
        throw new DOMException(`Simulated ${errorName}`, errorName);
      };

      await withTestServer(
        mockFetch,
        async (baseUrl) => {
          const res = await fetch(`${baseUrl}/api/cct-cadastre/query?where=1%3D1&f=json`);
          assert.equal(res.status, 504);
          const body = (await res.json()) as { error: string; fallback: boolean; features: unknown[] };
          assert.equal(body.fallback, true);
          assert.deepEqual(body.features, []);
          assert.equal(body.error, 'Timeout reaching CoCT MapServer');
          assert.equal(capturedExceptions.length, 1);
        },
        500,
        {
          captureException: ((err: unknown) => {
            capturedExceptions.push(err);
            return 'event-id';
          }) as CctCadastreProxyDeps['captureException'],
        }
      );
    }

    const slowFetch: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason ?? new DOMException('Timed out', 'TimeoutError'));
        });
      });

    await withTestServer(
      slowFetch,
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/cct-cadastre/query?where=1%3D1&f=json`);
        assert.equal(res.status, 504);
        const body = (await res.json()) as { error: string; fallback: boolean };
        assert.equal(body.fallback, true);
        assert.equal(body.error, 'Timeout reaching CoCT MapServer');
      },
      10
    );
  });

  test('returns 502 and reports to Sentry on non-2xx upstream status and invalid JSON body', async () => {
    const capturedMessages: string[] = [];
    const capturedExceptions: unknown[] = [];

    await withTestServer(
      async () => new Response('upstream error', { status: 500, headers: { 'content-type': 'application/json' } }),
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/cct-cadastre/query?where=1%3D1&f=json`);
        assert.equal(res.status, 502);
        const body = (await res.json()) as { error: string; fallback: boolean; features: unknown[] };
        assert.equal(body.error, 'Upstream status 500');
        assert.equal(body.fallback, true);
        assert.deepEqual(body.features, []);
        assert.equal(capturedMessages.length, 1);
      },
      500,
      {
        captureMessage: ((msg: string) => {
          capturedMessages.push(msg);
          return 'msg-id';
        }) as CctCadastreProxyDeps['captureMessage'],
      }
    );

    await withTestServer(
      async () => new Response('{invalid-json', { status: 200, headers: { 'content-type': 'application/json' } }),
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/cct-cadastre/query?where=1%3D1&f=json`);
        assert.equal(res.status, 502);
        const body = (await res.json()) as { error: string; fallback: boolean; features: unknown[] };
        assert.equal(body.error, 'JSON parse failure');
        assert.equal(body.fallback, true);
        assert.deepEqual(body.features, []);
        assert.equal(capturedExceptions.length, 1);
      },
      500,
      {
        captureException: ((err: unknown) => {
          capturedExceptions.push(err);
          return 'err-id';
        }) as CctCadastreProxyDeps['captureException'],
      }
    );
  });

  test('serves subsequent identical GET requests from ProxyLruCache without re-fetching upstream', async () => {
    let fetchCalls = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify({ type: 'FeatureCollection', features: [{ id: 42 }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };

    await withTestServer(mockFetch, async (baseUrl) => {
      const first = await fetch(`${baseUrl}/api/cct-cadastre/query?where=ERF_NO%3D42&f=json`);
      assert.equal(first.status, 200);
      assert.equal(first.headers.get('x-capewise-cache'), 'MISS');
      assert.deepEqual(await first.json(), { type: 'FeatureCollection', features: [{ id: 42 }] });

      const second = await fetch(`${baseUrl}/api/cct-cadastre/query?where=ERF_NO%3D42&f=json`);
      assert.equal(second.status, 200);
      assert.equal(second.headers.get('x-capewise-cache'), 'HIT');
      assert.deepEqual(await second.json(), { type: 'FeatureCollection', features: [{ id: 42 }] });
      assert.equal(fetchCalls, 1);
    });
  });

  test('coalesces concurrent identical GET misses via SingleFlightProxyCoordinator', async () => {
    let fetchCalls = 0;
    let releaseFetch!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });

    const mockFetch: typeof fetch = async () => {
      fetchCalls += 1;
      await gate;
      return new Response(
        JSON.stringify({ type: 'FeatureCollection', features: [{ id: 99 }] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };

    await withTestServer(mockFetch, async (baseUrl) => {
      const p1 = fetch(`${baseUrl}/api/cct-cadastre/query?where=ERF_NO%3D99&f=json`);
      const p2 = fetch(`${baseUrl}/api/cct-cadastre/query?where=ERF_NO%3D99&f=json`);
      const p3 = fetch(`${baseUrl}/api/cct-cadastre/query?where=ERF_NO%3D99&f=json`);

      // Wait briefly so all three requests enter the handler before resolving upstream
      await new Promise((r) => setTimeout(r, 25));
      releaseFetch();

      const responses = await Promise.all([p1, p2, p3]);
      for (const res of responses) {
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), { type: 'FeatureCollection', features: [{ id: 99 }] });
      }
      assert.equal(fetchCalls, 1);
    });
  });

  test('serves valid ArcGIS JSON and GeoJSON responses unchanged', async () => {
    const capturedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      capturedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [{ id: 1, properties: { ERF_NO: '1029' } }],
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/geo+json; charset=utf-8' },
        }
      );
    };

    await withTestServer(mockFetch, async (baseUrl) => {
      const res = await fetch(
        `${baseUrl}/api/cct-cadastre/query?upstream=zoning&where=ERF_NO%3D1029&outFields=*&f=geojson`
      );
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') || '', /^application\/json/i);
      const body = (await res.json()) as {
        type: string;
        features: Array<{ id: number; properties: { ERF_NO: string } }>;
      };
      assert.equal(body.type, 'FeatureCollection');
      assert.equal(body.features.length, 1);
      assert.equal(body.features[0].properties.ERF_NO, '1029');
      assert.equal(capturedUrls.length, 1);
      assert.ok(capturedUrls[0].startsWith(`${CCT_UPSTREAMS.zoning}/query?`));
      assert.ok(!capturedUrls[0].includes('upstream='));
    });
  });
});

async function withCustomServer(
  setup: (app: express.Express) => void,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  setup(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

function buildGeoJsonFeatureCollection(featureCount: number): string {
  const features = Array.from({ length: featureCount }, (_, idx) => ({
    type: 'Feature',
    id: idx + 1,
    properties: {
      ERF_NO: String(1000 + idx),
      SG26: `C01600070000${String(1000 + idx).padStart(6, '0')}00000`,
      SUBURB: 'SEA POINT',
      ZONING: 'GR4',
      AREA_SQM: 450 + idx,
    },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [18.38 + idx * 0.0001, -33.91],
          [18.381 + idx * 0.0001, -33.91],
          [18.381 + idx * 0.0001, -33.911],
          [18.38 + idx * 0.0001, -33.911],
          [18.38 + idx * 0.0001, -33.91],
        ],
      ],
    },
  }));
  return JSON.stringify({ type: 'FeatureCollection', features });
}

describe('/api/cct-cadastre caching, coalescing, and raw JSON passthrough', () => {
  test('cache hits skip fetchImpl and emit Cache-Control, nosniff, and x-capewise-cache headers', async () => {
    let fetchCalls = 0;
    const rawPayload = JSON.stringify({
      type: 'FeatureCollection',
      features: [{ id: 1, properties: { ERF_NO: '1029' } }],
    });

    const handlers = createCctCadastreProxyHandlers({
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response(rawPayload, {
          status: 200,
          headers: { 'content-type': 'application/geo+json; charset=utf-8' },
        });
      },
    });

    await withCustomServer(
      (app) => {
        app.get(
          ['/api/cct-cadastre', '/api/cct-cadastre/*splat'],
          handlers.preLimiterMiddleware,
          handlers.proxyHandler
        );
      },
      async (baseUrl) => {
        const url = `${baseUrl}/api/cct-cadastre/query?upstream=parcels&where=ERF_NO%3D1029&f=geojson`;

        const first = await fetch(url);
        assert.equal(first.status, 200);
        assert.equal(first.headers.get('content-type'), 'application/json; charset=utf-8');
        assert.equal(first.headers.get('cache-control'), DEFAULT_CCT_CADASTRE_CACHE_CONTROL);
        assert.equal(first.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(first.headers.get('x-capewise-cache'), 'MISS');
        assert.equal(await first.text(), rawPayload);
        assert.equal(fetchCalls, 1);

        const second = await fetch(url);
        assert.equal(second.status, 200);
        assert.equal(second.headers.get('content-type'), 'application/json; charset=utf-8');
        assert.equal(second.headers.get('cache-control'), DEFAULT_CCT_CADASTRE_CACHE_CONTROL);
        assert.equal(second.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(second.headers.get('x-capewise-cache'), 'HIT');
        assert.equal(await second.text(), rawPayload);
        assert.equal(fetchCalls, 1);
      }
    );
  });

  test('TTL expiry evicts stale cache entry and triggers a fresh upstream fetch', async () => {
    let nowMs = 10_000;
    let fetchCalls = 0;
    const cache = new ProxyLruCache({
      maxEntries: 50,
      maxTotalBytes: 1024 * 1024,
      maxEntryBytes: 512 * 1024,
      ttlMs: 300_000,
      now: () => nowMs,
    });

    const handlers = createCctCadastreProxyHandlers({
      cache,
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response(JSON.stringify({ version: fetchCalls, features: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });

    await withCustomServer(
      (app) => {
        app.get(
          ['/api/cct-cadastre', '/api/cct-cadastre/*splat'],
          handlers.preLimiterMiddleware,
          handlers.proxyHandler
        );
      },
      async (baseUrl) => {
        const url = `${baseUrl}/api/cct-cadastre/query?where=1%3D1&f=json`;

        const r1 = await fetch(url);
        assert.equal(r1.headers.get('x-capewise-cache'), 'MISS');
        assert.deepEqual(await r1.json(), { version: 1, features: [] });

        nowMs += 299_999;
        const r2 = await fetch(url);
        assert.equal(r2.headers.get('x-capewise-cache'), 'HIT');
        assert.deepEqual(await r2.json(), { version: 1, features: [] });
        assert.equal(fetchCalls, 1);

        nowMs += 1;
        const r3 = await fetch(url);
        assert.equal(r3.headers.get('x-capewise-cache'), 'MISS');
        assert.deepEqual(await r3.json(), { version: 2, features: [] });
        assert.equal(fetchCalls, 2);
      }
    );
  });

  test('concurrent GET requests coalesce into one upstream call and HEAD hits reuse cached GET entries', async () => {
    let getCalls = 0;
    let headCalls = 0;
    const payload = JSON.stringify({ type: 'FeatureCollection', features: [{ id: 42 }] });

    const handlers = createCctCadastreProxyHandlers({
      fetchImpl: async (_input, init) => {
        if (init?.method === 'HEAD') {
          headCalls += 1;
          await new Promise((r) => setTimeout(r, 25));
          return new Response(null, {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        getCalls += 1;
        await new Promise((r) => setTimeout(r, 35));
        return new Response(payload, {
          status: 200,
          headers: { 'content-type': 'application/geo+json' },
        });
      },
    });

    await withCustomServer(
      (app) => {
        app.get(
          ['/api/cct-cadastre', '/api/cct-cadastre/*splat'],
          handlers.preLimiterMiddleware,
          handlers.proxyHandler
        );
      },
      async (baseUrl) => {
        const url = `${baseUrl}/api/cct-cadastre/query?where=ERF_NO%3D42&f=geojson`;

        // Concurrent HEAD + GET misses must not share an in-flight key so HEAD never
        // resolves GET with an empty body.
        const concurrentPromises = [
          fetch(url, { method: 'HEAD' }),
          ...Array.from({ length: 6 }, () => fetch(url)),
        ];
        const [headMiss, ...getResponses] = await Promise.all(concurrentPromises);

        assert.equal(headMiss.status, 200);
        assert.equal(headMiss.headers.get('x-capewise-cache'), 'MISS');
        assert.equal(headMiss.headers.get('cache-control'), DEFAULT_CCT_CADASTRE_CACHE_CONTROL);
        assert.equal(headMiss.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(await headMiss.text(), '');

        for (const res of getResponses) {
          assert.equal(res.status, 200);
          assert.equal(res.headers.get('x-capewise-cache'), 'MISS');
          assert.equal(res.headers.get('cache-control'), DEFAULT_CCT_CADASTRE_CACHE_CONTROL);
          assert.equal(await res.text(), payload);
        }

        assert.equal(getCalls, 1);
        assert.equal(headCalls, 1);

        // Subsequent HEAD hits the cached GET entry without invoking fetchImpl.
        const headHit = await fetch(url, { method: 'HEAD' });
        assert.equal(headHit.status, 200);
        assert.equal(headHit.headers.get('x-capewise-cache'), 'HIT');
        assert.equal(headHit.headers.get('cache-control'), DEFAULT_CCT_CADASTRE_CACHE_CONTROL);
        assert.equal(headHit.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(await headHit.text(), '');
        assert.equal(getCalls, 1);
        assert.equal(headCalls, 1);
      }
    );
  });

  test('HEAD miss does not populate cache with an empty body for subsequent GET requests', async () => {
    const methods: string[] = [];
    const payload = JSON.stringify({ features: [{ id: 7 }] });

    const handlers = createCctCadastreProxyHandlers({
      fetchImpl: async (_input, init) => {
        methods.push(init?.method ?? 'GET');
        if (init?.method === 'HEAD') {
          return new Response(null, {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(payload, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });

    await withCustomServer(
      (app) => {
        app.get(
          ['/api/cct-cadastre', '/api/cct-cadastre/*splat'],
          handlers.preLimiterMiddleware,
          handlers.proxyHandler
        );
      },
      async (baseUrl) => {
        const url = `${baseUrl}/api/cct-cadastre/query?where=ERF_NO%3D7&f=json`;
        const headRes = await fetch(url, { method: 'HEAD' });
        assert.equal(headRes.status, 200);
        assert.equal(handlers.cache.size, 0);

        const getRes = await fetch(url);
        assert.equal(getRes.status, 200);
        assert.equal(getRes.headers.get('x-capewise-cache'), 'MISS');
        assert.equal(await getRes.text(), payload);
        assert.deepEqual(methods, ['HEAD', 'GET']);
        assert.equal(handlers.cache.size, 1);
      }
    );
  });

  test('fallback error responses set Cache-Control: no-store and are never cached', async () => {
    const scenarios: Array<{
      name: string;
      fetchImpl: typeof fetch;
      expectedStatus: number;
      expectedError: RegExp;
    }> = [
      {
        name: '3xx redirect',
        fetchImpl: async () =>
          new Response(null, { status: 302, headers: { location: 'https://evil.example' } }),
        expectedStatus: 400,
        expectedError: /Upstream redirect not followed/,
      },
      {
        name: 'upstream 500',
        fetchImpl: async () =>
          new Response('error', { status: 500, headers: { 'content-type': 'application/json' } }),
        expectedStatus: 502,
        expectedError: /Upstream status 500/,
      },
      {
        name: 'non-JSON content-type',
        fetchImpl: async () =>
          new Response('<html>oops</html>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
          }),
        expectedStatus: 502,
        expectedError: /Expected JSON response/,
      },
      {
        name: 'malformed JSON',
        fetchImpl: async () =>
          new Response('{not-valid-json', {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        expectedStatus: 502,
        expectedError: /JSON parse failure/,
      },
      {
        name: 'network error',
        fetchImpl: async () => {
          throw new Error('ECONNRESET');
        },
        expectedStatus: 503,
        expectedError: /Upstream cadastre service unavailable/,
      },
    ];

    for (const scenario of scenarios) {
      let calls = 0;
      const handlers = createCctCadastreProxyHandlers({
        fetchImpl: async (input, init) => {
          calls += 1;
          return scenario.fetchImpl(input, init);
        },
      });

      await withCustomServer(
        (app) => {
          app.get(
            ['/api/cct-cadastre', '/api/cct-cadastre/*splat'],
            handlers.preLimiterMiddleware,
            handlers.proxyHandler
          );
        },
        async (baseUrl) => {
          const url = `${baseUrl}/api/cct-cadastre/query?where=1%3D1&f=json`;
          for (let attempt = 1; attempt <= 2; attempt++) {
            const res = await fetch(url);
            assert.equal(res.status, scenario.expectedStatus, scenario.name);
            assert.equal(res.headers.get('cache-control'), 'no-store', scenario.name);
            assert.equal(res.headers.get('x-content-type-options'), 'nosniff', scenario.name);
            assert.equal(res.headers.get('x-capewise-cache'), null, scenario.name);
            const body = (await res.json()) as { error: string; fallback: boolean };
            assert.equal(body.fallback, true, scenario.name);
            assert.match(body.error, scenario.expectedError, scenario.name);
          }
          assert.equal(calls, 2, `${scenario.name} must never be cached`);
          assert.equal(handlers.cache.size, 0, `${scenario.name} cache must stay empty`);
        }
      );
    }
  });

  test('preLimiterMiddleware bypasses limiter on cached and coalesced hits while gating invalid requests', async () => {
    let limiterHits = 0;
    let fetchCalls = 0;
    const payload = JSON.stringify({ type: 'FeatureCollection', features: [{ id: 99 }] });

    const fakeLimiter: RequestHandler = (_req, _res, next) => {
      limiterHits += 1;
      Promise.resolve().then(() => next());
    };

    const handlers = createCctCadastreProxyHandlers({
      fetchImpl: async () => {
        fetchCalls += 1;
        await new Promise((r) => setTimeout(r, 30));
        return new Response(payload, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });

    await withCustomServer(
      (app) => {
        app.get(
          ['/api/cct-cadastre', '/api/cct-cadastre/*splat'],
          handlers.preLimiterMiddleware,
          fakeLimiter,
          handlers.proxyHandler
        );
      },
      async (baseUrl) => {
        const url = `${baseUrl}/api/cct-cadastre/query?where=ERF_NO%3D99&f=geojson`;

        // 8 concurrent misses: 1 leader hits limiter + fetch, 7 waiters bypass limiter.
        const responses = await Promise.all(Array.from({ length: 8 }, () => fetch(url)));
        for (const res of responses) {
          assert.equal(res.status, 200);
          assert.equal(res.headers.get('x-capewise-cache'), 'MISS');
          assert.equal(await res.text(), payload);
        }
        assert.equal(limiterHits, 1);
        assert.equal(fetchCalls, 1);

        // Cached GET and HEAD hits bypass limiter completely.
        const cachedGet = await fetch(url);
        assert.equal(cachedGet.status, 200);
        assert.equal(cachedGet.headers.get('x-capewise-cache'), 'HIT');
        assert.equal(await cachedGet.text(), payload);

        const cachedHead = await fetch(url, { method: 'HEAD' });
        assert.equal(cachedHead.status, 200);
        assert.equal(cachedHead.headers.get('x-capewise-cache'), 'HIT');
        assert.equal(limiterHits, 1);
        assert.equal(fetchCalls, 1);

        // Invalid request still passes through cctCadastreLimiter before returning 400.
        const invalidRes = await fetch(`${baseUrl}/api/cct-cadastre/query?upstream=invalid&f=json`);
        assert.equal(invalidRes.status, 400);
        assert.equal(invalidRes.headers.get('cache-control'), 'no-store');
        assert.equal(limiterHits, 2);
        assert.equal(fetchCalls, 1);
      }
    );
  });

  test('rate-limited leader (429) releases coalesced waiters cleanly', async () => {
    let limiterHits = 0;
    const blockingLimiter: RequestHandler = (_req, res) => {
      limiterHits += 1;
      res.status(429).json({
        success: false,
        error: 'Too many cadastre requests, try again later.',
        code: 'RATE_LIMITED',
      });
    };

    const handlers = createCctCadastreProxyHandlers({
      fetchImpl: async () =>
        new Response('{"features":[]}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });

    await withCustomServer(
      (app) => {
        app.get(
          ['/api/cct-cadastre', '/api/cct-cadastre/*splat'],
          handlers.preLimiterMiddleware,
          blockingLimiter,
          handlers.proxyHandler
        );
      },
      async (baseUrl) => {
        const url = `${baseUrl}/api/cct-cadastre/query?where=1%3D1&f=json`;
        const [r1, r2] = await Promise.all([fetch(url), fetch(url)]);
        assert.equal(r1.status, 429);
        assert.equal(r2.status, 429);
        assert.equal(limiterHits, 2);
        assert.equal(handlers.coordinator.inFlightCount, 0);
      }
    );
  });

  test('per-waiter abort preserves upstream fetch when another waiter remains and cancels when all leave', async () => {
    const coordinator = new SingleFlightProxyCoordinator<CctCadastreFetchOutcome>(
      { kind: 'aborted' },
      { kind: 'retry_through_limiter' }
    );

    const w1 = new AbortController();
    const w2 = new AbortController();
    let observedSignal: AbortSignal | undefined;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const key = `GET:${CCT_UPSTREAMS.parcels}/query?f=json`;
    const r1 = coordinator.reserveOrJoin(key, w1.signal);
    const r2 = coordinator.reserveOrJoin(key, w2.signal);
    assert.equal(r1.role, 'leader');
    assert.equal(r2.role, 'waiter');

    const run = r1.ticket.start(async (signal) => {
      observedSignal = signal;
      await gate;
      return { kind: 'ok_get', body: Buffer.from('{"features":[]}', 'utf8') };
    });

    w1.abort();
    const o1 = await run;
    assert.equal(o1.kind, 'aborted');
    assert.equal(observedSignal?.aborted, false);

    release();
    const o2 = await r2.promise;
    assert.equal(o2.kind, 'ok_get');
    assert.equal(coordinator.inFlightCount, 0);
  });

  test('100-feature GeoJSON responses send raw Buffers via res.send with zero JSON.stringify calls on hits', async () => {
    const largeGeoJson = buildGeoJsonFeatureCollection(100);
    let fetchCalls = 0;

    const handlers = createCctCadastreProxyHandlers({
      fetchImpl: async () => {
        fetchCalls += 1;
        return new Response(largeGeoJson, {
          status: 200,
          headers: { 'content-type': 'application/geo+json; charset=utf-8' },
        });
      },
    });

    const invokeHandlers = async () => {
      let jsonCalled = false;
      let sentBody: unknown;
      let statusCode = 0;
      const headers: Record<string, string> = {};
      const emitter = new EventEmitter();

      const req = {
        method: 'GET',
        url: '/api/cct-cadastre/query?upstream=parcels&where=1%3D1&f=geojson',
        query: { upstream: 'parcels', where: '1=1', f: 'geojson' },
        headers: { accept: 'application/json' },
      } as unknown as Request;

      const res = Object.assign(emitter, {
        locals: {},
        writableEnded: false,
        setHeader(name: string, value: string) {
          headers[name.toLowerCase()] = value;
        },
        status(code: number) {
          statusCode = code;
          return this;
        },
        json() {
          jsonCalled = true;
          this.writableEnded = true;
          return this;
        },
        send(body: unknown) {
          sentBody = body;
          this.writableEnded = true;
          return this;
        },
        end() {
          this.writableEnded = true;
          return this;
        },
      }) as unknown as ExpressResponse;

      let nextCalled = false;
      await handlers.preLimiterMiddleware(req, res, () => {
        nextCalled = true;
      });
      if (nextCalled) {
        await handlers.proxyHandler(req, res, () => {});
      }

      return { jsonCalled, sentBody, statusCode, headers, nextCalled };
    };

    // Cold miss: parses once to validate, sends raw Buffer via res.send, never res.json.
    const miss = await invokeHandlers();
    assert.equal(miss.statusCode, 200);
    assert.equal(miss.nextCalled, true);
    assert.equal(miss.jsonCalled, false, 'res.json must never be called for valid 200 GET');
    assert.equal(Buffer.isBuffer(miss.sentBody), true);
    assert.equal((miss.sentBody as Buffer).toString('utf8'), largeGeoJson);
    assert.equal(miss.headers['x-capewise-cache'], 'MISS');
    assert.equal(miss.headers['cache-control'], DEFAULT_CCT_CADASTRE_CACHE_CONTROL);
    assert.equal(fetchCalls, 1);

    // Benchmark 50 repeated 100-feature GeoJSON cache hits and assert zero JSON.stringify calls.
    const originalStringify = JSON.stringify;
    let stringifyCalls = 0;
    JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => {
      stringifyCalls += 1;
      return originalStringify(...args);
    }) as typeof JSON.stringify;

    const startNs = process.hrtime.bigint();
    try {
      for (let i = 0; i < 50; i++) {
        const hit = await invokeHandlers();
        assert.equal(hit.statusCode, 200);
        assert.equal(hit.nextCalled, false, 'cache hit must bypass limiter and proxyHandler');
        assert.equal(hit.jsonCalled, false);
        assert.equal(Buffer.isBuffer(hit.sentBody), true);
        assert.equal((hit.sentBody as Buffer).byteLength, Buffer.byteLength(largeGeoJson, 'utf8'));
        assert.equal(hit.headers['x-capewise-cache'], 'HIT');
      }
    } finally {
      JSON.stringify = originalStringify;
    }

    const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    assert.equal(stringifyCalls, 0, 'cached GeoJSON hits must perform zero JSON.stringify calls');
    assert.equal(fetchCalls, 1);
    assert.ok(elapsedMs < 2000, `50 cached 100-feature GeoJSON hits took ${elapsedMs.toFixed(2)}ms`);
  });

  test('server.ts mounts cctCadastrePreLimiter before cctCadastreLimiter and cctCadastreProxyHandler', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.match(
      serverSrc,
      /createCctCadastreProxyHandlers\(\)/,
      'server.ts must instantiate createCctCadastreProxyHandlers()'
    );
    assert.match(
      serverSrc,
      /app\.get\(\s*\['\/api\/cct-cadastre',\s*'\/api\/cct-cadastre\/\*splat'\],\s*cctCadastrePreLimiter,\s*cctCadastreLimiter,\s*cctCadastreProxyHandler\s*\)/,
      'server.ts must mount cctCadastrePreLimiter before cctCadastreLimiter and cctCadastreProxyHandler'
    );
  });
});
