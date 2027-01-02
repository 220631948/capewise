/**
 * ============================================================
 * FILE: src/agent-core/__tests__/authAndEgressGuard.test.ts
 * PURPOSE:
 *   Unit tests verifying runtime enforcement of CapeWiseTool.requiresAuth
 *   in AgentEngine.run and per-tool SSRF-safe egress enforcement in
 *   createToolEgressFetch / createDefaultRegistry.
 *
 * RESPONSIBILITIES:
 *   - Verify unauthenticated/anonymous/empty-tenant callers fail before
 *     tool.handler invocation or budget commitment for all 19 requiresAuth
 *     tools.
 *   - Verify all 5 requiresAuth:false tools succeed with empty userId.
 *   - Verify egress guard blocks empty egress lists, HTTP schemes, embedded
 *     credentials, unallowlisted hosts, relative paths, 3xx redirects, and
 *     private/loopback/link-local/CGNAT/ULA IP resolutions.
 *   - Verify neighborhood_profile falls back to offline fixtures cleanly when
 *     its relative URL call is rejected by the egress guard.
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite for agent-core security contracts. Zero network
 *   or Express/Firebase dependencies.
 *
 * KEY ELEMENTS:
 *   - AgentEngine runtime auth gate tests
 *   - createToolEgressFetch & isPrivateIpAddress SSRF tests
 *   - createDefaultRegistry per-tool egress wiring tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../index.ts
 *
 * DATA FLOW:
 *   Input: Deterministic RunRequest / AgentToolContext / mock fetch + resolveHost.
 *   Output: Assertions verifying fail-closed auth and SSRF protections.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial test suite for runtime auth and SSRF egress guards.
 *   - 2026-12-29: Updated requiresAuth tool count from 15 to 18 after merging
 *     valuation_estimate, site_assembly_evaluate, and parcel_mcda_compare.
 *   - 2026-12-30: Updated requiresAuth tool count from 18 to 19 after adding
 *     bylaw_rag_search.
 *
 * AI AGENT NOTES:
 *   - Runs fully offline without real DNS or HTTP calls.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AgentEngine,
  createDefaultRegistry,
  createToolEgressFetch,
  EgressPolicyError,
  findTool,
  isPrivateIpAddress,
  type AgentEngineDeps,
  type AgentToolContext,
  type CapeWiseTool,
} from '../index.ts';

function makeBaseDeps(overrides: Partial<AgentEngineDeps> = {}): AgentEngineDeps {
  return {
    fetch: (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch,
    now: () => new Date('2026-12-29T00:00:00.000Z'),
    newId: () => 'test-id-1',
    ...overrides,
  };
}

describe('AgentEngine runtime requiresAuth enforcement', () => {
  it('inventory matches expected 26 requiresAuth:true and 5 requiresAuth:false tools', () => {
    const registry = createDefaultRegistry(makeBaseDeps());
    const authRequired = registry.filter((t) => t.requiresAuth).map((t) => t.name);
    const publicTools = registry.filter((t) => !t.requiresAuth).map((t) => t.name).sort();

    assert.equal(authRequired.length, 26);
    assert.deepEqual(publicTools, [
      'coct_municipal_rates',
      'env_airquality',
      'env_solar',
      'flood_risk',
      'tax_udz_simulator',
    ]);
  });

  it('rejects empty, whitespace, anonymous userId, or empty tenantId before handler or budget commit for every requiresAuth tool', async () => {
    const defaultRegistry = createDefaultRegistry(makeBaseDeps());
    const authGatedToolNames = defaultRegistry
      .filter((t) => t.requiresAuth)
      .map((t) => t.name);

    assert.equal(authGatedToolNames.length, 26);

    const badContexts: Array<{ label: string; ctx: AgentToolContext }> = [
      {
        label: 'empty userId',
        ctx: { userId: '', tenantId: 'tenant-1', sessionId: 's1', traceId: 't1', budgetRemainingCent: 500 },
      },
      {
        label: 'whitespace userId',
        ctx: { userId: '   ', tenantId: 'tenant-1', sessionId: 's1', traceId: 't1', budgetRemainingCent: 500 },
      },
      {
        label: 'anonymous userId',
        ctx: { userId: 'anonymous', tenantId: 'tenant-1', sessionId: 's1', traceId: 't1', budgetRemainingCent: 500 },
      },
      {
        label: 'uppercase ANONYMOUS userId',
        ctx: { userId: 'ANONYMOUS', tenantId: 'tenant-1', sessionId: 's1', traceId: 't1', budgetRemainingCent: 500 },
      },
      {
        label: 'empty tenantId',
        ctx: { userId: 'user-1', tenantId: '', sessionId: 's1', traceId: 't1', budgetRemainingCent: 500 },
      },
    ];

    // Map each auth-gated tool name through a stubbed cct_zoning execution
    // slot (triggered deterministically by "what is the zoning at this point")
    // while preserving the real tool's requiresAuth: true metadata.
    const realEvidenceCompile = findTool(defaultRegistry, 'evidence_compile');
    for (const toolName of authGatedToolNames) {
      const realTool = findTool(defaultRegistry, toolName);
      assert.equal(realTool.requiresAuth, true);

      for (const { label, ctx } of badContexts) {
        let handlerCalled = false;
        const spyTool: CapeWiseTool = {
          ...realTool,
          name: 'cct_zoning',
          costEstimateCent: 25,
          handler: async () => {
            handlerCalled = true;
            return { content: [{ type: 'text', text: 'leaked' }], evidence: [] };
          },
        };
        const spyEvidenceTool: CapeWiseTool = {
          ...realEvidenceCompile,
          handler: async () => {
            handlerCalled = true;
            return { content: [{ type: 'text', text: 'leaked' }], evidence: [] };
          },
        };

        const engine = new AgentEngine([spyTool, spyEvidenceTool], makeBaseDeps());
        const run = await engine.run(
          { query: 'what is the zoning at this point', center: [18.4241, -33.9249] },
          ctx
        );

        assert.equal(
          handlerCalled,
          false,
          `Tool ${toolName} handler must not run for ${label}`
        );
        assert.equal(
          run.totalCostCent,
          0,
          `Tool ${toolName} must not commit budget for ${label}`
        );
        assert.equal(run.converged, false);
        assert.ok(run.stepResults.length >= 1);
        for (const stepResult of run.stepResults) {
          assert.equal(stepResult.ok, false);
          assert.match(stepResult.error ?? '', /AUTH_REQUIRED/);
        }
      }
    }
  });

  it('allows requiresAuth:false tools to run with empty userId', async () => {
    const deps = makeBaseDeps();
    const registry = createDefaultRegistry(deps);
    const engine = new AgentEngine(registry, deps);

    // 1. flood_risk via deterministic planner ('flood_risk_check' intent)
    const floodRun = await engine.run(
      { query: 'Check flood risk at this property', center: [18.4241, -33.9249] },
      { userId: '', tenantId: '', sessionId: 's1', traceId: 't-flood', budgetRemainingCent: 100 }
    );
    assert.equal(floodRun.stepResults[0].toolName, 'flood_risk');
    assert.equal(floodRun.stepResults[0].ok, true);

    // 2. tax_udz_simulator via deterministic planner ('tax_udz_inquiry' intent)
    const taxRun = await engine.run(
      { query: 'Calculate SARS Section 13quad UDZ tax deduction for R2000000' },
      { userId: '', tenantId: '', sessionId: 's1', traceId: 't-tax', budgetRemainingCent: 100 }
    );
    assert.equal(taxRun.stepResults[0].toolName, 'tax_udz_simulator');
    assert.equal(taxRun.stepResults[0].ok, true);

    // 3 & 4. env_solar and env_airquality (both requiresAuth: false)
    for (const publicToolName of ['env_solar', 'env_airquality'] as const) {
      const realTool = findTool(registry, publicToolName);
      assert.equal(realTool.requiresAuth, false);
      const aliasedTool: CapeWiseTool = {
        ...realTool,
        name: 'flood_risk',
      };
      const publicEngine = new AgentEngine([aliasedTool], deps);
      const run = await publicEngine.run(
        { query: 'Check flood risk at this property', center: [18.4241, -33.9249] },
        { userId: '', tenantId: '', sessionId: 's1', traceId: `t-${publicToolName}`, budgetRemainingCent: 100 }
      );
      assert.equal(
        run.stepResults[0].ok,
        true,
        `${publicToolName} should succeed with empty userId`
      );
    }
  });
});

describe('Per-tool SSRF-safe egress fetch guard', () => {
  it('detects private, loopback, link-local, CGNAT, and IPv6 ULA addresses', () => {
    const blocked = [
      { ip: '127.0.0.1', family: 4 },
      { ip: '10.0.0.1', family: 4 },
      { ip: '172.16.0.5', family: 4 },
      { ip: '192.168.1.10', family: 4 },
      { ip: '169.254.169.254', family: 4 },
      { ip: '100.64.0.1', family: 4 },
      { ip: '0.0.0.0', family: 4 },
      { ip: '::1', family: 6 },
      { ip: 'fe80::1', family: 6 },
      { ip: 'fc00::1', family: 6 },
      { ip: 'fd12:3456::1', family: 6 },
      { ip: '::ffff:127.0.0.1', family: 6 },
      { ip: '::ffff:7f00:1', family: 6 },
    ];
    for (const { ip, family } of blocked) {
      assert.equal(isPrivateIpAddress(ip, family), true, `Expected ${ip} to be blocked`);
    }

    const allowed = [
      { ip: '8.8.8.8', family: 4 },
      { ip: '104.18.2.3', family: 4 },
      { ip: '172.32.0.1', family: 4 },
      { ip: '100.128.0.1', family: 4 },
      { ip: '2606:4700:4700::1111', family: 6 },
    ];
    for (const { ip, family } of allowed) {
      assert.equal(isPrivateIpAddress(ip, family), false, `Expected ${ip} to be allowed`);
    }
  });

  it('rejects any fetch when tool.egress is empty', async () => {
    let baseCalled = false;
    const guardedFetch = createToolEgressFetch({
      toolName: 'spatial_buffer',
      allowedHosts: [],
      baseFetch: (async () => {
        baseCalled = true;
        return new Response('{}');
      }) as unknown as typeof fetch,
    });

    await assert.rejects(
      () => guardedFetch('https://services6.arcgis.com/test'),
      (err: unknown) => err instanceof EgressPolicyError && err.code === 'EGRESS_DENIED'
    );
    assert.equal(baseCalled, false);
  });

  it('rejects HTTP URLs, embedded credentials, unallowlisted hosts, and relative paths', async () => {
    let baseCalled = false;
    const guardedFetch = createToolEgressFetch({
      toolName: 'cct_parcels',
      allowedHosts: ['services6.arcgis.com'],
      baseFetch: (async () => {
        baseCalled = true;
        return new Response('{}');
      }) as unknown as typeof fetch,
      resolveHost: async () => [{ address: '104.18.2.3', family: 4 }],
    });

    await assert.rejects(
      () => guardedFetch('http://services6.arcgis.com/query'),
      (err: unknown) => err instanceof EgressPolicyError && err.code === 'EGRESS_HTTPS_REQUIRED'
    );

    await assert.rejects(
      () => guardedFetch('https://user:secret@services6.arcgis.com/query'),
      (err: unknown) =>
        err instanceof EgressPolicyError && err.code === 'EGRESS_CREDENTIALS_FORBIDDEN'
    );

    await assert.rejects(
      () => guardedFetch('https://evil.example.com/query'),
      (err: unknown) =>
        err instanceof EgressPolicyError && err.code === 'EGRESS_HOST_NOT_ALLOWED'
    );

    await assert.rejects(
      () => guardedFetch('/api/places/nearbySearch'),
      (err: unknown) => err instanceof EgressPolicyError && err.code === 'EGRESS_INVALID_URL'
    );

    assert.equal(baseCalled, false);
  });

  it('forces redirect: manual and rejects 301 and 302 redirect responses', async () => {
    for (const status of [301, 302, 307]) {
      let seenRedirect: RequestRedirect | undefined;
      const guardedFetch = createToolEgressFetch({
        toolName: 'osm_geocoder',
        allowedHosts: ['nominatim.openstreetmap.org'],
        baseFetch: (async (_input, init) => {
          seenRedirect = init?.redirect;
          return new Response(null, {
            status,
            headers: { location: 'https://169.254.169.254/latest/meta-data/' },
          });
        }) as unknown as typeof fetch,
        resolveHost: async () => [{ address: '140.211.167.100', family: 4 }],
      });

      await assert.rejects(
        () => guardedFetch('https://nominatim.openstreetmap.org/search?q=Cape+Town'),
        (err: unknown) =>
          err instanceof EgressPolicyError && err.code === 'EGRESS_REDIRECT_BLOCKED'
      );
      assert.equal(seenRedirect, 'manual');
    }
  });

  it('blocks private IP DNS resolutions before calling baseFetch', async () => {
    const privateTargets: Array<{ address: string; family: number }> = [
      { address: '127.0.0.1', family: 4 },
      { address: '10.0.0.1', family: 4 },
      { address: '169.254.169.254', family: 4 },
      { address: '100.64.0.1', family: 4 },
      { address: '::1', family: 6 },
      { address: 'fe80::1', family: 6 },
    ];

    for (const record of privateTargets) {
      let baseCalled = false;
      const guardedFetch = createToolEgressFetch({
        toolName: 'cct_parcels',
        allowedHosts: ['services6.arcgis.com'],
        baseFetch: (async () => {
          baseCalled = true;
          return new Response('{}');
        }) as unknown as typeof fetch,
        resolveHost: async () => [record],
      });

      await assert.rejects(
        () => guardedFetch('https://services6.arcgis.com/query'),
        (err: unknown) => err instanceof EgressPolicyError && err.code === 'EGRESS_PRIVATE_IP'
      );
      assert.equal(baseCalled, false, `baseFetch must not run for ${record.address}`);
    }
  });

  it('allows valid HTTPS requests to allowlisted hosts with public DNS and redirect: manual', async () => {
    let seenRedirect: RequestRedirect | undefined;
    const guardedFetch = createToolEgressFetch({
      toolName: 'cct_parcels',
      allowedHosts: ['services6.arcgis.com'],
      baseFetch: (async (_input, init) => {
        seenRedirect = init?.redirect;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as unknown as typeof fetch,
      resolveHost: async () => [{ address: '104.18.2.3', family: 4 }],
    });

    const res = await guardedFetch('https://services6.arcgis.com/query');
    assert.equal(res.status, 200);
    assert.equal(seenRedirect, 'manual');
  });

  it('blocks private IP and redirect inside registered cct_parcels tool via createDefaultRegistry', async () => {
    let baseCalled = false;
    const registryPrivate = createDefaultRegistry(
      makeBaseDeps({
        fetch: (async () => {
          baseCalled = true;
          return new Response('{}');
        }) as unknown as typeof fetch,
        resolveHost: async () => [{ address: '127.0.0.1', family: 4 }],
      })
    );
    const parcelsTool = findTool(registryPrivate, 'cct_parcels');

    await assert.rejects(
      () =>
        Promise.resolve(
          parcelsTool.handler(
            { lngLat: [18.4241, -33.9249] },
            { userId: 'u1', tenantId: 't1', sessionId: 's1', traceId: 'tr1', budgetRemainingCent: 100 }
          )
        ),
      /EGRESS_PRIVATE_IP/
    );
    assert.equal(baseCalled, false);

    const registryRedirect = createDefaultRegistry(
      makeBaseDeps({
        fetch: (async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'https://evil.example.com/' },
          })) as unknown as typeof fetch,
        resolveHost: async () => [{ address: '104.18.2.3', family: 4 }],
      })
    );
    const parcelsRedirectTool = findTool(registryRedirect, 'cct_parcels');
    await assert.rejects(
      () =>
        Promise.resolve(
          parcelsRedirectTool.handler(
            { lngLat: [18.4241, -33.9249] },
            { userId: 'u1', tenantId: 't1', sessionId: 's1', traceId: 'tr2', budgetRemainingCent: 100 }
          )
        ),
      /EGRESS_REDIRECT_BLOCKED/
    );
  });

  it('falls back cleanly to offline fixtures in neighborhood_profile when relative URL is blocked', async () => {
    let baseCalled = false;
    const registry = createDefaultRegistry(
      makeBaseDeps({
        fetch: (async () => {
          baseCalled = true;
          return new Response('{}', { status: 200 });
        }) as unknown as typeof fetch,
      })
    );
    const neighborhoodTool = findTool(registry, 'neighborhood_profile');
    const result = await neighborhoodTool.handler(
      { center: [18.4241, -33.9249], radiusMeters: 1500, parcelId: 'ERF-1' },
      { userId: 'u1', tenantId: 't1', sessionId: 's1', traceId: 'tr-np', budgetRemainingCent: 100 }
    );

    assert.equal(baseCalled, false, 'Relative /api/places/nearbySearch must never reach baseFetch');
    assert.ok(result.content.length >= 1);
    const jsonItem = result.content.find((c) => c.type === 'json');
    assert.ok(jsonItem && jsonItem.type === 'json');
    assert.equal((jsonItem.data as { provider?: string }).provider, 'fixture');
  });

  it('supports explicit private-host and cleartext HTTP allowlists while unconditionally blocking cloud metadata and link-local ranges', async () => {
    let baseCalls = 0;
    const okFetch = (async () => {
      baseCalls += 1;
      return new Response('[]', { status: 200 });
    }) as unknown as typeof fetch;

    // Allowlisted self-hosted HTTP + private-IP host succeeds
    const allowlistedFetch = createToolEgressFetch({
      toolName: 'osm_geocoder',
      allowedHosts: ['nominatim-geocoder'],
      allowedPrivateHosts: ['nominatim-geocoder'],
      allowedHttpHosts: ['nominatim-geocoder'],
      baseFetch: okFetch,
      resolveHost: async () => [{ address: '172.18.0.2', family: 4 }],
    });
    const okRes = await allowlistedFetch('http://nominatim-geocoder:8080/search?q=Cape+Town');
    assert.equal(okRes.status, 200);
    assert.equal(baseCalls, 1);

    // Unallowlisted cleartext HTTP is still blocked even when private IP is allowlisted
    const httpsOnlyPrivateFetch = createToolEgressFetch({
      toolName: 'osm_geocoder',
      allowedHosts: ['nominatim.internal.capewise.co.za'],
      allowedPrivateHosts: ['nominatim.internal.capewise.co.za'],
      baseFetch: okFetch,
      resolveHost: async () => [{ address: '10.0.0.15', family: 4 }],
    });
    await assert.rejects(
      () => httpsOnlyPrivateFetch('http://nominatim.internal.capewise.co.za/search?q=Cape+Town'),
      (err: unknown) => err instanceof EgressPolicyError && err.code === 'EGRESS_HTTPS_REQUIRED'
    );
    const httpsPrivateRes = await httpsOnlyPrivateFetch(
      'https://nominatim.internal.capewise.co.za/search?q=Cape+Town'
    );
    assert.equal(httpsPrivateRes.status, 200);
    assert.equal(baseCalls, 2);

    // Cloud metadata and link-local ranges are ALWAYS blocked even when explicitly allowlisted
    const metadataCases = [
      {
        label: '169.254.169.254 DNS resolution on allowlisted host',
        url: 'http://nominatim-geocoder:8080/search?q=test',
        allowedHosts: ['nominatim-geocoder'],
        allowedPrivateHosts: ['nominatim-geocoder'],
        allowedHttpHosts: ['nominatim-geocoder'],
        records: [{ address: '169.254.169.254', family: 4 }],
      },
      {
        label: '169.254.0.0/16 DNS rebinding mixed record on allowlisted host',
        url: 'http://nominatim-geocoder:8080/search?q=test',
        allowedHosts: ['nominatim-geocoder'],
        allowedPrivateHosts: ['nominatim-geocoder'],
        allowedHttpHosts: ['nominatim-geocoder'],
        records: [
          { address: '172.18.0.2', family: 4 },
          { address: '169.254.12.34', family: 4 },
        ],
      },
      {
        label: 'IPv6 link-local fe80::1 DNS resolution on allowlisted host',
        url: 'https://nominatim.internal.capewise.co.za/search?q=test',
        allowedHosts: ['nominatim.internal.capewise.co.za'],
        allowedPrivateHosts: ['nominatim.internal.capewise.co.za'],
        allowedHttpHosts: [],
        records: [{ address: 'fe80::1', family: 6 }],
      },
      {
        label: 'IPv4-mapped IPv6 metadata ::ffff:169.254.169.254',
        url: 'https://nominatim.internal.capewise.co.za/search?q=test',
        allowedHosts: ['nominatim.internal.capewise.co.za'],
        allowedPrivateHosts: ['nominatim.internal.capewise.co.za'],
        allowedHttpHosts: [],
        records: [{ address: '::ffff:169.254.169.254', family: 6 }],
      },
      {
        label: 'Literal 169.254.169.254 even if listed in all allowlists',
        url: 'http://169.254.169.254/latest/meta-data/',
        allowedHosts: ['169.254.169.254'],
        allowedPrivateHosts: ['169.254.169.254'],
        allowedHttpHosts: ['169.254.169.254'],
        records: [{ address: '169.254.169.254', family: 4 }],
      },
      {
        label: 'Literal IPv6 link-local [fe80::1] even if listed in all allowlists',
        url: 'http://[fe80::1]/latest/meta-data/',
        allowedHosts: ['[fe80::1]'],
        allowedPrivateHosts: ['[fe80::1]'],
        allowedHttpHosts: ['[fe80::1]'],
        records: [{ address: 'fe80::1', family: 6 }],
      },
    ];

    for (const tc of metadataCases) {
      const guarded = createToolEgressFetch({
        toolName: 'osm_geocoder',
        allowedHosts: tc.allowedHosts,
        allowedPrivateHosts: tc.allowedPrivateHosts,
        allowedHttpHosts: tc.allowedHttpHosts,
        baseFetch: okFetch,
        resolveHost: async () => tc.records,
      });
      await assert.rejects(
        () => guarded(tc.url),
        (err: unknown) => err instanceof EgressPolicyError && err.code === 'EGRESS_PRIVATE_IP',
        `Expected EGRESS_PRIVATE_IP for ${tc.label}`
      );
    }
    assert.equal(baseCalls, 2, 'Blocked metadata targets must never invoke baseFetch');
  });

  it('routes osm_geocoder through registry egress guard, blocks unallowlisted private/metadata IPs, and allows explicitly allowlisted private Nominatim', async () => {
    const makeGeocoderStub = (
      baseUrl: string,
      opts?: { allowedPrivateHosts?: string[]; allowedHttpHosts?: string[] }
    ) => ({
      egressHosts: [new URL(baseUrl).hostname],
      allowedPrivateHosts: opts?.allowedPrivateHosts,
      allowedHttpHosts: opts?.allowedHttpHosts,
      forward: async (
        _input: { query: string; limit?: number },
        _ctx: unknown,
        callOpts?: { fetchImpl?: typeof fetch }
      ) => {
        const res = await (callOpts?.fetchImpl ?? fetch)(`${baseUrl}/search?q=Sea+Point`);
        assert.equal(res.status, 200);
        return {
          source: 'nominatim' as const,
          providerBaseUrl: baseUrl,
          results: [
            {
              address: 'Sea Point, Cape Town, South Africa',
              lat: -33.9168,
              lng: 18.3879,
              source: 'nominatim' as const,
              confidence: 0.88,
              osm: {
                osmType: 'node',
                osmId: 777,
                category: 'place',
                type: 'suburb',
                importance: 0.88,
              },
            },
          ],
        };
      },
      reverse: async () => {
        throw new Error('unexpected reverse call');
      },
    });

    // 1. Unallowlisted private IP (10.0.0.15) is blocked with EgressPolicyError
    let blockedBaseCalls = 0;
    const blockedRegistry = createDefaultRegistry(
      makeBaseDeps({
        fetch: (async () => {
          blockedBaseCalls += 1;
          return new Response('[]', { status: 200 });
        }) as unknown as typeof fetch,
        resolveHost: async () => [{ address: '10.0.0.15', family: 4 }],
        geocoder: makeGeocoderStub('https://nominatim.internal.capewise.co.za'),
      })
    );
    const blockedTool = findTool(blockedRegistry, 'osm_geocoder');
    assert.deepEqual(blockedTool.egress, ['nominatim.internal.capewise.co.za']);
    await assert.rejects(
      async () => {
        await blockedTool.handler(
          { query: 'Sea Point, Cape Town' },
          { userId: 'u1', tenantId: 't1', sessionId: 's1', traceId: 'tr-geo-block', budgetRemainingCent: 100 }
        );
      },
      (err: unknown) => err instanceof EgressPolicyError && err.code === 'EGRESS_PRIVATE_IP'
    );
    assert.equal(blockedBaseCalls, 0);

    // 2. Cloud metadata (169.254.169.254) is blocked even when private host is allowlisted
    const metadataRegistry = createDefaultRegistry(
      makeBaseDeps({
        fetch: (async () => {
          blockedBaseCalls += 1;
          return new Response('[]', { status: 200 });
        }) as unknown as typeof fetch,
        resolveHost: async () => [{ address: '169.254.169.254', family: 4 }],
        geocoder: makeGeocoderStub('http://nominatim-geocoder:8080', {
          allowedPrivateHosts: ['nominatim-geocoder'],
          allowedHttpHosts: ['nominatim-geocoder'],
        }),
      })
    );
    const metadataTool = findTool(metadataRegistry, 'osm_geocoder');
    await assert.rejects(
      async () => {
        await metadataTool.handler(
          { query: 'Sea Point, Cape Town' },
          { userId: 'u1', tenantId: 't1', sessionId: 's1', traceId: 'tr-geo-meta', budgetRemainingCent: 100 }
        );
      },
      (err: unknown) => err instanceof EgressPolicyError && err.code === 'EGRESS_PRIVATE_IP'
    );
    assert.equal(blockedBaseCalls, 0);

    // 3. Explicitly allowlisted self-hosted HTTP Nominatim succeeds through guarded baseFetch
    let allowedBaseCalls = 0;
    const allowedRegistry = createDefaultRegistry(
      makeBaseDeps({
        fetch: (async () => {
          allowedBaseCalls += 1;
          return new Response('[]', { status: 200 });
        }) as unknown as typeof fetch,
        resolveHost: async () => [{ address: '172.18.0.2', family: 4 }],
        geocoder: makeGeocoderStub('http://nominatim-geocoder:8080', {
          allowedPrivateHosts: ['nominatim-geocoder'],
          allowedHttpHosts: ['nominatim-geocoder'],
        }),
      })
    );

    const allowedTool = findTool(allowedRegistry, 'osm_geocoder');
    assert.deepEqual(allowedTool.egress, ['nominatim-geocoder']);

    const result = await allowedTool.handler(
      { query: 'Sea Point, Cape Town' },
      { userId: 'u1', tenantId: 't1', sessionId: 's1', traceId: 'tr-geo', budgetRemainingCent: 100 }
    );
    assert.equal(allowedBaseCalls, 1, 'osm_geocoder must route through registry-guarded baseFetch');
    assert.equal(result.evidence.length, 1);
    assert.equal(result.evidence[0].sourceUrl, 'http://nominatim-geocoder:8080/');
    assert.match(result.evidence[0].assertions[1], /OpenStreetMap contributors \(ODbL\)/);
  });
});
