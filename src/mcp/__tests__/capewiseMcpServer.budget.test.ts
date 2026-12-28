/**
 * ============================================================
 * FILE: src/mcp/__tests__/capewiseMcpServer.budget.test.ts
 * PURPOSE:
 *   Unit tests verifying that createCapewiseMcpServer /
 *   createCapewiseMcpServerWithOptions enforces per-session BudgetGovernor
 *   limits, concurrent fan-out caps, and per-call timeouts with structured
 *   McpError responses across get_property_dossier, query_overpass_transit,
 *   and get_satellite_ndvi.
 *
 * RESPONSIBILITIES:
 *   - Verify get_property_dossier exhausts session budget and returns McpError.
 *   - Verify query_overpass_transit and get_satellite_ndvi share session budget.
 *   - Verify concurrent fan-out cap rejects excess parallel calls with McpError.
 *   - Verify per-call timeout rejects stalled calls with McpError and rolls back
 *     reserved cents so subsequent calls succeed.
 *
 * ARCHITECTURE ROLE:
 *   Offline MCP server safety test suite run via node:test + tsx.
 *
 * KEY ELEMENTS:
 *   - createCapewiseMcpServerWithOptions, InMemoryTransport, Client
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @modelcontextprotocol/sdk (Client, InMemoryTransport)
 *   - ../capewiseMcpServer.ts
 *
 * DATA FLOW:
 *   Input: JSON-RPC tool calls over InMemoryTransport with stubbed providers.
 *   Output: Assertions on structured MCP errors, budget rollback, and fan-out caps.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to verify MCP session budget, timeout, and fan-out guards.
 *
 * AI AGENT NOTES:
 *   - Runs 100% offline with injected provider stubs.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  createCapewiseMcpServerWithOptions,
  type CapewiseMcpServerOptions,
} from '../capewiseMcpServer.ts';
import type { PropertySpatialDossier } from '../../services/PropertySpatialContextService.ts';

function makeStubDossier(erfNumber: string): PropertySpatialDossier {
  return {
    propertyIdentity: {
      erfNumber,
      suburb: 'Cafda Village',
      address: `Erf ${erfNumber}, Cape Town`,
      coordinates: [18.472, -34.058],
      assembledAt: '2026-12-28T09:00:00Z',
    },
    statutoryPlanning: {
      zoningCode: 'SR1',
      zoningDescription: 'Single Residential 1',
      municipalValuationZar: 1450000,
      estimatedMonthlyRatesZar: 850,
      applicableRebateZar: 0,
      statutoryRatesBand: 'Standard',
    },
    environmentalContext: {
      weather: null,
      fireRisk: null,
      seismicRisk: null,
      earthObservation: null,
      floodVulnerabilityIndex: 'LOW',
    },
    transportAccessibility: null,
    compositeIntelligence: {
      compositeScore: 72,
      primaryOpportunities: [],
      primaryRiskFlags: [],
    },
    provenanceTrail: [],
  };
}

async function withMcpClient(
  options: CapewiseMcpServerOptions,
  fn: (client: Client) => Promise<void>
) {
  const server = createCapewiseMcpServerWithOptions(
    {
      userId: 'mcp-user-1',
      tenantId: 'tenant-1',
      role: 'standard_user',
      isSuperAdmin: false,
      sessionId: 'mcp-sess-1',
    },
    options
  );
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'mcp-budget-test', version: '1.0.0' }, { capabilities: {} });
  await client.connect(clientTransport);
  try {
    await fn(client);
  } finally {
    await client.close();
    await server.close();
  }
}

describe('capewiseMcpServer budget, fan-out, and timeout enforcement', () => {
  const getErrorText = (res: Awaited<ReturnType<Client['callTool']>>): string => {
    const content = res.content as Array<{ type: string; text?: string }>;
    return content?.[0]?.text ?? '';
  };

  it('enforces per-session budget limits on repeated get_property_dossier calls', async () => {
    let calls = 0;
    await withMcpClient(
      {
        sessionBudgetCents: 100, // Allows exactly two 50-cent dossiers
        assembleDossier: async (params) => {
          calls += 1;
          return makeStubDossier(params.erfNumber);
        },
      },
      async (client) => {
        const first = await client.callTool({
          name: 'get_property_dossier',
          arguments: { erfNumber: '1029', coordinates: [18.472, -34.058] },
        });
        assert.ok(!first.isError);

        const second = await client.callTool({
          name: 'get_property_dossier',
          arguments: { erfNumber: '1029', coordinates: [18.472, -34.058] },
        });
        assert.ok(!second.isError);
        assert.equal(calls, 2);

        const third = await client.callTool({
          name: 'get_property_dossier',
          arguments: { erfNumber: '1029', coordinates: [18.472, -34.058] },
        });
        assert.equal(third.isError, true, 'Exhausted budget must return structured MCP error');
        assert.match(getErrorText(third), /budget exhausted/i);
        assert.equal(calls, 2, 'Exhausted budget must block third dossier call');
      }
    );
  });

  it('shares session budget across query_overpass_transit and get_satellite_ndvi', async () => {
    await withMcpClient(
      {
        sessionBudgetCents: 35, // 15c transit + 25c NDVI = 40c > 35c
        queryTransit: async () => ({
          data: {
            transitScore: 70,
            nearestTransitStop: null,
            stopsWithinRadius: 3,
            radiusMeters: 800,
            attribution: 'OSM',
          } as any,
          state: 'LIVE' as any,
          sourceAttribution: 'OSM',
          retrievedAt: Date.now(),
          expiresAt: Date.now() + 60_000,
          latencyMs: 5,
          fromCache: false,
        }),
        getSatelliteNdvi: async () => ({
          data: { attribution: 'Copernicus' } as any,
          state: 'LIVE' as any,
          retrievedAt: Date.now(),
          expiresAt: Date.now() + 60_000,
          latencyMs: 5,
          fromCache: false,
        }),
      },
      async (client) => {
        const transit = await client.callTool({
          name: 'query_overpass_transit',
          arguments: { longitude: 18.472, latitude: -34.058 },
        });
        assert.ok(!transit.isError);

        const ndvi = await client.callTool({
          name: 'get_satellite_ndvi',
          arguments: { longitude: 18.472, latitude: -34.058 },
        });
        assert.equal(ndvi.isError, true);
        assert.match(getErrorText(ndvi), /budget exhausted/i);
      }
    );
  });

  it('enforces concurrent fan-out cap with structured McpError', async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let started = 0;

    await withMcpClient(
      {
        sessionBudgetCents: 500,
        maxConcurrentFanout: 1,
        assembleDossier: async (params) => {
          started += 1;
          await firstGate;
          return makeStubDossier(params.erfNumber);
        },
      },
      async (client) => {
        const inFlight = client.callTool({
          name: 'get_property_dossier',
          arguments: { erfNumber: '1029', coordinates: [18.472, -34.058] },
        });

        // Wait a tick for the first call to enter assembleDossier
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(started, 1);

        const rejected = await client.callTool({
          name: 'get_property_dossier',
          arguments: { erfNumber: '1029', coordinates: [18.472, -34.058] },
        });
        assert.equal(rejected.isError, true);
        assert.match(getErrorText(rejected), /fan-out limit exceeded/i);

        releaseFirst();
        const firstRes = await inFlight;
        assert.ok(!firstRes.isError);
      }
    );
  });

  it('enforces per-call timeout and rolls back reserved budget on timeout', async () => {
    let attempt = 0;
    await withMcpClient(
      {
        sessionBudgetCents: 50, // Exactly one dossier worth of budget
        callTimeoutMs: 40,
        assembleDossier: async (params, signal) => {
          attempt += 1;
          if (attempt === 1) {
            return new Promise((_resolve, reject) => {
              signal?.addEventListener('abort', () => {
                const err = new Error('Stalled dossier');
                err.name = 'TimeoutError';
                reject(err);
              });
            });
          }
          return makeStubDossier(params.erfNumber);
        },
      },
      async (client) => {
        const timedOutRes = await client.callTool({
          name: 'get_property_dossier',
          arguments: { erfNumber: '1029', coordinates: [18.472, -34.058] },
        });
        assert.equal(timedOutRes.isError, true);
        assert.match(getErrorText(timedOutRes), /timeout|timed out/i);

        // Because the timed-out call rolled back its 50-cent reservation,
        // the second call must still fit within the 50-cent session budget.
        const second = await client.callTool({
          name: 'get_property_dossier',
          arguments: { erfNumber: '1029', coordinates: [18.472, -34.058] },
        });
        assert.ok(!second.isError);
      }
    );
  });
});
