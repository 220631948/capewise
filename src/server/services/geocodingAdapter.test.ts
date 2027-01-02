/**
 * ============================================================
 * FILE: src/server/services/geocodingAdapter.test.ts
 * PURPOSE:
 *   End-to-end unit and integration tests for the shared provider-agnostic
 *   geocoding adapter (geocodingAdapter.ts) and its consumers
 *   (csvEnrichmentService, osm_geocoder, /api/proxy allowlist, and
 *   08-licence-registry.json).
 *
 * RESPONSIBILITIES:
 *   - Verify OpenCage, private Nominatim, and commercial secondary routing.
 *   - Verify production mode rejects nominatim.openstreetmap.org with 503.
 *   - Verify unconfigured environments fail closed with 503 (never defaulting
 *     to nominatim.openstreetmap.org).
 *   - Verify Null-Island [0, 0] and EPSG:4326 bounds validation before fetch.
 *   - Verify csvEnrichmentService routes through configured geocoder without
 *     hitting nominatim.openstreetmap.org or stalling behind 1 req/s pacing.
 *   - Verify osm_geocoder routes through configured geocoder, preserves output
 *     schema + ODbL attribution, and omits nominatim.openstreetmap.org from
 *     default egress.
 *   - Verify /api/proxy rejects requests targeting nominatim.openstreetmap.org.
 *   - Verify docs/planning/08-licence-registry.json registers active geocoders.
 *
 * ARCHITECTURE ROLE:
 *   Primary regression suite guarding elimination of public OSM Nominatim.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import {
  GeocoderConfigurationError,
  PUBLIC_NOMINATIM_HOST,
  createAgentGeocoderAdapter,
  forwardGeocode,
  getConfiguredGeocoderEgressHosts,
  isPublicNominatimHost,
  parseValidatedBaseUrl,
  resolveGeocoderConfig,
  reverseGeocode,
} from './geocodingAdapter.ts';
import {
  clearEnrichmentCachesForTesting,
  enrichCsvBatch,
} from './csvEnrichmentService.ts';
import {
  EgressPolicyError,
  createDefaultRegistry,
  createOsmGeocoderTool,
  findTool,
} from '../../agent-core/index.ts';
import { MAX_RESPONSE_BYTES } from '../../agent-core/tools/boundedFetch.ts';
import { resetNominatimGatewayForTesting } from '../../services/geocoding/nominatimGateway.ts';
import { ProxyLruCache, createProxyHandlers } from '../http/proxyCoordinator.ts';

function withEnv(
  overrides: Record<string, string | null>,
  fn: () => Promise<void> | void,
): Promise<void> | void {
  const prev: Record<string, string | undefined> = {};
  for (const key of Object.keys(overrides)) {
    prev[key] = process.env[key];
    if (overrides[key] === null) {
      delete process.env[key];
    } else {
      process.env[key] = overrides[key];
    }
  }
  const restore = () => {
    for (const key of Object.keys(prev)) {
      if (prev[key] === undefined) delete process.env[key];
      else process.env[key] = prev[key];
    }
  };
  try {
    const result = fn();
    if (result && typeof (result as Promise<void>).then === 'function') {
      return (result as Promise<void>).finally(restore);
    }
    restore();
    return result;
  } catch (err) {
    restore();
    throw err;
  }
}

describe('geocodingAdapter configuration & production guardrails', () => {
  it('detects public nominatim.openstreetmap.org URLs and hostnames', () => {
    assert.equal(isPublicNominatimHost('https://nominatim.openstreetmap.org'), true);
    assert.equal(isPublicNominatimHost('https://NOMINATIM.OPENSTREETMAP.ORG/search'), true);
    assert.equal(isPublicNominatimHost('nominatim.openstreetmap.org.'), true);
    assert.equal(isPublicNominatimHost('http://nominatim-geocoder:8080'), false);
    assert.equal(isPublicNominatimHost('https://nominatim.internal.capewise.co.za'), false);
    assert.equal(isPublicNominatimHost('https://evil.example/?q=nominatim.openstreetmap.org'), false);
    assert.equal(isPublicNominatimHost('https://nominatim.openstreetmap.org.evil.example'), false);
    assert.equal(isPublicNominatimHost('https://nominatim.openstreetmap.org:badport/search'), true);
    assert.equal(isPublicNominatimHost('https://evil.example:badport/?q=nominatim.openstreetmap.org'), false);
  });

  it('fails closed with 503 GEOCODER_NOT_CONFIGURED when no provider is configured', () => {
    assert.throws(
      () =>
        resolveGeocoderConfig({
          NODE_ENV: 'production',
        }),
      (err: unknown) =>
        err instanceof GeocoderConfigurationError &&
        err.code === 'GEOCODER_NOT_CONFIGURED' &&
        err.statusCode === 503,
    );

    assert.throws(
      () =>
        resolveGeocoderConfig({
          NODE_ENV: 'development',
        }),
      (err: unknown) =>
        err instanceof GeocoderConfigurationError &&
        err.code === 'GEOCODER_NOT_CONFIGURED' &&
        err.statusCode === 503,
    );
  });

  it('rejects nominatim.openstreetmap.org in production mode with 503 PUBLIC_NOMINATIM_FORBIDDEN', () => {
    assert.throws(
      () =>
        resolveGeocoderConfig({
          NODE_ENV: 'production',
          GEOCODER_NOMINATIM_BASE_URL: 'https://nominatim.openstreetmap.org',
        }),
      (err: unknown) =>
        err instanceof GeocoderConfigurationError &&
        err.code === 'PUBLIC_NOMINATIM_FORBIDDEN' &&
        err.statusCode === 503,
    );
  });

  it('routes forward and reverse requests to configured private/commercial Nominatim with optional API key', async () => {
    const seenUrls: string[] = [];
    const mockFetch = (async (url: string | URL) => {
      const s = String(url);
      seenUrls.push(s);
      if (s.includes('/search')) {
        return new Response(
          JSON.stringify([
            {
              place_id: 42,
              osm_type: 'way',
              osm_id: 98765,
              lat: '-33.9249',
              lon: '18.4241',
              display_name: '12 Long Street, Cape Town',
              category: 'highway',
              type: 'residential',
              importance: 0.82,
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          place_id: 43,
          osm_type: 'way',
          osm_id: 98766,
          lat: '-33.9249',
          lon: '18.4241',
          display_name: '12 Long Street, Cape Town',
          category: 'highway',
          type: 'residential',
          importance: 0.85,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const env = {
      NODE_ENV: 'production',
      GEOCODER_NOMINATIM_BASE_URL: 'https://nominatim.internal.capewise.co.za/',
      GEOCODER_NOMINATIM_API_KEY: 'test-key',
    };

    const fwd = await forwardGeocode({
      query: '12 Long Street, Cape Town',
      limit: 3,
      countryCode: 'za',
      env,
      fetchImpl: mockFetch,
    });
    assert.equal(fwd.source, 'nominatim');
    assert.equal(fwd.results.length, 1);
    assert.equal(fwd.results[0].lat, -33.9249);
    assert.equal(fwd.results[0].lng, 18.4241);
    assert.ok(seenUrls[0].startsWith('https://nominatim.internal.capewise.co.za/search'));
    assert.ok(seenUrls[0].includes('key=test-key'));
    assert.notEqual(new URL(seenUrls[0]).hostname, PUBLIC_NOMINATIM_HOST);

    const rev = await reverseGeocode({
      lat: -33.9249,
      lng: 18.4241,
      env,
      fetchImpl: mockFetch,
    });
    assert.equal(rev.source, 'nominatim');
    assert.equal(rev.results.length, 1);
    assert.ok(seenUrls[1].startsWith('https://nominatim.internal.capewise.co.za/reverse'));
    assert.notEqual(new URL(seenUrls[1]).hostname, PUBLIC_NOMINATIM_HOST);
  });

  it('rejects Null-Island [0, 0] and out-of-range coordinates before calling upstream fetch', async () => {
    let fetchCalls = 0;
    const spyFetch = (async () => {
      fetchCalls += 1;
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    const env = {
      NODE_ENV: 'production',
      GEOCODER_NOMINATIM_BASE_URL: 'https://nominatim.internal.capewise.co.za',
    };

    await assert.rejects(
      () => reverseGeocode({ lat: 0, lng: 0, env, fetchImpl: spyFetch }),
      /Null Island/i,
    );
    await assert.rejects(
      () => reverseGeocode({ lat: -95, lng: 18.4, env, fetchImpl: spyFetch }),
      /out-of-range|Invalid EPSG:4326/i,
    );
    assert.equal(fetchCalls, 0);
  });
});

describe('csvEnrichmentService geocoding migration', () => {
  it('routes bulk address enrichment through configured private geocoder without public Nominatim or 1 req/s stall', async () => {
    clearEnrichmentCachesForTesting();
    const originalFetch = globalThis.fetch;
    const seenHosts: string[] = [];

    globalThis.fetch = (async (url: string | URL) => {
      const parsed = new URL(String(url));
      seenHosts.push(parsed.hostname);
      return new Response(
        JSON.stringify([
          {
            display_name: `${parsed.searchParams.get('q')}, Cape Town`,
            lat: '-33.9249',
            lon: '18.4241',
            importance: 0.9,
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    try {
      await withEnv(
        {
          NODE_ENV: 'production',
          OPENCAGE_API_KEY: null,
          GEOCODING_API_KEY: null,
          GEOCODER_NOMINATIM_BASE_URL: 'https://nominatim.internal.capewise.co.za',
        },
        async () => {
          const rows = [
            { address: '1 Long Street, Cape Town' },
            { address: '2 Long Street, Cape Town' },
            { address: '3 Long Street, Cape Town' },
            { address: '4 Long Street, Cape Town' },
          ];
          const startedAt = Date.now();
          const results = await enrichCsvBatch(
            rows,
            { streetAddress: 'address' },
            {
              queryParcelsByPoint: async () => [],
              queryZoningByPoint: async () => null,
              maxConcurrency: 4,
            },
          );
          const elapsedMs = Date.now() - startedAt;

          assert.equal(results.length, 4);
          assert.equal(seenHosts.length, 4);
          assert.ok(seenHosts.every((h) => h !== PUBLIC_NOMINATIM_HOST));
          assert.ok(seenHosts.every((h) => h === 'nominatim.internal.capewise.co.za'));
          // 4 distinct addresses must not serialize through a 1 req/s (~3000ms) public queue
          assert.ok(elapsedMs < 1500, `expected parallel private geocoding (<1500ms), took ${elapsedMs}ms`);
        },
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('osm_geocoder migration & dynamic egress', () => {
  it('omits nominatim.openstreetmap.org from default egress and routes through configured private endpoint with ODbL attribution', async () => {
    await withEnv(
      {
        OPENCAGE_API_KEY: null,
        GEOCODING_API_KEY: null,
        GEOCODER_NOMINATIM_BASE_URL: null,
      },
      () => {
        const unconfiguredEgress = getConfiguredGeocoderEgressHosts();
        assert.deepEqual(unconfiguredEgress, []);
        assert.ok(unconfiguredEgress.every((h) => h !== PUBLIC_NOMINATIM_HOST));
      },
    );

    await withEnv(
      {
        NODE_ENV: 'production',
        OPENCAGE_API_KEY: null,
        GEOCODING_API_KEY: null,
        GEOCODER_NOMINATIM_BASE_URL: 'https://nominatim.internal.capewise.co.za',
      },
      async () => {
        resetNominatimGatewayForTesting({ minIntervalMs: 0 });
        const seenUrls: string[] = [];
        const mockFetch = (async (url: string | URL) => {
          seenUrls.push(String(url));
          return new Response(
            JSON.stringify([
              {
                place_id: 101,
                osm_type: 'node',
                osm_id: 555,
                lat: '-33.9249',
                lon: '18.4241',
                display_name: 'Cape Town, Western Cape, South Africa',
                category: 'place',
                type: 'city',
                importance: 0.91,
              },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }) as unknown as typeof fetch;

        const tool = createOsmGeocoderTool({
          fetch: mockFetch,
          geocoder: createAgentGeocoderAdapter({ fetchImpl: mockFetch }),
          now: () => new Date(),
          newId: () => 'id-1',
        });

        assert.deepEqual(tool.egress, ['nominatim.internal.capewise.co.za']);

        const res = await tool.handler(
          { query: 'Cape Town', limit: 1 },
          {
            userId: 'u-1',
            tenantId: 't-1',
            sessionId: 's-1',
            traceId: 'trace-1',
            budgetRemainingCent: 100,
          },
        );

        assert.equal(seenUrls.length, 1);
        assert.ok(seenUrls[0].startsWith('https://nominatim.internal.capewise.co.za/search'));
        assert.equal(res.evidence.length, 1);
        assert.equal(res.evidence[0].source, 'osm');
        assert.equal(res.evidence[0].sourceUrl, 'https://nominatim.internal.capewise.co.za/');
        assert.ok(
          res.evidence[0].assertions.some((a) => a.includes('OpenStreetMap contributors (ODbL)')),
          'ODbL attribution must be preserved',
        );
        const jsonPart = res.content.find((c) => c.type === 'json') as
          | { type: 'json'; data: { mode: string; count: number; results: Array<{ display_name: string; lat: number; lon: number; osm_type: string; osm_id: number }> } }
          | undefined;
        assert.ok(jsonPart);
        assert.equal(jsonPart.data.mode, 'forward');
        assert.equal(jsonPart.data.count, 1);
        assert.equal(jsonPart.data.results[0].osm_id, 555);
      },
    );
  });

  it('succeeds through createDefaultRegistry for explicitly allowlisted HTTP Docker Compose Nominatim and private-IP internal HTTPS Nominatim', async () => {
    const scenarios = [
      {
        label: 'HTTP Docker Compose Nominatim',
        baseUrl: 'http://nominatim-geocoder:8080',
        hostname: 'nominatim-geocoder',
        allowedPrivateHosts: 'nominatim-geocoder',
        allowedHttpHosts: 'nominatim-geocoder',
        resolvedIp: '172.18.0.2',
        query: 'Woodstock, Cape Town',
      },
      {
        label: 'Private-IP HTTPS Nominatim',
        baseUrl: 'https://nominatim.internal.capewise.co.za',
        hostname: 'nominatim.internal.capewise.co.za',
        allowedPrivateHosts: 'nominatim.internal.capewise.co.za',
        allowedHttpHosts: null,
        resolvedIp: '10.0.0.15',
        query: 'Observatory, Cape Town',
      },
    ] as const;

    for (const scenario of scenarios) {
      await withEnv(
        {
          NODE_ENV: 'production',
          OPENCAGE_API_KEY: null,
          GEOCODING_API_KEY: null,
          GEOCODER_NOMINATIM_BASE_URL: scenario.baseUrl,
          GEOCODER_ALLOWED_PRIVATE_HOSTS: scenario.allowedPrivateHosts,
          GEOCODER_ALLOWED_HTTP_HOSTS: scenario.allowedHttpHosts,
        },
        async () => {
          resetNominatimGatewayForTesting({ minIntervalMs: 0 });
          const seenRequests: Array<{ url: string; redirect?: RequestRedirect; referer?: string }> = [];
          const upstreamFetch = (async (input: string | URL | Request, init?: RequestInit) => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
            const headers = (init?.headers ?? {}) as Record<string, string>;
            seenRequests.push({
              url,
              redirect: init?.redirect,
              referer: headers.Referer ?? headers.referer,
            });
            if (url.includes('/reverse')) {
              return new Response(
                JSON.stringify({
                  place_id: 202,
                  osm_type: 'way',
                  osm_id: 888,
                  lat: '-33.928',
                  lon: '18.448',
                  display_name: `${scenario.query}, Western Cape, South Africa`,
                  category: 'place',
                  type: 'suburb',
                  importance: 0.82,
                }),
                { status: 200, headers: { 'content-type': 'application/json' } },
              );
            }
            return new Response(
              JSON.stringify([
                {
                  place_id: 201,
                  osm_type: 'node',
                  osm_id: 777,
                  lat: '-33.928',
                  lon: '18.448',
                  display_name: `${scenario.query}, Western Cape, South Africa`,
                  category: 'place',
                  type: 'suburb',
                  importance: 0.85,
                },
              ]),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }) as unknown as typeof fetch;

          const resolveHost = async () => [{ address: scenario.resolvedIp, family: 4 }];
          const registry = createDefaultRegistry({
            fetch: upstreamFetch,
            resolveHost,
            geocoder: createAgentGeocoderAdapter({ fetchImpl: upstreamFetch, resolveHost }),
            now: () => new Date('2026-12-31T00:00:00.000Z'),
            newId: () => 'id-reg',
          });

          const tool = findTool(registry, 'osm_geocoder');
          assert.deepEqual(tool.egress, [scenario.hostname]);

          const ctx = {
            userId: 'u-1',
            tenantId: 't-1',
            sessionId: 's-1',
            traceId: 'trace-reg',
            budgetRemainingCent: 100,
          };

          const fwd = await tool.handler({ query: scenario.query, limit: 1 }, ctx);
          assert.equal(fwd.evidence.length, 1, `${scenario.label}: forward evidence expected`);
          assert.equal(fwd.evidence[0].sourceUrl, `${scenario.baseUrl}/`);
          assert.ok(
            fwd.evidence[0].assertions.some((a) => a.includes('OpenStreetMap contributors (ODbL)')),
            `${scenario.label}: forward ODbL attribution must be preserved`,
          );

          const rev = await tool.handler({ lat: -33.928, lon: 18.448 }, ctx);
          assert.equal(rev.evidence.length, 1, `${scenario.label}: reverse evidence expected`);
          assert.equal(rev.evidence[0].sourceUrl, `${scenario.baseUrl}/`);
          assert.ok(
            rev.evidence[0].assertions.some((a) => a.includes('OpenStreetMap contributors (ODbL)')),
            `${scenario.label}: reverse ODbL attribution must be preserved`,
          );

          assert.equal(seenRequests.length, 2);
          for (const req of seenRequests) {
            assert.ok(req.url.startsWith(scenario.baseUrl));
            assert.equal(req.redirect, 'manual');
            assert.equal(req.referer, 'https://capewise-fd-dev.web.app');
          }
        },
      );
    }
  });

  it('hardens parseValidatedBaseUrl and blocks cloud metadata, unallowlisted private IPs, and DNS rebinding on osm_geocoder and direct adapter calls', async () => {
    // 1. parseValidatedBaseUrl rejects cloud metadata, link-local IPv6, credentials, and unallowlisted HTTP in production
    assert.throws(
      () => parseValidatedBaseUrl('http://169.254.169.254', 'GEOCODER_NOMINATIM_BASE_URL', { NODE_ENV: 'development' }),
      (err: unknown) => err instanceof GeocoderConfigurationError && err.code === 'INVALID_GEOCODER_URL',
    );
    assert.throws(
      () =>
        parseValidatedBaseUrl('http://169.254.169.254', 'GEOCODER_NOMINATIM_BASE_URL', {
          NODE_ENV: 'production',
          GEOCODER_ALLOWED_HTTP_HOSTS: '169.254.169.254',
        }),
      (err: unknown) => err instanceof GeocoderConfigurationError && err.code === 'INVALID_GEOCODER_URL',
    );
    assert.throws(
      () => parseValidatedBaseUrl('http://[fe80::1]:8080', 'GEOCODER_NOMINATIM_BASE_URL', { NODE_ENV: 'production' }),
      (err: unknown) => err instanceof GeocoderConfigurationError && err.code === 'INVALID_GEOCODER_URL',
    );
    assert.throws(
      () =>
        parseValidatedBaseUrl(
          'https://user:pass@nominatim.internal.capewise.co.za',
          'GEOCODER_NOMINATIM_BASE_URL',
          { NODE_ENV: 'production' },
        ),
      (err: unknown) => err instanceof GeocoderConfigurationError && err.code === 'INVALID_GEOCODER_URL',
    );
    assert.throws(
      () =>
        parseValidatedBaseUrl('http://nominatim-geocoder:8080', 'GEOCODER_NOMINATIM_BASE_URL', {
          NODE_ENV: 'production',
        }),
      (err: unknown) => err instanceof GeocoderConfigurationError && err.code === 'INVALID_GEOCODER_URL',
    );
    assert.equal(
      parseValidatedBaseUrl('http://nominatim-geocoder:8080', 'GEOCODER_NOMINATIM_BASE_URL', {
        NODE_ENV: 'production',
        GEOCODER_ALLOWED_HTTP_HOSTS: 'nominatim-geocoder',
      }).hostname,
      'nominatim-geocoder',
    );

    // 2. osm_geocoder and direct adapter calls fail with EgressPolicyError on 169.254.169.254, unallowlisted 10.0.0.15, and DNS rebinding
    await withEnv(
      {
        NODE_ENV: 'production',
        OPENCAGE_API_KEY: null,
        GEOCODING_API_KEY: null,
        GEOCODER_NOMINATIM_BASE_URL: 'https://nominatim.internal.capewise.co.za',
        GEOCODER_ALLOWED_PRIVATE_HOSTS: null,
        GEOCODER_ALLOWED_HTTP_HOSTS: null,
      },
      async () => {
        resetNominatimGatewayForTesting({ minIntervalMs: 0 });
        let upstreamCalls = 0;
        const stubFetch = (async () => {
          upstreamCalls += 1;
          return new Response('[]', { status: 200 });
        }) as unknown as typeof fetch;

        const ctx = {
          userId: 'u-1',
          tenantId: 't-1',
          sessionId: 's-1',
          traceId: 'trace-ssrf',
          budgetRemainingCent: 100,
        };

        const blockedDnsCases = [
          [{ address: '169.254.169.254', family: 4 }],
          [{ address: '10.0.0.15', family: 4 }],
          [
            { address: '93.184.216.34', family: 4 },
            { address: '169.254.169.254', family: 4 },
          ],
        ];

        for (const records of blockedDnsCases) {
          const resolveHost = async () => records;
          const adapter = createAgentGeocoderAdapter({ fetchImpl: stubFetch, resolveHost });
          const registry = createDefaultRegistry({
            fetch: stubFetch,
            resolveHost,
            geocoder: adapter,
            now: () => new Date('2026-12-31T00:00:00.000Z'),
            newId: () => 'id-ssrf',
          });
          const tool = findTool(registry, 'osm_geocoder');
          assert.deepEqual(tool.egress, ['nominatim.internal.capewise.co.za']);

          await assert.rejects(
            async () => {
              await tool.handler({ query: 'Cape Town', limit: 1 }, ctx);
            },
            (err: unknown) => err instanceof EgressPolicyError && err.code === 'EGRESS_PRIVATE_IP',
          );
          await assert.rejects(
            () => adapter.forward({ query: 'Cape Town', limit: 1 }, ctx),
            (err: unknown) => err instanceof EgressPolicyError && err.code === 'EGRESS_PRIVATE_IP',
          );
        }
        assert.equal(upstreamCalls, 0, 'Blocked SSRF calls must never reach upstream fetch');
      },
    );
  });

  it('succeeds through createDefaultRegistry with OpenCage configured and enforces redirect blocking and bounded JSON', async () => {
    await withEnv(
      {
        NODE_ENV: 'production',
        OPENCAGE_API_KEY: 'live_opencage_test_key_123456',
        GEOCODER_NOMINATIM_BASE_URL: null,
        GEOCODER_ALLOWED_PRIVATE_HOSTS: null,
        GEOCODER_ALLOWED_HTTP_HOSTS: null,
      },
      async () => {
        const opencageFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
          assert.equal(init?.redirect, 'manual');
          return new Response(
            JSON.stringify({
              results: [
                {
                  formatted: 'Gardens, Cape Town, South Africa',
                  geometry: { lat: -33.934, lng: 18.412 },
                  confidence: 9,
                  components: { _category: 'place', _type: 'suburb' },
                  annotations: { OSM: { url: 'https://www.openstreetmap.org/node/424242' } },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }) as unknown as typeof fetch;

        const publicResolveHost = async () => [{ address: '93.184.216.34', family: 4 }];
        const registry = createDefaultRegistry({
          fetch: opencageFetch,
          resolveHost: publicResolveHost,
          geocoder: createAgentGeocoderAdapter({
            fetchImpl: opencageFetch,
            resolveHost: publicResolveHost,
          }),
          now: () => new Date('2026-12-31T00:00:00.000Z'),
          newId: () => 'id-oc',
        });

        const tool = findTool(registry, 'osm_geocoder');
        assert.deepEqual(tool.egress, ['api.opencagedata.com']);
        const res = await tool.handler(
          { query: 'Gardens, Cape Town', limit: 1 },
          {
            userId: 'u-1',
            tenantId: 't-1',
            sessionId: 's-1',
            traceId: 'trace-oc',
            budgetRemainingCent: 100,
          },
        );

        assert.equal(res.evidence.length, 1);
        assert.equal(res.evidence[0].source, 'osm');
        assert.ok(
          res.evidence[0].assertions.some((a) => a.includes('OpenStreetMap contributors (ODbL)')),
        );
        const jsonPart = res.content.find((c) => c.type === 'json') as
          | { type: 'json'; data: { mode: string; count: number; results: Array<{ display_name: string; osm_id: number }> } }
          | undefined;
        assert.ok(jsonPart);
        assert.equal(jsonPart.data.mode, 'forward');
        assert.equal(jsonPart.data.count, 1);
        assert.equal(jsonPart.data.results[0].display_name, 'Gardens, Cape Town, South Africa');
        assert.equal(jsonPart.data.results[0].osm_id, 424242);

        // Verify 3xx redirect blocking on upstream adapter fetch
        const redirectAdapter = createAgentGeocoderAdapter({
          fetchImpl: (async () =>
            new Response(null, {
              status: 302,
              headers: { location: 'http://169.254.169.254/latest/meta-data/' },
            })) as unknown as typeof fetch,
          resolveHost: publicResolveHost,
        });
        await assert.rejects(
          () =>
            redirectAdapter.forward(
              { query: 'Redirect Test', limit: 1 },
              { userId: 'u-1', tenantId: 't-1', sessionId: 's-1', traceId: 't-r', budgetRemainingCent: 100 },
            ),
          (err: unknown) => err instanceof EgressPolicyError && err.code === 'EGRESS_REDIRECT_BLOCKED',
        );

        // Verify bounded JSON response ceiling (>2 MB rejected)
        const bigBody = `{"results":[{"formatted":"${'x'.repeat(MAX_RESPONSE_BYTES + 100)}","geometry":{"lat":-33.9,"lng":18.4}}]}`;
        const boundedAdapter = createAgentGeocoderAdapter({
          fetchImpl: (async () => new Response(bigBody, { status: 200 })) as unknown as typeof fetch,
          resolveHost: publicResolveHost,
        });
        await assert.rejects(
          () =>
            boundedAdapter.forward(
              { query: 'Huge Payload Test', limit: 1 },
              { userId: 'u-1', tenantId: 't-1', sessionId: 's-1', traceId: 't-b', budgetRemainingCent: 100 },
            ),
          /exceeded maximum response size/,
        );
      },
    );
  });
});

describe('/api/proxy and 08-licence-registry.json guardrails', () => {
  it('server.ts allowedDomains omits nominatim.openstreetmap.org and /api/proxy rejects it with 403', async () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const allowlistMatch = serverSrc.match(/const allowedDomains = new Set\(\[([\s\S]*?)\]\);/);
    assert.ok(allowlistMatch, 'server.ts must define allowedDomains');
    const domains = [...allowlistMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    assert.ok(domains.length > 0, 'allowedDomains must not be empty');
    assert.ok(
      domains.every((d) => d !== PUBLIC_NOMINATIM_HOST),
      'server.ts /api/proxy allowedDomains must NOT include nominatim.openstreetmap.org',
    );

    const app = express();
    const { preLimiterMiddleware, proxyHandler } = createProxyHandlers({
      allowedDomains: new Set(domains),
      cache: new ProxyLruCache({ maxEntries: 10, maxTotalBytes: 65536, maxEntryBytes: 16384 }),
    });
    app.all('/api/proxy', preLimiterMiddleware, proxyHandler);

    const srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const { port } = srv.address() as AddressInfo;
    try {
      const res = await fetch(
        `http://127.0.0.1:${port}/api/proxy?url=${encodeURIComponent('https://nominatim.openstreetmap.org/search?q=Cape+Town&format=json')}`,
      );
      assert.equal(res.status, 403);
    } finally {
      await new Promise<void>((resolve, reject) => srv.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it('docs/planning/08-licence-registry.json registers active geocoding providers with ODbL attribution', () => {
    const raw = fs.readFileSync(
      path.resolve(process.cwd(), 'docs/planning/08-licence-registry.json'),
      'utf8',
    );
    const registry = JSON.parse(raw) as {
      datasets: Record<string, { provider: string; status: string; licence: string; attribution: string }>;
    };
    const data042 = registry.datasets['DATA-042'];
    const data043 = registry.datasets['DATA-043'];
    assert.ok(data042, 'DATA-042 (Self-Hosted OSM Nominatim) must be registered');
    assert.ok(data043, 'DATA-043 (OpenCage Commercial Geocoding API) must be registered');
    assert.equal(data042.status, 'open');
    assert.equal(data043.status, 'open');
    assert.match(data042.attribution, /OpenStreetMap contributors.*ODbL/);
    assert.match(data043.attribution, /OpenStreetMap contributors.*ODbL/);
  });
});
