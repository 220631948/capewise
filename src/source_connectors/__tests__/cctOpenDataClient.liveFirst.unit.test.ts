/**
 * ============================================================
 * FILE: src/source_connectors/__tests__/cctOpenDataClient.liveFirst.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying live-first routing, demo fixture gating behind
 *   `isSyntheticSeedHydrationAllowed()`, explicit provenance stamping on
 *   `CADASTRE_PARCELS_STORE` fallbacks, and fail-closed rejection by
 *   `geoJsonFeaturesToCadastreSeeds` and `hydrateLiveCadastreRecords`.
 *
 * RESPONSIBILITIES:
 *   - Verify all 13 common Cape Town search queries hit live ArcGIS endpoints
 *     in production mode and never return synthetic `CADASTRE_PARCELS_STORE` fixtures.
 *   - Verify `getLiveErfRecord` inside all 6 `0.015`-degree fixture boxes queries
 *     live parcel and zoning FeatureServers first in production mode.
 *   - Verify `getLiveErfRecordById` and `resolveParcelByErf` query live first
 *     and never fall back to `CADASTRE_PARCELS_STORE` in production mode.
 *   - Verify demo mode fallback features carry `DEMO_FIXTURE_CADASTRE`,
 *     `SYNTHETIC_SEED`, and `isDemoFixture: true`, and are rejected by
 *     `geoJsonFeaturesToCadastreSeeds` and `hydrateLiveCadastreRecords`.
 *
 * ARCHITECTURE ROLE:
 *   Regression suite protecting production cadastre truthfulness in
 *   `src/source_connectors/cctOpenDataClient.ts`.
 *
 * KEY ELEMENTS:
 *   - searchCCTParcels, getLiveErfRecord, getLiveErfRecordById, resolveParcelByErf
 *   - geoJsonFeaturesToCadastreSeeds, hydrateLiveCadastreRecords
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../cctOpenDataClient
 *   - ../../services/offlineCadastreService
 *
 * DATA FLOW:
 *   Input: Mocked globalThis.fetch responses and production/demo env flags
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created live-first routing and demo-gating unit test suite.
 *
 * AI AGENT NOTES:
 *   - Always restore `globalThis.fetch`, `process.env.CAPEWISE_DEMO_MODE`, and
 *     `process.env.API_BASE_URL` in `afterEach` and call `clearCctConnectorCaches()`.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  clearCctConnectorCaches,
  getLiveErfRecord,
  getLiveErfRecordById,
  resolveParcelByErf,
  searchCCTParcels,
} from '../cctOpenDataClient.ts';
import {
  CADASTRE_PARCELS_STORE,
  CADASTRE_PARCELS_STORE_PROVENANCE,
} from '../../fixtures/cadastreDemoFixtures.ts';
import {
  clearOfflineCadastre,
  geoJsonFeaturesToCadastreSeeds,
  getOfflineCadastreStats,
  hydrateLiveCadastreRecords,
  isSyntheticSeedHydrationAllowed,
  OfflineCadastreRecordProvenance,
} from '../../services/offlineCadastreService.ts';

const VERIFIED_HIJACK_QUERIES = [
  'Claremont',
  'Green Point',
  'Woodstock',
  'Rondebosch',
  'Retreat',
  'Cape Town',
  'Main Road',
  '12',
  '42',
  '80',
  '180',
  '240',
  '5',
] as const;

const origFetch = globalThis.fetch;
const origDemoMode = process.env.CAPEWISE_DEMO_MODE;
const origApiBase = process.env.VITE_API_BASE_URL;

function makeLiveParcelResponse(objectId: number, erfNumber: string, suburb: string, lng: number, lat: number) {
  return new Response(
    JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: objectId,
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [lng - 0.0002, lat - 0.0002],
                [lng + 0.0002, lat - 0.0002],
                [lng + 0.0002, lat + 0.0002],
                [lng - 0.0002, lat + 0.0002],
                [lng - 0.0002, lat - 0.0002],
              ],
            ],
          },
          properties: {
            OBJECTID: objectId,
            PRTY_NMBR: erfNumber,
            OFC_SBRB_NAME: suburb,
            STR_NAME: 'LIVE MUNICIPAL',
            ADR_NO: '99',
            LU_STR_NAME_TYPE: 'ROAD',
            ZONING: 'Single Residential 1 (SR1)',
            Shape__Area: 615,
          },
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

function makeEmptyGeoJsonResponse() {
  return new Response(
    JSON.stringify({ type: 'FeatureCollection', features: [] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

describe('cctOpenDataClient live-first routing & demo fixture gating', () => {
  beforeEach(async () => {
    clearCctConnectorCaches();
    await clearOfflineCadastre();
    delete process.env.CAPEWISE_DEMO_MODE;
    process.env.VITE_API_BASE_URL = 'https://api.capewise.test';
  });

  afterEach(async () => {
    globalThis.fetch = origFetch;
    if (origDemoMode === undefined) delete process.env.CAPEWISE_DEMO_MODE;
    else process.env.CAPEWISE_DEMO_MODE = origDemoMode;
    if (origApiBase === undefined) delete process.env.VITE_API_BASE_URL;
    else process.env.VITE_API_BASE_URL = origApiBase;
    clearCctConnectorCaches();
    await clearOfflineCadastre();
  });

  it('queries live ArcGIS FeatureServer for all 13 common queries in production mode and never returns CADASTRE_PARCELS_STORE fixtures', async () => {
    assert.equal(isSyntheticSeedHydrationAllowed(), false);

    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return makeEmptyGeoJsonResponse();
    }) as typeof fetch;

    for (const term of VERIFIED_HIJACK_QUERIES) {
      const beforeCount = requestedUrls.length;
      const res = await searchCCTParcels(term);
      assert.equal(
        requestedUrls.length,
        beforeCount + 1,
        `Expected live ArcGIS fetch for production query "${term}"`
      );
      assert.equal(
        res.features.length,
        0,
        `Production query "${term}" must never return CADASTRE_PARCELS_STORE fixture when live is empty`
      );
    }
  });

  it('queries live parcel and zoning FeatureServers inside all 6 fixture coordinate boxes in production mode', async () => {
    assert.equal(isSyntheticSeedHydrationAllowed(), false);

    for (const fixture of CADASTRE_PARCELS_STORE) {
      const requestedUrls: string[] = [];
      // Click offset inside the 0.015-degree box around each fixture center
      const clickLng = fixture.center.lng + 0.005;
      const clickLat = fixture.center.lat - 0.005;

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.includes('Zoning') || url.includes('zoning')) {
          return new Response(
            JSON.stringify({
              type: 'FeatureCollection',
              features: [
                {
                  type: 'Feature',
                  geometry: { type: 'Point', coordinates: [clickLng, clickLat] },
                  properties: { INT_ZONE_DESC: 'General Residential 2 (GR2)' },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return makeLiveParcelResponse(990000 + fixture.objectId, '77777', fixture.suburb, clickLng, clickLat);
      }) as typeof fetch;

      const record = await getLiveErfRecord(clickLng, clickLat);
      assert.ok(record, `Expected live record for box around ${fixture.id}`);
      assert.equal(record.status, 'live', `Expected live status, not demo fixture, near ${fixture.id}`);
      assert.equal(record.erfNumber, '77777');
      assert.ok(
        requestedUrls.length >= 2,
        `Expected both parcel and zoning FeatureServer queries near ${fixture.id}, got ${requestedUrls.length}`
      );
    }

    // When live returns empty in production mode, getLiveErfRecord must return null (never a demo fixture)
    clearCctConnectorCaches();
    globalThis.fetch = (async () => makeEmptyGeoJsonResponse()) as typeof fetch;
    const emptyRec = await getLiveErfRecord(
      CADASTRE_PARCELS_STORE[0].center.lng,
      CADASTRE_PARCELS_STORE[0].center.lat
    );
    assert.equal(emptyRec, null, 'Production mode must return null when live FeatureServers return empty');
  });

  it('routes getLiveErfRecordById and resolveParcelByErf live-first and blocks Tier-2 fallback in production mode', async () => {
    assert.equal(isSyntheticSeedHydrationAllowed(), false);

    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      return makeEmptyGeoJsonResponse();
    }) as typeof fetch;

    const byId = await getLiveErfRecordById('1029');
    assert.ok(fetchCount >= 1, 'getLiveErfRecordById must query live FeatureServer first');
    assert.equal(byId, null, 'getLiveErfRecordById must not return CADASTRE_PARCELS_STORE in production mode');

    let searchCalled = false;
    const resolvedEmpty = await resolveParcelByErf('1029', {
      searchFn: async () => {
        searchCalled = true;
        return { type: 'FeatureCollection', features: [] };
      },
    });
    assert.equal(searchCalled, true, 'resolveParcelByErf must call searchFn first');
    assert.equal(
      resolvedEmpty,
      null,
      'resolveParcelByErf must not fall back to CADASTRE_PARCELS_STORE in production mode'
    );
  });

  it('keeps live connector live-only even in demo mode and rejects demo-stamped features/seeds from live offline cache', async () => {
    process.env.CAPEWISE_DEMO_MODE = 'true';
    assert.equal(isSyntheticSeedHydrationAllowed(), true);

    globalThis.fetch = (async () => makeEmptyGeoJsonResponse()) as typeof fetch;

    // Live connector functions never serve CADASTRE_PARCELS_STORE fixtures even in demo mode
    const searchRes = await searchCCTParcels('Claremont');
    assert.equal(searchRes.features.length, 0);

    const demoCoordRec = await getLiveErfRecord(18.4650, -33.9840);
    assert.equal(demoCoordRec, null);

    // Explicit tier2Store injection on resolveParcelByErf still resolves with explicit demo provenance
    const explicitResolved = await resolveParcelByErf('5890', {
      tier2Store: CADASTRE_PARCELS_STORE,
      searchFn: async () => ({ type: 'FeatureCollection', features: [] }),
    });
    assert.ok(explicitResolved);
    assert.equal(explicitResolved.provenance, CADASTRE_PARCELS_STORE_PROVENANCE);
    assert.equal(explicitResolved.isDemoFixture, true);

    // Fail-closed guard: geoJsonFeaturesToCadastreSeeds must reject demo-stamped features
    const syntheticFeature = {
      type: 'Feature',
      id: 5890,
      geometry: { type: 'Point', coordinates: [18.4650, -33.9840] },
      properties: {
        OBJECTID: 5890,
        PRTY_NMBR: '5890',
        OFC_SBRB_NAME: 'Claremont',
        dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
        recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
        isDemoFixture: true,
      },
    };
    const seeds = geoJsonFeaturesToCadastreSeeds([syntheticFeature]);
    assert.equal(seeds.length, 0, 'Demo fallback features must never convert to LIVE_SYNCED_CACHE seeds');

    // Fail-closed guard: hydrateLiveCadastreRecords must reject synthetic-tagged seeds
    const hydratedCount = await hydrateLiveCadastreRecords(
      [
        {
          id: 'cct-5890',
          objectId: 5890,
          erfNumber: '5890',
          suburb: 'Claremont',
          address: '240 Main Road, Claremont',
          zoningCode: 'GB5',
          center: { lng: 18.4650, lat: -33.9840 },
          dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
          recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
          isDemoFixture: true,
        },
      ],
      { useWorker: false }
    );
    assert.equal(hydratedCount, 0);
    assert.equal((await getOfflineCadastreStats()).recordCount, 0);
  });
});
