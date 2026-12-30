/**
 * ============================================================
 * FILE: src/mcp/__tests__/getPropertyDossierModes.test.ts
 * PURPOSE:
 *   Unit and regression tests for get_property_dossier coordinate-only vs
 *   parcel-backed input modes in src/mcp/capewiseMcpServer.ts and
 *   PropertySpatialContextService.assemblePropertyDossier.
 *
 * RESPONSIBILITIES:
 *   - Verify coordinate-only calls never inject demo Cafda Village / Retreat,
 *     Erf 1029, SR1, or R1,450,000 defaults
 *   - Verify coordinate-only calls set propertyIdentity municipal fields and
 *     statutoryPlanning to null, bypass isKnownLowLyingCatchment, and stamp
 *     cadastre provenance as UNAVAILABLE / UNVERIFIED
 *   - Verify parcel-mode calls reject unresolvable erfNumber / address with
 *     McpError(ErrorCode.InvalidParams)
 *   - Verify resolvable parcel calls (Erf 1029) and explicit parcel metadata
 *     calls preserve backward compatibility
 *   - Verify PropertySpatialContextService never falls back to SR1 or 2500000
 *     or low-lying catchment escalation when suburb/zoning/valuation are omitted
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by `npm run test:all` (`test:discover`).
 *
 * KEY ELEMENTS:
 *   - InMemoryTransport + MCP Client harness for get_property_dossier
 *   - Mocked globalThis.fetch preventing live upstream network calls
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @modelcontextprotocol/sdk/client/index.js
 *   - @modelcontextprotocol/sdk/inMemory.js
 *   - @/mcp/capewiseMcpServer
 *   - @/services/PropertySpatialContextService
 *   - @/services/DataGovernor
 *
 * DATA FLOW:
 *   Input: MCP tool calls with coordinate-only, parcel, and invalid arguments
 *   Output: Strict assertions on dossier payload, provenance, and MCP error codes
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to lock coordinate-only vs parcel-mode separation.
 *
 * AI AGENT NOTES:
 *   - Always restore globalThis.fetch and clear dataGovernor cache after each test.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createCapewiseMcpServer } from '@/mcp/capewiseMcpServer';
import { PropertySpatialContextService } from '@/services/PropertySpatialContextService';
import { dataGovernor } from '@/services/DataGovernor';

const ORIGINAL_FETCH = globalThis.fetch;

function installDryEnvironmentalMocks(seenUrls: string[]): void {
  const overpassHosts = new Set(['overpass-api.de', 'overpass.kumi.systems']);
  const stacHosts = new Set(['earth-search.aws.element84.com', 'planetarycomputer.microsoft.com']);

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    seenUrls.push(url);
    const hostname = new URL(url).hostname.toLowerCase();

    if (hostname === 'api.open-meteo.com') {
      return new Response(
        JSON.stringify({
          current: {
            temperature_2m: 22.5,
            relative_humidity_2m: 55,
            apparent_temperature: 22.0,
            precipitation: 0,
            rain: 0,
            weather_code: 0,
            wind_speed_10m: 12,
            wind_direction_10m: 180,
          },
          daily: {
            temperature_2m_max: [25],
            temperature_2m_min: [15],
            precipitation_sum: [0],
            uv_index_max: [7],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (hostname === 'earthquake.usgs.gov') {
      return new Response(
        JSON.stringify({ type: 'FeatureCollection', features: [] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (overpassHosts.has(hostname)) {
      return new Response(
        JSON.stringify({ elements: [] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (stacHosts.has(hostname)) {
      return new Response(
        JSON.stringify({ type: 'FeatureCollection', features: [] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ features: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

async function createConnectedMcpClient(): Promise<{ client: Client; close: () => Promise<void> }> {
  const server = createCapewiseMcpServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'dossier-mode-test', version: '1.0.0' }, { capabilities: {} });
  await client.connect(clientTransport);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

beforeEach(() => {
  dataGovernor.clear();
});

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  dataGovernor.clear();
});

describe('MCP get_property_dossier — coordinate-only vs parcel-backed modes', () => {
  it('coordinate-only call emits zero fabricated parcel defaults, skips catchment flood escalation, and marks cadastre UNVERIFIED', async () => {
    const seenUrls: string[] = [];
    installDryEnvironmentalMocks(seenUrls);

    const { client, close } = await createConnectedMcpClient();
    try {
      const res = await client.callTool({
        name: 'get_property_dossier',
        arguments: { coordinates: [18.4241, -33.9249] },
      });

      assert.strictEqual(Boolean(res.isError), false, 'Coordinate-only dossier call must succeed');
      const rawText = (res.content as Array<{ type: string; text: string }>)[0].text;
      const payload = JSON.parse(rawText);
      const dossier = payload.dossier;

      assert.strictEqual(dossier.propertyIdentity.erfNumber, null);
      assert.strictEqual(dossier.propertyIdentity.suburb, null);
      assert.strictEqual(dossier.propertyIdentity.address, null);
      assert.deepStrictEqual(dossier.propertyIdentity.coordinates, [18.4241, -33.9249]);
      assert.strictEqual(dossier.statutoryPlanning.zoningCode, null);
      assert.strictEqual(dossier.statutoryPlanning.zoningDescription, null);
      assert.strictEqual(dossier.statutoryPlanning.municipalValuationZar, null);
      assert.strictEqual(dossier.statutoryPlanning.estimatedMonthlyRatesZar, null);
      assert.strictEqual(dossier.statutoryPlanning.applicableRebateZar, null);
      assert.strictEqual(dossier.statutoryPlanning.statutoryRatesBand, null);
      assert.strictEqual(dossier.environmentalContext.floodVulnerabilityIndex, 'LOW');

      assert.ok(!rawText.includes('1029'), 'Must not emit demo erf 1029');
      assert.ok(!rawText.includes('Cafda Village'), 'Must not emit demo suburb Cafda Village');
      assert.ok(!rawText.includes('1450000'), 'Must not emit demo valuation 1450000');
      assert.ok(!rawText.includes('"SR1"'), 'Must not emit demo zoning SR1');

      const cadastreProvenance = dossier.provenanceTrail.find(
        (item: { layer: string }) => item.layer === 'Statutory Municipal Cadastre & Valuation'
      );
      assert.ok(cadastreProvenance, 'Cadastre provenance item should be present');
      assert.strictEqual(cadastreProvenance.lifecycleState, 'UNAVAILABLE');
      assert.strictEqual(cadastreProvenance.confidence, 'UNVERIFIED');
    } finally {
      await close();
    }
  });

  it('parcel-mode call with unresolvable erfNumber throws InvalidParams instead of substituting demo data', async () => {
    const seenUrls: string[] = [];
    installDryEnvironmentalMocks(seenUrls);

    const { client, close } = await createConnectedMcpClient();
    try {
      let caughtError: unknown = null;
      try {
        const res = await client.callTool({
          name: 'get_property_dossier',
          arguments: { erfNumber: '999999' },
        });
        if (res.isError) {
          caughtError = new Error((res.content as Array<{ text?: string }>)[0]?.text || 'InvalidParams');
        }
      } catch (err) {
        caughtError = err;
      }

      assert.ok(caughtError instanceof Error, 'Unresolvable erfNumber must fail with InvalidParams');
      assert.match(caughtError.message, /InvalidParams|could not be resolved/i);
    } finally {
      await close();
    }
  });

  it('parcel-mode call with unresolvable erfNumber and coordinates but without explicit parcel metadata throws InvalidParams', async () => {
    const seenUrls: string[] = [];
    installDryEnvironmentalMocks(seenUrls);

    const { client, close } = await createConnectedMcpClient();
    try {
      let caughtError: unknown = null;
      try {
        const res = await client.callTool({
          name: 'get_property_dossier',
          arguments: { erfNumber: '999999', coordinates: [18.4241, -33.9249] },
        });
        if (res.isError) {
          caughtError = new Error((res.content as Array<{ text?: string }>)[0]?.text || 'InvalidParams');
        }
      } catch (err) {
        caughtError = err;
      }

      assert.ok(caughtError instanceof Error, 'Unresolvable erfNumber without explicit parcel metadata must fail');
      assert.match(caughtError.message, /InvalidParams|could not be resolved/i);
    } finally {
      await close();
    }
  });

  it('parcel-mode call with resolvable erfNumber (1029) computes statutory rates, applies catchment flood baseline, and marks cadastre CONFIRMED', async () => {
    const seenUrls: string[] = [];
    installDryEnvironmentalMocks(seenUrls);

    const { client, close } = await createConnectedMcpClient();
    try {
      const res = await client.callTool({
        name: 'get_property_dossier',
        arguments: { erfNumber: '1029' },
      });

      assert.strictEqual(Boolean(res.isError), false, 'Resolvable erfNumber 1029 must succeed');
      const payload = JSON.parse((res.content as Array<{ type: string; text: string }>)[0].text);
      const dossier = payload.dossier;

      assert.strictEqual(dossier.propertyIdentity.erfNumber, '1029');
      assert.ok(dossier.statutoryPlanning !== null, 'Statutory planning must be computed in parcel mode');
      assert.strictEqual(dossier.statutoryPlanning.zoningCode, 'SR1');
      assert.ok(dossier.statutoryPlanning.estimatedMonthlyRatesZar > 0);
      assert.strictEqual(dossier.environmentalContext.floodVulnerabilityIndex, 'MODERATE');

      const cadastreProvenance = dossier.provenanceTrail.find(
        (item: { layer: string }) => item.layer === 'Statutory Municipal Cadastre & Valuation'
      );
      assert.strictEqual(cadastreProvenance.lifecycleState, 'STATIC');
      assert.strictEqual(cadastreProvenance.confidence, 'CONFIRMED');
    } finally {
      await close();
    }
  });

  it('maintains backward compatibility when caller supplies coordinates and explicit parcel metadata', async () => {
    const seenUrls: string[] = [];
    installDryEnvironmentalMocks(seenUrls);

    const { client, close } = await createConnectedMcpClient();
    try {
      const res = await client.callTool({
        name: 'get_property_dossier',
        arguments: {
          erfNumber: '554433',
          coordinates: [18.3891, -33.9182],
          address: '10 Beach Road, Sea Point',
          suburb: 'Sea Point',
          zoningCode: 'GR4',
          marketValuationZar: 4500000,
        },
      });

      assert.strictEqual(Boolean(res.isError), false, 'Explicit parcel metadata call must succeed');
      const payload = JSON.parse((res.content as Array<{ type: string; text: string }>)[0].text);
      const dossier = payload.dossier;

      assert.strictEqual(dossier.propertyIdentity.erfNumber, '554433');
      assert.strictEqual(dossier.propertyIdentity.suburb, 'Sea Point');
      assert.strictEqual(dossier.statutoryPlanning.zoningCode, 'GR4');
      assert.strictEqual(dossier.statutoryPlanning.municipalValuationZar, 4500000);
      assert.strictEqual(dossier.environmentalContext.floodVulnerabilityIndex, 'LOW');

      const cadastreProvenance = dossier.provenanceTrail.find(
        (item: { layer: string }) => item.layer === 'Statutory Municipal Cadastre & Valuation'
      );
      assert.strictEqual(cadastreProvenance.lifecycleState, 'STATIC');
      assert.strictEqual(cadastreProvenance.confidence, 'CONFIRMED');
    } finally {
      await close();
    }
  });

  it('rejects Null-Island [0, 0] coordinates in coordinate-only mode', async () => {
    const { client, close } = await createConnectedMcpClient();
    try {
      let rejected = false;
      try {
        const res = await client.callTool({
          name: 'get_property_dossier',
          arguments: { coordinates: [0, 0] },
        });
        if (res.isError) rejected = true;
      } catch {
        rejected = true;
      }
      assert.strictEqual(rejected, true, 'Null-Island [0, 0] must be rejected');
    } finally {
      await close();
    }
  });
});

describe('PropertySpatialContextService — no silent SR1 / 2500000 / catchment fallbacks', () => {
  it('omits statutoryPlanning and skips catchment heuristics when suburb, zoningCode, and marketValuationZar are omitted', async () => {
    const seenUrls: string[] = [];
    installDryEnvironmentalMocks(seenUrls);

    const dossier = await PropertySpatialContextService.getInstance().assemblePropertyDossier({
      coordinates: [18.4241, -33.9249],
    });

    assert.strictEqual(dossier.propertyIdentity.erfNumber, null);
    assert.strictEqual(dossier.propertyIdentity.suburb, null);
    assert.strictEqual(dossier.statutoryPlanning.zoningCode, null);
    assert.strictEqual(dossier.statutoryPlanning.zoningDescription, null);
    assert.strictEqual(dossier.statutoryPlanning.municipalValuationZar, null);
    assert.strictEqual(dossier.statutoryPlanning.estimatedMonthlyRatesZar, null);
    assert.strictEqual(dossier.statutoryPlanning.applicableRebateZar, null);
    assert.strictEqual(dossier.statutoryPlanning.statutoryRatesBand, null);
    assert.strictEqual(dossier.environmentalContext.floodVulnerabilityIndex, 'LOW');

    const cadastreProvenance = dossier.provenanceTrail.find(
      (item) => item.layer === 'Statutory Municipal Cadastre & Valuation'
    );
    assert.strictEqual(cadastreProvenance?.lifecycleState, 'UNAVAILABLE');
    assert.strictEqual(cadastreProvenance?.confidence, 'UNVERIFIED');
  });
});
