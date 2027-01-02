/**
 * ============================================================
 * FILE: src/mcp/__tests__/mcpBylawLiveErfEnrichment.unit.test.ts
 * PURPOSE:
 *   Hermetic unit tests verifying MCP server parity for:
 *   - bylaw_rag_search & run_spatial_agent wiring and auth-gating
 *   - Live searchCCTParcels erf fallback on get_property_dossier and
 *     capewise://dossiers/{erfNumber} without coordinate fabrication
 *   - v4 DossierEnrichmentHooks (nearestFireStation + seasonalSpectralDelta)
 *     across all three MCP assemblePropertyDossier call sites
 *   - Zero-invention nullable fallbacks on gemini_area_summary (no 'SR1'/1450000)
 *   - Streamable HTTP Firestore-backed bylawRagSearch injection in server.ts
 *
 * RESPONSIBILITIES:
 *   - Verify verified actors invoke bylaw_rag_search and run_spatial_agent cleanly
 *   - Verify unbound actors are rejected with Unauthorized
 *   - Verify non-demo erven resolve via searchParcelsByErf and reject missing/non-Polygon geometry
 *   - Verify enrichment hooks are invoked and present in all three MCP dossier responses
 *   - Verify gemini_area_summary emits null statutory fields on unresolved parcels
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by `npm run test:discover` (`npm run test:all`).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @modelcontextprotocol/sdk/client/index.js
 *   - @modelcontextprotocol/sdk/inMemory.js
 *   - @/mcp/capewiseMcpServer
 *   - @/services/DataGovernor
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to verify Rank 1 MCP bylaw RAG, live erf lookup,
 *     v4 enrichment hooks, and zero-invention gemini_area_summary fixes.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  createCapewiseMcpServerWithDeps,
  type CapewiseMcpServerDeps,
  type McpActorContext,
} from '@/mcp/capewiseMcpServer';
import { dataGovernor } from '@/services/DataGovernor';
import type { NearestFireStationSummary } from '@/services/infrastructure/nearestFireStationService';
import type { SeasonalSpectralDelta } from '@/services/PropertySpatialContextService';

const ORIGINAL_FETCH = globalThis.fetch;

const VERIFIED_ACTOR: McpActorContext = {
  userId: 'analyst-mcp-1',
  tenantId: 'tenant-mcp-1',
  role: 'analyst',
  isSuperAdmin: false,
  sessionId: 'sess-mcp-enrichment-1',
};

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

function createFastProviderMockFetch(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const hostname = parseRequestHostname(input);

    if (OPEN_METEO_HOSTS.has(hostname)) {
      return new Response(
        JSON.stringify({
          current: {
            temperature_2m: 20.1,
            relative_humidity_2m: 55,
            precipitation: 0,
            wind_speed_10m: 12,
            wind_direction_10m: 170,
            weather_code: 0,
            is_day: 1,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (USGS_HOSTS.has(hostname) || STAC_HOSTS.has(hostname)) {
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

    return new Response('', { status: 200 });
  }) as typeof fetch;
}

async function connectTestMcpClient(
  actor: McpActorContext | null,
  deps?: CapewiseMcpServerDeps
) {
  const server = createCapewiseMcpServerWithDeps(actor, {
    ...deps,
    env: { CAPEWISE_MCP_TIER: 'all', ...deps?.env },
  });
  const client = new Client({ name: 'test-mcp-parity-client', version: '1.0.0' });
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

function makeMockEnrichmentHooks() {
  const fireStationCalls: Array<[number, number]> = [];
  const spectralDeltaCalls: Array<[number, number]> = [];

  const mockFireStation: NearestFireStationSummary = {
    status: 'available',
    name: 'Roeland Street Fire Station',
    distanceMeters: 640,
    coordinates: [18.428, -33.928],
    source: 'City of Cape Town Open Data Portal',
    dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
    retrievedAt: '2026-12-30T12:00:00.000Z',
    unavailableReason: null,
  };

  const mockSpectralDelta: SeasonalSpectralDelta = {
    status: 'measured',
    recentNdvi: 0.42,
    recentNdwi: -0.18,
    recentNbr: 0.31,
    recentSceneDate: '2026-12-20T08:30:00Z',
    priorNdvi: 0.35,
    priorNdwi: -0.12,
    priorNbr: 0.28,
    priorSceneDate: '2026-06-22T08:30:00Z',
    ndviDelta: 0.07,
    ndwiDelta: -0.06,
    nbrDelta: 0.03,
    attribution: 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling',
    unavailableReason: null,
  };

  const hooks: NonNullable<CapewiseMcpServerDeps['dossierEnrichmentHooks']> = {
    resolveNearestFireStation: async (coords) => {
      fireStationCalls.push(coords);
      return mockFireStation;
    },
    resolveSeasonalSpectralDelta: async (coords) => {
      spectralDeltaCalls.push(coords);
      return mockSpectralDelta;
    },
  };

  return { hooks, fireStationCalls, spectralDeltaCalls, mockFireStation, mockSpectralDelta };
}

beforeEach(() => {
  dataGovernor.clear();
  globalThis.fetch = createFastProviderMockFetch();
});

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  dataGovernor.clear();
});

describe('MCP bylaw_rag_search and run_spatial_agent wiring & auth-gating', () => {
  it('succeeds for a verified actor on both bylaw_rag_search and run_spatial_agent without missing-dependency errors', async () => {
    const ragCalls: Array<{ query: string; tenantId: string; userId: string }> = [];
    const mockBylawRagSearch: NonNullable<CapewiseMcpServerDeps['bylawRagSearch']> = async (
      input,
      ctx
    ) => {
      ragCalls.push({ query: input.query, tenantId: ctx.tenantId, userId: ctx.userId });
      return {
        clauses: [
          {
            clauseCode: 'MPBL-2015-S99',
            instrument: 'MPBL 2015',
            sectionNumber: 'Section 99',
            title: 'Criteria for deciding application',
            zoningTags: ['SR1', 'GR2'],
            excerpt: 'Economic impact, social impact, and compatibility with surrounding uses.',
            sourceUrl: 'https://www.capetown.gov.za/mpbl-2015',
            score: 0.94,
          },
        ],
        workspaceRecords: [
          {
            id: 'note-1',
            recordType: 'property_note',
            propertyId: '77889',
            title: 'Site visit summary',
            excerpt: 'Boundary wall setback confirmed on north edge.',
            score: 0.81,
          },
        ],
        backend: 'firestore-fallback',
        latencyMs: 7,
      };
    };

    const { client, close } = await connectTestMcpClient(VERIFIED_ACTOR, {
      bylawRagSearch: mockBylawRagSearch,
    });

    try {
      const directRes = await client.callTool({
        name: 'bylaw_rag_search',
        arguments: { query: 'Section 99 MPBL criteria for SR1 departure', erfNumber: '77889' },
      });
      assert.strictEqual(Boolean(directRes.isError), false);
      const directPayload = JSON.parse((directRes.content as Array<{ text: string }>)[0].text);
      assert.strictEqual(directPayload.success, true);
      assert.strictEqual(directPayload.annotations.clauseCount, 1);
      assert.strictEqual(directPayload.annotations.workspaceRecordCount, 1);
      assert.ok(
        directPayload.evidence.some((e: { id: string }) => e.id.includes('MPBL-2015-S99')),
        'Expected MPBL-2015-S99 evidence citation'
      );

      const agentRes = await client.callTool({
        name: 'run_spatial_agent',
        arguments: {
          query: 'What does MPBL Section 99 bylaw say about departures for SR1?',
          erfNo: '77889',
        },
      });
      assert.strictEqual(Boolean(agentRes.isError), false);
      const agentPayload = JSON.parse((agentRes.content as Array<{ text: string }>)[0].text);
      assert.strictEqual(agentPayload.success, true);
      assert.ok(
        agentPayload.plan.steps.some((s: { toolName: string }) => s.toolName === 'bylaw_rag_search'),
        'Expected run_spatial_agent plan to invoke bylaw_rag_search'
      );
      assert.ok(
        agentPayload.evidence.some((e: { toolName: string }) => e.toolName === 'bylaw_rag_search'),
        'Expected bylaw_rag_search evidence in run_spatial_agent output'
      );
      assert.ok(ragCalls.length >= 2);
      assert.strictEqual(ragCalls[0].tenantId, VERIFIED_ACTOR.tenantId);
      assert.strictEqual(ragCalls[0].userId, VERIFIED_ACTOR.userId);
    } finally {
      await close();
    }
  });

  it('rejects unbound actors calling bylaw_rag_search with Unauthorized', async () => {
    let ragInvoked = false;
    const { client, close } = await connectTestMcpClient(null, {
      bylawRagSearch: async () => {
        ragInvoked = true;
        return { clauses: [], workspaceRecords: [], backend: 'firestore-fallback', latencyMs: 1 };
      },
    });

    try {
      const res = await client.callTool({
        name: 'bylaw_rag_search',
        arguments: { query: 'Section 99 MPBL' },
      });
      assert.strictEqual(res.isError, true);
      const msg = (res.content as Array<{ text: string }>)[0].text;
      assert.ok(msg.includes('Unauthorized'), `Expected Unauthorized error, got: ${msg}`);
      assert.strictEqual(ragInvoked, false, 'bylawRagSearch must never execute for unbound actors');
    } finally {
      await close();
    }
  });
});

describe('MCP live searchCCTParcels fallback & v4 DossierEnrichmentHooks', () => {
  it('resolves a non-demo erf via searchParcelsByErf on get_property_dossier and includes enrichment hooks', async () => {
    const { hooks, fireStationCalls, spectralDeltaCalls, mockFireStation, mockSpectralDelta } =
      makeMockEnrichmentHooks();

    const { client, close } = await connectTestMcpClient(null, {
      searchParcelsByErf: async (q) => {
        if (q !== '88421') return { type: 'FeatureCollection', features: [] };
        return {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 'cct-88421',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.4215, -33.9255],
                    [18.422, -33.9255],
                    [18.422, -33.926],
                    [18.4215, -33.9255],
                  ],
                ],
              },
              properties: {
                PRTY_NMBR: '88421',
                OFC_SBRB_NAME: 'GARDENS',
                ADR_NO: '44',
                STR_NAME: 'KLOOF',
                LU_STR_NAME_TYPE: 'STREET',
              },
            },
          ],
        };
      },
      queryZoningByCoords: async () => ({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [18.4215, -33.9255] },
            properties: { INT_ZONE_CODE: 'MU2' },
          },
        ],
      }),
      dossierEnrichmentHooks: hooks,
    });

    try {
      const res = await client.callTool({
        name: 'get_property_dossier',
        arguments: { erfNumber: '88421' },
      });
      assert.strictEqual(Boolean(res.isError), false);
      const payload = JSON.parse((res.content as Array<{ text: string }>)[0].text);
      const { dossier } = payload;

      assert.strictEqual(dossier.propertyIdentity.erfNumber, '88421');
      assert.strictEqual(dossier.propertyIdentity.suburb, 'GARDENS');
      assert.strictEqual(dossier.propertyIdentity.address, '44 KLOOF STREET, GARDENS');
      assert.deepStrictEqual(dossier.propertyIdentity.coordinates, [18.4215, -33.9255]);
      assert.strictEqual(dossier.statutoryPlanning.zoningCode, 'MU2');
      assert.deepStrictEqual(dossier.environmentalContext.nearestFireStation, mockFireStation);
      assert.deepStrictEqual(dossier.environmentalContext.seasonalSpectralDelta, mockSpectralDelta);
      assert.strictEqual(fireStationCalls.length, 1);
      assert.strictEqual(spectralDeltaCalls.length, 1);
    } finally {
      await close();
    }
  });

  it('resolves a non-demo erf on capewise://dossiers/{erfNumber} and includes enrichment hooks', async () => {
    const { hooks, fireStationCalls, spectralDeltaCalls, mockFireStation, mockSpectralDelta } =
      makeMockEnrichmentHooks();

    const { client, close } = await connectTestMcpClient(null, {
      searchParcelsByErf: async (q) => {
        if (q !== '90112') return { type: 'FeatureCollection', features: [] };
        return {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 'cct-90112',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.461, -33.981],
                    [18.4615, -33.981],
                    [18.4615, -33.9815],
                    [18.461, -33.981],
                  ],
                ],
              },
              properties: {
                TAG_VALUE: '90112',
                OFC_SBRB_NAME: 'CLAREMONT',
                ADR_NO: '10',
                STR_NAME: 'MAIN',
                LU_STR_NAME_TYPE: 'ROAD',
                INT_ZONE_CODE: 'GB5',
              },
            },
          ],
        };
      },
      dossierEnrichmentHooks: hooks,
    });

    try {
      const resource = await client.readResource({ uri: 'capewise://dossiers/90112' });
      const payload = JSON.parse((resource.contents[0] as { text: string }).text);
      const { dossier } = payload;

      assert.strictEqual(dossier.propertyIdentity.erfNumber, '90112');
      assert.strictEqual(dossier.propertyIdentity.suburb, 'CLAREMONT');
      assert.strictEqual(dossier.statutoryPlanning.zoningCode, 'GB5');
      assert.deepStrictEqual(dossier.propertyIdentity.coordinates, [18.461, -33.981]);
      assert.deepStrictEqual(dossier.environmentalContext.nearestFireStation, mockFireStation);
      assert.deepStrictEqual(dossier.environmentalContext.seasonalSpectralDelta, mockSpectralDelta);
      assert.strictEqual(fireStationCalls.length, 1);
      assert.strictEqual(spectralDeltaCalls.length, 1);
    } finally {
      await close();
    }
  });

  it('rejects non-demo erven with InvalidParams when both local and remote miss or remote lacks usable geometry', async () => {
    const { client, close } = await connectTestMcpClient(null, {
      searchParcelsByErf: async (q) => {
        if (q === 'NO-GEOM-1') {
          return {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 'no-geom',
                geometry: null,
                properties: { PRTY_NMBR: 'NO-GEOM-1' },
              },
            ],
          };
        }
        return { type: 'FeatureCollection', features: [] };
      },
    });

    try {
      const missTool = await client.callTool({
        name: 'get_property_dossier',
        arguments: { erfNumber: 'DOES-NOT-EXIST-999' },
      });
      assert.strictEqual(missTool.isError, true);
      assert.ok((missTool.content as Array<{ text: string }>)[0].text.includes('InvalidParams'));

      const noGeomTool = await client.callTool({
        name: 'get_property_dossier',
        arguments: { erfNumber: 'NO-GEOM-1' },
      });
      assert.strictEqual(noGeomTool.isError, true);
      assert.ok(
        (noGeomTool.content as Array<{ text: string }>)[0].text.includes('InvalidParams'),
        'Should reject remote feature lacking usable geometry with InvalidParams instead of fabricating coordinates'
      );

      await assert.rejects(
        () => client.readResource({ uri: 'capewise://dossiers/DOES-NOT-EXIST-999' }),
        /not found/i
      );

      await assert.rejects(
        () => client.readResource({ uri: 'capewise://dossiers/NO-GEOM-1' }),
        /not found/i
      );
    } finally {
      await close();
    }
  });
});

describe('MCP gemini_area_summary zero-invention fallbacks & enrichment hooks', () => {
  it('returns null zoningCode and municipalValuationZar (never SR1 or 1450000) when no parcel matches, and invokes enrichment hooks', async () => {
    const { hooks, fireStationCalls, spectralDeltaCalls, mockFireStation, mockSpectralDelta } =
      makeMockEnrichmentHooks();

    const { client, close } = await connectTestMcpClient(VERIFIED_ACTOR, {
      queryParcelsByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
      queryZoningByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
      searchParcelsByErf: async () => ({ type: 'FeatureCollection', features: [] }),
      dossierEnrichmentHooks: hooks,
    });

    try {
      const res = await client.callTool({
        name: 'gemini_area_summary',
        arguments: { center: [18.4241, -33.9249] },
      });
      assert.strictEqual(Boolean(res.isError), false);
      const rawText = (res.content as Array<{ text: string }>)[0].text;
      const payload = JSON.parse(rawText);
      const { dossier } = payload;

      assert.strictEqual(payload.erfNumber, null);
      assert.strictEqual(dossier.propertyIdentity.erfNumber, null);
      assert.strictEqual(dossier.propertyIdentity.address, null);
      assert.strictEqual(dossier.propertyIdentity.suburb, null);
      assert.strictEqual(dossier.statutoryPlanning.zoningCode, null);
      assert.strictEqual(dossier.statutoryPlanning.municipalValuationZar, null);
      assert.strictEqual(dossier.statutoryPlanning.estimatedMonthlyRatesZar, null);

      assert.deepStrictEqual(dossier.environmentalContext.nearestFireStation, mockFireStation);
      assert.deepStrictEqual(dossier.environmentalContext.seasonalSpectralDelta, mockSpectralDelta);
      assert.strictEqual(fireStationCalls.length, 1);
      assert.strictEqual(spectralDeltaCalls.length, 1);

      const serializedDossier = JSON.stringify(dossier);
      assert.ok(!serializedDossier.includes('"SR1"'), 'Must never fabricate SR1 zoning code');
      assert.ok(!serializedDossier.includes('1450000'), 'Must never fabricate R1.45M valuation');
    } finally {
      await close();
    }
  });
});

describe('Streamable HTTP MCP wiring in server.ts', () => {
  it('injects Firestore-backed bylawRagSearch via createCapewiseMcpServerWithDeps', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.match(
      serverSrc,
      /createCapewiseMcpServerWithDeps\(actorContext,\s*\{[\s\S]*?bylawRagSearch:[\s\S]*?retrieveBylawsAndNotes\([\s\S]*?isSuperAdmin:\s*Boolean\(actorContext\?\.isSuperAdmin\)[\s\S]*?firestoreDb:\s*getDb\(\)/,
      'server.ts must wire Firestore-backed bylawRagSearch into Streamable HTTP MCP sessions'
    );
  });
});
