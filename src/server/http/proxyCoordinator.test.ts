/**
 * ============================================================
 * FILE: src/server/http/proxyCoordinator.test.ts
 * PURPOSE:
 *   Unit and HTTP integration tests for ProxyLruCache,
 *   SingleFlightProxyCoordinator, and createProxyHandlers.
 *
 * RESPONSIBILITIES:
 *   - Verify true LRU recency refresh, TTL eviction, and total/entry byte caps
 *   - Verify 10 concurrent GET misses execute 1 DNS lookup, 1 fetch, and 1 limiter hit
 *   - Verify partial waiter abort preserves upstream fetch while full abort cancels it
 *   - Verify valid JSON misses use res.send(Buffer) and never res.json(parsed)
 *   - Verify malformed JSON, SSRF guardrails, redirects, non-2xx, and POST behavior
 *
 * ARCHITECTURE ROLE:
 *   Focused regression and contract test suite for src/server/http/proxyCoordinator.ts.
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
import type { Request, Response, RequestHandler } from 'express';
import {
  ProxyLruCache,
  SingleFlightProxyCoordinator,
  createProxyHandlers,
  isPrivateIpAddress,
  parseMediaType,
  type ProxyFetchOutcome,
} from './proxyCoordinator.ts';

const TEST_ALLOWED_DOMAINS = new Set(['services6.arcgis.com', 'api.open-meteo.com']);

function makePublicLookup(counter?: { count: number }) {
  return async () => {
    if (counter) counter.count += 1;
    return { address: '93.184.216.34', family: 4 };
  };
}

function makeMockResponse(
  body: string,
  init: { status?: number; headers?: Record<string, string> } = {}
): globalThis.Response {
  return new globalThis.Response(body, {
    status: init.status ?? 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...(init.headers ?? {}),
    },
  });
}

async function withTestServer(
  setup: (app: express.Express) => void,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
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

describe('ProxyLruCache', () => {
  test('stores UTF-8 Buffers and tracks exact byteLength for multi-byte payloads', () => {
    const cache = new ProxyLruCache({ maxEntries: 10, maxTotalBytes: 1024, maxEntryBytes: 512 });
    const payload = '{"label":"Cape Town — €100 🗺️"}';
    const expectedBytes = Buffer.byteLength(payload, 'utf8');

    assert.equal(cache.set('k1', { contentType: 'application/json', body: payload }), true);
    assert.equal(cache.size, 1);
    assert.equal(cache.bytes, expectedBytes);

    const entry = cache.get('k1');
    assert.ok(entry);
    assert.equal(Buffer.isBuffer(entry.body), true);
    assert.equal(entry.byteLength, expectedBytes);
    assert.equal(entry.body.toString('utf8'), payload);
  });

  test('refreshes LRU recency on cache hit so older unaccessed keys evict first', () => {
    const cache = new ProxyLruCache({ maxEntries: 2, maxTotalBytes: 1024, maxEntryBytes: 512 });
    cache.set('a', { contentType: 'application/json', body: '{"id":"a"}' });
    cache.set('b', { contentType: 'application/json', body: '{"id":"b"}' });

    // Touch 'a' so 'b' becomes least-recently-used.
    assert.ok(cache.get('a'));

    cache.set('c', { contentType: 'application/json', body: '{"id":"c"}' });

    assert.equal(cache.get('b'), undefined);
    assert.ok(cache.get('a'));
    assert.ok(cache.get('c'));
    assert.equal(cache.size, 2);
  });

  test('evicts expired entries on lookup and decrements tracked bytes', () => {
    let nowMs = 1_000;
    const cache = new ProxyLruCache({
      maxEntries: 10,
      maxTotalBytes: 1024,
      maxEntryBytes: 512,
      ttlMs: 500,
      now: () => nowMs,
    });

    cache.set('expiring', { contentType: 'application/json', body: '{"ok":true}' });
    assert.equal(cache.size, 1);
    assert.ok(cache.bytes > 0);

    nowMs = 1_500;
    assert.equal(cache.get('expiring'), undefined);
    assert.equal(cache.size, 0);
    assert.equal(cache.bytes, 0);
  });

  test('evicts least-recently-used entries to stay within maxTotalBytes cap', () => {
    const cache = new ProxyLruCache({
      maxEntries: 100,
      maxTotalBytes: 100,
      maxEntryBytes: 60,
    });

    cache.set('k1', { contentType: 'application/json', body: 'a'.repeat(40) });
    cache.set('k2', { contentType: 'application/json', body: 'b'.repeat(40) });
    assert.equal(cache.bytes, 80);

    // Access k1 so k2 is least-recently-used.
    assert.ok(cache.get('k1'));

    // Adding 50 bytes requires evicting k2 (40B) so 40 + 50 = 90 <= 100.
    assert.equal(cache.set('k3', { contentType: 'application/json', body: 'c'.repeat(50) }), true);
    assert.equal(cache.bytes, 90);
    assert.ok(cache.bytes <= 100);
    assert.equal(cache.get('k2'), undefined);
    assert.ok(cache.get('k1'));
    assert.ok(cache.get('k3'));
  });

  test('does not cache individual bodies exceeding maxEntryBytes', () => {
    const cache = new ProxyLruCache({
      maxEntries: 10,
      maxTotalBytes: 1000,
      maxEntryBytes: 50,
    });

    assert.equal(cache.set('small', { contentType: 'application/json', body: 'x'.repeat(20) }), true);
    assert.equal(cache.set('too-big', { contentType: 'application/json', body: 'y'.repeat(51) }), false);
    assert.equal(cache.size, 1);
    assert.equal(cache.bytes, 20);
  });
});

describe('SingleFlightProxyCoordinator & /api/proxy handlers', () => {
  test('10 concurrent GET misses run 1 DNS lookup, 1 upstream fetch, and 1 limiter token', async () => {
    const dnsCounter = { count: 0 };
    let fetchCount = 0;
    let limiterHits = 0;

    const fakeLimiter: RequestHandler = (_req, _res, next) => {
      limiterHits += 1;
      // Simulate async store increment like express-rate-limit MemoryStore.
      Promise.resolve().then(() => next());
    };

    const payload = JSON.stringify({ type: 'FeatureCollection', features: [{ id: 1 }] });
    const handlers = createProxyHandlers({
      allowedDomains: TEST_ALLOWED_DOMAINS,
      lookup: makePublicLookup(dnsCounter),
      fetchImpl: async () => {
        fetchCount += 1;
        await new Promise((r) => setTimeout(r, 40));
        return makeMockResponse(payload, {
          headers: {
            'content-type': 'application/geo+json',
            'cache-control': 'public, max-age=120',
            expires: 'Wed, 21 Oct 2026 07:28:00 GMT',
          },
        });
      },
    });

    await withTestServer(
      (app) => {
        app.all('/api/proxy', handlers.preLimiterMiddleware, fakeLimiter, handlers.proxyHandler);
      },
      async (baseUrl) => {
        const target = 'https://services6.arcgis.com/test/FeatureServer/0/query?f=geojson';
        const requests = Array.from({ length: 10 }, () =>
          fetch(`${baseUrl}/api/proxy?url=${encodeURIComponent(target)}`)
        );
        const responses = await Promise.all(requests);
        const bodies = await Promise.all(responses.map((r) => r.text()));

        for (let i = 0; i < responses.length; i++) {
          assert.equal(responses[i].status, 200);
          assert.equal(responses[i].headers.get('x-capewise-cache'), 'MISS');
          assert.equal(responses[i].headers.get('content-type'), 'application/geo+json');
          assert.equal(responses[i].headers.get('cache-control'), 'public, max-age=120');
          assert.equal(responses[i].headers.get('expires'), 'Wed, 21 Oct 2026 07:28:00 GMT');
          assert.equal(bodies[i], payload);
        }

        assert.equal(dnsCounter.count, 1);
        assert.equal(fetchCount, 1);
        assert.equal(limiterHits, 1);

        // Next request is a cache HIT and spends 0 limiter tokens.
        const hitRes = await fetch(`${baseUrl}/api/proxy?url=${encodeURIComponent(target)}`);
        assert.equal(hitRes.status, 200);
        assert.equal(hitRes.headers.get('x-capewise-cache'), 'HIT');
        assert.equal(hitRes.headers.get('content-type'), 'application/geo+json');
        assert.equal(hitRes.headers.get('cache-control'), 'public, max-age=120');
        assert.equal(hitRes.headers.get('expires'), 'Wed, 21 Oct 2026 07:28:00 GMT');
        assert.equal(await hitRes.text(), payload);
        assert.equal(dnsCounter.count, 1);
        assert.equal(fetchCount, 1);
        assert.equal(limiterHits, 1);
      }
    );
  });

  test('aborting 1 of 2 concurrent waiters does not cancel upstream, but aborting all cancels it', async () => {
    const coordinator = new SingleFlightProxyCoordinator<ProxyFetchOutcome>(
      { kind: 'aborted' },
      { kind: 'retry_through_limiter' }
    );

    // Scenario A: 2 waiters, first aborts -> upstream continues and second receives result.
    const waiter1Abort = new AbortController();
    const waiter2Abort = new AbortController();
    let observedUpstreamSignal: AbortSignal | undefined;
    let releaseUpstream!: () => void;
    const upstreamGate = new Promise<void>((resolve) => {
      releaseUpstream = resolve;
    });

    const first = coordinator.reserveOrJoin('https://services6.arcgis.com/layer1', waiter1Abort.signal);
    const second = coordinator.reserveOrJoin('https://services6.arcgis.com/layer1', waiter2Abort.signal);
    assert.equal(first.role, 'leader');
    assert.equal(second.role, 'waiter');

    const leaderRun = first.ticket.start(async (signal) => {
      observedUpstreamSignal = signal;
      await upstreamGate;
      return {
        kind: 'ok',
        contentType: 'application/json',
        body: Buffer.from('{"ok":true}', 'utf8'),
        isContentJson: true,
        jsonValid: true,
      };
    });

    // Waiter 1 disconnects.
    waiter1Abort.abort();
    const firstOutcome = await leaderRun;
    assert.equal(firstOutcome.kind, 'aborted');
    assert.equal(observedUpstreamSignal?.aborted, false);

    // Upstream finishes for waiter 2.
    releaseUpstream();
    const secondOutcome = await second.promise;
    assert.equal(secondOutcome.kind, 'ok');
    assert.equal(coordinator.inFlightCount, 0);

    // Scenario B: 2 waiters, BOTH abort -> upstream AbortSignal fires.
    const wA = new AbortController();
    const wB = new AbortController();
    let abortedUpstream = false;

    const rA = coordinator.reserveOrJoin('https://services6.arcgis.com/layer2', wA.signal);
    const rB = coordinator.reserveOrJoin('https://services6.arcgis.com/layer2', wB.signal);
    assert.equal(rA.role, 'leader');
    assert.equal(rB.role, 'waiter');

    const runB = rA.ticket.start(
      (signal) =>
        new Promise<ProxyFetchOutcome>((resolve) => {
          signal.addEventListener(
            'abort',
            () => {
              abortedUpstream = true;
              resolve({ kind: 'aborted' });
            },
            { once: true }
          );
        })
    );

    wA.abort();
    assert.equal(abortedUpstream, false);
    wB.abort();
    await Promise.all([runB, rB.promise]);
    assert.equal(abortedUpstream, true);
    assert.equal(coordinator.inFlightCount, 0);
  });

  test('valid JSON miss calls res.send with raw Buffer and never calls res.json', async () => {
    const rawJson = '{"features":[{"id":1,"name":"Table Mountain"}]}';
    const handlers = createProxyHandlers({
      allowedDomains: TEST_ALLOWED_DOMAINS,
      lookup: makePublicLookup(),
      fetchImpl: async () =>
        makeMockResponse(rawJson, {
          headers: { 'content-type': 'application/json; charset=utf-8' },
        }),
    });

    let jsonCalled = false;
    let sentBody: unknown;
    const headers: Record<string, string> = {};
    const emitter = new EventEmitter();

    const req = {
      method: 'GET',
      query: { url: 'https://services6.arcgis.com/raw-json-test' },
      body: {},
      headers: { accept: 'application/json' },
    } as unknown as Request;

    const res = Object.assign(emitter, {
      locals: {},
      writableEnded: false,
      setHeader(name: string, value: string) {
        headers[name.toLowerCase()] = value;
      },
      status() {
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
    }) as unknown as Response;

    let nextCalled = false;
    await handlers.preLimiterMiddleware(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);

    await handlers.proxyHandler(req, res, () => {});

    assert.equal(jsonCalled, false, 'res.json must never be called for valid JSON misses');
    assert.equal(Buffer.isBuffer(sentBody), true);
    assert.equal((sentBody as Buffer).toString('utf8'), rawJson);
    assert.equal(headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(headers['x-capewise-cache'], 'MISS');
  });

  test('malformed JSON returns 200 fallback payload and is not cached', async () => {
    const handlers = createProxyHandlers({
      allowedDomains: TEST_ALLOWED_DOMAINS,
      lookup: makePublicLookup(),
      fetchImpl: async () => makeMockResponse('{not-valid-json'),
    });

    await withTestServer(
      (app) => {
        app.all('/api/proxy', handlers.preLimiterMiddleware, handlers.proxyHandler);
      },
      async (baseUrl) => {
        const target = 'https://services6.arcgis.com/malformed';
        const res = await fetch(`${baseUrl}/api/proxy?url=${encodeURIComponent(target)}`);
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.deepEqual(body, {
          error: 'Failed to parse JSON response from upstream service.',
          features: [],
          fallback: true,
        });
        assert.equal(handlers.cache.size, 0);
      }
    );
  });

  test('preserves SSRF guardrails, redirect blocking, non-2xx fallback, and POST forwarding', async () => {
    let lastPostMethod = '';
    let lastPostBody = '';
    let lastPostContentType = '';
    let upstreamCalls = 0;

    const handlers = createProxyHandlers({
      allowedDomains: TEST_ALLOWED_DOMAINS,
      lookup: async (hostname) => {
        if (hostname === 'api.open-meteo.com') {
          return { address: '127.0.0.1', family: 4 };
        }
        return { address: '93.184.216.34', family: 4 };
      },
      fetchImpl: async (url, init) => {
        upstreamCalls += 1;
        if (url.includes('redirect-test')) {
          return makeMockResponse('', { status: 302, headers: { location: 'https://evil.example' } });
        }
        if (url.includes('status-500')) {
          return makeMockResponse('server error', { status: 500 });
        }
        if (init?.method === 'POST') {
          lastPostMethod = init.method;
          lastPostBody = String(init.body ?? '');
          const hdrs = init.headers as Record<string, string>;
          lastPostContentType = hdrs['Content-Type'] ?? '';
        }
        return makeMockResponse('{"ok":true}');
      },
      maxAttempts: 1,
    });

    assert.equal(isPrivateIpAddress('10.0.0.1', 4), true);
    assert.equal(isPrivateIpAddress('172.16.0.1', 4), true);
    assert.equal(isPrivateIpAddress('192.168.1.1', 4), true);
    assert.equal(isPrivateIpAddress('169.254.1.1', 4), true);
    assert.equal(isPrivateIpAddress('100.64.0.1', 4), true);
    assert.equal(isPrivateIpAddress('::1', 6), true);
    assert.equal(isPrivateIpAddress('fe80::1', 6), true);
    assert.equal(isPrivateIpAddress('fc00::1', 6), true);
    assert.equal(isPrivateIpAddress('93.184.216.34', 4), false);

    await withTestServer(
      (app) => {
        app.all('/api/proxy', handlers.preLimiterMiddleware, handlers.proxyHandler);
      },
      async (baseUrl) => {
        // Non-HTTPS blocked
        const httpRes = await fetch(
          `${baseUrl}/api/proxy?url=${encodeURIComponent('http://services6.arcgis.com/x')}`
        );
        assert.equal(httpRes.status, 403);

        // Non-allowlisted domain blocked
        const evilRes = await fetch(
          `${baseUrl}/api/proxy?url=${encodeURIComponent('https://evil.example.com/x')}`
        );
        assert.equal(evilRes.status, 403);

        // Credentials blocked
        const credRes = await fetch(
          `${baseUrl}/api/proxy?url=${encodeURIComponent('https://user:pass@services6.arcgis.com/x')}`
        );
        assert.equal(credRes.status, 403);

        // Private IP from DNS blocked
        const privRes = await fetch(
          `${baseUrl}/api/proxy?url=${encodeURIComponent('https://api.open-meteo.com/v1/forecast')}`
        );
        assert.equal(privRes.status, 403);

        // Redirect returns 400 and is not cached
        const redirRes = await fetch(
          `${baseUrl}/api/proxy?url=${encodeURIComponent('https://services6.arcgis.com/redirect-test')}`
        );
        assert.equal(redirRes.status, 400);
        assert.equal(handlers.cache.size, 0);

        // Non-2xx returns 200 fallback and is not cached
        const errRes = await fetch(
          `${baseUrl}/api/proxy?url=${encodeURIComponent('https://services6.arcgis.com/status-500')}`
        );
        assert.equal(errRes.status, 200);
        assert.deepEqual(await errRes.json(), {
          error: 'Upstream status 500',
          features: [],
          fallback: true,
        });
        assert.equal(handlers.cache.size, 0);

        // POST forwards form body without 'url', never caches, never coalesces
        const postCallsBefore = upstreamCalls;
        const postRes = await fetch(
          `${baseUrl}/api/proxy?url=${encodeURIComponent('https://services6.arcgis.com/query')}`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: 'url=https%3A%2F%2Fservices6.arcgis.com%2Fquery&where=1%3D1&f=json',
          }
        );
        assert.equal(postRes.status, 200);
        assert.equal(lastPostMethod, 'POST');
        assert.equal(lastPostContentType, 'application/x-www-form-urlencoded');
        assert.equal(lastPostBody, 'where=1%3D1&f=json');
        assert.equal(upstreamCalls, postCallsBefore + 1);
        assert.equal(handlers.cache.size, 0);
      }
    );
  });

  test('leader rejected by proxyLimiter (429) releases waiters cleanly', async () => {
    let limiterCalls = 0;
    const blockingLimiter: RequestHandler = (_req, res) => {
      limiterCalls += 1;
      res.status(429).json({ code: 'RATE_LIMITED', message: 'Too many proxy requests' });
    };

    const handlers = createProxyHandlers({
      allowedDomains: TEST_ALLOWED_DOMAINS,
      lookup: makePublicLookup(),
      fetchImpl: async () => makeMockResponse('{"ok":true}'),
    });

    await withTestServer(
      (app) => {
        app.all('/api/proxy', handlers.preLimiterMiddleware, blockingLimiter, handlers.proxyHandler);
      },
      async (baseUrl) => {
        const target = 'https://services6.arcgis.com/rate-limited-url';
        const [r1, r2] = await Promise.all([
          fetch(`${baseUrl}/api/proxy?url=${encodeURIComponent(target)}`),
          fetch(`${baseUrl}/api/proxy?url=${encodeURIComponent(target)}`),
        ]);
        assert.equal(r1.status, 429);
        assert.equal(r2.status, 429);
        assert.equal(limiterCalls, 2);
        assert.equal(handlers.coordinator.inFlightCount, 0);
      }
    );
  });

  test('parseMediaType extracts lowercased essence without parameters', () => {
    assert.equal(parseMediaType('text/html; charset=utf-8'), 'text/html');
    assert.equal(parseMediaType('  APPLICATION/GEO+JSON ; boundary=1 '), 'application/geo+json');
    assert.equal(parseMediaType('image/svg+xml'), 'image/svg+xml');
    assert.equal(parseMediaType(''), '');
    assert.equal(parseMediaType(undefined), '');
  });

  test('rejects s3.amazonaws.com with HTTP 403 and server.ts excludes it from allowedDomains', async () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const allowlistMatch = serverSrc.match(/const allowedDomains = new Set\(\[([\s\S]*?)\]\);/);
    assert.ok(allowlistMatch, 'server.ts must define allowedDomains Set');
    assert.ok(
      !allowlistMatch[1].includes("'s3.amazonaws.com'") &&
        !allowlistMatch[1].includes('"s3.amazonaws.com"'),
      's3.amazonaws.com must not be in /api/proxy allowedDomains'
    );

    const handlers = createProxyHandlers({
      allowedDomains: TEST_ALLOWED_DOMAINS,
      lookup: makePublicLookup(),
      fetchImpl: async () => {
        throw new Error('fetchImpl must not be called for blocked s3.amazonaws.com host');
      },
    });

    await withTestServer(
      (app) => {
        app.all('/api/proxy', handlers.preLimiterMiddleware, handlers.proxyHandler);
      },
      async (baseUrl) => {
        const res = await fetch(
          `${baseUrl}/api/proxy?url=${encodeURIComponent('https://s3.amazonaws.com/example-public-bucket/canary.html')}`,
          {
            headers: {
              Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            },
          }
        );
        assert.equal(res.status, 403);
        assert.match(res.headers.get('content-type') ?? '', /^application\/json\b/i);
        const body = (await res.json()) as { error: string; fallback: boolean };
        assert.match(body.error, /Domain not allowlisted: s3\.amazonaws\.com/);
        assert.equal(body.fallback, true);
      }
    );
  });

  test('rejects nominatim.openstreetmap.org with HTTP 403 and server.ts excludes it from allowedDomains', async () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const allowlistMatch = serverSrc.match(/const allowedDomains = new Set\(\[([\s\S]*?)\]\);/);
    assert.ok(allowlistMatch, 'server.ts must define allowedDomains Set');
    assert.ok(
      !allowlistMatch[1].includes("'nominatim.openstreetmap.org'") &&
        !allowlistMatch[1].includes('"nominatim.openstreetmap.org"'),
      'nominatim.openstreetmap.org must not be in /api/proxy allowedDomains'
    );

    const handlers = createProxyHandlers({
      allowedDomains: TEST_ALLOWED_DOMAINS,
      lookup: makePublicLookup(),
      fetchImpl: async () => {
        throw new Error('fetchImpl must not be called for blocked nominatim.openstreetmap.org host');
      },
    });

    await withTestServer(
      (app) => {
        app.all('/api/proxy', handlers.preLimiterMiddleware, handlers.proxyHandler);
      },
      async (baseUrl) => {
        const res = await fetch(
          `${baseUrl}/api/proxy?url=${encodeURIComponent('https://nominatim.openstreetmap.org/search?q=Cape+Town&format=json')}`
        );
        assert.equal(res.status, 403);
        assert.match(res.headers.get('content-type') ?? '', /^application\/json\b/i);
        const body = (await res.json()) as { error: string; fallback: boolean };
        assert.match(body.error, /Domain not allowlisted: nominatim\.openstreetmap\.org/);
        assert.equal(body.fallback, true);
      }
    );
  });

  test('refuses to serve upstream HTML, SVG, XHTML, or XML inline when requested with Accept: text/html', async () => {
    const disallowedCases = [
      { path: '/canary.html', contentType: 'text/html; charset=utf-8', body: '<script>alert(1)</script>' },
      { path: '/canary.svg', contentType: 'image/svg+xml', body: '<svg onload="alert(1)"/>' },
      { path: '/canary.xhtml', contentType: 'application/xhtml+xml', body: '<html xmlns="http://www.w3.org/1999/xhtml"><script>alert(1)</script></html>' },
      { path: '/canary.xml', contentType: 'text/xml; charset=utf-8', body: '<?xml version="1.0"?><root/>' },
    ];

    const handlers = createProxyHandlers({
      allowedDomains: TEST_ALLOWED_DOMAINS,
      lookup: makePublicLookup(),
      fetchImpl: async (url) => {
        const match = disallowedCases.find((c) => url.endsWith(c.path));
        assert.ok(match, `Unexpected test URL: ${url}`);
        return makeMockResponse(match.body, {
          headers: { 'content-type': match.contentType },
        });
      },
    });

    await withTestServer(
      (app) => {
        app.all('/api/proxy', handlers.preLimiterMiddleware, handlers.proxyHandler);
      },
      async (baseUrl) => {
        for (const tc of disallowedCases) {
          const target = `https://services6.arcgis.com${tc.path}`;
          const res = await fetch(`${baseUrl}/api/proxy?url=${encodeURIComponent(target)}`, {
            headers: {
              Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            },
          });
          assert.equal(res.status, 415, `expected 415 for ${tc.contentType}`);
          assert.match(res.headers.get('content-type') ?? '', /^application\/json\b/i);
          assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
          assert.equal(res.headers.get('content-security-policy'), "default-src 'none'; sandbox");
          const text = await res.text();
          assert.ok(!text.includes('<script>'), 'must never reflect raw HTML/script');
          assert.ok(!text.includes('<svg'), 'must never reflect raw SVG');
          const parsed = JSON.parse(text) as { error: string; features: unknown[]; fallback: boolean };
          assert.equal(parsed.fallback, true);
          assert.deepEqual(parsed.features, []);
        }

        // JSON-preferring callers still receive a 200 JSON fallback with application/json (never text/html).
        const jsonCallerRes = await fetch(
          `${baseUrl}/api/proxy?url=${encodeURIComponent('https://services6.arcgis.com/canary.html')}`,
          { headers: { Accept: 'application/json' } }
        );
        assert.equal(jsonCallerRes.status, 200);
        assert.match(jsonCallerRes.headers.get('content-type') ?? '', /^application\/json\b/i);
        assert.equal(jsonCallerRes.headers.get('x-content-type-options'), 'nosniff');
        const fallbackBody = (await jsonCallerRes.json()) as { fallback: boolean; features: unknown[] };
        assert.equal(fallbackBody.fallback, true);
        assert.deepEqual(fallbackBody.features, []);
        assert.equal(handlers.cache.size, 0);
      }
    );
  });

  test('sets sandbox CSP, nosniff, and attachment disposition on allowed non-JSON responses', async () => {
    const handlers = createProxyHandlers({
      allowedDomains: TEST_ALLOWED_DOMAINS,
      lookup: makePublicLookup(),
      fetchImpl: async () =>
        makeMockResponse('plain text data', {
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        }),
    });

    await withTestServer(
      (app) => {
        app.all('/api/proxy', handlers.preLimiterMiddleware, handlers.proxyHandler);
      },
      async (baseUrl) => {
        const res = await fetch(
          `${baseUrl}/api/proxy?url=${encodeURIComponent('https://services6.arcgis.com/notes.txt')}`,
          {
            headers: {
              Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            },
          }
        );
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('content-type'), 'text/plain; charset=utf-8');
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(res.headers.get('content-security-policy'), "default-src 'none'; sandbox");
        assert.equal(res.headers.get('content-disposition'), 'attachment');
        assert.equal(await res.text(), 'plain text data');
      }
    );
  });

  test('enforces strict domainPathPrefixes scoping for www.arcgis.com Hub item metadata', async () => {
    const handlers = createProxyHandlers({
      allowedDomains: new Set(['www.arcgis.com']),
      domainPathPrefixes: new Map([['www.arcgis.com', ['/sharing/rest/content/items/']]]),
      lookup: makePublicLookup(),
      fetchImpl: async () =>
        makeMockResponse(
          JSON.stringify({
            id: 'f764cc3a7371414a914be4f64699618e',
            url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Suburb_Level_Electricity_Billing_2021_to_March_2026/FeatureServer',
          }),
        ),
    });

    await withTestServer(
      (app) => {
        app.all('/api/proxy', handlers.preLimiterMiddleware, handlers.proxyHandler);
      },
      async (baseUrl) => {
        const allowedRes = await fetch(
          `${baseUrl}/api/proxy?url=${encodeURIComponent('https://www.arcgis.com/sharing/rest/content/items/f764cc3a7371414a914be4f64699618e?f=json')}`,
        );
        assert.equal(allowedRes.status, 200);
        const body = (await allowedRes.json()) as { id: string };
        assert.equal(body.id, 'f764cc3a7371414a914be4f64699618e');

        const blockedRes = await fetch(
          `${baseUrl}/api/proxy?url=${encodeURIComponent('https://www.arcgis.com/home/item.html?id=f764cc3a7371414a914be4f64699618e')}`,
        );
        assert.equal(blockedRes.status, 403);
        const blockedBody = (await blockedRes.json()) as { error: string };
        assert.match(blockedBody.error, /Path not allowlisted/);
      },
    );
  });

  test('normalizes ArcGIS HTTP 200 JSON errors to semantic status codes, bypasses cache, and emits telemetry', async () => {
    const capturedTelemetry: Array<{ message: string; context: unknown }> = [];
    const cases = [
      {
        path: '/err-400',
        body: { error: { code: 400, message: 'Unable to complete operation.' } },
        expectedStatus: 400,
        expectedCode: '400',
      },
      {
        path: '/err-404',
        body: { error: { code: 404, message: 'Service not found' } },
        expectedStatus: 404,
        expectedCode: '404',
      },
      {
        path: '/err-498',
        body: { error: { code: 498, message: 'Invalid Token' } },
        expectedStatus: 502,
        expectedCode: '498',
      },
      {
        path: '/err-499',
        body: { error: { code: 499, message: 'Token Required' } },
        expectedStatus: 502,
        expectedCode: '499',
      },
      {
        path: '/err-500',
        body: { error: { code: 500, message: 'Service not started' } },
        expectedStatus: 502,
        expectedCode: '500',
      },
      {
        path: '/err-503',
        body: { error: { code: 503, message: 'Service unavailable' } },
        expectedStatus: 503,
        expectedCode: '503',
      },
      {
        path: '/err-string',
        body: { error: 'Unexpected ArcGIS gateway failure' },
        expectedStatus: 502,
        expectedCode: 'unknown',
      },
    ];

    const handlers = createProxyHandlers({
      allowedDomains: TEST_ALLOWED_DOMAINS,
      lookup: makePublicLookup(),
      fetchImpl: async (url) => {
        const match = cases.find((tc) => url.endsWith(tc.path));
        assert.ok(match, `Unexpected test URL: ${url}`);
        return makeMockResponse(JSON.stringify(match.body), {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
      },
      captureMessage: ((message: string, context?: unknown) => {
        capturedTelemetry.push({ message, context });
        return 'event-id';
      }) as NonNullable<Parameters<typeof createProxyHandlers>[0]['captureMessage']>,
    });

    await withTestServer(
      (app) => {
        app.all('/api/proxy', handlers.preLimiterMiddleware, handlers.proxyHandler);
      },
      async (baseUrl) => {
        for (const tc of cases) {
          const target = `https://services6.arcgis.com${tc.path}`;
          const res = await fetch(`${baseUrl}/api/proxy?url=${encodeURIComponent(target)}`);
          assert.equal(res.status, tc.expectedStatus, `expected HTTP ${tc.expectedStatus} for ${tc.path}`);
          assert.equal(res.headers.get('x-capewise-cache'), 'BYPASS');
          assert.equal(res.headers.get('x-capewise-upstream-error-code'), tc.expectedCode);
          assert.deepEqual(await res.json(), tc.body);
        }

        assert.equal(handlers.cache.size, 0, 'ArcGIS error envelopes must never be cached');
        assert.equal(capturedTelemetry.length, cases.length);
      }
    );
  });

  test('bypasses ProxyLruCache on no-store, no-cache, private, max-age=0, and Expires: -1 headers', async () => {
    const headerCases: Array<{ path: string; headers: Record<string, string> }> = [
      { path: '/cc-no-store', headers: { 'cache-control': 'no-store' } },
      { path: '/cc-no-cache', headers: { 'cache-control': 'public, no-cache' } },
      { path: '/cc-private', headers: { 'cache-control': 'private, max-age=60' } },
      { path: '/cc-max-age-0', headers: { 'cache-control': 'max-age=0' } },
      { path: '/exp-neg-1', headers: { expires: '-1' } },
    ];

    let fetchCalls = 0;
    const handlers = createProxyHandlers({
      allowedDomains: TEST_ALLOWED_DOMAINS,
      lookup: makePublicLookup(),
      fetchImpl: async (url) => {
        fetchCalls += 1;
        const match = headerCases.find((hc) => url.endsWith(hc.path));
        assert.ok(match, `Unexpected test URL: ${url}`);
        return makeMockResponse(JSON.stringify({ ok: true, path: match.path }), {
          status: 200,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            ...match.headers,
          },
        });
      },
    });

    await withTestServer(
      (app) => {
        app.all('/api/proxy', handlers.preLimiterMiddleware, handlers.proxyHandler);
      },
      async (baseUrl) => {
        for (const hc of headerCases) {
          const target = `https://services6.arcgis.com${hc.path}`;
          const res1 = await fetch(`${baseUrl}/api/proxy?url=${encodeURIComponent(target)}`);
          assert.equal(res1.status, 200);
          assert.equal(res1.headers.get('x-capewise-cache'), 'BYPASS', `expected BYPASS for ${hc.path}`);
        }
        assert.equal(handlers.cache.size, 0);
        assert.equal(fetchCalls, headerCases.length);
      }
    );
  });

  test('serves HTTP 200 GeoJSON with x-capewise-cache: MISS after upstream recovers from HTTP 200 ArcGIS error', async () => {
    let attempt = 0;
    const healthyGeoJson = {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: { OBJECTID: 1 }, geometry: null }],
    };

    const handlers = createProxyHandlers({
      allowedDomains: TEST_ALLOWED_DOMAINS,
      lookup: makePublicLookup(),
      fetchImpl: async () => {
        attempt += 1;
        if (attempt === 1) {
          return makeMockResponse(
            JSON.stringify({ error: { code: 500, message: 'Service not started' } }),
            { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } }
          );
        }
        return makeMockResponse(JSON.stringify(healthyGeoJson), {
          status: 200,
          headers: { 'content-type': 'application/geo+json; charset=utf-8' },
        });
      },
    });

    await withTestServer(
      (app) => {
        app.all('/api/proxy', handlers.preLimiterMiddleware, handlers.proxyHandler);
      },
      async (baseUrl) => {
        const target = 'https://services6.arcgis.com/recovery-test/query?f=geojson';

        const errRes = await fetch(`${baseUrl}/api/proxy?url=${encodeURIComponent(target)}`);
        assert.equal(errRes.status, 502);
        assert.equal(errRes.headers.get('x-capewise-cache'), 'BYPASS');
        assert.equal(errRes.headers.get('x-capewise-upstream-error-code'), '500');
        assert.equal(handlers.cache.size, 0);

        const okRes = await fetch(`${baseUrl}/api/proxy?url=${encodeURIComponent(target)}`);
        assert.equal(okRes.status, 200);
        assert.equal(okRes.headers.get('x-capewise-cache'), 'MISS');
        assert.deepEqual(await okRes.json(), healthyGeoJson);
        assert.equal(handlers.cache.size, 1);
      }
    );
  });
});
