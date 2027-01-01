/**
 * ============================================================
 * FILE: src/mcp/__tests__/mcpAgentAuthAndSummary.unit.test.ts
 * PURPOSE:
 *   InMemoryTransport MCP integration tests verifying:
 *   - Public unbound run_spatial_agent convergence (evidence_compile public)
 *   - Unauthorized run_spatial_agent rejection with ErrorCode.InvalidRequest
 *   - Zero-invention null statutory fields for unlisted gemini_area_summary
 *   - Fail-closed assemblePropertyDossier error propagation & budget preservation
 *
 * RESPONSIBILITIES:
 *   - Verify unbound run_spatial_agent on public Tier-0 municipal rates query
 *     returns success: true, converged: true, and no 'partial' badge
 *   - Verify unbound run_spatial_agent on auth-gated zoning query rejects with
 *     McpError(ErrorCode.InvalidRequest) (-32600)
 *   - Verify authenticated gemini_area_summary on unlisted [18.65, -33.85]
 *     returns null erfNumber, suburb, address, zoningCode, municipalValuationZar,
 *     and estimatedMonthlyRatesZar with UNVERIFIED cadastre provenance
 *   - Verify gemini_area_summary fails closed with McpError when
 *     assemblePropertyDossier throws and preserves sessionBudgetRemainingCent
 *
 * ARCHITECTURE ROLE:
 *   Automated InMemoryTransport MCP integration test suite discovered by
 *   `npm run test:all` (`test:discover`).
 *
 * KEY ELEMENTS:
 *   - InMemoryTransport MCP Client <-> Server harness
 *   - Mocked external geospatial provider fetch responses
 *   - PropertySpatialContextService.assemblePropertyDossier failure stubbing
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @modelcontextprotocol/sdk/client/index.js
 *   - @modelcontextprotocol/sdk/inMemory.js
 *   - @modelcontextprotocol/sdk/types.js
 *   - @/mcp/capewiseMcpServer
 *   - @/services/PropertySpatialContextService
 *   - @/services/DataGovernor
 *
 * DATA FLOW:
 *   Input: MCP tool calls over InMemoryTransport + mocked fetch/service stubs
 *   Output: Strict assertions on convergence, McpError codes, null statutory fields
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to lock public agent convergence, fail-closed agent
 *     auth errors, and zero-invention gemini_area_summary invariants.
 *
 * AI AGENT NOTES:
 *   - Always restore globalThis.fetch, assemblePropertyDossier, and clear
 *     dataGovernor cache after each test.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ErrorCode } from '@modelcontextprotocol/sdk/types.js';
import {
  createCapewiseMcpServer,
  type McpActorContext,
} from '@/mcp/capewiseMcpServer';
import { PropertySpatialContextService } from '@/services/PropertySpatialContextService';
import { dataGovernor } from '@/services/DataGovernor';

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_ASSEMBLE = PropertySpatialContextService.prototype.assemblePropertyDossier;

const VERIFIED_ACTOR: McpActorContext = {
  userId: 'mcp-verified-user',
  tenantId: 'mcp-verified-tenant',
  role: 'analyst',
  isSuperAdmin: false,
  sessionId: 'mcp-verified-session',
};

async function connectMcpClient(actorContext?: McpActorContext | null) {
  const server = createCapewiseMcpServer(actorContext);
  const client = new Client({ name: 'test-mcp-agent-auth-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);
  return {
    client,
    close: async () => {
      await Promise.all([client.close(), server.close()]);
    },
  };
}

function createOfflineProviderMockFetch(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    let hostname = '';
    try {
      hostname = new URL(rawUrl).hostname.toLowerCase();
    } catch {
      hostname = '';
    }

    if (hostname === 'api.open-meteo.com' || hostname === 'open-meteo.com') {
      return new Response(
        JSON.stringify({
          current: {
            temperature_2m: 20.5,
            relative_humidity_2m: 55,
            precipitation: 0,
            wind_speed_10m: 12,
            wind_direction_10m: 180,
            weather_code: 0,
            is_day: 1,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (hostname === 'overpass-api.de' || hostname === 'overpass.kumi.systems') {
      return new Response(JSON.stringify({ elements: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

beforeEach(() => {
  dataGovernor.clear();
});

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  PropertySpatialContextService.prototype.assemblePropertyDossier = ORIGINAL_ASSEMBLE;
  dataGovernor.clear();
});

describe('MCP run_spatial_agent auth & convergence', () => {
  it('converges cleanly with no partial badge on an unbound public municipal rates query', async () => {
    globalThis.fetch = createOfflineProviderMockFetch();
    const { client, close } = await connectMcpClient(null);

    try {
      const res = await client.callTool({
        name: 'run_spatial_agent',
        arguments: {
          query: 'Estimate monthly municipal rates for a R2500000 residential property in Cape Town',
        },
      });

      assert.strictEqual(res.isError, undefined);
      const text = (res.content as Array<{ type: string; text: string }>)[0].text;
      const payload = JSON.parse(text) as {
        success: boolean;
        converged: boolean;
        badges: string[];
        plan: { steps: Array<{ toolName: string }> };
      };

      assert.strictEqual(payload.success, true);
      assert.strictEqual(payload.converged, true);
      assert.ok(
        !payload.badges.includes('partial'),
        `Expected no 'partial' badge, got: ${JSON.stringify(payload.badges)}`
      );
      assert.ok(
        payload.plan.steps.some((s) => s.toolName === 'coct_municipal_rates'),
        'Plan should invoke coct_municipal_rates'
      );
      assert.ok(
        payload.plan.steps.some((s) => s.toolName === 'evidence_compile'),
        'Plan should invoke terminal evidence_compile'
      );
    } finally {
      await close();
    }
  });

  it('rejects unbound run_spatial_agent calls hitting auth-gated zoning tools with McpError(InvalidRequest)', async () => {
    globalThis.fetch = createOfflineProviderMockFetch();
    const { client, close } = await connectMcpClient(null);

    try {
      const res = await client.callTool({
        name: 'run_spatial_agent',
        arguments: {
          query: 'What is the zoning at this parcel?',
          center: [18.4241, -33.9249],
        },
      });

      assert.strictEqual(res.isError, true);
      const errText = (res.content as Array<{ type: string; text: string }>)[0].text;
      assert.ok(
        errText.includes(String(ErrorCode.InvalidRequest)),
        `Expected ErrorCode.InvalidRequest (${ErrorCode.InvalidRequest}), got: ${errText}`
      );
      assert.match(errText, /Unauthorized/i);
      assert.ok(
        !errText.includes('"success": true'),
        'Unauthorized agent run must never serialize success: true'
      );
    } finally {
      await close();
    }
  });
});

describe('MCP gemini_area_summary zero-invention & fail-closed assembly', () => {
  it('returns null statutory fields and UNVERIFIED cadastre provenance for unlisted coordinates [18.65, -33.85]', async () => {
    globalThis.fetch = createOfflineProviderMockFetch();
    const { client, close } = await connectMcpClient(VERIFIED_ACTOR);

    try {
      const res = await client.callTool({
        name: 'gemini_area_summary',
        arguments: {
          center: [18.65, -33.85],
        },
      });

      assert.strictEqual(res.isError, undefined);
      const text = (res.content as Array<{ type: string; text: string }>)[0].text;
      const payload = JSON.parse(text) as {
        success: boolean;
        erfNumber: string | null;
        dossier: {
          propertyIdentity: {
            erfNumber: string | null;
            suburb: string | null;
            address: string | null;
            coordinates: [number, number];
          };
          statutoryPlanning: {
            zoningCode: string | null;
            municipalValuationZar: number | null;
            estimatedMonthlyRatesZar: number | null;
          };
          provenanceTrail: Array<{
            layer: string;
            confidence: string;
            lifecycleState: string;
          }>;
        };
      };

      assert.strictEqual(payload.success, true);
      assert.strictEqual(payload.erfNumber, null);
      assert.strictEqual(payload.dossier.propertyIdentity.erfNumber, null);
      assert.strictEqual(payload.dossier.propertyIdentity.suburb, null);
      assert.strictEqual(payload.dossier.propertyIdentity.address, null);
      assert.deepStrictEqual(payload.dossier.propertyIdentity.coordinates, [18.65, -33.85]);

      assert.strictEqual(payload.dossier.statutoryPlanning.zoningCode, null);
      assert.strictEqual(payload.dossier.statutoryPlanning.municipalValuationZar, null);
      assert.strictEqual(payload.dossier.statutoryPlanning.estimatedMonthlyRatesZar, null);

      const cadastreProv = payload.dossier.provenanceTrail.find(
        (p) => p.layer === 'Statutory Municipal Cadastre & Valuation'
      );
      assert.ok(cadastreProv, 'Cadastre provenance item must be present');
      assert.strictEqual(cadastreProv.confidence, 'UNVERIFIED');
      assert.strictEqual(cadastreProv.lifecycleState, 'UNAVAILABLE');

      const serializedDossier = JSON.stringify(payload.dossier);
      assert.ok(!serializedDossier.includes('"SR1"'), 'Must not fabricate SR1 zoning');
      assert.ok(!serializedDossier.includes('1450000'), 'Must not fabricate R1,450,000 valuation');
      assert.ok(!serializedDossier.includes('unregistered'), 'Must not fabricate unregistered erfNumber');
      assert.ok(!serializedDossier.includes('"Cape Town"'), 'Must not fabricate Cape Town suburb');
    } finally {
      await close();
    }
  });

  it('fails closed with McpError when assemblePropertyDossier throws and preserves session budget', async () => {
    globalThis.fetch = createOfflineProviderMockFetch();
    const { client, close } = await connectMcpClient(VERIFIED_ACTOR);

    try {
      // Capture initial remaining session budget via a zero-cost bridged tool
      const beforeRes = await client.callTool({
        name: 'flood_risk',
        arguments: { center: [18.65, -33.85] },
      });
      assert.strictEqual(beforeRes.isError, undefined);
      const beforeBudget = (
        JSON.parse((beforeRes.content as Array<{ type: string; text: string }>)[0].text) as {
          budgetRemainingCent: number;
        }
      ).budgetRemainingCent;

      // 1. Generic assembly failure -> ErrorCode.InternalError
      PropertySpatialContextService.prototype.assemblePropertyDossier = async () => {
        throw new Error('Synthetic dossier store failure');
      };

      const failRes = await client.callTool({
        name: 'gemini_area_summary',
        arguments: { center: [18.65, -33.85] },
      });

      assert.strictEqual(failRes.isError, true);
      const failText = (failRes.content as Array<{ type: string; text: string }>)[0].text;
      assert.ok(
        failText.includes(String(ErrorCode.InternalError)),
        `Expected ErrorCode.InternalError (${ErrorCode.InternalError}), got: ${failText}`
      );
      assert.match(failText, /Synthetic dossier store failure/);
      assert.ok(!failText.includes('"success": true'), 'Must not return success: true on assembly error');
      assert.ok(
        !failText.includes('grounded in assembled parcel dossier'),
        'Must not emit grounded-dossier evidence claim on assembly failure'
      );

      // 2. Spatial boundary failure -> ErrorCode.InvalidParams
      PropertySpatialContextService.prototype.assemblePropertyDossier = async () => {
        throw new Error('SpatialBoundaryFailure: Coordinates out of bounds');
      };

      const spatialFailRes = await client.callTool({
        name: 'gemini_area_summary',
        arguments: { center: [18.65, -33.85] },
      });

      assert.strictEqual(spatialFailRes.isError, true);
      const spatialFailText = (spatialFailRes.content as Array<{ type: string; text: string }>)[0].text;
      assert.ok(
        spatialFailText.includes(String(ErrorCode.InvalidParams)),
        `Expected ErrorCode.InvalidParams (${ErrorCode.InvalidParams}), got: ${spatialFailText}`
      );

      // Verify session budget was preserved across failed calls
      const afterRes = await client.callTool({
        name: 'flood_risk',
        arguments: { center: [18.65, -33.85] },
      });
      assert.strictEqual(afterRes.isError, undefined);
      const afterBudget = (
        JSON.parse((afterRes.content as Array<{ type: string; text: string }>)[0].text) as {
          budgetRemainingCent: number;
        }
      ).budgetRemainingCent;

      assert.strictEqual(afterBudget, beforeBudget, 'Session budget must not be deducted on dossier assembly failure');
    } finally {
      await close();
    }
  });
});
