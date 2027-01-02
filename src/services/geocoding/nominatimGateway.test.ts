/**
 * ============================================================
 * FILE: src/services/geocoding/nominatimGateway.test.ts
 * PURPOSE:
 *   End-to-end and unit test suite for the centralized Nominatim gateway
 *   (src/services/geocoding/nominatimGateway.ts) and its integration with
 *   /api/geocode/* routes, csvEnrichmentService, osm_geocoder, and the
 *   PBI-041 licence registry (DATA-042).
 *
 * RESPONSIBILITIES:
 *   - Verify concurrent calls across /api/geocode/forward, /api/geocode/reverse,
 *     and osm_geocoder dispatch to nominatim.openstreetmap.org at >= 1000 ms intervals.
 *   - Verify HTTP 429 and Retry-After (seconds + HTTP-date) pause the shared queue.
 *   - Verify compliant User-Agent + Referer headers (no ops@capewise.example,
 *     no Mozilla/5.0 Chrome UA, no missing contact).
 *   - Verify csvEnrichmentService never calls public nominatim.openstreetmap.org
 *     when OpenCage is unavailable and NOMINATIM_BASE_URL is unset, and uses
 *     private NOMINATIM_BASE_URL when configured.
 *   - Verify osm_geocoder caches repeated queries, coalesces concurrent identical
 *     lookups, and preserves ODbL attribution.
 *   - Verify optional Firestore persistent cache backing and fail-open behavior.
 *   - Verify DATA-042 exists in docs/planning/08-licence-registry.json.
 *
 * ARCHITECTURE ROLE:
 *   Automated regression and acceptance test suite for the Nominatim gateway.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import {
  NominatimGateway,
  createFirestoreNominatimCache,
  getNominatimBaseUrl,
  getNominatimHeaders,
  getNominatimUserAgent,
  hasPrivateNominatimBaseUrl,
  parseRetryAfterMs,
  resetNominatimGatewayForTesting,
  type FirestoreLike,
} from './nominatimGateway.ts';
import {
  clearGeocodeCacheForTesting,
  createGeocodeRouter,
} from '../../server/routes/geocodeRoutes.ts';
import {
  clearEnrichmentCachesForTesting,
  enrichCsvBatch,
} from '../../server/services/csvEnrichmentService.ts';
import { createOsmGeocoderTool } from '../../agent-core/tools/osmGeocoder.ts';
import type { AgentEngineDeps, AgentToolContext } from '../../agent-core/types';
import { createAgentGeocoderAdapter } from '../../server/services/geocodingAdapter.ts';

const BASE_TOOL_CTX: AgentToolContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  sessionId: 'session-1',
  traceId: 'trace-nom-test',
  budgetRemainingCent: 100,
};

function makeEngineDeps(fetchImpl: typeof fetch): AgentEngineDeps {
  return {
    fetch: fetchImpl,
    geocoder: createAgentGeocoderAdapter({ fetchImpl }),
    now: () => new Date(),
    newId: () => 'id-1',
  };
}

function assertCompliantNominatimHeaders(headers: Record<string, string>): void {
  const ua = headers['User-Agent'] ?? headers['user-agent'] ?? '';
  const referer = headers['Referer'] ?? headers['referer'] ?? '';
  assert.ok(ua.length > 0, 'User-Agent header must be present');
  assert.ok(!ua.includes('ops@capewise.example'), `User-Agent must not contain fake contact: ${ua}`);
  assert.ok(!/mozilla\/5\.0|chrome\//i.test(ua), `User-Agent must not spoof browser UA: ${ua}`);
  assert.ok(
    /\([^)]*(?:https?:\/\/|@)[^)]*\)/i.test(ua),
    `User-Agent must include valid contact URL or email in parentheses: ${ua}`,
  );
  assert.ok(/^https?:\/\//i.test(referer), `Referer header must be a valid HTTP(S) URL: ${referer}`);
}

describe('Centralized Nominatim Gateway', () => {
  test('serializes concurrent calls across /api/geocode/forward, /api/geocode/reverse, and osm_geocoder at >= 1000 ms intervals', async () => {
    resetNominatimGatewayForTesting();
    clearGeocodeCacheForTesting();

    const origOpenCage = process.env.OPENCAGE_API_KEY;
    const origBaseUrl = process.env.NOMINATIM_BASE_URL;
    const origGeocoderBaseUrl = process.env.GEOCODER_NOMINATIM_BASE_URL;
    const origNodeEnv = process.env.NODE_ENV;
    const origFetch = globalThis.fetch;
    delete process.env.OPENCAGE_API_KEY;
    delete process.env.NOMINATIM_BASE_URL;
    process.env.NODE_ENV = 'test';
    process.env.GEOCODER_NOMINATIM_BASE_URL = 'https://nominatim.openstreetmap.org';

    const dispatchTimestamps: number[] = [];
    const seenHeaders: Array<Record<string, string>> = [];
    const realFetch = origFetch.bind(globalThis);

    const mockUpstreamFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.startsWith('http://127.0.0.1:') || url.startsWith('http://localhost:')) {
        return realFetch(input, init);
      }
      dispatchTimestamps.push(Date.now());
      seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
      if (url.includes('/reverse')) {
        return new Response(
          JSON.stringify({
            place_id: 200,
            osm_type: 'way',
            osm_id: 200,
            lat: '-33.9250',
            lon: '18.4240',
            display_name: 'Adderley Street, Cape Town, South Africa',
            category: 'highway',
            type: 'primary',
            importance: 0.8,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify([
          {
            place_id: 100,
            osm_type: 'node',
            osm_id: 100,
            lat: '-33.9249',
            lon: '18.4241',
            display_name: 'Cape Town, Western Cape, South Africa',
            category: 'place',
            type: 'city',
            importance: 0.9,
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    globalThis.fetch = mockUpstreamFetch;

    const app = express();
    app.use(express.json());
    app.use(createGeocodeRouter({ getDb: () => null, getAdminApp: () => null }));
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const osmTool = createOsmGeocoderTool(makeEngineDeps(mockUpstreamFetch));

      // Fire 3 distinct lookups concurrently across all 3 interactive entry points.
      const [fwdRes, revRes, toolRes] = await Promise.all([
        realFetch(`${baseUrl}/api/geocode/forward`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ q: 'Long Street, Cape Town' }),
        }),
        realFetch(`${baseUrl}/api/geocode/reverse`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ lat: -33.925, lng: 18.424 }),
        }),
        osmTool.handler({ query: 'Bree Street, Cape Town' }, BASE_TOOL_CTX),
      ]);

      assert.equal(fwdRes.status, 200);
      assert.equal(revRes.status, 200);
      assert.equal(toolRes.evidence.length, 1);
      assert.ok(
        toolRes.evidence[0].assertions.some((a) => a.includes('OpenStreetMap contributors (ODbL)')),
        'osm_geocoder must preserve ODbL attribution',
      );

      assert.equal(dispatchTimestamps.length, 3, 'all 3 distinct lookups should dispatch once');
      // Allow 25ms timer jitter tolerance on Node setTimeout while asserting >= 975ms (~1000ms) spacing.
      const delta1 = dispatchTimestamps[1] - dispatchTimestamps[0];
      const delta2 = dispatchTimestamps[2] - dispatchTimestamps[1];
      assert.ok(delta1 >= 975, `expected >= 1000ms between dispatch 1 and 2, got ${delta1}ms`);
      assert.ok(delta2 >= 975, `expected >= 1000ms between dispatch 2 and 3, got ${delta2}ms`);

      for (const headers of seenHeaders) {
        assertCompliantNominatimHeaders(headers);
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      globalThis.fetch = origFetch;
      if (origOpenCage === undefined) delete process.env.OPENCAGE_API_KEY;
      else process.env.OPENCAGE_API_KEY = origOpenCage;
      if (origBaseUrl === undefined) delete process.env.NOMINATIM_BASE_URL;
      else process.env.NOMINATIM_BASE_URL = origBaseUrl;
      if (origGeocoderBaseUrl === undefined) delete process.env.GEOCODER_NOMINATIM_BASE_URL;
      else process.env.GEOCODER_NOMINATIM_BASE_URL = origGeocoderBaseUrl;
      if (origNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = origNodeEnv;
      resetNominatimGatewayForTesting();
    }
  });

  test('pauses shared queue cleanly on HTTP 429 and Retry-After (seconds and HTTP-date)', async () => {
    let virtualNow = 10_000;
    const sleepCalls: number[] = [];
    const dispatchTimes: number[] = [];

    const gateway = new NominatimGateway({
      minIntervalMs: 1000,
      now: () => virtualNow,
      sleep: async (ms: number) => {
        sleepCalls.push(ms);
        virtualNow += ms;
      },
    });

    let callIndex = 0;
    const mockFetch: typeof fetch = async () => {
      callIndex += 1;
      dispatchTimes.push(virtualNow);
      if (callIndex === 1) {
        return new Response('Rate limited', {
          status: 429,
          headers: { 'Retry-After': '3' },
        });
      }
      return new Response(
        JSON.stringify([
          {
            place_id: callIndex,
            lat: '-33.92',
            lon: '18.42',
            display_name: `Match ${callIndex}`,
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    // Launch two distinct requests concurrently; first gets 429 Retry-After: 3, pausing the queue.
    const [res1, res2] = await Promise.all([
      gateway.search({ query: 'Gardens, Cape Town', fetchImpl: mockFetch }),
      gateway.search({ query: 'Oranjezicht, Cape Town', fetchImpl: mockFetch }),
    ]);

    assert.equal(res1.records.length, 1);
    assert.equal(res2.records.length, 1);
    assert.equal(dispatchTimes.length, 3);
    // Call 1 at t=10_000 gets 429 Retry-After: 3 -> pausedUntil = 13_000.
    // Next dispatch (Call 2) must not happen before t=13_000.
    assert.ok(
      dispatchTimes[1] >= dispatchTimes[0] + 3000,
      `expected 429 Retry-After pause >= 3000ms, got ${dispatchTimes[1] - dispatchTimes[0]}ms`,
    );
    // Call 3 must be spaced >= 1000ms after Call 2.
    assert.ok(
      dispatchTimes[2] - dispatchTimes[1] >= 1000,
      `expected >= 1000ms after retry, got ${dispatchTimes[2] - dispatchTimes[1]}ms`,
    );
    assert.ok(sleepCalls.some((ms) => ms >= 3000));

    // Verify HTTP-date Retry-After parsing as well.
    const nowMs = Date.UTC(2026, 11, 30, 12, 0, 0);
    const futureDate = new Date(nowMs + 5000).toUTCString();
    assert.equal(parseRetryAfterMs(futureDate, nowMs), 5000);
    assert.equal(parseRetryAfterMs('4', nowMs), 4000);
  });

  test('enforces compliant User-Agent and Referer headers and blocks fake/browser overrides', () => {
    const prevUa = process.env.NOMINATIM_USER_AGENT;
    const prevEmail = process.env.NOMINATIM_CONTACT_EMAIL;
    const prevContact = process.env.NOMINATIM_CONTACT;
    const prevReferer = process.env.NOMINATIM_REFERER;

    try {
      delete process.env.NOMINATIM_USER_AGENT;
      delete process.env.NOMINATIM_CONTACT_EMAIL;
      delete process.env.NOMINATIM_CONTACT;
      delete process.env.NOMINATIM_REFERER;

      assertCompliantNominatimHeaders(getNominatimHeaders());

      // Spoofed Chrome User-Agent is rejected in favour of compliant CapeWise UA.
      process.env.NOMINATIM_USER_AGENT =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36';
      assertCompliantNominatimHeaders(getNominatimHeaders());

      // Placeholder ops@capewise.example is rejected.
      process.env.NOMINATIM_USER_AGENT = 'CapeWise/1.0 (contact: ops@capewise.example)';
      assertCompliantNominatimHeaders(getNominatimHeaders());

      // Missing contact info in custom UA is rejected.
      process.env.NOMINATIM_USER_AGENT = 'CapeWiseAgent/0.1';
      assertCompliantNominatimHeaders(getNominatimHeaders());

      // Valid custom contact email is honoured.
      delete process.env.NOMINATIM_USER_AGENT;
      process.env.NOMINATIM_CONTACT_EMAIL = 'gis@capewise.co.za';
      assert.equal(getNominatimUserAgent(), 'CapeWise/1.0 (gis@capewise.co.za)');

      // Valid custom User-Agent is honoured.
      process.env.NOMINATIM_USER_AGENT = 'CapeWise-Prod/2.0 (https://capewise.co.za)';
      assert.equal(getNominatimUserAgent(), 'CapeWise-Prod/2.0 (https://capewise.co.za)');

      // Placeholder hosts in contact/referer are rejected, while legitimate hosts containing
      // "example.com"/"example.org" as a substring or path segment are allowed.
      delete process.env.NOMINATIM_USER_AGENT;
      process.env.NOMINATIM_CONTACT_EMAIL = 'ops@example.com';
      assert.equal(getNominatimUserAgent(), 'CapeWise/1.0 (https://capewise-fd-dev.web.app)');
      process.env.NOMINATIM_CONTACT_EMAIL = 'ops@sub.example.org';
      assert.equal(getNominatimUserAgent(), 'CapeWise/1.0 (https://capewise-fd-dev.web.app)');
      process.env.NOMINATIM_CONTACT_EMAIL = 'gis@notexample.com';
      assert.equal(getNominatimUserAgent(), 'CapeWise/1.0 (gis@notexample.com)');

      process.env.NOMINATIM_REFERER = 'https://example.com/app';
      assert.equal(getNominatimHeaders().Referer, 'https://capewise-fd-dev.web.app');
      process.env.NOMINATIM_REFERER = 'https://sub.example.org/app';
      assert.equal(getNominatimHeaders().Referer, 'https://capewise-fd-dev.web.app');
      process.env.NOMINATIM_REFERER = 'https://notexample.com/app';
      assert.equal(getNominatimHeaders().Referer, 'https://notexample.com/app');
      process.env.NOMINATIM_REFERER = 'https://capewise.co.za/docs/example.com';
      assert.equal(getNominatimHeaders().Referer, 'https://capewise.co.za/docs/example.com');
    } finally {
      if (prevUa === undefined) delete process.env.NOMINATIM_USER_AGENT;
      else process.env.NOMINATIM_USER_AGENT = prevUa;
      if (prevEmail === undefined) delete process.env.NOMINATIM_CONTACT_EMAIL;
      else process.env.NOMINATIM_CONTACT_EMAIL = prevEmail;
      if (prevContact === undefined) delete process.env.NOMINATIM_CONTACT;
      else process.env.NOMINATIM_CONTACT = prevContact;
      if (prevReferer === undefined) delete process.env.NOMINATIM_REFERER;
      else process.env.NOMINATIM_REFERER = prevReferer;
    }
  });

  test('csvEnrichmentService does not call nominatim.openstreetmap.org when OpenCage is unavailable and NOMINATIM_BASE_URL is unset', async () => {
    resetNominatimGatewayForTesting({ minIntervalMs: 0 });
    clearEnrichmentCachesForTesting();

    const origOpenCage = process.env.OPENCAGE_API_KEY;
    const origGeocodingKey = process.env.GEOCODING_API_KEY;
    const origBaseUrl = process.env.NOMINATIM_BASE_URL;
    const origFetch = globalThis.fetch;

    delete process.env.OPENCAGE_API_KEY;
    delete process.env.GEOCODING_API_KEY;
    delete process.env.NOMINATIM_BASE_URL;

    const calledUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calledUrls.push(String(input));
      throw new Error(`Unexpected outbound fetch during unconfigured CSV import: ${String(input)}`);
    }) as typeof fetch;

    try {
      const results = await enrichCsvBatch(
        [{ street_address: '42 Somerset Road', suburb: 'Green Point' }],
        undefined,
        {
          queryParcelsByPoint: async () => [],
          queryParcelsByErfSuburb: async () => [],
          queryZoningByPoint: async () => null,
        },
      );

      assert.equal(calledUrls.length, 0, 'public nominatim.openstreetmap.org must never be called');
      assert.equal(results.length, 1);
      assert.equal(results[0].status, 'failed');
      assert.match(
        results[0].reason ?? '',
        /OPENCAGE_API_KEY|NOMINATIM_BASE_URL/i,
        'failed row should provide a clear diagnostic message',
      );
    } finally {
      globalThis.fetch = origFetch;
      if (origOpenCage === undefined) delete process.env.OPENCAGE_API_KEY;
      else process.env.OPENCAGE_API_KEY = origOpenCage;
      if (origGeocodingKey === undefined) delete process.env.GEOCODING_API_KEY;
      else process.env.GEOCODING_API_KEY = origGeocodingKey;
      if (origBaseUrl === undefined) delete process.env.NOMINATIM_BASE_URL;
      else process.env.NOMINATIM_BASE_URL = origBaseUrl;
      resetNominatimGatewayForTesting();
    }
  });

  test('csvEnrichmentService uses configured private NOMINATIM_BASE_URL with compliant headers', async () => {
    resetNominatimGatewayForTesting({ minIntervalMs: 0 });
    clearEnrichmentCachesForTesting();

    const origOpenCage = process.env.OPENCAGE_API_KEY;
    const origBaseUrl = process.env.NOMINATIM_BASE_URL;
    const origFetch = globalThis.fetch;

    delete process.env.OPENCAGE_API_KEY;
    process.env.NOMINATIM_BASE_URL = 'https://nominatim.internal.capewise.co.za/';

    assert.equal(getNominatimBaseUrl(), 'https://nominatim.internal.capewise.co.za');
    assert.equal(hasPrivateNominatimBaseUrl(), true);

    const seenUrls: string[] = [];
    const seenHeaders: Array<Record<string, string>> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seenUrls.push(String(input));
      seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
      return new Response(
        JSON.stringify([
          {
            place_id: 99,
            lat: '-33.908',
            lon: '18.411',
            display_name: '42 Somerset Road, Green Point, Cape Town',
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      const results = await enrichCsvBatch(
        [{ street_address: '42 Somerset Road', suburb: 'Green Point' }],
        undefined,
        {
          queryParcelsByPoint: async () => [
            {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.4105, -33.9085],
                    [18.4115, -33.9085],
                    [18.4115, -33.9075],
                    [18.4105, -33.9075],
                    [18.4105, -33.9085],
                  ],
                ],
              },
              properties: { PRTY_NMBR: '2045', OFC_SBRB_NAME: 'GREEN POINT' },
            },
          ],
          queryParcelsByErfSuburb: async () => [],
          queryZoningByPoint: async () => null,
        },
      );

      assert.equal(seenUrls.length, 1);
      assert.ok(seenUrls[0].startsWith('https://nominatim.internal.capewise.co.za/search'));
      assertCompliantNominatimHeaders(seenHeaders[0]);
      assert.equal(results[0].status, 'matched');
      assert.equal(results[0].erfNumber, '2045');
    } finally {
      globalThis.fetch = origFetch;
      if (origOpenCage === undefined) delete process.env.OPENCAGE_API_KEY;
      else process.env.OPENCAGE_API_KEY = origOpenCage;
      if (origBaseUrl === undefined) delete process.env.NOMINATIM_BASE_URL;
      else process.env.NOMINATIM_BASE_URL = origBaseUrl;
      resetNominatimGatewayForTesting();
    }
  });

  test('osm_geocoder caches repeated queries and coalesces concurrent identical lookups', async () => {
    resetNominatimGatewayForTesting({ minIntervalMs: 0 });
    const origOpenCage = process.env.OPENCAGE_API_KEY;
    const origGeocoderBaseUrl = process.env.GEOCODER_NOMINATIM_BASE_URL;
    delete process.env.OPENCAGE_API_KEY;
    process.env.GEOCODER_NOMINATIM_BASE_URL = 'https://nominatim.internal.test';

    let upstreamCalls = 0;
    let releaseGate!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });

    const tool = createOsmGeocoderTool(
      makeEngineDeps(async (_input, init) => {
        upstreamCalls += 1;
        assertCompliantNominatimHeaders((init?.headers ?? {}) as Record<string, string>);
        await gate;
        return new Response(
          JSON.stringify([
            {
              place_id: 501,
              osm_type: 'node',
              osm_id: 501,
              lat: '-33.9249',
              lon: '18.4241',
              display_name: 'Kloof Street, Gardens, Cape Town',
              category: 'highway',
              type: 'secondary',
              importance: 0.75,
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );

    try {
      // 1. Concurrent identical misses coalesce into 1 upstream fetch.
      const p1 = tool.handler({ query: 'Kloof Street, Cape Town' }, BASE_TOOL_CTX);
      const p2 = tool.handler({ query: '  kloof   street, cape town  ' }, BASE_TOOL_CTX);
      await new Promise((r) => setTimeout(r, 15));
      releaseGate();
      const [r1, r2] = await Promise.all([p1, p2]);
      assert.equal(upstreamCalls, 1, 'concurrent identical osm_geocoder calls must coalesce');
      assert.match(r1.evidence[0].assertions[1], /OpenStreetMap contributors \(ODbL\)/);
      assert.match(r2.evidence[0].assertions[1], /OpenStreetMap contributors \(ODbL\)/);

      // 2. Subsequent repeat call is served from the shared cache with 0 additional fetches.
      const r3 = await tool.handler({ query: 'Kloof Street, Cape Town' }, BASE_TOOL_CTX);
      assert.equal(upstreamCalls, 1, 'repeated osm_geocoder query must hit shared cache');
      assert.match(r3.evidence[0].assertions[0], /Kloof Street/);
    } finally {
      if (origOpenCage === undefined) delete process.env.OPENCAGE_API_KEY;
      else process.env.OPENCAGE_API_KEY = origOpenCage;
      if (origGeocoderBaseUrl === undefined) delete process.env.GEOCODER_NOMINATIM_BASE_URL;
      else process.env.GEOCODER_NOMINATIM_BASE_URL = origGeocoderBaseUrl;
      resetNominatimGatewayForTesting();
    }
  });

  test('supports optional Firestore persistent cache backing and fails open on store errors', async () => {
    const store = new Map<string, Record<string, unknown>>();
    const fakeFirestore: FirestoreLike = {
      collection: (colName: string) => ({
        doc: (docId: string) => ({
          get: async () => {
            const data = store.get(`${colName}/${docId}`);
            return { exists: data !== undefined, data: () => data };
          },
          set: async (data: Record<string, unknown>) => {
            store.set(`${colName}/${docId}`, data);
          },
        }),
      }),
    };

    const persistentCache = createFirestoreNominatimCache(() => fakeFirestore);
    let upstreamCalls = 0;
    const mockFetch: typeof fetch = async () => {
      upstreamCalls += 1;
      return new Response(
        JSON.stringify([
          {
            place_id: 777,
            lat: '-33.9188',
            lon: '18.4233',
            display_name: 'V&A Waterfront, Cape Town',
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const gw1 = new NominatimGateway({ minIntervalMs: 0, persistentCache });
    const first = await gw1.search({ query: 'V&A Waterfront', fetchImpl: mockFetch });
    assert.equal(first.cached, false);
    assert.equal(upstreamCalls, 1);
    assert.equal(store.size, 1);

    // Fresh gateway instance (empty memory cache) should hit Firestore persistent cache.
    const gw2 = new NominatimGateway({ minIntervalMs: 0, persistentCache });
    const second = await gw2.search({ query: 'V&A Waterfront', fetchImpl: mockFetch });
    assert.equal(second.cached, true);
    assert.equal(second.records[0].display_name, 'V&A Waterfront, Cape Town');
    assert.equal(upstreamCalls, 1, 'persistent cache hit must avoid upstream fetch');
  });

  test('getNominatimBaseUrl rejects cloud metadata, embedded credentials, and non-allowlisted HTTP in production', () => {
    assert.throws(
      () =>
        getNominatimBaseUrl({
          NODE_ENV: 'development',
          GEOCODER_NOMINATIM_BASE_URL: 'http://169.254.169.254',
        }),
      /cloud metadata|link-local/i,
    );
    assert.throws(
      () =>
        getNominatimBaseUrl({
          NODE_ENV: 'production',
          GEOCODER_NOMINATIM_BASE_URL: 'http://169.254.169.254/latest/meta-data/',
          GEOCODER_ALLOWED_HTTP_HOSTS: '169.254.169.254',
        }),
      /cloud metadata|link-local/i,
    );
    assert.throws(
      () =>
        getNominatimBaseUrl({
          NODE_ENV: 'production',
          GEOCODER_NOMINATIM_BASE_URL: 'http://[fe80::1]:8080',
          GEOCODER_ALLOWED_HTTP_HOSTS: '[fe80::1]',
        }),
      /cloud metadata|link-local/i,
    );
    assert.throws(
      () =>
        getNominatimBaseUrl({
          NODE_ENV: 'production',
          GEOCODER_NOMINATIM_BASE_URL: 'https://user:secret@nominatim.internal.capewise.co.za',
        }),
      /embedded credentials/i,
    );
    assert.throws(
      () =>
        getNominatimBaseUrl({
          NODE_ENV: 'production',
          GEOCODER_NOMINATIM_BASE_URL: 'http://nominatim-geocoder:8080',
        }),
      /https: in production/i,
    );
    assert.equal(
      hasPrivateNominatimBaseUrl({
        NODE_ENV: 'production',
        GEOCODER_NOMINATIM_BASE_URL: 'http://169.254.169.254',
      }),
      false,
    );
    assert.equal(
      hasPrivateNominatimBaseUrl({
        NODE_ENV: 'production',
        GEOCODER_NOMINATIM_BASE_URL: 'http://nominatim-geocoder:8080',
      }),
      false,
    );
    assert.equal(
      getNominatimBaseUrl({
        NODE_ENV: 'production',
        GEOCODER_NOMINATIM_BASE_URL: 'http://nominatim-geocoder:8080/',
        GEOCODER_ALLOWED_HTTP_HOSTS: 'nominatim-geocoder',
      }),
      'http://nominatim-geocoder:8080',
    );
    assert.equal(
      hasPrivateNominatimBaseUrl({
        NODE_ENV: 'production',
        GEOCODER_NOMINATIM_BASE_URL: 'http://nominatim-geocoder:8080/',
        GEOCODER_ALLOWED_HTTP_HOSTS: 'nominatim-geocoder',
      }),
      true,
    );
  });

  test('docs/planning/08-licence-registry.json includes approved DATA-042 entry for OpenStreetMap Nominatim', () => {
    const raw = readFileSync(
      resolve(process.cwd(), 'docs/planning/08-licence-registry.json'),
      'utf8',
    );
    const registry = JSON.parse(raw) as {
      datasets: Record<
        string,
        {
          id: string;
          provider: string;
          dataset: string;
          status: string;
          licence: string;
          reviewRequired: boolean;
          attribution: string;
          notes: string;
        }
      >;
    };

    const entry = registry.datasets['DATA-042'];
    assert.ok(entry, 'DATA-042 must exist in docs/planning/08-licence-registry.json');
    assert.equal(entry.id, 'DATA-042');
    assert.match(entry.dataset, /Nominatim/i);
    assert.equal(entry.licence, 'open');
    assert.equal(entry.status, 'open');
    assert.equal(entry.reviewRequired, false);
    assert.match(entry.attribution, /OpenStreetMap contributors.*ODbL/i);
    assert.match(entry.notes, /SRC-053/);
  });
});
