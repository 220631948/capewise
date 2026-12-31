/**
 * ============================================================
 * FILE: src/mcp/__tests__/getPropertyDossier.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying coordinate-only MCP get_property_dossier cadastre
 *   resolution, nullable unverified fallback, unbiased flood classification,
 *   and fail-soft seismic outage provenance.
 *
 * RESPONSIBILITIES:
 *   - Verify coordinate-only get_property_dossier never emits hardcoded demo
 *     defaults ('1029', 'Cafda Village, Retreat', 'SR1', 1450000)
 *   - Verify unresolved coordinate-only calls return null parcel/statutory fields,
 *     LOW flood vulnerability in dry weather, and UNVERIFIED cadastre provenance
 *   - Verify live cadastre matches populate real erfNumber, suburb, address,
 *     zoningCode, and CONFIRMED cadastre provenance
 *   - Verify USGS outages produce UNAVAILABLE seismic provenance while other
 *     environmental providers remain fail-soft
 *   - Verify Null-Island [0, 0] rejection remains enforced
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by `npm run test:all` (`test:discover`).
 *
 * KEY ELEMENTS:
 *   - In-memory MCP Client <-> Server transport harness
 *   - Mocked live cadastre lookup and external geospatial provider fetch responses
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @modelcontextprotocol/sdk/client/index.js
 *   - @modelcontextprotocol/sdk/inMemory.js
 *   - @/mcp/capewiseMcpServer
 *   - @/services/DataGovernor
 *
 * DATA FLOW:
 *   Input: MCP tool call arguments + mocked fetch/cadastre responses
 *   Output: Strict assertions on PropertySpatialDossier fields and provenanceTrail
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to lock real parcel identity resolution and nullable
 *     fallback invariants on coordinate-only get_property_dossier calls.
 *   - 2026-12-29: Replaced URL substring checks in createProviderMockFetch with
 *     parsed URL hostname allowlist matching to satisfy CodeQL
 *     js/incomplete-url-substring-sanitization.
 *
 * AI AGENT NOTES:
 *   - Always restore globalThis.fetch and clear dataGovernor cache after each test.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  createCapewiseMcpServerWithDeps,
  type CapewiseMcpServerDeps,
} from '@/mcp/capewiseMcpServer';
import { dataGovernor } from '@/services/DataGovernor';

const ORIGINAL_FETCH = globalThis.fetch;

async function connectTestMcpClient(deps?: CapewiseMcpServerDeps) {
  const server = createCapewiseMcpServerWithDeps(null, deps);
  const client = new Client({ name: 'test-mcp-client', version: '1.0.0' });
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

const OPEN_METEO_HOSTS = new Set(['api.open-meteo.com', 'open-meteo.com']);
const USGS_HOSTS = new Set(['earthquake.usgs.gov']);
const OVERPASS_HOSTS = new Set(['overpass-api.de', 'overpass.kumi.systems']);
const STAC_HOSTS = new Set([
  'earth-search.aws.element84.com',
  'planetarycomputer.microsoft.com',
]);

function parseRequestHostname(input: RequestInfo | URL): string {
  const rawUrl =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function createProviderMockFetch(options: { seismicFails?: boolean; precipitationMm?: number } = {}): typeof fetch {
  const precipitationMm = options.precipitationMm ?? 0;
  return (async (input: RequestInfo | URL) => {
    const hostname = parseRequestHostname(input);

    if (OPEN_METEO_HOSTS.has(hostname)) {
      return new Response(
        JSON.stringify({
          current: {
            temperature_2m: 21.5,
            relative_humidity_2m: 58,
            precipitation: precipitationMm,
            wind_speed_10m: 14,
            wind_direction_10m: 180,
            weather_code: 0,
            is_day: 1,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (USGS_HOSTS.has(hostname)) {
      if (options.seismicFails) {
        return new Response('Service Unavailable', { status: 503 });
      }
      return new Response(
        JSON.stringify({ type: 'FeatureCollection', features: [] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (OVERPASS_HOSTS.has(hostname)) {
      return new Response(
        JSON.stringify({ elements: [] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (STAC_HOSTS.has(hostname)) {
      return new Response(
        JSON.stringify({ type: 'FeatureCollection', features: [] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    // NASA FIRMS or any other upstream
    return new Response('', { status: 200 });
  }) as typeof fetch;
}

beforeEach(() => {
  dataGovernor.clear();
});

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  dataGovernor.clear();
});

describe('MCP get_property_dossier — coordinate-only cadastre resolution and provenance', () => {
  it('returns null parcel/statutory fields, LOW flood risk in dry weather, and UNVERIFIED cadastre provenance when no live parcel matches', async () => {
    globalThis.fetch = createProviderMockFetch({ precipitationMm: 0 });
    const { client, close } = await connectTestMcpClient({
      queryParcelsByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
      queryZoningByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
    });

    try {
      const res = await client.callTool({
        name: 'get_property_dossier',
        arguments: { coordinates: [18.4241, -33.9249] },
      });

      assert.strictEqual(res.isError, undefined);
      const payload = JSON.parse((res.content as Array<{ type: string; text: string }>)[0].text);
      assert.strictEqual(payload.success, true);

      const { dossier } = payload;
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

      const cadastreProv = dossier.provenanceTrail.find(
        (p: { layer: string }) => p.layer === 'Statutory Municipal Cadastre & Valuation'
      );
      assert.ok(cadastreProv, 'Cadastre provenance item must be present');
      assert.strictEqual(cadastreProv.confidence, 'UNVERIFIED');
      assert.strictEqual(cadastreProv.lifecycleState, 'UNAVAILABLE');

      const serialized = JSON.stringify(dossier);
      assert.ok(!serialized.includes('Cafda Village'), 'Must not leak hardcoded Cafda Village demo default');
      assert.ok(!serialized.includes('1450000'), 'Must not leak hardcoded R1.45M demo default');
    } finally {
      await close();
    }
  });

  it('populates real erfNumber, suburb, address, zoningCode, and CONFIRMED cadastre provenance when live cadastre matches', async () => {
    globalThis.fetch = createProviderMockFetch({ precipitationMm: 0 });
    const { client, close } = await connectTestMcpClient({
      queryParcelsByCoords: async () => ({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
            properties: {
              OBJECTID: 99123,
              PRTY_NMBR: '55412',
              OFC_SBRB_NAME: 'CAPE TOWN CITY CENTRE',
              ADR_NO: '12',
              STR_NAME: 'HERTZOG',
              LU_STR_NAME_TYPE: 'BOULEVARD',
            },
          },
        ],
      }),
      queryZoningByCoords: async () => ({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
            properties: {
              INT_ZONE_CODE: 'GB7',
              INT_ZONE_DESC: 'General Business 7',
            },
          },
        ],
      }),
    });

    try {
      const res = await client.callTool({
        name: 'get_property_dossier',
        arguments: { coordinates: [18.4241, -33.9249] },
      });

      assert.strictEqual(res.isError, undefined);
      const payload = JSON.parse((res.content as Array<{ type: string; text: string }>)[0].text);
      const { dossier } = payload;

      assert.strictEqual(dossier.propertyIdentity.erfNumber, '55412');
      assert.strictEqual(dossier.propertyIdentity.suburb, 'CAPE TOWN CITY CENTRE');
      assert.strictEqual(dossier.propertyIdentity.address, '12 HERTZOG BOULEVARD, CAPE TOWN CITY CENTRE');
      assert.strictEqual(dossier.statutoryPlanning.zoningCode, 'GB7');
      // Public FeatureServer has no valuation -> must remain null and not run coctFY2025 with fabricated valuation
      assert.strictEqual(dossier.statutoryPlanning.municipalValuationZar, null);
      assert.strictEqual(dossier.statutoryPlanning.estimatedMonthlyRatesZar, null);
      assert.strictEqual(dossier.environmentalContext.floodVulnerabilityIndex, 'LOW');

      const cadastreProv = dossier.provenanceTrail.find(
        (p: { layer: string }) => p.layer === 'Statutory Municipal Cadastre & Valuation'
      );
      assert.ok(cadastreProv, 'Cadastre provenance item must be present');
      assert.strictEqual(cadastreProv.confidence, 'CONFIRMED');
      assert.strictEqual(cadastreProv.lifecycleState, 'STATIC');
    } finally {
      await close();
    }
  });

  it('fails soft to null identity and UNVERIFIED provenance when live cadastre lookup throws (never falls back to demo fixtures)', async () => {
    globalThis.fetch = createProviderMockFetch({ precipitationMm: 0 });
    const { client, close } = await connectTestMcpClient({
      queryParcelsByCoords: async () => {
        throw new Error('Upstream CoCT FeatureServer timeout');
      },
    });

    try {
      // Use Erf 1029's demo fixture coordinates to prove demo store is never consulted on coordinate-only calls
      const res = await client.callTool({
        name: 'get_property_dossier',
        arguments: { coordinates: [18.472, -34.058] },
      });

      assert.strictEqual(res.isError, undefined);
      const payload = JSON.parse((res.content as Array<{ type: string; text: string }>)[0].text);
      const { dossier } = payload;

      assert.strictEqual(dossier.propertyIdentity.erfNumber, null);
      assert.strictEqual(dossier.propertyIdentity.suburb, null);
      assert.strictEqual(dossier.statutoryPlanning.zoningCode, null);
      assert.strictEqual(dossier.statutoryPlanning.municipalValuationZar, null);
      assert.strictEqual(dossier.environmentalContext.floodVulnerabilityIndex, 'LOW');

      const cadastreProv = dossier.provenanceTrail.find(
        (p: { layer: string }) => p.layer === 'Statutory Municipal Cadastre & Valuation'
      );
      assert.strictEqual(cadastreProv.confidence, 'UNVERIFIED');
    } finally {
      await close();
    }
  });

  it('records UNAVAILABLE seismic provenance during a USGS outage while preserving other environmental layers', async () => {
    globalThis.fetch = createProviderMockFetch({ seismicFails: true, precipitationMm: 0 });
    const { client, close } = await connectTestMcpClient({
      queryParcelsByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
    });

    try {
      const res = await client.callTool({
        name: 'get_property_dossier',
        arguments: { coordinates: [18.4241, -33.9249] },
      });

      assert.strictEqual(res.isError, undefined);
      const payload = JSON.parse((res.content as Array<{ type: string; text: string }>)[0].text);
      const { dossier } = payload;

      // Weather succeeded while USGS failed
      assert.ok(dossier.environmentalContext.weather !== null, 'Weather layer should remain available');
      assert.strictEqual(dossier.environmentalContext.seismicRisk, null);

      const seismicProv = dossier.provenanceTrail.find(
        (p: { layer: string }) => p.layer === 'Regional Faults & Seismic History'
      );
      assert.ok(seismicProv, 'Seismic provenance item must be present');
      assert.strictEqual(seismicProv.lifecycleState, 'UNAVAILABLE');
      assert.notStrictEqual(seismicProv.confidence, 'CONFIRMED');
    } finally {
      await close();
    }
  });

  it('strictly rejects Null-Island [0, 0] coordinates', async () => {
    const { client, close } = await connectTestMcpClient();
    try {
      const res = await client.callTool({
        name: 'get_property_dossier',
        arguments: { coordinates: [0, 0] },
      });
      assert.strictEqual(res.isError, true);
    } finally {
      await close();
    }
  });

  it('invokes shared enrichment hooks across get_property_dossier, gemini_area_summary, and capewise://dossiers/{erfNumber}', async () => {
    globalThis.fetch = createProviderMockFetch({ precipitationMm: 0 });
    const fireHookCalls: Array<[number, number]> = [];
    const spectralHookCalls: Array<[number, number]> = [];

    const server = createCapewiseMcpServerWithDeps(
      {
        userId: 'user-test-1',
        tenantId: 'tenant-test-1',
        role: 'standard_user',
        isSuperAdmin: false,
        sessionId: 'sess-enrichment-parity',
      },
      {
        queryParcelsByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
        queryZoningByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
        dossierEnrichmentHooks: {
          resolveNearestFireStation: async (coords) => {
            fireHookCalls.push(coords);
            return {
              status: 'available',
              name: 'Roeland Street Fire Station',
              distanceMeters: 480,
              coordinates: [18.428, -33.922],
              source: 'City of Cape Town Open Data Portal',
              dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
              retrievedAt: '2026-12-31T00:00:00Z',
              unavailableReason: null,
            };
          },
          resolveSeasonalSpectralDelta: async (coords) => {
            spectralHookCalls.push(coords);
            return {
              status: 'measured',
              recentNdvi: 0.44,
              recentNdwi: 0.12,
              recentNbr: 0.32,
              recentSceneDate: '2026-12-15T08:30:00Z',
              priorNdvi: 0.36,
              priorNdwi: 0.09,
              priorNbr: 0.27,
              priorSceneDate: '2026-06-18T08:30:00Z',
              ndviDelta: 0.08,
              ndwiDelta: 0.03,
              nbrDelta: 0.05,
              attribution: 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling',
              unavailableReason: null,
            };
          },
        },
      },
    );
    const client = new Client({ name: 'test-mcp-enrichment-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      // 1. get_property_dossier tool
      const dossierRes = await client.callTool({
        name: 'get_property_dossier',
        arguments: { coordinates: [18.4241, -33.9249] },
      });
      assert.strictEqual(dossierRes.isError, undefined);
      const dossierPayload = JSON.parse(
        (dossierRes.content as Array<{ type: string; text: string }>)[0].text,
      );
      assert.strictEqual(
        dossierPayload.dossier.environmentalContext.nearestFireStation?.name,
        'Roeland Street Fire Station',
      );
      assert.strictEqual(
        dossierPayload.dossier.environmentalContext.seasonalSpectralDelta?.status,
        'measured',
      );
      assert.strictEqual(
        dossierPayload.dossier.environmentalContext.seasonalSpectralDelta?.ndviDelta,
        0.08,
      );

      // 2. gemini_area_summary tool
      const areaRes = await client.callTool({
        name: 'gemini_area_summary',
        arguments: { center: [18.4241, -33.9249], erfNumber: '1029' },
      });
      assert.strictEqual(areaRes.isError, undefined);
      const areaPayload = JSON.parse(
        (areaRes.content as Array<{ type: string; text: string }>)[0].text,
      );
      assert.strictEqual(
        areaPayload.dossier?.environmentalContext?.nearestFireStation?.name,
        'Roeland Street Fire Station',
      );
      assert.strictEqual(
        areaPayload.dossier?.environmentalContext?.seasonalSpectralDelta?.ndviDelta,
        0.08,
      );

      // 3. capewise://dossiers/{erfNumber} resource
      const resourceRes = await client.readResource({ uri: 'capewise://dossiers/1029' });
      const resourceText = (resourceRes.contents[0] as { text: string }).text;
      const resourcePayload = JSON.parse(resourceText);
      assert.strictEqual(
        resourcePayload.dossier.environmentalContext.nearestFireStation?.name,
        'Roeland Street Fire Station',
      );
      assert.strictEqual(
        resourcePayload.dossier.environmentalContext.seasonalSpectralDelta?.ndviDelta,
        0.08,
      );

      assert.strictEqual(fireHookCalls.length, 3);
      assert.strictEqual(spectralHookCalls.length, 3);
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  });
});
