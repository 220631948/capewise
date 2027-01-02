/**
 * ============================================================
 * FILE: src/services/overpass/overpassGateway.test.ts
 * PURPOSE:
 *   Unit tests for the centralized policy-enforcing Overpass gateway
 *   (src/services/overpass/overpassGateway.ts) and /api/proxy Overpass
 *   rejection contract.
 *
 * RESPONSIBILITIES:
 *   - Verify production mode rejects missing OVERPASS_BASE_URL and all
 *     three public volunteer Overpass hosts (overpass-api.de,
 *     overpass.kumi.systems, overpass.openstreetmap.ru)
 *   - Verify production mode accepts a private OVERPASS_BASE_URL
 *   - Verify HTTP 429 with Retry-After (delta-seconds and HTTP-date)
 *     pauses the shared queue for queued callers and prevents immediate
 *     mirror failover
 *   - Verify compliant contact User-Agent from OVERPASS_USER_AGENT and
 *     OVERPASS_CONTACT_EMAIL, and blocking of generic headers
 *     (CapeWise-GIS/2.0, CapeWiseAgent/0.1) and browser spoofing
 *   - Verify bounded LRU TTL caching and in-flight promise coalescing
 *   - Verify concurrency limits and dynamic egress host computation
 *   - Verify server.ts /api/proxy returns HTTP 403 for public Overpass hosts
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  OverpassConfigurationError,
  OverpassGateway,
  OverpassRateLimitError,
  getConfiguredOverpassEgressHosts,
  getOverpassHeaders,
  getOverpassUserAgent,
  isDisallowedOverpassUserAgent,
  isPublicOverpassHost,
  parseRetryAfterMs,
  resetOverpassGatewayForTesting,
  resolveOverpassConfig,
} from './overpassGateway';
import { createProxyHandlers } from '../../server/http/proxyCoordinator';
import {
  createTransitContextHandler,
  createTransitHealthHandler,
} from '../../server/routes/contextRoutes';

beforeEach(() => {
  resetOverpassGatewayForTesting({ minIntervalMs: 0 });
});

afterEach(() => {
  resetOverpassGatewayForTesting();
});

describe('OverpassGateway — production public-host blocking', () => {
  it('rejects missing OVERPASS_BASE_URL when NODE_ENV=production', async () => {
    const gateway = new OverpassGateway({ minIntervalMs: 0 });
    let fetchCalls = 0;

    await assert.rejects(
      () =>
        gateway.query({
          query: '[out:json];node(around:100,-33.92,18.42);out;',
          env: { NODE_ENV: 'production' },
          fetchImpl: (async () => {
            fetchCalls += 1;
            return new Response('{"elements":[]}', { status: 200 });
          }) as typeof fetch,
        }),
      (err: unknown) => {
        assert.ok(err instanceof OverpassConfigurationError);
        assert.equal(err.code, 'OVERPASS_NOT_CONFIGURED');
        assert.equal(err.statusCode, 503);
        return true;
      },
    );
    assert.equal(fetchCalls, 0);
  });

  it('rejects all public volunteer Overpass mirrors in production mode', async () => {
    const publicUrls = [
      'https://overpass-api.de',
      'https://overpass-api.de/api/interpreter',
      'https://lz4.overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter',
      'https://overpass.openstreetmap.ru/api/interpreter',
    ];

    for (const url of publicUrls) {
      assert.equal(isPublicOverpassHost(url), true, `Expected ${url} to be classified as public`);
      assert.throws(
        () =>
          resolveOverpassConfig({
            NODE_ENV: 'production',
            OVERPASS_BASE_URL: url,
          }),
        (err: unknown) => {
          assert.ok(err instanceof OverpassConfigurationError);
          assert.equal(err.code, 'PUBLIC_OVERPASS_FORBIDDEN');
          assert.equal(err.statusCode, 503);
          return true;
        },
      );
    }
  });

  it('accepts a private OVERPASS_BASE_URL in production and normalizes /api/interpreter', async () => {
    const gateway = new OverpassGateway({ minIntervalMs: 0 });
    const capturedUrls: string[] = [];

    const result = await gateway.query({
      query: '[out:json];node(around:100,-33.92,18.42);out;',
      env: {
        NODE_ENV: 'production',
        OVERPASS_BASE_URL: 'https://overpass.internal.capewise.co.za',
        OVERPASS_CONTACT_EMAIL: 'gis@capewise.co.za',
      },
      fetchImpl: (async (input: RequestInfo | URL) => {
        capturedUrls.push(String(input));
        return new Response(JSON.stringify({ elements: [{ id: 1 }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch,
    });

    assert.deepEqual(capturedUrls, [
      'https://overpass.internal.capewise.co.za/api/interpreter',
    ]);
    assert.equal(result.endpointUsed, 'https://overpass.internal.capewise.co.za/api/interpreter');
    assert.ok(result.attribution.includes('© OpenStreetMap contributors'));
  });

  it('computes dynamic egress hosts from OVERPASS_BASE_URL and returns [] when unconfigured in production', () => {
    assert.deepEqual(
      getConfiguredOverpassEgressHosts({ NODE_ENV: 'production' }),
      [],
    );
    assert.deepEqual(
      getConfiguredOverpassEgressHosts({
        NODE_ENV: 'production',
        OVERPASS_BASE_URL: 'https://overpass-api.de/api/interpreter',
      }),
      [],
    );
    assert.deepEqual(
      getConfiguredOverpassEgressHosts({
        NODE_ENV: 'production',
        OVERPASS_BASE_URL: 'https://overpass.internal.capewise.co.za',
      }),
      ['overpass.internal.capewise.co.za'],
    );
    const devHosts = getConfiguredOverpassEgressHosts({ NODE_ENV: 'development' });
    assert.ok(devHosts.includes('overpass-api.de'));
  });
});

describe('OverpassGateway — compliant contact User-Agent enforcement', () => {
  it('accepts OVERPASS_USER_AGENT and OVERPASS_CONTACT_EMAIL', () => {
    assert.equal(
      getOverpassUserAgent({
        OVERPASS_USER_AGENT: 'CapeWise-Server/2.1 (gis@capewise.co.za)',
      }),
      'CapeWise-Server/2.1 (gis@capewise.co.za)',
    );
    assert.equal(
      getOverpassUserAgent({
        OVERPASS_CONTACT_EMAIL: 'ops@capewise.co.za',
      }),
      'CapeWise/1.0 (ops@capewise.co.za)',
    );
  });

  it('blocks generic headers, placeholder contacts, and spoofed browser UAs', () => {
    const disallowed = [
      'CapeWise-GIS/2.0',
      'CapeWiseAgent/0.1 (urban-intelligence-agent)',
      'CapeWise/1.0 (ops@capewise.example)',
      'CapeWise/1.0 (dev@example.com)',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
      'CapeWise/1.0',
    ];

    for (const ua of disallowed) {
      assert.equal(isDisallowedOverpassUserAgent(ua), true, `Expected "${ua}" to be disallowed`);
      const resolved = getOverpassUserAgent({ OVERPASS_USER_AGENT: ua });
      assert.notEqual(resolved, ua);
      assert.equal(isDisallowedOverpassUserAgent(resolved), false);
    }

    const headers = getOverpassHeaders(
      { OVERPASS_CONTACT_EMAIL: 'gis@capewise.co.za' },
      'CapeWise-GIS/2.0',
    );
    assert.equal(headers['User-Agent'], 'CapeWise/1.0 (gis@capewise.co.za)');
  });
});

describe('OverpassGateway — HTTP 429 Retry-After backoff, pacing, caching, and coalescing', () => {
  it('parses Retry-After delta-seconds and HTTP-date headers', () => {
    assert.equal(parseRetryAfterMs('12', 1_000_000), 12_000);
    const futureDate = new Date(1_000_000 + 7_000).toUTCString();
    assert.equal(parseRetryAfterMs(futureDate, 1_000_000), 7_000);
    assert.equal(parseRetryAfterMs('999', 1_000_000), 60_000); // clamped
  });

  it('pauses shared queue on HTTP 429 Retry-After, prevents immediate mirror failover, and sends valid contact User-Agent', async () => {
    let nowMs = 10_000;
    const sleepCalls: number[] = [];
    const gateway = new OverpassGateway({
      minIntervalMs: 0,
      maxConcurrency: 1,
      now: () => nowMs,
      sleep: async (ms: number) => {
        sleepCalls.push(ms);
        nowMs += ms;
      },
    });

    const attemptedUrls: string[] = [];
    const capturedUserAgents: string[] = [];
    let callCount = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      callCount += 1;
      attemptedUrls.push(String(input));
      const headers = new Headers(init?.headers);
      capturedUserAgents.push(headers.get('user-agent') ?? '');

      if (callCount === 1) {
        return new Response('Too Many Requests', {
          status: 429,
          headers: { 'Retry-After': '5' },
        });
      }
      return new Response(JSON.stringify({ elements: [{ id: 99 }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const env = {
      NODE_ENV: 'development',
      OVERPASS_CONTACT_EMAIL: 'gis@capewise.co.za',
    };

    // First call hits 429 on first mirror: must NOT fail over to second mirror.
    await assert.rejects(
      () =>
        gateway.query({
          query: '[out:json];node(around:100,-33.92,18.42);out;',
          env,
          fetchImpl: mockFetch,
        }),
      (err: unknown) => {
        assert.ok(err instanceof OverpassRateLimitError);
        assert.equal(err.status, 429);
        assert.equal(err.retryAfterMs, 5_000);
        return true;
      },
    );

    assert.equal(attemptedUrls.length, 1, 'HTTP 429 must prevent immediate mirror failover');
    assert.equal(capturedUserAgents[0], 'CapeWise/1.0 (gis@capewise.co.za)');
    assert.equal(gateway.getPausedUntil(), 15_000);

    // Second caller queued after 429 must sleep for the full Retry-After window (5000ms).
    const second = await gateway.query({
      query: '[out:json];node(around:200,-33.93,18.43);out;',
      env,
      fetchImpl: mockFetch,
    });

    assert.deepEqual(sleepCalls, [5_000]);
    assert.equal(second.data.elements?.length, 1);
  });

  it('coalesces concurrent identical queries and serves subsequent hits from bounded LRU cache', async () => {
    const gateway = new OverpassGateway({ minIntervalMs: 0, cacheTtlMs: 60_000 });
    let fetchCalls = 0;

    let releaseFetch!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });

    const mockFetch: typeof fetch = async () => {
      fetchCalls += 1;
      await gate;
      return new Response(JSON.stringify({ elements: [{ id: 42 }] }), { status: 200 });
    };

    const query = '[out:json];node(around:150,-33.924,18.424);out;';
    const env = {
      NODE_ENV: 'production',
      OVERPASS_BASE_URL: 'https://overpass.internal.capewise.co.za',
    };

    const p1 = gateway.query({ query, env, fetchImpl: mockFetch });
    const p2 = gateway.query({ query, env, fetchImpl: mockFetch });
    releaseFetch();

    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(fetchCalls, 1, 'Concurrent identical queries must coalesce into one upstream call');
    assert.equal(r1.data.elements?.length, 1);
    assert.equal(r2.data.elements?.length, 1);

    const r3 = await gateway.query({ query, env, fetchImpl: mockFetch });
    assert.equal(fetchCalls, 1, 'Subsequent identical query within TTL must hit LRU cache');
    assert.equal(r3.cached, true);
  });

  it('runs a single gateway-governed health check against the active endpoint', async () => {
    const gateway = new OverpassGateway({ minIntervalMs: 0 });
    const calls: string[] = [];

    const health = await gateway.checkHealth({
      env: {
        NODE_ENV: 'production',
        OVERPASS_BASE_URL: 'https://overpass.internal.capewise.co.za',
      },
      fetchImpl: (async (input: RequestInfo | URL) => {
        calls.push(String(input));
        return new Response(JSON.stringify({ elements: [] }), { status: 200 });
      }) as typeof fetch,
    });

    assert.equal(health.status, 'ready');
    assert.deepEqual(calls, ['https://overpass.internal.capewise.co.za/api/interpreter']);

    const unconfiguredHealth = await gateway.checkHealth({
      env: { NODE_ENV: 'production' },
    });
    assert.equal(unconfiguredHealth.status, 'offline');
    assert.match(unconfiguredHealth.message, /OVERPASS_BASE_URL/);
  });
});

describe('/api/proxy Overpass allowlist removal', () => {
  it('server.ts allowedDomains omits public Overpass hosts and proxyCoordinator returns HTTP 403', async () => {
    const serverSource = readFileSync(resolve(process.cwd(), 'server.ts'), 'utf8');
    const match = serverSource.match(
      /const\s+allowedDomains\s*=\s*new\s+Set\s*\(\s*\[([\s\S]*?)\]\s*\)/,
    );
    assert.ok(match, 'server.ts must define allowedDomains');
    const allowedDomains = new Set<string>();
    for (const m of match[1].matchAll(/['"]([^'"]+)['"]/g)) {
      allowedDomains.add(m[1]);
    }

    assert.equal(allowedDomains.has('overpass-api.de'), false);
    assert.equal(allowedDomains.has('overpass.kumi.systems'), false);
    assert.equal(allowedDomains.has('overpass.openstreetmap.ru'), false);

    const { proxyHandler } = createProxyHandlers({
      allowedDomains,
      fetchImpl: (async () => {
        throw new Error('upstream fetch must not be called for blocked Overpass hosts');
      }) as typeof fetch,
    });

    for (const blockedUrl of [
      'https://overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter',
    ]) {
      let statusCode = 0;
      let jsonBody: unknown = null;
      const req = {
        method: 'POST',
        query: { url: blockedUrl },
        headers: {},
        on: () => {},
        off: () => {},
      } as unknown as Parameters<typeof proxyHandler>[0];
      const res = {
        locals: {},
        headersSent: false,
        writableEnded: false,
        on: () => {},
        once: () => {},
        off: () => {},
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(body: unknown) {
          jsonBody = body;
          return this;
        },
        setHeader() {
          return this;
        },
        send() {
          return this;
        },
      } as unknown as Parameters<typeof proxyHandler>[1];

      await proxyHandler(req, res, () => {});
      assert.equal(statusCode, 403, `Expected HTTP 403 for ${blockedUrl}`);
      assert.ok(jsonBody && typeof jsonBody === 'object');
    }
  });
});

describe('Server-side /api/context/transit and /api/context/transit/health handlers', () => {
  it('rejects Null-Island [0,0] coordinates with HTTP 400 and serves ODbL-attributed transit summaries', async () => {
    const stubProvider = {
      async getPropertyTransitSummary(lon: number, lat: number, radiusMeters = 800) {
        return {
          state: 'LIVE',
          sourceAttribution: '© OpenStreetMap contributors (ODbL 1.0)',
          data: {
            transitScore: 75,
            nearestTransitStop: {
              id: 'osm_1',
              name: 'Adderley MyCiTi',
              type: 'bus_stop',
              coordinates: [lon, lat],
              distanceMeters: 120,
            },
            busStopsCount500m: 2,
            railStationsCount1000m: 1,
            taxiRanksCount1000m: 0,
            walkabilityAssessment: 'GOOD',
            amenities: [],
            retrievedAt: new Date().toISOString(),
            attribution: '© OpenStreetMap contributors (ODbL 1.0)',
            radiusMeters,
          },
        };
      },
      async checkHealth() {
        return {
          status: 'ready' as const,
          message: 'Overpass endpoint operational',
          lastChecked: new Date().toISOString(),
          latencyMs: 15,
        };
      },
    };

    const transitHandler = createTransitContextHandler({ transitProvider: stubProvider });
    const healthHandler = createTransitHealthHandler({ transitProvider: stubProvider });

    const invoke = async (
      handler: ReturnType<typeof createTransitContextHandler>,
      query: Record<string, string>,
    ) => {
      let statusCode = 200;
      let payload: unknown = null;
      const headers: Record<string, string> = {};
      const req = { query } as unknown as Parameters<typeof handler>[0];
      const res = {
        status(code: number) {
          statusCode = code;
          return this;
        },
        json(body: unknown) {
          payload = body;
          return this;
        },
        setHeader(key: string, value: string) {
          headers[key.toLowerCase()] = value;
          return this;
        },
      } as unknown as Parameters<typeof handler>[1];
      await handler(req, res, () => {});
      return { statusCode, payload, headers };
    };

    const nullIsland = await invoke(transitHandler, { lat: '0', lon: '0' });
    assert.equal(nullIsland.statusCode, 400);

    const ok = await invoke(transitHandler, { lat: '-33.9249', lon: '18.4241', radiusMeters: '600' });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.headers['x-capewise-provenance'], 'osm-overpass-gateway');
    assert.equal((ok.payload as { attribution?: string }).attribution, '© OpenStreetMap contributors (ODbL 1.0)');

    const health = await invoke(healthHandler, {});
    assert.equal(health.statusCode, 200);
    assert.equal((health.payload as { status?: string }).status, 'ready');
  });
});
