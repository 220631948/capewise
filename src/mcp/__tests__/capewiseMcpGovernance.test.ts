/**
 * ============================================================
 * FILE: src/mcp/__tests__/capewiseMcpGovernance.test.ts
 * PURPOSE:
 *   Unit and integration tests for MCP governance across both tenant-bound
 *   HTTP sessions (Firestore-backed GovernanceAdapter) and unbound stdio
 *   sessions (local in-memory GovernanceAdapter fallback).
 *
 * RESPONSIBILITIES:
 *   - Verify tenant-bound MCP sessions deduct integer ZAR cents from the
 *     shared GovernanceAdapter and fail closed on cap reached or outage.
 *   - Verify unbound stdio sessions (actorContext = null) fall back to the
 *     local in-memory adapter and enforce spend limits without Firestore.
 *   - Verify active timeout aborts stalled MCP tools and skips durable billing.
 *   - Verify get_property_dossier enforces bounded maxFanOut and forwards
 *     signal + providerTimeoutMs to PropertySpatialContextService.
 *
 * ARCHITECTURE ROLE:
 *   CI-discoverable offline test suite for src/mcp/capewiseMcpServer.ts.
 *
 * KEY ELEMENTS:
 *   - InMemoryTransport MCP client/server harness
 *   - Tenant-bound Firestore-style adapter tests
 *   - Unbound stdio local adapter tests
 *   - Timeout and bounded dossier fan-out tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @modelcontextprotocol/sdk/client/index.js
 *   - @modelcontextprotocol/sdk/inMemory.js
 *   - ../capewiseMcpServer.ts
 *   - ../../agent-core/governor/governancePolicy.ts
 *   - ../../server/quota/tenantQuotaGuard.ts
 *
 * DATA FLOW:
 *   Input: MCP callTool requests over InMemoryTransport
 *   Output: Verified tool results, McpError quota/timeout rejections, and ledger usage
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for unified tenant quota and governance gateway.
 *
 * AI AGENT NOTES:
 *   - Runs fully offline via tsx --test.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  createCapewiseMcpServer,
  createGovernedCapewiseMcpServer,
  type CapewiseMcpServerOptions,
  type McpActorContext,
} from '../capewiseMcpServer.ts';
import {
  createLocalGovernanceAdapter,
  getMcpToolPolicy,
} from '../../agent-core/governor/governancePolicy.ts';
import { createFirestoreGovernanceAdapter } from '../../server/quota/tenantQuotaGuard.ts';
import type { AssembleDossierParams, PropertySpatialDossier } from '../../services/PropertySpatialContextService.ts';

function makeStubDossier(erfNumber: string): PropertySpatialDossier {
  return {
    propertyIdentity: {
      erfNumber,
      suburb: 'Cafda Village',
      address: '5 Retreat Road',
      coordinates: [18.472, -34.058],
      assembledAt: '2026-12-28T00:00:00.000Z',
    },
    statutoryPlanning: {
      zoningCode: 'SR1',
      zoningDescription: 'Single Residential 1',
      municipalValuationZar: 1450000,
      estimatedMonthlyRatesZar: 750,
      applicableRebateZar: 450000,
      statutoryRatesBand: 'FY2025',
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
  actor: McpActorContext | null,
  options: CapewiseMcpServerOptions,
  fn: (client: Client) => Promise<void>
) {
  const server =
    Object.keys(options).length > 0
      ? createGovernedCapewiseMcpServer(actor, options)
      : createCapewiseMcpServer(actor);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'gov-test-client', version: '1.0.0' }, { capabilities: {} });
  await client.connect(clientTransport);
  try {
    await fn(client);
  } finally {
    await client.close();
    await server.close();
  }
}

describe('Capewise MCP Server governance', () => {
  it('enforces shared tenant spend cap and bounded dossier fan-out for tenant-bound HTTP sessions', async () => {
    const capturedParams: AssembleDossierParams[] = [];
    const sharedGovernance = createLocalGovernanceAdapter({
      dailySpendLimitCent: 40, // enough for 1 dossier (35c), not 2 (70c)
      maxFanOut: 3,
    });

    const actor: McpActorContext = {
      userId: 'user-http-1',
      tenantId: 'tenant-http-1',
      role: 'standard_user',
      isSuperAdmin: false,
      sessionId: 'sess-1',
    };

    await withMcpClient(
      actor,
      {
        governance: sharedGovernance,
        maxDossierFanOut: 3,
        dossierService: {
          assemblePropertyDossier: async (params) => {
            capturedParams.push(params);
            return makeStubDossier(params.erfNumber);
          },
        },
      },
      async (client) => {
        // First dossier call succeeds (35c of 40c spent)
        const first = await client.callTool({
          name: 'get_property_dossier',
          arguments: { erfNumber: '1029', coordinates: [18.472, -34.058] },
        });
        assert.equal(Boolean(first.isError), false);
        assert.equal(capturedParams.length, 1);
        assert.equal(capturedParams[0].maxFanOut, 3);
        assert.ok(capturedParams[0].signal instanceof AbortSignal);
        assert.ok((capturedParams[0].providerTimeoutMs ?? 0) > 0);
        assert.equal(await sharedGovernance.getRemainingBudgetCent!('tenant-http-1'), 5);

        // Second dossier call exceeds 40c cap -> rejected before assemblePropertyDossier runs
        const second = await client.callTool({
          name: 'get_property_dossier',
          arguments: { erfNumber: '1029', coordinates: [18.472, -34.058] },
        });
        assert.equal(second.isError, true);
        const errText = (second.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
        assert.match(errText, /TenantQuotaExceeded/i);
        assert.equal(capturedParams.length, 1, 'dossier service must not be invoked when quota is exceeded');
      }
    );
  });

  it('fails closed when Firestore quota store is unavailable for tenant-bound sessions', async () => {
    const unavailableAdapter = createFirestoreGovernanceAdapter({
      getDb: () => null,
      increment: (n) => ({ __inc: n }),
    });

    const actor: McpActorContext = {
      userId: 'user-http-2',
      tenantId: 'tenant-outage',
      role: 'standard_user',
      isSuperAdmin: false,
      sessionId: 'sess-2',
    };

    await withMcpClient(actor, { governance: unavailableAdapter }, async (client) => {
      const res = await client.callTool({
        name: 'calculate_municipal_rates',
        arguments: { marketValueZar: 1450000, zoningCode: 'SR1' },
      });
      assert.equal(res.isError, true);
      const errText = (res.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
      assert.match(errText, /TenantQuotaUnavailable/i);
    });
  });

  it('falls back to local in-memory governance for unbound stdio sessions and enforces timeouts without billing failed calls', async () => {
    let dossierAborted = false;
    const localGovernance = createLocalGovernanceAdapter({
      dailySpendLimitCent: getMcpToolPolicy('get_property_dossier').costEstimateCent,
    });

    await withMcpClient(
      null, // unbound stdio session
      {
        governance: localGovernance,
        timeoutOverrides: { get_property_dossier: 35 },
        dossierService: {
          assemblePropertyDossier: async (params) => {
            return new Promise<PropertySpatialDossier>((_resolve, reject) => {
              params.signal?.addEventListener('abort', () => {
                dossierAborted = true;
                const err = new Error('Aborted');
                err.name = 'AbortError';
                reject(err);
              });
            });
          },
        },
      },
      async (client) => {
        const timedOut = await client.callTool({
          name: 'get_property_dossier',
          arguments: { erfNumber: '1029', coordinates: [18.472, -34.058] },
        });
        assert.equal(timedOut.isError, true);
        const errText = (timedOut.content as Array<{ type: string; text: string }>)[0]?.text ?? '';
        assert.match(errText, /timed out/i);
        assert.equal(dossierAborted, true, 'stalled dossier must receive abort signal on timeout');
        assert.equal(
          await localGovernance.getRemainingBudgetCent!('local-stdio'),
          getMcpToolPolicy('get_property_dossier').costEstimateCent,
          'timed-out tool must not deduct durable cents'
        );
      }
    );

    // Default unbound stdio (no governance passed) works offline with local adapter
    await withMcpClient(null, {}, async (client) => {
      const res = await client.callTool({
        name: 'compute_zoning_envelope',
        arguments: { zoningCode: 'SR1', parcelAreaM2: 540 },
      });
      assert.equal(Boolean(res.isError), false);
    });
  });
});
