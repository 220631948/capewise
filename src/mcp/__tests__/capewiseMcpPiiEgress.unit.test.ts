/**
 * ============================================================
 * FILE: src/mcp/__tests__/capewiseMcpPiiEgress.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying POPIA PII scrubbing and actor identity isolation
 *   across all 6 tools of src/mcp/capewiseMcpServer.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify none of the 6 MCP tools echo actor, userId, tenantId, role,
 *     or sessionId when createCapewiseMcpServer is given a populated McpActorContext
 *   - Verify formatMcpToolResponse, get_property_dossier, and search_parcels
 *     strip all denylisted PII keys before JSON serialization
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial MCP PII scrubbing and identity isolation unit test suite.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  createCapewiseMcpServer,
  formatMcpToolResponse,
  type McpActorContext,
} from '../capewiseMcpServer.ts';
import { PropertySpatialContextService } from '../../services/PropertySpatialContextService.ts';
import { SCRUB_KEYS } from '../../utils/piiScrubber.ts';

const TEST_ACTOR: McpActorContext = {
  userId: 'internal-uid-secret-99',
  tenantId: 'internal-tenant-secret-42',
  role: 'tenant_admin',
  isSuperAdmin: false,
  sessionId: 'internal-session-secret-77',
};

function assertNoActorLeak(rawText: string, parsed: Record<string, unknown>, toolName: string): void {
  assert.equal('actor' in parsed, false, `${toolName} response must not include top-level 'actor'`);
  assert.equal('userId' in parsed, false, `${toolName} response must not include 'userId'`);
  assert.equal('tenantId' in parsed, false, `${toolName} response must not include 'tenantId'`);
  assert.equal('role' in parsed, false, `${toolName} response must not include 'role'`);
  assert.equal('sessionId' in parsed, false, `${toolName} response must not include 'sessionId'`);

  assert.equal(rawText.includes(TEST_ACTOR.userId), false, `${toolName} leaked userId`);
  assert.equal(rawText.includes(TEST_ACTOR.tenantId!), false, `${toolName} leaked tenantId`);
  assert.equal(rawText.includes(TEST_ACTOR.role!), false, `${toolName} leaked role`);
  assert.equal(rawText.includes(TEST_ACTOR.sessionId!), false, `${toolName} leaked sessionId`);
}

describe('capewiseMcpServer — identity isolation & POPIA PII scrubbing', () => {
  it('formatMcpToolResponse strips all SCRUB_KEYS recursively without mutating input', () => {
    const rawPayload = {
      success: true,
      dossier: {
        erfNumber: '1029',
        owner: 'Jan van der Merwe',
        ownerName: 'Jan van der Merwe',
        ownerType: 'Private',
        ownershipCategory: 'Freehold',
        idNumber: '8001015009087',
        owner_id: 'uid-1',
        owner_email: 'owner@example.test',
        titleDeedNumber: 'T12345/2018',
        bondAmount: 900000,
        marketValue: 1450000,
        purchasePrice: 1200000,
        nested: {
          owner: 'Hidden Nested',
          zoningCode: 'SR1',
        },
      },
    };

    const before = JSON.stringify(rawPayload);
    const formatted = formatMcpToolResponse(rawPayload);
    assert.equal(JSON.stringify(rawPayload), before, 'input payload must not be mutated');

    const parsed = JSON.parse(formatted.content[0].text) as {
      success: boolean;
      dossier: Record<string, unknown>;
    };
    for (const key of SCRUB_KEYS) {
      assert.equal(key in parsed.dossier, false, `expected ${key} stripped by formatMcpToolResponse`);
    }
    assert.equal('owner' in (parsed.dossier.nested as Record<string, unknown>), false);
    assert.equal((parsed.dossier.nested as Record<string, unknown>).zoningCode, 'SR1');
    assert.equal(parsed.dossier.erfNumber, '1029');
  });

  it('none of the 6 MCP tools echo actor, userId, tenantId, role, or sessionId and get_property_dossier strips PII keys', async () => {
    const server = createCapewiseMcpServer(TEST_ACTOR);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);

    const client = new Client({ name: 'pii-egress-test', version: '1.0.0' }, { capabilities: {} });
    await client.connect(clientTransport);

    // Inject a dossier response containing every denylisted PII key to prove get_property_dossier scrubs it
    const service = PropertySpatialContextService.getInstance();
    const originalAssemble = service.assemblePropertyDossier.bind(service);
    service.assemblePropertyDossier = (async () => ({
      propertyIdentity: {
        erfNumber: '1029',
        address: '5 Retreat Road, Cafda Village',
        suburb: 'Cafda Village, Retreat',
        owner: 'Jan van der Merwe',
        ownerName: 'Jan van der Merwe',
        ownerType: 'Private',
        ownershipCategory: 'Freehold',
        idNumber: '8001015009087',
        owner_id: 'uid-owner',
        owner_email: 'owner@example.test',
        titleDeedNumber: 'T12345/2020',
        bondAmount: 750000,
        marketValue: 1450000,
        purchasePrice: 1200000,
      },
      statutoryPlanning: {
        zoningCode: 'SR1',
        municipalValuationZar: 1450000,
      },
    })) as unknown as typeof service.assemblePropertyDossier;

    try {
      const toolCalls: Array<{ name: string; arguments: Record<string, unknown> }> = [
        { name: 'search_parcels', arguments: { query: '1029' } },
        {
          name: 'get_property_dossier',
          arguments: { erfNumber: '1029', coordinates: [18.472, -34.058] },
        },
        {
          name: 'compute_zoning_envelope',
          arguments: { zoningCode: 'SR1', parcelAreaM2: 540, coordinates: [18.472, -34.058] },
        },
        {
          name: 'calculate_municipal_rates',
          arguments: { marketValueZar: 1450000, zoningCode: 'SR1' },
        },
        {
          name: 'query_overpass_transit',
          arguments: { longitude: 18.472, latitude: -34.058, radiusMeters: 800 },
        },
        {
          name: 'get_satellite_ndvi',
          arguments: { longitude: 18.472, latitude: -34.058 },
        },
      ];

      for (const call of toolCalls) {
        const res = await client.callTool(call);
        assert.equal(Boolean(res.isError), false, `${call.name} should not error`);
        const text = (res.content as Array<{ type: string; text: string }>)[0].text;
        const parsed = JSON.parse(text) as Record<string, unknown>;
        assertNoActorLeak(text, parsed, call.name);

        if (call.name === 'get_property_dossier') {
          const identity = (parsed.dossier as Record<string, unknown>)
            .propertyIdentity as Record<string, unknown>;
          for (const key of SCRUB_KEYS) {
            assert.equal(key in identity, false, `get_property_dossier leaked ${key}`);
          }
          assert.equal(identity.erfNumber, '1029');
        }

        if (call.name === 'search_parcels') {
          const parcels = parsed.parcels as Array<Record<string, unknown>>;
          assert.ok(parcels.length >= 1);
          for (const parcel of parcels) {
            for (const key of SCRUB_KEYS) {
              assert.equal(key in parcel, false, `search_parcels leaked ${key}`);
            }
          }
        }
      }
    } finally {
      service.assemblePropertyDossier = originalAssemble;
      await client.close();
    }
  });
});
