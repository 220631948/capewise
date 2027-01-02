/**
 * ============================================================
 * FILE: scripts/mcp-agent-core-bridge.test.ts
 * PURPOSE:
 *   Hermetic unit and integration test suite verifying the MCP server bridge
 *   for agent-core tools (REGISTERED_TOOL_NAMES), AgentEngine DAG runner
 *   (run_spatial_agent), MCP resources (capewise://), statutory workflow
 *   prompts, auth-gating, PII scrubbing, and stdio stdout JSON-RPC purity.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  createCapewiseMcpServerWithDeps,
  buildAgentToolContext,
  DEFAULT_MCP_BUDGET_CAP_CENT,
  type CapewiseMcpServerDeps,
  type McpActorContext,
} from '../src/mcp/capewiseMcpServer.ts';
import { jsonSchemaToZodShape, assertSpatialInputsValid } from '../src/mcp/jsonSchemaToZod.ts';
import { REGISTERED_TOOL_NAMES, MAX_STEPS } from '../src/agent-core/index.ts';

const execFileAsync = promisify(execFile);

const HERMETIC_PARCEL_1029_FEATURE = {
  type: 'Feature' as const,
  id: 1029,
  geometry: {
    type: 'Polygon' as const,
    coordinates: [
      [
        [18.4718, -34.0578],
        [18.4722, -34.0578],
        [18.4722, -34.0582],
        [18.4718, -34.0582],
        [18.4718, -34.0578],
      ],
    ],
  },
  properties: {
    OBJECTID: 1029,
    TAG_VALUE: '1029',
    ERF_NO: '1029',
    OFC_SBRB_NAME: 'Cafda Village, Retreat',
    ADR_NO: '12',
    STR_NAME: 'Prince George',
    LU_STR_NAME_TYPE: 'Drive',
    INT_ZONE_CODE: 'SR1',
    owner: 'Confidential Owner',
    idNumber: '8001015009087',
  },
};

const HERMETIC_MCP_DEPS: CapewiseMcpServerDeps = {
  searchParcels: async (term: string) => ({
    type: 'FeatureCollection',
    features: term.trim() === '1029' ? [HERMETIC_PARCEL_1029_FEATURE] : [],
  }),
  queryParcelsByCoords: async () => ({
    type: 'FeatureCollection',
    features: [HERMETIC_PARCEL_1029_FEATURE],
  }),
  queryZoningByCoords: async () => ({
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: HERMETIC_PARCEL_1029_FEATURE.geometry,
        properties: {
          INT_ZONE_CODE: 'SR1',
          ZONE_DESC: 'Single Residential 1',
        },
      },
    ],
  }),
  getSuburbList: async () => [
    {
      suburb: 'Cafda Village, Retreat',
      medianValueZar: 850_000,
      zarPerSqm: 8_500,
      propertyCount: 420,
      valueChangePct: 4.2,
      provenanceBadge: 'GV2025',
    },
    {
      suburb: 'Sea Point',
      medianValueZar: 6_500_000,
      zarPerSqm: 48_000,
      propertyCount: 1_850,
      valueChangePct: 7.4,
      provenanceBadge: 'GV2025',
    },
    {
      suburb: 'Claremont',
      medianValueZar: 4_200_000,
      zarPerSqm: 26_000,
      propertyCount: 2_310,
      valueChangePct: 5.1,
      provenanceBadge: 'GV2025',
    },
  ],
};

async function connectInMemory(
  actor?: McpActorContext | null,
  deps?: CapewiseMcpServerDeps
): Promise<Client> {
  const mergedDeps: CapewiseMcpServerDeps = {
    ...(deps ? { ...HERMETIC_MCP_DEPS, ...deps } : HERMETIC_MCP_DEPS),
    env: { ...process.env, CAPEWISE_MCP_TIER: 'all', ...deps?.env },
  };
  const server = createCapewiseMcpServerWithDeps(actor, mergedDeps);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'mcp-bridge-test', version: '1.0.0' }, { capabilities: {} });
  await client.connect(clientTransport);
  return client;
}

describe('MCP Agent-Core Registry Bridge, DAG Runner, Resources & Prompts', () => {
  it('buildAgentToolContext maps verified and unbound actors with integer ZAR cent caps', () => {
    const verified: McpActorContext = {
      userId: 'uid-123',
      tenantId: 'tenant-abc',
      role: 'analyst',
      isSuperAdmin: false,
      sessionId: 'sess-1',
    };
    const ctxVerified = buildAgentToolContext(verified, 'mcp-sess-1', DEFAULT_MCP_BUDGET_CAP_CENT);
    assert.equal(ctxVerified.userId, 'uid-123');
    assert.equal(ctxVerified.tenantId, 'tenant-abc');
    assert.equal(ctxVerified.sessionId, 'sess-1');
    assert.ok(ctxVerified.traceId.startsWith('mcp-sess-1:'));
    assert.equal(ctxVerified.budgetRemainingCent, DEFAULT_MCP_BUDGET_CAP_CENT);

    const ctxUnbound = buildAgentToolContext(null, 'mcp-unbound-sess', 150.9);
    assert.equal(ctxUnbound.userId, 'mcp-unbound');
    assert.equal(ctxUnbound.tenantId, 'public');
    assert.equal(ctxUnbound.sessionId, 'mcp-unbound-sess');
    assert.equal(Number.isInteger(ctxUnbound.budgetRemainingCent), true);
  });

  it('jsonSchemaToZodShape translates enums, numbers, arrays, and optional fields strictly', () => {
    const shape = jsonSchemaToZodShape({
      type: 'object',
      properties: {
        center: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 },
        radiusMeters: { type: 'number', enum: [800, 1500, 3000] },
        projectType: { type: 'string', enum: ['refurbishment', 'new_erection'] },
        optionalNote: { type: 'string' },
      },
      required: ['center', 'projectType'],
    });
    assert.ok(shape.center);
    assert.ok(shape.radiusMeters);
    assert.ok(shape.projectType);
    assert.ok(shape.optionalNote);
    assert.equal(shape.optionalNote.safeParse(undefined).success, true);
    assert.equal(shape.center.safeParse([18.472, -34.058]).success, true);
    assert.equal(shape.center.safeParse([18.472]).success, false);
    assert.equal(shape.radiusMeters.safeParse(1500).success, true);
    assert.equal(shape.radiusMeters.safeParse(999).success, false);
  });

  it('jsonSchemaToZodShape rejects non-finite numbers and preserves unrecognized keys on nested objects with additionalProperties', () => {
    const shape = jsonSchemaToZodShape({
      type: 'object',
      properties: {
        elevation: { type: 'number' },
        filters: {
          type: 'object',
          properties: {
            suburb: { type: 'string' },
          },
          required: ['suburb'],
          additionalProperties: true,
        },
      },
      required: ['elevation', 'filters'],
    });

    assert.equal(shape.elevation.safeParse(42.5).success, true);
    assert.equal(shape.elevation.safeParse(Number.POSITIVE_INFINITY).success, false);
    assert.equal(shape.elevation.safeParse(Number.NEGATIVE_INFINITY).success, false);
    assert.equal(shape.elevation.safeParse(Number.NaN).success, false);

    const nestedParsed = shape.filters.safeParse({
      suburb: 'Retreat',
      extraFlag: true,
      nestedMeta: { source: 'mcp' },
    });
    assert.equal(nestedParsed.success, true);
    assert.deepEqual(nestedParsed.data, {
      suburb: 'Retreat',
      extraFlag: true,
      nestedMeta: { source: 'mcp' },
    });
  });

  it('assertSpatialInputsValid rejects Null-Island [0,0] across center, lngLat, coord, and bbox', () => {
    const calls: Array<[unknown, unknown]> = [];
    const mockAssert = (lon: unknown, lat: unknown): [number, number] => {
      calls.push([lon, lat]);
      if (lon === 0 && lat === 0) throw new Error('SpatialThresholdFailure: Null-Island');
      return [Number(lon), Number(lat)];
    };
    assert.throws(() => assertSpatialInputsValid({ center: [0, 0] }, mockAssert), /Null-Island/);
    assert.throws(() => assertSpatialInputsValid({ lngLat: [0, 0] }, mockAssert), /Null-Island/);
    assert.throws(() => assertSpatialInputsValid({ coord: [0, 0] }, mockAssert), /Null-Island/);
    assert.throws(
      () => assertSpatialInputsValid({ bbox: [-0.001, -0.001, 0.001, 0.001] }, mockAssert),
      /Null-Island/
    );
    assert.ok(calls.length >= 4);
  });

  it('registers all 6 legacy tools, all REGISTERED_TOOL_NAMES, and run_spatial_agent', async () => {
    const client = await connectInMemory();
    try {
      const { tools } = await client.listTools();
      const names = new Set(tools.map((t) => t.name));
      const expected = 6 + REGISTERED_TOOL_NAMES.size + 1 + 3;
      assert.equal(tools.length, expected);
      for (const v2Tool of ['capewise_health', 'c3_service_velocity', 'suburb_stress_profile']) {
        assert.ok(names.has(v2Tool), `Missing MCP v2 tool ${v2Tool}`);
      }

      for (const legacy of [
        'search_parcels',
        'get_property_dossier',
        'compute_zoning_envelope',
        'calculate_municipal_rates',
        'query_overpass_transit',
        'get_satellite_ndvi',
      ]) {
        assert.ok(names.has(legacy), `Missing legacy tool ${legacy}`);
      }
      assert.ok(names.has('run_spatial_agent'), 'Missing run_spatial_agent');
      for (const coreTool of REGISTERED_TOOL_NAMES) {
        assert.ok(names.has(coreTool), `Missing bridged tool ${coreTool}`);
      }
    } finally {
      await client.close();
    }
  });

  it('enforces requiresAuth on unbound sessions while keeping public Tier-0 tools available', async () => {
    const client = await connectInMemory(null);
    try {
      const publicRes = await client.callTool({
        name: 'flood_risk',
        arguments: { center: [18.472, -34.058], includeCoastalSetback: true },
      });
      assert.equal(Boolean(publicRes.isError), false);
      const parsedPublic = JSON.parse((publicRes.content[0] as { text: string }).text);
      assert.equal(parsedPublic.success, true);
      assert.ok(parsedPublic.statutoryDisclaimer.includes('City of Cape Town'));

      for (const gated of ['parcel_lookup', 'heritage_lookup', 'gemini_area_summary', 'spatial_buffer']) {
        const args =
          gated === 'parcel_lookup'
            ? { erfNo: '1029' }
            : gated === 'spatial_buffer'
              ? { center: [18.472, -34.058], radiusMeters: 250 }
              : { center: [18.472, -34.058] };
        const res = await client.callTool({ name: gated, arguments: args });
        assert.equal(res.isError, true, `${gated} should be rejected when unbound`);
        const msg = (res.content[0] as { text: string }).text;
        assert.ok(msg.includes('Unauthorized') && msg.includes('verified'));
      }
    } finally {
      await client.close();
    }
  });

  it('executes parcel_lookup, gemini_area_summary, and run_spatial_agent for verified sessions', async () => {
    const client = await connectInMemory({
      userId: 'analyst-1',
      tenantId: 'tenant-1',
      role: 'analyst',
      isSuperAdmin: false,
      sessionId: 'sess-bridge-1',
    });
    try {
      const lookupRes = await client.callTool({
        name: 'parcel_lookup',
        arguments: { erfNo: '1029' },
      });
      assert.equal(Boolean(lookupRes.isError), false);
      const lookupJson = JSON.parse((lookupRes.content[0] as { text: string }).text);
      assert.equal(lookupJson.content[0].data.properties.erfNumber, '1029');
      assert.equal(lookupJson.content[0].data.properties.owner, undefined);

      const summaryRes = await client.callTool({
        name: 'gemini_area_summary',
        arguments: { center: [18.472, -34.058], erfNumber: '1029' },
      });
      assert.equal(Boolean(summaryRes.isError), false);
      const summaryText = (summaryRes.content[0] as { text: string }).text;
      assert.equal(summaryText.includes('POST /api/gemini'), false);
      const summaryJson = JSON.parse(summaryText);
      assert.equal(summaryJson.synthesisMode, 'mcp-server-side');

      const runRes = await client.callTool({
        name: 'run_spatial_agent',
        arguments: {
          query: 'Check flood risk around Erf 1029',
          center: [18.472, -34.058],
          erfNo: '1029',
        },
      });
      assert.equal(Boolean(runRes.isError), false);
      const runJson = JSON.parse((runRes.content[0] as { text: string }).text);
      assert.ok(typeof runJson.traceId === 'string' && runJson.traceId.length > 0);
      assert.ok(Array.isArray(runJson.plan.steps) && runJson.plan.steps.length <= MAX_STEPS);
      assert.ok(typeof runJson.answer === 'string' && runJson.answer.length > 0);
      assert.ok(Array.isArray(runJson.evidence));
      assert.equal(Number.isInteger(runJson.totalCostCent), true);
      assert.ok(Array.isArray(runJson.badges));
    } finally {
      await client.close();
    }
  });

  it('serves capewise://parcels, capewise://dossiers, and capewise://suburbs resources without PII', async () => {
    const client = await connectInMemory();
    try {
      const { resourceTemplates } = await client.listResourceTemplates();
      const uris = resourceTemplates.map((t) => t.uriTemplate);
      assert.ok(uris.includes('capewise://parcels/{erfNumber}'));
      assert.ok(uris.includes('capewise://dossiers/{erfNumber}'));
      assert.ok(uris.includes('capewise://suburbs/{suburb}'));

      const parcel = await client.readResource({ uri: 'capewise://parcels/1029' });
      const parcelData = JSON.parse((parcel.contents[0] as { text: string }).text);
      assert.equal(parcelData.parcel.erfNumber, '1029');
      assert.equal(parcelData.parcel.owner, undefined);
      assert.equal(parcelData.parcel.idNumber, undefined);

      const dossier = await client.readResource({ uri: 'capewise://dossiers/1029' });
      const dossierData = JSON.parse((dossier.contents[0] as { text: string }).text);
      assert.equal(dossierData.dossier.propertyIdentity.erfNumber, '1029');
      assert.equal(dossierData.dossier.owner, undefined);

      const suburb = await client.readResource({
        uri: `capewise://suburbs/${encodeURIComponent('Cafda Village, Retreat')}`,
      });
      const suburbData = JSON.parse((suburb.contents[0] as { text: string }).text);
      assert.ok(typeof suburbData.suburb.suburb === 'string' && suburbData.suburb.suburb.length > 0);
    } finally {
      await client.close();
    }
  });

  it('lists and renders all 3 guided Cape Town statutory prompts', async () => {
    const client = await connectInMemory();
    try {
      const { prompts } = await client.listPrompts();
      const promptNames = prompts.map((p) => p.name);
      for (const name of [
        'cape_town_due_diligence',
        'cape_town_rezoning_feasibility',
        'cape_town_rates_appeal',
      ]) {
        assert.ok(promptNames.includes(name), `Missing prompt ${name}`);
        const rendered = await client.getPrompt({
          name,
          arguments: { erfNumber: '1029', suburb: 'Cafda Village' },
        });
        assert.ok(rendered.messages.length > 0);
        const text = (rendered.messages[0].content as { text: string }).text;
        assert.ok(text.includes('1029'));
        assert.ok(text.includes('capewise://'));
      }
    } finally {
      await client.close();
    }
  });

  it('blocks private, loopback, and empty DNS responses on bridged egress tools without calling fetch and allows public IPs', async () => {
    const prevNominatim = process.env.GEOCODER_NOMINATIM_BASE_URL;
    const prevOpenCage = process.env.OPENCAGE_API_KEY;
    const prevProvider = process.env.GEOCODER_PROVIDER;
    process.env.GEOCODER_NOMINATIM_BASE_URL = 'https://nominatim.internal.test';
    delete process.env.OPENCAGE_API_KEY;
    delete process.env.GEOCODER_PROVIDER;

    try {
      const verifiedActor: McpActorContext = {
        userId: 'analyst-ssrf-1',
        tenantId: 'tenant-1',
        role: 'analyst',
        isSuperAdmin: false,
        sessionId: 'sess-ssrf-1',
      };

      const blockedCases: Array<{
        label: string;
        records: Array<{ address: string; family: number }>;
        expectedMsgPattern: RegExp;
      }> = [
        {
          label: 'cloud metadata IP 169.254.169.254',
          records: [{ address: '169.254.169.254', family: 4 }],
          expectedMsgPattern: /private IP|169\.254\.169\.254/i,
        },
        {
          label: 'loopback IP 127.0.0.1',
          records: [{ address: '127.0.0.1', family: 4 }],
          expectedMsgPattern: /private IP|127\.0\.0\.1/i,
        },
        {
          label: 'empty DNS response',
          records: [],
          expectedMsgPattern: /no addresses|DNS/i,
        },
        {
          label: 'mixed public and private DNS records',
          records: [
            { address: '93.184.216.34', family: 4 },
            { address: '169.254.169.254', family: 4 },
          ],
          expectedMsgPattern: /private IP|169\.254\.169\.254/i,
        },
      ];

      for (const testCase of blockedCases) {
        let fetchCalls = 0;
        const resolvedHosts: string[] = [];
        const stubFetch = (async () => {
          fetchCalls += 1;
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }) as typeof fetch;

        const client = await connectInMemory(verifiedActor, {
          fetch: stubFetch,
          resolveHost: async (hostname) => {
            resolvedHosts.push(hostname);
            return testCase.records;
          },
        });
        try {
          const res = await client.callTool({
            name: 'osm_geocoder',
            arguments: { query: 'Cape Town City Hall' },
          });
          assert.equal(res.isError, true, `Expected ${testCase.label} to be blocked`);
          assert.equal(fetchCalls, 0, `Expected fetch not to be called for ${testCase.label}`);
          assert.deepEqual(resolvedHosts, ['nominatim.internal.test']);
          const msg = (res.content[0] as { text: string }).text;
          assert.match(msg, testCase.expectedMsgPattern, `Unexpected error for ${testCase.label}: ${msg}`);
        } finally {
          await client.close();
        }
      }

      let allowedFetchCalls = 0;
      const allowedResolvedHosts: string[] = [];
      const allowedFetch = (async () => {
        allowedFetchCalls += 1;
        return new Response(
          JSON.stringify([
            {
              place_id: 1,
              osm_type: 'node',
              osm_id: 1001,
              lat: '-33.9258',
              lon: '18.4232',
              display_name: 'Cape Town City Hall, Cape Town, South Africa',
              category: 'amenity',
              type: 'townhall',
              importance: 0.75,
            },
          ]),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }
        );
      }) as typeof fetch;

      const allowedClient = await connectInMemory(verifiedActor, {
        fetch: allowedFetch,
        resolveHost: async (hostname) => {
          allowedResolvedHosts.push(hostname);
          return [{ address: '93.184.216.34', family: 4 }];
        },
      });
      try {
        const res = await allowedClient.callTool({
          name: 'osm_geocoder',
          arguments: { query: 'Cape Town City Hall' },
        });
        assert.equal(Boolean(res.isError), false, 'Expected public IP DNS response to be allowed');
        assert.equal(allowedFetchCalls, 1, 'Expected stub fetch to be called once for public IP');
        assert.deepEqual(allowedResolvedHosts, ['nominatim.internal.test']);
        const parsed = JSON.parse((res.content[0] as { text: string }).text);
        assert.equal(parsed.success, true);
        assert.equal(parsed.tool, 'osm_geocoder');
      } finally {
        await allowedClient.close();
      }
    } finally {
      if (prevNominatim === undefined) delete process.env.GEOCODER_NOMINATIM_BASE_URL;
      else process.env.GEOCODER_NOMINATIM_BASE_URL = prevNominatim;
      if (prevOpenCage === undefined) delete process.env.OPENCAGE_API_KEY;
      else process.env.OPENCAGE_API_KEY = prevOpenCage;
      if (prevProvider === undefined) delete process.env.GEOCODER_PROVIDER;
      else process.env.GEOCODER_PROVIDER = prevProvider;
    }
  });

  it('bin/capewise-mcp.ts keeps process.stdout strictly limited to JSON-RPC frames', async () => {
    const initPayload = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'stdout-guard', version: '1.0' },
      },
    });
    const { stdout } = await execFileAsync(
      'bash',
      ['-c', `printf '%s\\n' '${initPayload}' | timeout 8 npx tsx bin/capewise-mcp.ts`],
      { cwd: process.cwd() }
    );
    const lines = stdout
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    assert.ok(lines.length >= 1, 'Expected at least one JSON-RPC response frame on stdout');
    for (const line of lines) {
      const parsed = JSON.parse(line);
      assert.equal(parsed.jsonrpc, '2.0', 'Every stdout line must be a valid JSON-RPC 2.0 frame');
    }
  });
});
