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
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/server/routes/cctCadastreProxyRoute.ts.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import {
  CCT_UPSTREAMS,
  createCctCadastreProxyHandler,
  resolveCctCadastreTargetUrl,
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

  test('skips ProxyLruCache, emits BYPASS, reports telemetry, and recovers on retry for HTTP 200 ArcGIS JSON errors', async () => {
    let fetchCalls = 0;
    const capturedMessages: Array<{
      message: string;
      options?: { level?: string; tags?: Record<string, string> };
    }> = [];
    const errorBody = {
      error: { code: 500, message: 'Service temporarily unavailable' },
    };
    const healthyBody = {
      type: 'FeatureCollection',
      features: [{ id: 101, properties: { ERF_NO: '555' } }],
    };

    const mockFetch: typeof fetch = async () => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        return new Response(JSON.stringify(errorBody), {
          status: 200,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-cache',
          },
        });
      }
      return new Response(JSON.stringify(healthyBody), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    };

    await withTestServer(
      mockFetch,
      async (baseUrl) => {
        const url = `${baseUrl}/api/cct-cadastre/query?upstream=parcels&where=ERF_NO%3D555&f=json`;

        // Request 1: ArcGIS HTTP 200 error payload is returned unchanged with BYPASS and reported to telemetry.
        const first = await fetch(url);
        assert.equal(first.status, 200);
        assert.equal(first.headers.get('x-capewise-cache'), 'BYPASS');
        assert.deepEqual(await first.json(), errorBody);
        assert.equal(capturedMessages.length, 1);
        assert.equal(capturedMessages[0].options?.level, 'warning');
        assert.deepEqual(capturedMessages[0].options?.tags, {
          route: '/api/cct-cadastre',
          upstream: 'parcels',
          failureKind: 'arcgis_json_error',
          errorCode: '500',
        });

        // Request 2: Upstream heals; fresh GeoJSON is fetched with MISS and cached.
        const second = await fetch(url);
        assert.equal(second.status, 200);
        assert.equal(second.headers.get('x-capewise-cache'), 'MISS');
        assert.deepEqual(await second.json(), healthyBody);
        assert.equal(fetchCalls, 2);

        // Request 3: Subsequent request hits ProxyLruCache.
        const third = await fetch(url);
        assert.equal(third.status, 200);
        assert.equal(third.headers.get('x-capewise-cache'), 'HIT');
        assert.deepEqual(await third.json(), healthyBody);
        assert.equal(fetchCalls, 2);
      },
      500,
      {
        captureMessage: ((
          message: string,
          options?: { level?: string; tags?: Record<string, string> }
        ) => {
          capturedMessages.push({ message, options });
          return 'msg-id';
        }) as CctCadastreProxyDeps['captureMessage'],
      }
    );
  });

  test('reports string error envelopes without errorCode tag and isolates telemetry failures', async () => {
    const capturedTags: Array<Record<string, string> | undefined> = [];
    const errorBody = { error: 'Upstream database restarting' };

    await withTestServer(
      async () =>
        new Response(JSON.stringify(errorBody), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      async (baseUrl) => {
        const res = await fetch(
          `${baseUrl}/api/cct-cadastre/query?upstream=zoning&where=1%3D1&f=json`
        );
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('x-capewise-cache'), 'BYPASS');
        assert.deepEqual(await res.json(), errorBody);
        assert.equal(capturedTags.length, 1);
        assert.deepEqual(capturedTags[0], {
          route: '/api/cct-cadastre',
          upstream: 'zoning',
          failureKind: 'arcgis_json_error',
        });
      },
      500,
      {
        captureMessage: ((
          _message: string,
          options?: { level?: string; tags?: Record<string, string> }
        ) => {
          capturedTags.push(options?.tags);
          throw new Error('Telemetry sink offline');
        }) as CctCadastreProxyDeps['captureMessage'],
      }
    );
  });

  test('skips ProxyLruCache and emits BYPASS for Cache-Control no-cache and no-store without error telemetry', async () => {
    for (const cacheControl of ['no-cache', 'no-store']) {
      let fetchCalls = 0;
      let telemetryCalls = 0;
      const healthyBody = { type: 'FeatureCollection', features: [{ id: 88 }] };

      const mockFetch: typeof fetch = async () => {
        fetchCalls += 1;
        return new Response(JSON.stringify(healthyBody), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'cache-control': cacheControl,
          },
        });
      };

      await withTestServer(
        mockFetch,
        async (baseUrl) => {
          const url = `${baseUrl}/api/cct-cadastre/query?where=ERF_NO%3D88&f=json`;
          const first = await fetch(url);
          assert.equal(first.status, 200);
          assert.equal(first.headers.get('x-capewise-cache'), 'BYPASS');
          assert.deepEqual(await first.json(), healthyBody);

          const second = await fetch(url);
          assert.equal(second.status, 200);
          assert.equal(second.headers.get('x-capewise-cache'), 'BYPASS');
          assert.deepEqual(await second.json(), healthyBody);

          assert.equal(fetchCalls, 2);
          assert.equal(telemetryCalls, 0);
        },
        500,
        {
          captureMessage: (() => {
            telemetryCalls += 1;
            return 'msg-id';
          }) as CctCadastreProxyDeps['captureMessage'],
        }
      );
    }
  });
});
