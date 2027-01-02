/**
 * ============================================================
 * FILE: src/mcp/__tests__/mcpV2HardeningAndParity.unit.test.ts
 * PURPOSE:
 *   Hermetic unit and contract tests for MCP v2 hardening:
 *   - Manifest parity between live Capewise MCP server and public/.well-known/mcp.json
 *     (server name, all 36 tools, 5 resources/templates, 4 prompts, auth split, core tier list)
 *   - CAPEWISE_MCP_TIER=core tool gating (registers only CORE_MCP_TOOL_NAMES)
 *   - suburb_stress_profile live aggregation backed by getSuburbList() + C3 velocity
 *     with n >= 200 floor, n < 5 suppression, industrial quarantine, partial fallback,
 *     and APP_BASE_URL explorerUrl resolution
 *   - c3_service_velocity SSRF egress protection via createToolEgressFetch
 *     (private-IP DNS block, 3xx redirect block, unallowlisted host block)
 *   - Express /.well-known/api-catalog RFC 9727 Content-Type and static manifest hygiene
 *
 * RESPONSIBILITIES:
 *   - Catch future drift between src/mcp/capewiseMcpServer.ts and public/.well-known/mcp.json
 *   - Verify fail-closed SSRF and zero-invention semantics without network access
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite in src/mcp/__tests__/.
 *
 * KEY ELEMENTS:
 *   - connectMcpClient(deps)
 *   - Manifest parity assertions
 *   - Tier gating, suburb_stress_profile, c3_service_velocity, and Express header tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:http, node:path
 *   - express
 *   - @modelcontextprotocol/sdk/client/index.js
 *   - @modelcontextprotocol/sdk/inMemory.js
 *   - ../capewiseMcpServer.ts
 *   - ../../agent-core/index.ts
 *
 * DATA FLOW:
 *   Input: In-memory MCP transport + mocked fetch/resolveHost/getSuburbList deps
 *   Output: Pass/fail assertions for MCP v2 contract invariants
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial suite covering tier gating, egress SSRF checks, live
 *     suburb_stress_profile aggregation, Express api-catalog headers, and manifest parity.
 *   - 2027-01-01: Updated expected MCP tool and firebaseIdTokenBearerOnly counts
 *     (41 total, 26 auth-gated) to match registered infrastructure_siting_screen tool.
 *
 * AI AGENT NOTES:
 *   - If you add or remove a tool, resource, prompt, or auth requirement in
 *     src/mcp/capewiseMcpServer.ts, update public/.well-known/mcp.json and
 *     recompute digests in public/.well-known/agent-skills/index.json.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  CORE_MCP_TOOL_NAMES,
  createCapewiseMcpServerWithDeps,
  type CapewiseMcpServerDeps,
} from '../capewiseMcpServer.ts';
import { createDefaultRegistry } from '../../agent-core/index.ts';
import type { SuburbListItem } from '../../types/suburb.ts';

async function connectMcpClient(deps?: CapewiseMcpServerDeps): Promise<Client> {
  const server = createCapewiseMcpServerWithDeps(null, deps);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'mcp-v2-hardening-test', version: '1.0.0' }, { capabilities: {} });
  await client.connect(clientTransport);
  return client;
}

describe('MCP v2 manifest parity (live server vs public/.well-known/mcp.json)', () => {
  it('matches live server name, version, tools, resources, prompts, core tier, and auth split', async () => {
    const manifestPath = path.resolve(process.cwd(), 'public/.well-known/mcp.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      name: string;
      version: string;
      auth: {
        toolAuth: {
          apiKeyOrFirebase: string[];
          firebaseIdTokenBearerOnly: string[];
        };
      };
      tiers: {
        coreTools: string[];
      };
      capabilities: {
        tools: string[];
        resources: string[];
        prompts: string[];
      };
    };

    const client = await connectMcpClient({
      env: { CAPEWISE_MCP_TIER: 'all' },
      getSuburbList: async () => [],
    });
    try {
      const serverInfo = client.getServerVersion();
      assert.equal(manifest.name, serverInfo?.name);
      assert.equal(manifest.name, 'capewise-mcp');
      assert.equal(manifest.version, serverInfo?.version);

      const { tools } = await client.listTools();
      const { resources } = await client.listResources();
      const { resourceTemplates } = await client.listResourceTemplates();
      const { prompts } = await client.listPrompts();

      const liveToolNames = tools.map((t) => t.name).sort();
      const manifestToolNames = [...manifest.capabilities.tools].sort();
      assert.deepEqual(
        manifestToolNames,
        liveToolNames,
        'public/.well-known/mcp.json capabilities.tools must match registered MCP server tools',
      );
      assert.equal(liveToolNames.length, 41);

      const templateRegexes = resourceTemplates.map(
        (rt) =>
          new RegExp(
            `^${rt.uriTemplate
              .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
              .replace(/\\\{[^}]+\\\}/g, '[^/]+')}$`,
          ),
      );
      const staticResourceUris = resources
        .map((r) => r.uri)
        .filter((uri) => !templateRegexes.some((re) => re.test(uri)));

      const liveResources = [
        ...staticResourceUris,
        ...resourceTemplates.map((rt) => rt.uriTemplate),
      ].sort();
      const manifestResources = [...manifest.capabilities.resources].sort();
      assert.deepEqual(
        manifestResources,
        liveResources,
        'public/.well-known/mcp.json capabilities.resources must match registered resources and templates',
      );
      assert.equal(liveResources.length, 5);

      const livePrompts = prompts.map((p) => p.name).sort();
      const manifestPrompts = [...manifest.capabilities.prompts].sort();
      assert.deepEqual(
        manifestPrompts,
        livePrompts,
        'public/.well-known/mcp.json capabilities.prompts must match registered MCP prompts',
      );
      assert.equal(livePrompts.length, 4);

      // Verify auth split against createDefaultRegistry requiresAuth flags
      const registry = createDefaultRegistry({
        fetch: globalThis.fetch.bind(globalThis),
        now: () => new Date(),
        newId: () => 'test-id',
      });
      const expectedFirebaseOnly = registry
        .filter((t) => t.requiresAuth)
        .map((t) => t.name)
        .sort();
      const expectedFirebaseOnlySet = new Set(expectedFirebaseOnly);
      const expectedApiKeyOrFirebase = liveToolNames
        .filter((name) => !expectedFirebaseOnlySet.has(name))
        .sort();

      assert.deepEqual(
        [...manifest.auth.toolAuth.firebaseIdTokenBearerOnly].sort(),
        expectedFirebaseOnly,
        'firebaseIdTokenBearerOnly must match bridged agent-core tools with requiresAuth: true',
      );
      assert.equal(expectedFirebaseOnly.length, 26);
      assert.deepEqual(
        [...manifest.auth.toolAuth.apiKeyOrFirebase].sort(),
        expectedApiKeyOrFirebase,
        'apiKeyOrFirebase must match all remaining non-requiresAuth MCP tools',
      );

      // Verify coreTools matches CORE_MCP_TOOL_NAMES
      assert.deepEqual(
        [...manifest.tiers.coreTools].sort(),
        Array.from(CORE_MCP_TOOL_NAMES).sort(),
      );
    } finally {
      await client.close();
    }
  });
});

describe('CAPEWISE_MCP_TIER=core tool gating', () => {
  it('registers only CORE_MCP_TOOL_NAMES and omits extended analytics and bridged tools', async () => {
    const client = await connectMcpClient({ env: { CAPEWISE_MCP_TIER: 'core' } });
    try {
      const { tools } = await client.listTools();
      const registered = tools.map((t) => t.name).sort();
      assert.deepEqual(registered, Array.from(CORE_MCP_TOOL_NAMES).sort());
      assert.equal(registered.length, 7);

      const registeredSet = new Set(registered);
      for (const omitted of [
        'c3_service_velocity',
        'suburb_stress_profile',
        'run_spatial_agent',
        'development_pipeline',
        'grid_capacity',
        'gemini_area_summary',
        'spatial_buffer',
      ]) {
        assert.equal(registeredSet.has(omitted), false, `${omitted} must be omitted in core tier`);
      }
    } finally {
      await client.close();
    }
  });

  it('defaults to core tier when CAPEWISE_MCP_TIER is unset and actorContext is null', async () => {
    const client = await connectMcpClient({
      env: { planTier: 'pro', mcpToolTier: 'all' } as unknown as NodeJS.ProcessEnv,
    });
    try {
      const { tools } = await client.listTools();
      const registered = tools.map((t) => t.name).sort();
      assert.deepEqual(registered, Array.from(CORE_MCP_TOOL_NAMES).sort());
      assert.equal(registered.length, 7);
    } finally {
      await client.close();
    }

    const paidServer = createCapewiseMcpServerWithDeps(
      {
        userId: 'pro-user',
        tenantId: 'pro-tenant',
        role: 'tenant_admin',
        isSuperAdmin: false,
        sessionId: 'pro-session',
        planTier: 'pro',
      },
      { env: {} },
    );
    const [paidClientTransport, paidServerTransport] = InMemoryTransport.createLinkedPair();
    await paidServer.connect(paidServerTransport);
    const paidClient = new Client({ name: 'mcp-paid-tier-test', version: '1.0.0' }, { capabilities: {} });
    await paidClient.connect(paidClientTransport);
    try {
      const { tools } = await paidClient.listTools();
      const names = new Set(tools.map((t) => t.name));
      assert.ok(names.has('run_spatial_agent'), 'paid planTier must unlock paid tools even when CAPEWISE_MCP_TIER is unset');
      assert.ok(names.has('c3_service_velocity'));
    } finally {
      await paidClient.close();
    }
  });
});

describe('c3_service_velocity SSRF egress guard', () => {
  it('fails closed via EgressPolicyError on private-IP DNS resolution', async () => {
    let fetchCalls = 0;
    const client = await connectMcpClient({
      env: { CAPEWISE_MCP_TIER: 'all' },
      resolveCoctHubServiceUrl: async () =>
        'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Service_Requests/FeatureServer',
      resolveHost: async () => [{ address: '127.0.0.1', family: 4 }],
      fetch: (async () => {
        fetchCalls += 1;
        return new Response(JSON.stringify({ count: 99 }), { status: 200 });
      }) as typeof fetch,
    });
    try {
      const res = await client.callTool({
        name: 'c3_service_velocity',
        arguments: { suburb: 'Claremont' },
      });
      assert.equal(Boolean(res.isError), false);
      assert.equal(fetchCalls, 0, 'baseFetch must never be called when DNS resolves to private IP');
      const parsed = JSON.parse((res.content[0] as { text: string }).text) as {
        value: number | null;
        source: string;
        reason: string;
        egressErrorCode?: string;
      };
      assert.equal(parsed.value, null);
      assert.equal(parsed.source, 'coct-c3-service-requests');
      assert.equal(parsed.reason, 'egress_blocked:egress_private_ip');
      assert.equal(parsed.egressErrorCode, 'EGRESS_PRIVATE_IP');
    } finally {
      await client.close();
    }
  });

  it('fails closed via EgressPolicyError on 3xx redirects', async () => {
    const client = await connectMcpClient({
      env: { CAPEWISE_MCP_TIER: 'all' },
      resolveCoctHubServiceUrl: async () =>
        'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Service_Requests/FeatureServer',
      resolveHost: async () => [{ address: '52.200.10.20', family: 4 }],
      fetch: (async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://evil.example.com/steal' },
        })) as typeof fetch,
    });
    try {
      const res = await client.callTool({
        name: 'c3_service_velocity',
        arguments: { suburb: 'Claremont' },
      });
      const parsed = JSON.parse((res.content[0] as { text: string }).text) as {
        value: number | null;
        reason: string;
        egressErrorCode?: string;
      };
      assert.equal(parsed.value, null);
      assert.equal(parsed.reason, 'egress_blocked:egress_redirect_blocked');
      assert.equal(parsed.egressErrorCode, 'EGRESS_REDIRECT_BLOCKED');
    } finally {
      await client.close();
    }
  });

  it('fails closed via EgressPolicyError on unallowlisted host', async () => {
    let fetchCalls = 0;
    const client = await connectMcpClient({
      env: { CAPEWISE_MCP_TIER: 'all' },
      resolveCoctHubServiceUrl: async () =>
        'https://untrusted.example.com/arcgis/rest/services/Service_Requests/FeatureServer',
      resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
      fetch: (async () => {
        fetchCalls += 1;
        return new Response(JSON.stringify({ count: 5 }), { status: 200 });
      }) as typeof fetch,
    });
    try {
      const res = await client.callTool({
        name: 'c3_service_velocity',
        arguments: { suburb: 'Claremont' },
      });
      assert.equal(fetchCalls, 0);
      const parsed = JSON.parse((res.content[0] as { text: string }).text) as {
        value: number | null;
        reason: string;
        egressErrorCode?: string;
      };
      assert.equal(parsed.value, null);
      assert.equal(parsed.reason, 'egress_blocked:egress_host_not_allowed');
      assert.equal(parsed.egressErrorCode, 'EGRESS_HOST_NOT_ALLOWED');
    } finally {
      await client.close();
    }
  });

  it('returns live C3 count when host is allowlisted and resolves to public IP', async () => {
    const client = await connectMcpClient({
      env: { CAPEWISE_MCP_TIER: 'all' },
      resolveCoctHubServiceUrl: async () =>
        'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Service_Requests/FeatureServer',
      resolveHost: async () => [{ address: '52.200.10.20', family: 4 }],
      fetch: (async () =>
        new Response(JSON.stringify({ count: 142 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch,
    });
    try {
      const res = await client.callTool({
        name: 'c3_service_velocity',
        arguments: { suburb: 'Claremont' },
      });
      const parsed = JSON.parse((res.content[0] as { text: string }).text) as {
        suburb: string;
        value: number | null;
        reason: string | null;
        source: string;
      };
      assert.equal(parsed.suburb, 'Claremont');
      assert.equal(parsed.value, 142);
      assert.equal(parsed.reason, null);
      assert.equal(parsed.source, 'coct-c3-service-requests');
    } finally {
      await client.close();
    }
  });
});

describe('suburb_stress_profile live aggregation & statistical guardrails', () => {
  const sampleSuburbs: SuburbListItem[] = [
    {
      suburb: 'CLAREMONT',
      medianValueZar: 4_200_000,
      zarPerSqm: 7_800,
      propertyCount: 2_500,
      valueChangePct: 14.2,
      provenanceBadge: 'GV2025',
    },
    {
      suburb: 'TINY_CLUSTER',
      medianValueZar: 1_900_000,
      zarPerSqm: 4_200,
      propertyCount: 42,
      valueChangePct: 8.1,
      provenanceBadge: 'GV2025',
    },
    {
      suburb: 'MICRO_HAMLET',
      medianValueZar: 950_000,
      zarPerSqm: 2_100,
      propertyCount: 3,
      valueChangePct: 5.0,
      provenanceBadge: 'GV2025',
    },
    {
      suburb: 'EPPING INDUSTRIAL',
      medianValueZar: 12_500_000,
      zarPerSqm: 3_400,
      propertyCount: 310,
      valueChangePct: 11.0,
      provenanceBadge: 'GV2025',
    },
  ];

  it('aggregates live valuation roll and C3 velocity with APP_BASE_URL explorerUrl and Policy 27781 v3', async () => {
    const client = await connectMcpClient({
      env: { CAPEWISE_MCP_TIER: 'all', APP_BASE_URL: 'https://staging.capewise.co.za/' },
      getSuburbList: async () => sampleSuburbs,
      resolveCoctHubServiceUrl: async () =>
        'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Service_Requests/FeatureServer',
      resolveHost: async () => [{ address: '52.200.10.20', family: 4 }],
      fetch: (async () =>
        new Response(JSON.stringify({ count: 50 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch,
    });
    try {
      const res = await client.callTool({
        name: 'suburb_stress_profile',
        arguments: { suburb: 'Claremont' },
      });
      const parsed = JSON.parse((res.content[0] as { text: string }).text) as {
        suburb: string;
        suppressed: boolean;
        meetsLeaderboardFloor: boolean;
        industrialQuarantined: boolean;
        explorerUrl: string;
        policy: string;
        statutoryDisclaimer: string;
        valuationMetrics: {
          value: { medianValueZar: number; propertyCount: number; leaderboardStatus: string } | null;
          source: string;
          reason: string | null;
        };
        c3ServiceRequests: {
          value: { openCount: number; c3Per100Properties: number | null } | null;
          source: string;
          reason: string | null;
        };
      };

      assert.equal(parsed.suburb, 'CLAREMONT');
      assert.equal(parsed.suppressed, false);
      assert.equal(parsed.meetsLeaderboardFloor, true);
      assert.equal(parsed.industrialQuarantined, false);
      assert.equal(parsed.explorerUrl, 'https://staging.capewise.co.za/app/suburbs');
      assert.ok(!parsed.explorerUrl.includes('capewise-fd-dev.web.app'));
      assert.equal(parsed.policy, 'City of Cape Town Open Data Policy 27781 v3');
      assert.ok(parsed.statutoryDisclaimer.includes('City of Cape Town'));
      assert.equal(parsed.valuationMetrics.source, 'coct-valuation-roll');
      assert.equal(parsed.valuationMetrics.reason, null);
      assert.equal(parsed.valuationMetrics.value?.medianValueZar, 4_200_000);
      assert.equal(parsed.valuationMetrics.value?.propertyCount, 2_500);
      assert.equal(parsed.valuationMetrics.value?.leaderboardStatus, 'eligible');
      assert.equal(parsed.c3ServiceRequests.value?.openCount, 50);
      assert.equal(parsed.c3ServiceRequests.value?.c3Per100Properties, 2);
    } finally {
      await client.close();
    }
  });

  it('enforces n >= 200 leaderboard floor, n < 5 suppression, and industrial quarantine', async () => {
    const client = await connectMcpClient({
      env: { CAPEWISE_MCP_TIER: 'all' },
      getSuburbList: async () => sampleSuburbs,
      resolveCoctHubServiceUrl: async () =>
        'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Service_Requests/FeatureServer',
      resolveHost: async () => [{ address: '52.200.10.20', family: 4 }],
      fetch: (async () => new Response(JSON.stringify({ count: 12 }), { status: 200 })) as typeof fetch,
    });
    try {
      // 5 <= n < 200: below leaderboard floor
      const smallRes = await client.callTool({
        name: 'suburb_stress_profile',
        arguments: { suburb: 'TINY_CLUSTER' },
      });
      const small = JSON.parse((smallRes.content[0] as { text: string }).text);
      assert.equal(small.suppressed, false);
      assert.equal(small.meetsLeaderboardFloor, false);
      assert.equal(small.valuationMetrics.reason, 'below_leaderboard_floor_n_lt_200');
      assert.equal(small.valuationMetrics.value.leaderboardStatus, 'below_200_sample_floor');
      assert.equal(small.explorerUrl, 'https://capewise.co.za/app/suburbs');

      // n < 5: suppressed
      const microRes = await client.callTool({
        name: 'suburb_stress_profile',
        arguments: { suburb: 'MICRO_HAMLET' },
      });
      const micro = JSON.parse((microRes.content[0] as { text: string }).text);
      assert.equal(micro.suppressed, true);
      assert.equal(micro.valuationMetrics.value, null);
      assert.equal(micro.valuationMetrics.reason, 'sample_below_5_suppressed');
      assert.equal(micro.c3ServiceRequests.value, null);
      assert.equal(micro.c3ServiceRequests.reason, 'sample_below_5_suppressed');

      // Industrial quarantine
      const indRes = await client.callTool({
        name: 'suburb_stress_profile',
        arguments: { suburb: 'EPPING INDUSTRIAL' },
      });
      const ind = JSON.parse((indRes.content[0] as { text: string }).text);
      assert.equal(ind.industrialQuarantined, true);
      assert.equal(ind.c3ServiceRequests.value.c3Per100Properties, null);
      assert.equal(ind.c3ServiceRequests.reason, 'industrial_denominator_quarantined');
    } finally {
      await client.close();
    }
  });

  it('returns partial valuation metrics with explicit C3 provenance reason when C3 upstream fails', async () => {
    const client = await connectMcpClient({
      env: { CAPEWISE_MCP_TIER: 'all' },
      getSuburbList: async () => sampleSuburbs,
      resolveCoctHubServiceUrl: async () =>
        'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Service_Requests/FeatureServer',
      resolveHost: async () => [{ address: '52.200.10.20', family: 4 }],
      fetch: (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch,
    });
    try {
      const res = await client.callTool({
        name: 'suburb_stress_profile',
        arguments: { suburb: 'Claremont' },
      });
      const parsed = JSON.parse((res.content[0] as { text: string }).text);
      assert.equal(parsed.valuationMetrics.value.medianValueZar, 4_200_000);
      assert.equal(parsed.c3ServiceRequests.value, null);
      assert.equal(parsed.c3ServiceRequests.reason, 'http_503');
    } finally {
      await client.close();
    }
  });
});

describe('Express /.well-known/api-catalog header & static discovery manifest hygiene', () => {
  it('serves /.well-known/api-catalog with RFC 9727 application/linkset+json; charset=utf-8', async () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.ok(
      serverSrc.includes("path.basename(filePath) === 'api-catalog'") &&
        serverSrc.includes("res.setHeader('Content-Type', 'application/linkset+json; charset=utf-8')"),
      'server.ts must set application/linkset+json; charset=utf-8 for /.well-known/api-catalog',
    );

    const app = express();
    app.use(
      '/.well-known',
      express.static(path.resolve(process.cwd(), 'public/.well-known'), {
        dotfiles: 'allow',
        index: false,
        fallthrough: true,
        setHeaders: (res, filePath) => {
          if (path.basename(filePath) === 'api-catalog') {
            res.setHeader('Content-Type', 'application/linkset+json; charset=utf-8');
          } else if (filePath.endsWith('.json')) {
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
          }
        },
      }),
    );

    const srv = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = srv.address();
      assert.ok(addr && typeof addr === 'object');
      const res = await fetch(`http://127.0.0.1:${addr.port}/.well-known/api-catalog`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'application/linkset+json; charset=utf-8');
      const body = (await res.json()) as { linkset: Array<{ anchor: string }> };
      assert.ok(Array.isArray(body.linkset) && body.linkset.length >= 4);
      assert.ok(body.linkset.every((item) => item.anchor.startsWith('https://capewise.co.za/')));
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it('declares text/plain for llms.txt in ard.json and ai-catalog.json and uses canonical non-dev hosts', () => {
    const root = process.cwd();
    for (const file of ['public/.well-known/ard.json', 'public/.well-known/ai-catalog.json']) {
      const parsed = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')) as {
        entries: Array<{ type: string; url: string }>;
      };
      assert.equal(parsed.entries[0]?.type, 'text/plain', `${file} must declare text/plain for llms.txt`);
      assert.equal(parsed.entries[0]?.url, 'https://capewise.co.za/llms.txt');
    }

    const manifests = [
      'public/.well-known/mcp.json',
      'public/.well-known/api-catalog',
      'public/.well-known/ard.json',
      'public/.well-known/ai-catalog.json',
      'public/.well-known/agent-skills/index.json',
    ];
    for (const file of manifests) {
      const raw = fs.readFileSync(path.join(root, file), 'utf8');
      assert.ok(
        !raw.includes('capewise-fd-dev'),
        `${file} must not contain dev host capewise-fd-dev`,
      );
    }
  });
});
