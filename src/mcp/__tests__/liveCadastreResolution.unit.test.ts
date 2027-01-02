/**
 * ============================================================
 * FILE: src/mcp/__tests__/liveCadastreResolution.unit.test.ts
 * PURPOSE:
 *   Unit and InMemoryTransport regression tests verifying unified live-first
 *   cadastre resolution and fail-closed demo gating across all CapeWise MCP
 *   tools and resources (`parcel_lookup`, `search_parcels`, `get_property_dossier`,
 *   `capewise://parcels/{erfNumber}`, `capewise://dossiers/{erfNumber}`, and
 *   `capewise://suburbs/{suburb}`).
 *
 * RESPONSIBILITIES:
 *   - Prove live City of Cape Town endpoints are always queried before
 *     `CADASTRE_PARCELS_STORE` or `buildFallbackSuburbList()`.
 *   - Prove zero `CADASTRE_PARCELS_STORE` demo parcels or fallback suburbs are
 *     returned when `isSyntheticSeedHydrationAllowed()` is `false`.
 *   - Prove `capewise://parcels/{erfNumber}` and `capewise://dossiers/{erfNumber}`
 *     return empty resource lists in production mode while supporting live reads.
 *   - Prove `get_property_dossier` resolves real Cape Town parcels by `erfNumber`
 *     or `address` through live lookup when coordinates are omitted.
 *   - Prove explicit demo mode attaches canonical provenance fields
 *     (`provenance: 'DEMO_FIXTURE_CADASTRE'`, `recordProvenance: 'synthetic_seed'`,
 *     `status: 'demo'`, `isDemoFixture: true`) to fallback records.
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by `npm run test:discover` and run via
 *   `npx tsx --test src/mcp/__tests__/liveCadastreResolution.unit.test.ts`.
 *
 * KEY ELEMENTS:
 *   - In-memory MCP Client <-> Server transport harness with injected deps
 *   - Production-mode (fail-closed) and explicit demo-mode test suites
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @modelcontextprotocol/sdk/client/index.js
 *   - @modelcontextprotocol/sdk/inMemory.js
 *   - @modelcontextprotocol/sdk/types.js
 *   - ../capewiseMcpServer.ts
 *   - ../../services/DataGovernor.ts
 *
 * DATA FLOW:
 *   Input: MCP tool/resource calls with stubbed live cadastre endpoints
 *   Output: Strict assertions on call order, live-first resolution, demo gating,
 *     and canonical demo provenance fields
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created test suite verifying unified live-first cadastre
 *     resolution and demo gating across MCP tools and resources.
 *
 * AI AGENT NOTES:
 *   - Always restore `globalThis.fetch` and `process.env.CAPEWISE_DEMO_MODE`
 *     in `afterEach` so tests stay completely isolated.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import {
  createCapewiseMcpServerWithDeps,
  type CapewiseMcpServerDeps,
  type McpActorContext,
} from '../capewiseMcpServer.ts';
import { dataGovernor } from '../../services/DataGovernor.ts';
import type { SuburbListItem } from '../../types/suburb.ts';

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_DEMO_ENV = process.env.CAPEWISE_DEMO_MODE;

const VERIFIED_ACTOR: McpActorContext = {
  userId: 'live-cadastre-test-user',
  tenantId: 'live-cadastre-test-tenant',
  role: 'standard_user',
  isSuperAdmin: false,
  sessionId: 'live-cadastre-test-session',
};

const LIVE_POLYGON_FEATURE = {
  type: 'Feature',
  id: 778899,
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [18.4241, -33.9249],
        [18.4245, -33.9249],
        [18.4245, -33.9252],
        [18.4241, -33.9249],
      ],
    ],
  },
  properties: {
    OBJECTID: 778899,
    TAG_VALUE: '88421',
    PRTY_NMBR: '88421',
    OFC_SBRB_NAME: 'CAPE TOWN CITY CENTRE',
    Town_name: 'CAPE TOWN CITY CENTRE',
    MUNICNAME: 'City of Cape Town',
    ADR_NO: '45',
    STR_NAME: 'LONG',
    LU_STR_NAME_TYPE: 'STREET',
    INT_ZONE_CODE: 'GB7',
    Shape__Area: 812,
  },
};

function createOfflineProviderFetch(): typeof fetch {
  return (async () =>
    new Response(JSON.stringify({ features: [], elements: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
}

async function connectClient(
  deps?: CapewiseMcpServerDeps,
  actor: McpActorContext | null = VERIFIED_ACTOR,
) {
  const server = createCapewiseMcpServerWithDeps(actor, {
    ...deps,
    env: { CAPEWISE_MCP_TIER: 'all', ...deps?.env },
  });
  const client = new Client({ name: 'live-cadastre-test', version: '1.0.0' }, { capabilities: {} });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    close: async () => {
      await Promise.all([client.close(), server.close()]);
    },
  };
}

beforeEach(() => {
  delete process.env.CAPEWISE_DEMO_MODE;
  dataGovernor.clear();
  globalThis.fetch = createOfflineProviderFetch();
});

afterEach(() => {
  if (ORIGINAL_DEMO_ENV === undefined) {
    delete process.env.CAPEWISE_DEMO_MODE;
  } else {
    process.env.CAPEWISE_DEMO_MODE = ORIGINAL_DEMO_ENV;
  }
  globalThis.fetch = ORIGINAL_FETCH;
  dataGovernor.clear();
});

describe('MCP live-first cadastre resolution in production mode (isSyntheticSeedHydrationAllowed = false)', () => {
  it('parcel_lookup (createMcpParcelLookup) queries live endpoints first and never returns CADASTRE_PARCELS_STORE demo parcels', async () => {
    let coordsCalls = 0;
    let searchCalls = 0;

    // 1. Live coordinate lookup wins even right on top of Erf 1029 demo coords [18.472, -34.058]
    const liveConn = await connectClient({
      queryParcelsByCoords: async () => {
        coordsCalls += 1;
        return { type: 'FeatureCollection', features: [LIVE_POLYGON_FEATURE] };
      },
      searchParcels: async () => {
        searchCalls += 1;
        return { type: 'FeatureCollection', features: [LIVE_POLYGON_FEATURE] };
      },
    });
    try {
      const byCoordRes = await liveConn.client.callTool({
        name: 'parcel_lookup',
        arguments: { lngLat: [18.472, -34.058] },
      });
      assert.equal(Boolean(byCoordRes.isError), false);
      assert.equal(coordsCalls, 1, 'queryParcelsByCoords must be called first');
      const byCoordPayload = JSON.parse(
        (byCoordRes.content as Array<{ text: string }>)[0].text,
      );
      const featureProps = byCoordPayload.content?.[0]?.data?.properties;
      assert.equal(featureProps?.TAG_VALUE, '88421');
      assert.notEqual(featureProps?.provenance, 'DEMO_FIXTURE_CADASTRE');

      const byErfRes = await liveConn.client.callTool({
        name: 'parcel_lookup',
        arguments: { erfNo: '1029' },
      });
      assert.equal(Boolean(byErfRes.isError), false);
      assert.equal(searchCalls, 1, 'searchParcels must be called first for erfNo');
      const byErfPayload = JSON.parse((byErfRes.content as Array<{ text: string }>)[0].text);
      assert.equal(byErfPayload.content?.[0]?.data?.properties?.erfNumber, '88421');
    } finally {
      await liveConn.close();
    }

    // 2. When live returns empty in production mode, demo fixtures are NEVER returned
    const emptyConn = await connectClient({
      queryParcelsByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
      searchParcels: async () => ({ type: 'FeatureCollection', features: [] }),
    });
    try {
      const emptyCoordRes = await emptyConn.client.callTool({
        name: 'parcel_lookup',
        arguments: { lngLat: [18.472, -34.058] },
      });
      const emptyCoordText = (emptyCoordRes.content as Array<{ text: string }>)[0].text;
      assert.ok(!emptyCoordText.includes('Cafda Village'), 'must not leak demo Cafda Village fixture');
      assert.ok(!emptyCoordText.includes('wcgp-1029'), 'must not leak demo wcgp-1029 fixture');

      const emptyErfRes = await emptyConn.client.callTool({
        name: 'parcel_lookup',
        arguments: { erfNo: '1029' },
      });
      const emptyErfText = (emptyErfRes.content as Array<{ text: string }>)[0].text;
      assert.ok(!emptyErfText.includes('Cafda Village'), 'must not leak demo Cafda Village fixture');
      assert.ok(!emptyErfText.includes('wcgp-1029'), 'must not leak demo wcgp-1029 fixture');
    } finally {
      await emptyConn.close();
    }
  });

  it('search_parcels queries live searchCCTParcels first and returns empty results instead of demo fixtures in production', async () => {
    const queriedTerms: string[] = [];
    const liveConn = await connectClient({
      searchParcels: async (term) => {
        queriedTerms.push(term);
        return { type: 'FeatureCollection', features: [LIVE_POLYGON_FEATURE] };
      },
    });
    try {
      // Query a suburb that exists in CADASTRE_PARCELS_STORE ('Woodstock')
      const res = await liveConn.client.callTool({
        name: 'search_parcels',
        arguments: { query: 'Woodstock' },
      });
      assert.equal(Boolean(res.isError), false);
      assert.deepEqual(queriedTerms, ['Woodstock']);
      const payload = JSON.parse((res.content as Array<{ text: string }>)[0].text);
      assert.equal(payload.matchCount, 1);
      assert.equal(payload.parcels[0].erfNumber, '88421');
      assert.equal(payload.parcels[0].provenance, 'cct-remote-unverified');
      assert.deepEqual(payload.parcels[0].coordinates, [18.4241, -33.9249]);
    } finally {
      await liveConn.close();
    }

    // When live returns empty, production returns 0 matches (never demo fixtures)
    const emptyConn = await connectClient({
      searchParcels: async () => ({ type: 'FeatureCollection', features: [] }),
    });
    try {
      const res = await emptyConn.client.callTool({
        name: 'search_parcels',
        arguments: { query: '1029' },
      });
      const payload = JSON.parse((res.content as Array<{ text: string }>)[0].text);
      assert.equal(payload.matchCount, 0);
      assert.deepEqual(payload.parcels, []);
    } finally {
      await emptyConn.close();
    }
  });

  it('get_property_dossier resolves real Cape Town parcels by erfNumber or address via live lookup and rejects misses in production', async () => {
    const searchedTerms: string[] = [];
    const liveConn = await connectClient({
      searchParcels: async (term) => {
        searchedTerms.push(term);
        return { type: 'FeatureCollection', features: [LIVE_POLYGON_FEATURE] };
      },
      queryZoningByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
    });
    try {
      const byErfRes = await liveConn.client.callTool({
        name: 'get_property_dossier',
        arguments: { erfNumber: '88421' },
      });
      assert.equal(Boolean(byErfRes.isError), false);
      const byErfPayload = JSON.parse((byErfRes.content as Array<{ text: string }>)[0].text);
      assert.equal(byErfPayload.success, true);
      assert.equal(byErfPayload.dossier.propertyIdentity.erfNumber, '88421');
      assert.equal(byErfPayload.dossier.propertyIdentity.suburb, 'CAPE TOWN CITY CENTRE');
      assert.equal(
        byErfPayload.dossier.propertyIdentity.address,
        '45 LONG STREET, CAPE TOWN CITY CENTRE',
      );
      assert.deepEqual(byErfPayload.dossier.propertyIdentity.coordinates, [18.4241, -33.9249]);
      assert.equal(byErfPayload.dossier.statutoryPlanning.zoningCode, 'GB7');
      assert.equal(byErfPayload.isDemoFixture, undefined);

      const byAddrRes = await liveConn.client.callTool({
        name: 'get_property_dossier',
        arguments: { address: '45 Long Street, Cape Town' },
      });
      assert.equal(Boolean(byAddrRes.isError), false);
      const byAddrPayload = JSON.parse((byAddrRes.content as Array<{ text: string }>)[0].text);
      assert.equal(byAddrPayload.success, true);
      assert.equal(byAddrPayload.dossier.propertyIdentity.erfNumber, '88421');
      assert.deepEqual(searchedTerms, ['88421', '45 Long Street, Cape Town']);
    } finally {
      await liveConn.close();
    }

    // Production miss on demo erfNumber '1029' must return InvalidParams (never demo fixture)
    const emptyConn = await connectClient({
      searchParcels: async () => ({ type: 'FeatureCollection', features: [] }),
    });
    try {
      const missRes = await emptyConn.client.callTool({
        name: 'get_property_dossier',
        arguments: { erfNumber: '1029' },
      });
      assert.equal(missRes.isError, true);
      const errText = (missRes.content as Array<{ text: string }>)[0].text;
      assert.ok(errText.includes('InvalidParams'), `expected InvalidParams, got: ${errText}`);
    } finally {
      await emptyConn.close();
    }
  });

  it('capewise:// resources return empty lists in production, resolve live reads first, and reject demo-only misses', async () => {
    const liveSuburbs: SuburbListItem[] = [
      {
        suburb: 'Sea Point',
        medianValueZar: 6_500_000,
        zarPerSqm: 48_000,
        propertyCount: 1_850,
        valueChangePct: 7.4,
        provenanceBadge: 'GV2025',
      },
    ];

    const liveConn = await connectClient({
      searchParcels: async () => ({ type: 'FeatureCollection', features: [LIVE_POLYGON_FEATURE] }),
      getSuburbList: async () => liveSuburbs,
    });
    try {
      const { resources } = await liveConn.client.listResources();
      assert.ok(
        !resources.some((r) => r.uri.startsWith('capewise://parcels/')),
        'capewise://parcels/{erfNumber} must return empty list in production',
      );
      assert.ok(
        !resources.some((r) => r.uri.startsWith('capewise://dossiers/')),
        'capewise://dossiers/{erfNumber} must return empty list in production',
      );
      assert.ok(
        resources.some((r) => r.uri === 'capewise://suburbs/Sea%20Point'),
        'live capewise://suburbs list should still return live valuation roll suburbs',
      );

      // Live template reads by ERF number work even when list is empty
      const parcelRes = await liveConn.client.readResource({ uri: 'capewise://parcels/88421' });
      const parcelJson = JSON.parse((parcelRes.contents[0] as { text: string }).text);
      assert.equal(parcelJson.parcel.erfNumber, '88421');
      assert.equal(parcelJson.parcel.provenance, 'cct-remote-unverified');
      assert.equal(parcelJson.isDemoFixture, undefined);

      const dossierRes = await liveConn.client.readResource({ uri: 'capewise://dossiers/88421' });
      const dossierJson = JSON.parse((dossierRes.contents[0] as { text: string }).text);
      assert.equal(dossierJson.dossier.propertyIdentity.erfNumber, '88421');
      assert.equal(dossierJson.isDemoFixture, undefined);

      const suburbRes = await liveConn.client.readResource({ uri: 'capewise://suburbs/Sea%20Point' });
      const suburbJson = JSON.parse((suburbRes.contents[0] as { text: string }).text);
      assert.equal(suburbJson.suburb.suburb, 'Sea Point');
      assert.equal(suburbJson.provenance, 'coct-valuation-roll');
    } finally {
      await liveConn.close();
    }

    // When live endpoints fail or return empty in production, all three templates reject with InvalidParams
    const emptyConn = await connectClient({
      searchParcels: async () => ({ type: 'FeatureCollection', features: [] }),
      getSuburbList: async () => {
        throw new Error('Valuation roll unavailable');
      },
    });
    try {
      const { resources } = await emptyConn.client.listResources();
      assert.ok(
        !resources.some((r) => r.uri.startsWith('capewise://suburbs/')),
        'capewise://suburbs/{suburb} must not list fallback demo suburbs in production',
      );

      for (const uri of [
        'capewise://parcels/1029',
        'capewise://dossiers/1029',
        'capewise://suburbs/Cafda%20Village',
      ]) {
        await assert.rejects(
          async () => {
            await emptyConn.client.readResource({ uri });
          },
          (err: unknown) => err instanceof McpError && err.code === ErrorCode.InvalidParams,
          `${uri} must reject with InvalidParams when live lookup misses in production`,
        );
      }
    } finally {
      await emptyConn.close();
    }
  });
});

describe('MCP explicit demo mode (isSyntheticSeedHydrationAllowed = true)', () => {
  it('attaches canonical DEMO_FIXTURE_CADASTRE and synthetic_seed provenance on all fallback surfaces', async () => {
    process.env.CAPEWISE_DEMO_MODE = 'true';

    const demoConn = await connectClient({
      queryParcelsByCoords: async () => ({ type: 'FeatureCollection', features: [] }),
      searchParcels: async () => ({ type: 'FeatureCollection', features: [] }),
      getSuburbList: async () => [],
    });

    try {
      // 1. parcel_lookup fallback
      const lookupRes = await demoConn.client.callTool({
        name: 'parcel_lookup',
        arguments: { erfNo: '1029' },
      });
      const lookupPayload = JSON.parse((lookupRes.content as Array<{ text: string }>)[0].text);
      const lookupProps = lookupPayload.content?.[0]?.data?.properties;
      assert.equal(lookupProps?.provenance, 'DEMO_FIXTURE_CADASTRE');
      assert.equal(lookupProps?.recordProvenance, 'synthetic_seed');
      assert.equal(lookupProps?.status, 'demo');
      assert.equal(lookupProps?.isDemoFixture, true);

      // 2. search_parcels fallback
      const searchRes = await demoConn.client.callTool({
        name: 'search_parcels',
        arguments: { query: '1029' },
      });
      const searchPayload = JSON.parse((searchRes.content as Array<{ text: string }>)[0].text);
      assert.equal(searchPayload.matchCount, 1);
      assert.equal(searchPayload.parcels[0].provenance, 'DEMO_FIXTURE_CADASTRE');
      assert.equal(searchPayload.parcels[0].recordProvenance, 'synthetic_seed');
      assert.equal(searchPayload.parcels[0].status, 'demo');
      assert.equal(searchPayload.parcels[0].isDemoFixture, true);

      // 3. get_property_dossier by erfNumber fallback
      const dossierRes = await demoConn.client.callTool({
        name: 'get_property_dossier',
        arguments: { erfNumber: '1029' },
      });
      const dossierPayload = JSON.parse((dossierRes.content as Array<{ text: string }>)[0].text);
      assert.equal(dossierPayload.provenance, 'DEMO_FIXTURE_CADASTRE');
      assert.equal(dossierPayload.recordProvenance, 'synthetic_seed');
      assert.equal(dossierPayload.status, 'demo');
      assert.equal(dossierPayload.isDemoFixture, true);
      assert.equal(dossierPayload.dossier.propertyIdentity.erfNumber, '1029');

      // 4. Resource listings include demo fixtures in explicit demo mode
      const { resources } = await demoConn.client.listResources();
      assert.ok(resources.some((r) => r.uri === 'capewise://parcels/1029'));
      assert.ok(resources.some((r) => r.uri === 'capewise://dossiers/1029'));
      assert.ok(resources.some((r) => r.uri.startsWith('capewise://suburbs/')));

      // 5. Resource reads attach canonical demo provenance
      const parcelRes = await demoConn.client.readResource({ uri: 'capewise://parcels/1029' });
      const parcelJson = JSON.parse((parcelRes.contents[0] as { text: string }).text);
      assert.equal(parcelJson.parcel.provenance, 'DEMO_FIXTURE_CADASTRE');
      assert.equal(parcelJson.parcel.recordProvenance, 'synthetic_seed');
      assert.equal(parcelJson.parcel.status, 'demo');
      assert.equal(parcelJson.parcel.isDemoFixture, true);

      const dossierResourceRes = await demoConn.client.readResource({ uri: 'capewise://dossiers/1029' });
      const dossierResourceJson = JSON.parse((dossierResourceRes.contents[0] as { text: string }).text);
      assert.equal(dossierResourceJson.provenance, 'DEMO_FIXTURE_CADASTRE');
      assert.equal(dossierResourceJson.recordProvenance, 'synthetic_seed');
      assert.equal(dossierResourceJson.status, 'demo');
      assert.equal(dossierResourceJson.isDemoFixture, true);

      const suburbResourceRes = await demoConn.client.readResource({
        uri: `capewise://suburbs/${encodeURIComponent('Cafda Village')}`,
      });
      const suburbResourceJson = JSON.parse((suburbResourceRes.contents[0] as { text: string }).text);
      assert.equal(suburbResourceJson.provenance, 'DEMO_FIXTURE_CADASTRE');
      assert.equal(suburbResourceJson.recordProvenance, 'synthetic_seed');
      assert.equal(suburbResourceJson.status, 'demo');
      assert.equal(suburbResourceJson.isDemoFixture, true);
      assert.equal(suburbResourceJson.suburb.provenance, 'DEMO_FIXTURE_CADASTRE');
      assert.equal(suburbResourceJson.suburb.recordProvenance, 'synthetic_seed');
    } finally {
      await demoConn.close();
    }
  });
});
