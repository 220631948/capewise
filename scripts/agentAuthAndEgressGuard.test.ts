/**
 * ============================================================
 * FILE: scripts/agentAuthAndEgressGuard.test.ts
 * PURPOSE:
 *   Verifies the in-loop requiresAuth identity guard in AgentEngine.run and
 *   the hostname-only HTTPS egress fetch guard in createDefaultRegistry.
 *
 * RESPONSIBILITIES:
 *   - Reject all 19 requiresAuth: true tools when ctx.userId is empty,
 *     whitespace, or 'anonymous' without invoking tool.handler.
 *   - Allow all 5 requiresAuth: false tools (coct_municipal_rates,
 *     tax_udz_simulator, flood_risk, env_airquality, env_solar) to run without
 *     an authenticated userId.
 *   - Enforce HTTPS-only, exact hostname membership in tool.egress, and block
 *     all fetches when tool.egress is empty.
 *   - Verify relative URLs (e.g. /api/places/nearbySearch in
 *     neighborhood_profile) fail cleanly and fall back to offline fixtures.
 *   - Verify allowlisted HTTPS hosts continue to work with mocked fetch.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/agent-core/loop (AgentEngine)
 *   - @/agent-core/tools/registry (createDefaultRegistry, createEgressGuardedFetch, findTool)
 *   - @/agent-core/types (AgentEngineDeps, AgentToolContext, CapeWiseTool)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to cover requiresAuth and tool.egress enforcement.
 *   - 2026-12-29: Updated requiresAuth tool count from 15 to 18 after adding
 *     valuation_estimate, site_assembly_evaluate, and parcel_mcda_compare.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AgentEngine } from '@/agent-core/loop';
import {
  createDefaultRegistry,
  createEgressGuardedFetch,
  findTool,
} from '@/agent-core/tools/registry';
import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
} from '@/agent-core/types';

function makeContext(overrides: Partial<AgentToolContext> = {}): AgentToolContext {
  return {
    userId: 'user-123',
    tenantId: 'tenant-1',
    sessionId: 'sess-1',
    traceId: 'trace-1',
    budgetRemainingCent: 500,
    ...overrides,
  };
}

function makeDeps(fetchImpl?: typeof fetch): AgentEngineDeps {
  return {
    fetch:
      fetchImpl ??
      ((async () =>
        new Response(JSON.stringify({ features: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as unknown as typeof fetch),
    now: () => new Date('2026-12-28T00:00:00Z'),
    newId: () => 'id-1',
  };
}

function makeWiredDeps(
  fetchImpl?: typeof fetch,
  overrides: Partial<AgentEngineDeps> = {}
): AgentEngineDeps {
  return {
    ...makeDeps(fetchImpl),
    parcelLookup: async () => null,
    neighborhoodLookup: async () => ({
      status: 'unavailable',
      places: [],
      provider: 'none',
      reason: 'stub',
    }),
    solarLookup: async (input) => ({
      status: 'unavailable',
      provider: 'google-solar',
      center: input.center,
      retrievedAt: '2026-12-28T00:00:00Z',
      reason: 'stub',
    }),
    areaSummary: async (input) => ({
      status: 'unavailable',
      center: input.center,
      generatedAt: '2026-12-28T00:00:00Z',
      reason: 'stub',
    }),
    ...overrides,
  };
}

describe('AgentEngine.run requiresAuth guard', () => {
  it('registry keeps 19 requiresAuth: true tools and 5 requiresAuth: false tools', () => {
    const registry = createDefaultRegistry(makeWiredDeps());
    const authRequired = registry.filter((t) => t.requiresAuth);
    const publicTools = registry
      .filter((t) => !t.requiresAuth)
      .map((t) => t.name)
      .sort();

    assert.strictEqual(authRequired.length, 19);
    assert.deepStrictEqual(publicTools, [
      'coct_municipal_rates',
      'env_airquality',
      'env_solar',
      'flood_risk',
      'tax_udz_simulator',
    ]);
  });

  it('blocks requiresAuth: true tool before calling handler when userId is empty, whitespace, or anonymous', async () => {
    for (const invalidUserId of ['', '   ', 'anonymous', 'ANONYMOUS', ' anonymous ']) {
      let handlerCalled = false;
      const gatedTool: CapeWiseTool = {
        name: 'cct_zoning',
        description: 'stub auth-gated zoning tool',
        inputSchema: { type: 'object', properties: {} },
        tier: 'spatial',
        costEstimateCent: 10,
        requiresAuth: true,
        egress: ['services6.arcgis.com'],
        handler: () => {
          handlerCalled = true;
          return {
            content: [{ type: 'text', text: 'should not execute' }],
            evidence: [],
          };
        },
      };

      const engine = new AgentEngine([gatedTool], makeDeps());
      const run = await engine.run(
        { query: 'what is the zoning at this point', center: [18.4241, -33.9249] },
        makeContext({ userId: invalidUserId })
      );

      assert.strictEqual(
        handlerCalled,
        false,
        `handler must not run for userId=${JSON.stringify(invalidUserId)}`
      );
      assert.strictEqual(run.converged, false);
      assert.strictEqual(run.totalCostCent, 0);
      assert.ok(run.stepResults.length >= 1);
      assert.strictEqual(run.stepResults[0].toolName, 'cct_zoning');
      assert.strictEqual(run.stepResults[0].ok, false);
      assert.match(
        run.stepResults[0].error ?? '',
        /Authentication required/i
      );
    }
  });

  it('blocks all 19 requiresAuth: true tools when called with anonymous userId', async () => {
    const defaultRegistry = createDefaultRegistry(makeWiredDeps());
    const authRequiredTools = defaultRegistry.filter((t) => t.requiresAuth);
    assert.strictEqual(authRequiredTools.length, 19);

    // Every auth-required tool, when wired under a deterministic planner step
    // name ('cct_zoning'), must be blocked before its handler runs.
    for (const realTool of authRequiredTools) {
      let handlerCalled = false;
      const wrappedTool: CapeWiseTool = {
        ...realTool,
        name: 'cct_zoning',
        handler: async () => {
          handlerCalled = true;
          return { content: [{ type: 'text', text: 'unexpected' }], evidence: [] };
        },
      };
      const engine = new AgentEngine([wrappedTool], makeDeps());
      const run = await engine.run(
        { query: 'what is the zoning at this point', center: [18.4241, -33.9249] },
        makeContext({ userId: 'anonymous' })
      );

      assert.strictEqual(
        handlerCalled,
        false,
        `requiresAuth tool "${realTool.name}" must be blocked for anonymous user`
      );
      assert.strictEqual(run.stepResults[0].ok, false);
      assert.match(run.stepResults[0].error ?? '', /Authentication required/i);
    }
  });

  it('allows requiresAuth: true tool when userId is a valid authenticated identity', async () => {
    let handlerCalled = false;
    const gatedTool: CapeWiseTool = {
      name: 'cct_zoning',
      description: 'stub auth-gated zoning tool',
      inputSchema: { type: 'object', properties: {} },
      tier: 'spatial',
      costEstimateCent: 0,
      requiresAuth: true,
      egress: ['services6.arcgis.com'],
      handler: () => {
        handlerCalled = true;
        return {
          content: [{ type: 'text', text: 'Zoning: SR1' }],
          evidence: [],
        };
      },
    };

    const engine = new AgentEngine([gatedTool], makeDeps());
    const run = await engine.run(
      { query: 'what is the zoning at this point', center: [18.4241, -33.9249] },
      makeContext({ userId: 'uid-authenticated-1' })
    );

    assert.strictEqual(handlerCalled, true);
    assert.strictEqual(run.stepResults[0].toolName, 'cct_zoning');
    assert.strictEqual(run.stepResults[0].ok, true);
  });

  it('allows requiresAuth: false tools (tax_udz_simulator, flood_risk) with empty or anonymous userId', async () => {
    const registry = createDefaultRegistry(makeDeps());
    const engine = new AgentEngine(registry, makeDeps());

    const udzRun = await engine.run(
      { query: 'simulate UDZ section 13quad tax allowance for R10m building' },
      makeContext({ userId: '' })
    );
    assert.ok(
      udzRun.stepResults.some((s) => s.toolName === 'tax_udz_simulator' && s.ok),
      'tax_udz_simulator should succeed with empty userId'
    );
    const udzEvidenceStep = udzRun.stepResults.find(
      (s) => s.toolName === 'evidence_compile'
    );
    if (udzEvidenceStep) {
      assert.strictEqual(udzEvidenceStep.ok, false);
      assert.match(udzEvidenceStep.error ?? '', /Authentication required/i);
    }

    const floodRun = await engine.run(
      { query: 'check flood risk at this parcel', center: [18.4241, -33.9249] },
      makeContext({ userId: 'anonymous' })
    );
    assert.ok(
      floodRun.stepResults.some((s) => s.toolName === 'flood_risk' && s.ok),
      'flood_risk should succeed with anonymous userId'
    );
  });

  it('allows env_airquality and env_solar (requiresAuth: false) with empty or anonymous userId', async () => {
    const defaultRegistry = createDefaultRegistry(makeWiredDeps());
    for (const toolName of ['env_airquality', 'env_solar']) {
      const realTool = findTool(defaultRegistry, toolName);
      assert.strictEqual(realTool.requiresAuth, false);

      let handlerCalled = false;
      const publicTool: CapeWiseTool = {
        ...realTool,
        name: 'cct_zoning',
        // Override schema because planSync supplies { lngLat } for cct_zoning
        // while env_airquality/env_solar declare { center }.
        inputSchema: { type: 'object', properties: {} },
        handler: () => {
          handlerCalled = true;
          return { content: [{ type: 'text', text: `${toolName} ok` }], evidence: [] };
        },
      };

      const engine = new AgentEngine([publicTool], makeDeps());
      const run = await engine.run(
        { query: 'what is the zoning at this point', center: [18.4241, -33.9249] },
        makeContext({ userId: 'anonymous' })
      );

      assert.strictEqual(handlerCalled, true, `${toolName} should run for anonymous user`);
      assert.strictEqual(run.stepResults[0].ok, true);
    }
  });
});

describe('createEgressGuardedFetch and createDefaultRegistry egress guard', () => {
  it('allows exact allowlisted HTTPS hostname and forwards RequestInit', async () => {
    const calls: Array<{ url: string; method?: string }> = [];
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method });
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    const guarded = createEgressGuardedFetch(
      mockFetch,
      ['services6.arcgis.com'],
      'cct_zoning'
    );

    const res = await guarded(
      'https://services6.arcgis.com/arcgis/rest/services/Zoning/FeatureServer/0/query',
      { method: 'GET' }
    );
    assert.strictEqual(res.status, 200);
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].method, 'GET');

    // URL object and Request object inputs should also work when allowlisted
    await guarded(new URL('https://SERVICES6.ARCGIS.COM/test'));
    await guarded(new Request('https://services6.arcgis.com/request-obj'));
    assert.strictEqual(calls.length, 3);
  });

  it('blocks non-HTTPS URLs, relative URLs, and unallowlisted hosts', () => {
    let baseCalled = false;
    const mockFetch = (async () => {
      baseCalled = true;
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    const guarded = createEgressGuardedFetch(
      mockFetch,
      ['services6.arcgis.com'],
      'cct_zoning'
    );

    const blockedUrls = [
      'http://services6.arcgis.com/insecure',
      'file:///etc/passwd',
      'data:text/plain,hello',
      '/api/places/nearbySearch',
      'not-a-valid-url',
      'https://evil.example.com/query',
      'https://evil.services6.arcgis.com/query',
      'https://services6.arcgis.com.evil.com/query',
      'https://services6.arcgis.com@evil.com/query',
      'https://169.254.169.254/latest/meta-data/',
    ];

    for (const url of blockedUrls) {
      assert.throws(
        () => guarded(url),
        /Egress policy blocked/,
        `expected URL to be blocked: ${url}`
      );
    }
    assert.strictEqual(baseCalled, false);
  });

  it('blocks all fetches when tool.egress is empty', () => {
    let baseCalled = false;
    const mockFetch = (async () => {
      baseCalled = true;
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    const guarded = createEgressGuardedFetch(mockFetch, [], 'tax_udz_simulator');

    assert.throws(
      () => guarded('https://services6.arcgis.com/query'),
      /no allowed egress hosts/i
    );
    assert.strictEqual(baseCalled, false);
  });

  it('neighborhood_profile uses injected neighborhoodLookup, omits when unwired, and fails closed without fixture fallback', async () => {
    const unwiredRegistry = createDefaultRegistry(makeDeps());
    assert.strictEqual(
      unwiredRegistry.some((t) => t.name === 'neighborhood_profile'),
      false,
      'unwired neighborhood_profile must be omitted from createDefaultRegistry'
    );

    let baseCalled = false;
    const mockFetch = (async () => {
      baseCalled = true;
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    const registryUnavailable = createDefaultRegistry(
      makeWiredDeps(mockFetch, {
        neighborhoodLookup: async () => ({
          status: 'unavailable',
          places: [],
          provider: 'none',
          reason: 'places_unavailable',
        }),
      })
    );
    const tool = findTool(registryUnavailable, 'neighborhood_profile');
    const result = await tool.handler(
      { center: [18.4241, -33.9249], radiusMeters: 1500 },
      makeContext()
    );

    assert.strictEqual(
      baseCalled,
      false,
      'neighborhood_profile must not call base deps.fetch with relative /api/places/nearbySearch'
    );
    assert.deepStrictEqual(result.evidence, []);
    const jsonContent = result.content.find((c) => c.type === 'json');
    assert.ok(jsonContent && jsonContent.type === 'json');
    const data = jsonContent.data as { status: string; provider: string; totalAmenitiesCount: number | null };
    assert.strictEqual(data.status, 'unavailable');
    assert.strictEqual(data.provider, 'none');
    assert.strictEqual(data.totalAmenitiesCount, null);
  });

  it('registered tools calling allowlisted HTTPS hosts succeed through createDefaultRegistry', async () => {
    const fetchedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      fetchedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.42, -33.92],
                    [18.43, -33.92],
                    [18.43, -33.93],
                    [18.42, -33.93],
                    [18.42, -33.92],
                  ],
                ],
              },
              properties: { CODE: 'GB7' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const registry = createDefaultRegistry(makeDeps(mockFetch));
    const zoningTool = findTool(registry, 'cct_zoning');
    const result = await zoningTool.handler(
      { lngLat: [18.4241, -33.9249] },
      makeContext()
    );

    assert.strictEqual(fetchedUrls.length, 1);
    assert.ok(fetchedUrls[0].startsWith('https://services6.arcgis.com/'));
    const textPart = result.content.find((c) => c.type === 'text');
    assert.ok(textPart && textPart.type === 'text');
    assert.match(textPart.text, /GB7/);
  });
});
