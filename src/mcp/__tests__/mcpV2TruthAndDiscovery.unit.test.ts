/**
 * ============================================================
 * FILE: src/mcp/__tests__/mcpV2TruthAndDiscovery.unit.test.ts
 * PURPOSE:
 *   Contract tests for Beyond Limits v4 Pillar 2B / 3A / 3B:
 *   - Removes hardcoded [18.472, -34.058] coordinate fallback in MCP server
 *   - Zero-invention provenance envelope, response budget, tier gating
 *   - esapqa <-> citymaps 5-minute circuit-breaker failover
 *   - Nearest CoCT Fire Station lookup fail-closed & Haversine sorting
 *   - Static /llms.txt and /.well-known/* discovery manifests + SHA-256 hashes
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  enforceMcpResponseBudget,
  extractRemotePolygonCoord,
  getActiveMcpTier,
  makeZeroInventionEnvelope,
  MCP_SERVER_VERSION,
  queryC3ServiceVelocity,
} from '../capewiseMcpServer.ts';
import {
  COCT_AGOL_SERVICES_CATALOG_URL,
  COCT_AGSEXT_FAILOVER_BASE,
  COCT_AGSEXT_THEME_BASE,
  fetchWithCoctFailover,
  getActiveCoctThemeBase,
  resetCoctFailoverState,
  resetResolvedHubUrlCache,
} from '../../registry/gisEndpoints.ts';
import {
  findNearestFireStation,
  resetFireStationCache,
} from '../../services/infrastructure/nearestFireStationService.ts';

describe('MCP v2 zero-invention truth & guardrails', () => {
  it('completely removes hardcoded [18.472, -34.058] fallback from capewiseMcpServer.ts', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/mcp/capewiseMcpServer.ts'),
      'utf8',
    );
    assert.ok(
      !src.includes('18.472, -34.058'),
      'capewiseMcpServer.ts must never fall back to hardcoded [18.472, -34.058]',
    );
    assert.equal(MCP_SERVER_VERSION, '2.0.0');
  });

  it('extractRemotePolygonCoord returns null for missing, non-Polygon, or Null-Island geometries', () => {
    assert.equal(extractRemotePolygonCoord(null), null);
    assert.equal(extractRemotePolygonCoord({ type: 'Point', coordinates: [18.42, -33.92] }), null);
    assert.equal(extractRemotePolygonCoord({ type: 'Polygon', coordinates: [[[0, 0]]] }), null);
    assert.deepEqual(
      extractRemotePolygonCoord({ type: 'Polygon', coordinates: [[[18.42, -33.92]]] }),
      [18.42, -33.92],
    );
  });

  it('builds zero-invention envelopes, gates CAPEWISE_MCP_TIER, and enforces 8k-token budget', () => {
    const env = makeZeroInventionEnvelope(null, 'cct-remote', 'missing_polygon_geometry', '2026-12-30T12:00:00Z');
    assert.deepEqual(env, {
      value: null,
      source: 'cct-remote',
      retrieved_at: '2026-12-30T12:00:00Z',
      reason: 'missing_polygon_geometry',
    });

    assert.equal(getActiveMcpTier({ CAPEWISE_MCP_TIER: 'core' }), 'core');
    assert.equal(getActiveMcpTier({ CAPEWISE_MCP_TIER: 'all' }), 'all');
    assert.equal(getActiveMcpTier({}), 'all');

    const truncated = enforceMcpResponseBudget('x'.repeat(40_000), 1024);
    const parsed = JSON.parse(truncated) as { _truncated?: boolean };
    assert.equal(parsed._truncated, true);
  });
});

describe('CoCT esapqa <-> citymaps 5-minute failover', () => {
  it('trips failover on HTTP 503 and routes subsequent requests to citymaps mirror', async () => {
    resetCoctFailoverState();
    const calledUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.startsWith(COCT_AGSEXT_THEME_BASE)) {
        return new Response('Service Unavailable', { status: 503 });
      }
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    };

    const t0 = 1_700_000_000_000;
    const res = await fetchWithCoctFailover(
      `${COCT_AGSEXT_THEME_BASE}/ODP_SPLIT_5/FeatureServer/7/query`,
      undefined,
      mockFetch,
      t0,
    );
    assert.equal(res.status, 200);
    assert.equal(calledUrls.length, 2);
    assert.ok(calledUrls[1].startsWith(COCT_AGSEXT_FAILOVER_BASE));
    assert.equal(getActiveCoctThemeBase(t0 + 60_000), COCT_AGSEXT_FAILOVER_BASE);
    assert.equal(getActiveCoctThemeBase(t0 + 6 * 60_000), COCT_AGSEXT_THEME_BASE);
    resetCoctFailoverState();
  });

  it('fails over to citymaps and trips the circuit breaker when primary hangs past attemptTimeoutMs', async () => {
    resetCoctFailoverState();
    const calledUrls: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.startsWith(COCT_AGSEXT_THEME_BASE)) {
        return new Promise<Response>((_resolve, reject) => {
          const keepAlive = setTimeout(() => reject(new Error('Mock socket guard')), 5_000);
          init?.signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(keepAlive);
              const err = new DOMException('The operation timed out.', 'TimeoutError');
              reject(err);
            },
            { once: true },
          );
        });
      }
      return new Response(JSON.stringify({ features: [{ id: 1 }] }), { status: 200 });
    };

    const t0 = 1_700_000_000_000;
    const res = await fetchWithCoctFailover(
      `${COCT_AGSEXT_THEME_BASE}/ODP_SPLIT_5/FeatureServer/7/query`,
      { attemptTimeoutMs: 40, fetchImpl: mockFetch, nowMs: t0 },
    );
    assert.equal(res.status, 200);
    assert.equal(calledUrls.length, 2);
    assert.ok(calledUrls[0].startsWith(COCT_AGSEXT_THEME_BASE));
    assert.ok(calledUrls[1].startsWith(COCT_AGSEXT_FAILOVER_BASE));
    assert.equal(getActiveCoctThemeBase(t0 + 60_000), COCT_AGSEXT_FAILOVER_BASE);
    resetCoctFailoverState();
  });

  it('respects external callerSignal abort immediately without tripping circuit breaker or failing over', async () => {
    resetCoctFailoverState();
    const calledUrls: string[] = [];
    const callerController = new AbortController();
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      calledUrls.push(url);
      return new Promise<Response>((_resolve, reject) => {
        const keepAlive = setTimeout(() => reject(new Error('Mock socket guard')), 5_000);
        init?.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(keepAlive);
            reject(new DOMException('Caller aborted', 'AbortError'));
          },
          { once: true },
        );
        setTimeout(() => callerController.abort(), 15);
      });
    };

    const t0 = 1_700_000_000_000;
    await assert.rejects(
      fetchWithCoctFailover(
        `${COCT_AGSEXT_THEME_BASE}/ODP_SPLIT_5/FeatureServer/7/query`,
        {
          attemptTimeoutMs: 2_000,
          callerSignal: callerController.signal,
          fetchImpl: mockFetch,
          nowMs: t0,
        },
      ),
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
    );
    assert.equal(calledUrls.length, 1);
    assert.ok(calledUrls[0].startsWith(COCT_AGSEXT_THEME_BASE));
    assert.equal(getActiveCoctThemeBase(t0 + 60_000), COCT_AGSEXT_THEME_BASE);
    resetCoctFailoverState();
  });
});

describe('nearestFireStationService', () => {
  it('fails over to citymaps mirror when esapqa hangs past per-attempt timeout', async () => {
    resetCoctFailoverState();
    const calledUrls: string[] = [];
    const res = await findNearestFireStation([18.4241, -33.9249], {
      attemptTimeoutMs: 40,
      fetchImpl: async (input, init) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.startsWith(COCT_AGSEXT_THEME_BASE)) {
          return new Promise<Response>((_resolve, reject) => {
            const keepAlive = setTimeout(() => reject(new Error('Mock socket guard')), 5_000);
            init?.signal?.addEventListener(
              'abort',
              () => {
                clearTimeout(keepAlive);
                reject(new DOMException('Timed out', 'TimeoutError'));
              },
              { once: true },
            );
          });
        }
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { type: 'Point', coordinates: [18.428, -33.922] },
                properties: { FIRE_STN_NAME: 'Roeland Street Fire Station' },
              },
            ],
          }),
          { status: 200 },
        );
      },
    });
    assert.equal(res.status, 'available');
    assert.equal(res.name, 'Roeland Street Fire Station');
    assert.equal(calledUrls.length, 2);
    assert.ok(calledUrls[1].startsWith(COCT_AGSEXT_FAILOVER_BASE));
    resetCoctFailoverState();
  });
  it('selects closest fire station via Haversine and rejects Null Island', async () => {
    const nullIsland = await findNearestFireStation([0, 0]);
    assert.equal(nullIsland.status, 'unavailable');
    assert.equal(nullIsland.unavailableReason, 'invalid_coordinates');

    const res = await findNearestFireStation([18.4241, -33.9249], {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            features: [
              {
                geometry: { type: 'Point', coordinates: [18.48, -33.98] },
                properties: { FIRE_STN_NAME: 'Far Station' },
              },
              {
                geometry: { type: 'Point', coordinates: [18.428, -33.922] },
                properties: { FIRE_STN_NAME: 'Roeland Street Fire Station' },
              },
            ],
          }),
          { status: 200 },
        ),
    });
    assert.equal(res.status, 'available');
    assert.equal(res.name, 'Roeland Street Fire Station');
    assert.ok((res.distanceMeters ?? 99_999) < 1000);
  });

  it('recovers via citymaps mirror when esapqa exceeds per-attempt timeout', async () => {
    resetFireStationCache();
    resetCoctFailoverState();
    const calledUrls: string[] = [];
    const mockFetch: typeof fetch = (input, init) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.startsWith(COCT_AGSEXT_THEME_BASE)) {
        return new Promise<Response>((_resolve, reject) => {
          const keepAlive = setTimeout(() => reject(new Error('Mock socket guard')), 5_000);
          init?.signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(keepAlive);
              const err = new Error('Primary timed out');
              err.name = 'AbortError';
              reject(err);
            },
            { once: true },
          );
        });
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            features: [
              {
                geometry: { type: 'Point', coordinates: [18.428, -33.922] },
                properties: { FIRE_STN_NAME: 'Roeland Street Fire Station' },
              },
            ],
          }),
          { status: 200 },
        ),
      );
    };

    const res = await findNearestFireStation([18.4241, -33.9249], {
      fetchImpl: mockFetch,
      attemptTimeoutMs: 25,
    });
    assert.equal(res.status, 'available');
    assert.equal(res.name, 'Roeland Street Fire Station');
    assert.equal(calledUrls.length, 2);
    assert.ok(calledUrls[0].startsWith(COCT_AGSEXT_THEME_BASE));
    assert.ok(calledUrls[1].startsWith(COCT_AGSEXT_FAILOVER_BASE));
    resetCoctFailoverState();
  });

  it('coalesces concurrent cold-cache lookups into one upstream fetch and computes per-caller Haversine distances', async () => {
    resetFireStationCache();
    resetCoctFailoverState();
    const prevFetch = globalThis.fetch;
    let fetchCalls = 0;

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 25));
      return new Response(
        JSON.stringify({
          features: [
            {
              geometry: { type: 'Point', coordinates: [18.428, -33.922] },
              properties: { FIRE_STN_NAME: 'Roeland Street Fire Station' },
            },
            {
              geometry: { type: 'Point', coordinates: [18.48, -33.98] },
              properties: { FIRE_STN_NAME: 'Claremont Fire Station' },
            },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    try {
      const t0 = 1_700_000_000_000;
      const [cbd, southernSuburbs] = await Promise.all([
        findNearestFireStation([18.4241, -33.9249], { nowMs: t0, timeoutMs: 200 }),
        findNearestFireStation([18.478, -33.979], { nowMs: t0, timeoutMs: 200 }),
      ]);

      assert.equal(fetchCalls, 1, 'concurrent cold-cache calls must coalesce into one upstream fetch');
      assert.equal(cbd.status, 'available');
      assert.equal(cbd.name, 'Roeland Street Fire Station');
      assert.ok((cbd.distanceMeters ?? 99_999) < 1000);

      assert.equal(southernSuburbs.status, 'available');
      assert.equal(southernSuburbs.name, 'Claremont Fire Station');
      assert.ok((southernSuburbs.distanceMeters ?? 99_999) < 500);

      // Custom deps.fetchImpl calls must bypass module-level cache and in-flight coalescing
      let customCalls = 0;
      const customFetch: typeof fetch = async () => {
        customCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 15));
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { type: 'Point', coordinates: [18.428, -33.922] },
                properties: { FIRE_STN_NAME: 'Roeland Street Fire Station' },
              },
            ],
          }),
          { status: 200 },
        );
      };
      await Promise.all([
        findNearestFireStation([18.4241, -33.9249], { fetchImpl: customFetch, nowMs: t0, timeoutMs: 200 }),
        findNearestFireStation([18.4241, -33.9249], { fetchImpl: customFetch, nowMs: t0, timeoutMs: 200 }),
      ]);
      assert.equal(customCalls, 2, 'calls with custom deps.fetchImpl must not coalesce');
    } finally {
      globalThis.fetch = prevFetch;
      resetFireStationCache();
      resetCoctFailoverState();
    }
  });

  it('fails over to citymaps on primary hang and fails closed with timeout without caching when both hosts hang', async () => {
    resetFireStationCache();
    resetCoctFailoverState();
    const prevFetch = globalThis.fetch;

    try {
      const t0 = 1_700_000_000_000;

      // Primary hangs, mirror succeeds
      const failoverUrls: string[] = [];
      const failoverRes = await findNearestFireStation([18.4241, -33.9249], {
        nowMs: t0,
        timeoutMs: 30,
        fetchImpl: async (input, init) => {
          const url = String(input);
          failoverUrls.push(url);
          if (url.startsWith(COCT_AGSEXT_THEME_BASE)) {
            return await new Promise<Response>((_resolve, reject) => {
              init?.signal?.addEventListener(
                'abort',
                () => {
                  const err = new Error('The operation was aborted.');
                  err.name = 'AbortError';
                  reject(err);
                },
                { once: true },
              );
            });
          }
          return new Response(
            JSON.stringify({
              features: [
                {
                  geometry: { type: 'Point', coordinates: [18.428, -33.922] },
                  properties: { FIRE_STN_NAME: 'Roeland Street Fire Station' },
                },
              ],
            }),
            { status: 200 },
          );
        },
      });
      assert.equal(failoverRes.status, 'available');
      assert.equal(failoverRes.name, 'Roeland Street Fire Station');
      assert.equal(failoverUrls.length, 2);
      assert.ok(failoverUrls[1].startsWith(COCT_AGSEXT_FAILOVER_BASE));

      // Both hosts hang -> unavailableReason: 'timeout' and not cached
      resetCoctFailoverState();
      let hangCalls = 0;
      globalThis.fetch = (async (_input, init) => {
        hangCalls += 1;
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              const err = new Error('The operation was aborted.');
              err.name = 'AbortError';
              reject(err);
            },
            { once: true },
          );
        });
      }) as typeof fetch;

      const timedOut = await findNearestFireStation([18.4241, -33.9249], {
        nowMs: t0,
        timeoutMs: 25,
      });
      assert.equal(timedOut.status, 'unavailable');
      assert.equal(timedOut.unavailableReason, 'timeout');
      assert.equal(hangCalls, 2);

      // Verify failure was not cached: next call retries and succeeds
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            features: [
              {
                geometry: { type: 'Point', coordinates: [18.428, -33.922] },
                properties: { FIRE_STN_NAME: 'Roeland Street Fire Station' },
              },
            ],
          }),
          { status: 200 },
        )) as typeof fetch;

      const recovered = await findNearestFireStation([18.4241, -33.9249], {
        nowMs: t0 + 1_000,
        timeoutMs: 50,
      });
      assert.equal(recovered.status, 'available');
      assert.equal(recovered.name, 'Roeland Street Fire Station');
    } finally {
      globalThis.fetch = prevFetch;
      resetFireStationCache();
      resetCoctFailoverState();
    }
  });
});

describe('Static agent discovery manifests (/llms.txt + /.well-known/*)', () => {
  it('ships valid JSON manifests with matching SHA-256 integrity hashes', () => {
    const root = process.cwd();
    const llms = fs.readFileSync(path.join(root, 'public/llms.txt'));
    const apiCatalog = fs.readFileSync(path.join(root, 'public/.well-known/api-catalog'));
    const mcpJson = fs.readFileSync(path.join(root, 'public/.well-known/mcp.json'));
    const skills = JSON.parse(
      fs.readFileSync(path.join(root, 'public/.well-known/agent-skills/index.json'), 'utf8'),
    ) as { schemaVersion: string; skills: Array<{ id: string; digest: string }> };

    const sha = (buf: Buffer) => `sha256:${crypto.createHash('sha256').update(buf).digest('hex')}`;
    assert.equal(skills.schemaVersion, '0.2.0');
    assert.equal(skills.skills.find((s) => s.id === 'capewise-llms-guide')?.digest, sha(llms));
    assert.equal(skills.skills.find((s) => s.id === 'capewise-mcp-v2')?.digest, sha(mcpJson));
    assert.equal(skills.skills.find((s) => s.id === 'capewise-api-catalog')?.digest, sha(apiCatalog));

    const parsedCatalog = JSON.parse(apiCatalog.toString('utf8')) as { linkset: unknown[] };
    assert.ok(Array.isArray(parsedCatalog.linkset) && parsedCatalog.linkset.length >= 3);
    const parsedMcp = JSON.parse(mcpJson.toString('utf8')) as { version: string };
    assert.equal(parsedMcp.version, '2.0.0');
  });
});

describe('queryC3ServiceVelocity', () => {
  it('uses un-wrapped Suburb equality filter with uppercase SQL-escaped suburb name', async () => {
    resetResolvedHubUrlCache();
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === COCT_AGOL_SERVICES_CATALOG_URL) {
        return new Response(
          JSON.stringify({
            services: [
              {
                name: 'Service_Requests_2023_until_20_May_2026',
                type: 'FeatureServer',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ count: 36340 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const result = await queryC3ServiceVelocity("O'Reilly's Bay", {
      fetchImpl: mockFetch,
      retrievedAt: '2026-12-31T00:00:00.000Z',
    });

    assert.equal(result.value, 36340);
    assert.equal(result.reason, null);
    assert.equal(result.source, 'coct-c3-service-requests');
    const queryUrl = requestedUrls.find((u) => u.includes('/0/query?'));
    assert.ok(queryUrl, 'Expected feature layer count query URL');
    assert.ok(!queryUrl.includes('UPPER(Suburb)'), 'Query must not wrap Suburb in UPPER()');
    assert.ok(
      queryUrl.includes(`where=Suburb%3D%27${encodeURIComponent("O''REILLY''S BAY")}%27`),
      `Expected indexed Suburb equality filter, got: ${queryUrl}`,
    );
    resetResolvedHubUrlCache();
  });

  it('reports arcgis_error_<code> when ArcGIS returns HTTP 200 with json.error', async () => {
    resetResolvedHubUrlCache();
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url === COCT_AGOL_SERVICES_CATALOG_URL) {
        return new Response(JSON.stringify({ services: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ error: { code: 400, message: 'Unable to complete operation.' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const result = await queryC3ServiceVelocity('Woodstock', {
      fetchImpl: mockFetch,
      retrievedAt: '2026-12-31T00:00:00.000Z',
    });

    assert.equal(result.value, null);
    assert.equal(result.reason, 'arcgis_error_400');
    resetResolvedHubUrlCache();
  });

  it('classifies both TimeoutError and AbortError as timeout', async () => {
    resetResolvedHubUrlCache();
    const makeThrowFetch = (err: Error): typeof fetch => async (input) => {
      const url = String(input);
      if (url === COCT_AGOL_SERVICES_CATALOG_URL) {
        return new Response(JSON.stringify({ services: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw err;
    };

    const timeoutRes = await queryC3ServiceVelocity('Woodstock', {
      fetchImpl: makeThrowFetch(new DOMException('The operation timed out', 'TimeoutError')),
      retrievedAt: '2026-12-31T00:00:00.000Z',
    });
    assert.equal(timeoutRes.value, null);
    assert.equal(timeoutRes.reason, 'timeout');

    const abortRes = await queryC3ServiceVelocity('Woodstock', {
      fetchImpl: makeThrowFetch(new DOMException('The operation was aborted', 'AbortError')),
      retrievedAt: '2026-12-31T00:00:00.000Z',
    });
    assert.equal(abortRes.value, null);
    assert.equal(abortRes.reason, 'timeout');

    const otherRes = await queryC3ServiceVelocity('Woodstock', {
      fetchImpl: makeThrowFetch(new TypeError('fetch failed')),
      retrievedAt: '2026-12-31T00:00:00.000Z',
    });
    assert.equal(otherRes.value, null);
    assert.equal(otherRes.reason, 'upstream_error');
    resetResolvedHubUrlCache();
  });
});
