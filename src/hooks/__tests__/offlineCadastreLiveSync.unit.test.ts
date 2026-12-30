/**
 * ============================================================
 * FILE: src/hooks/__tests__/offlineCadastreLiveSync.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying live-synced offline cadastre provenance,
 *   OmniSearchPalette confidence tier & source label mapping,
 *   cadastreHydrationWorker live batch validation, viewport hydration
 *   at zoom >= 14 via /api/cct-cadastre, and useCadastreComparables
 *   seed exclusion + Phase 2 live neighbor hydration.
 *
 * RESPONSIBILITIES:
 *   - Verify cached offline records map to DataConfidenceTier.ESTIMATED
 *     with 'Cached CoCT Cadastre' and demo/synthetic seeds map to UNAVAILABLE.
 *   - Verify cadastreHydrationWorker validates Cape Town BBox coordinates,
 *     drops Null Island, stamps live_synced_cache provenance, caps batch size,
 *     and echoes requestId.
 *   - Verify hydrateViewportCadastreBBox skips zoom < 14 and invalid bboxes,
 *     queries /api/cct-cadastre with upstream=parcels&outSR=4326, and hydrates
 *     real parcels into offlineCadastreService.
 *   - Verify useCadastreComparables never injects CORE_CAPE_TOWN_SEED_FIXTURES
 *     and writes Phase 2 CoCT FeatureServer neighbors into offlineCadastreService.
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test discovered by `npm run test:discover`.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { DataConfidenceTier } from '@/types/confidence';
import {
  resolveSearchHitConfidence,
  isDemoFixtureHit,
  isCachedOfflineHit,
} from '@/components/search/OmniSearchPalette';
import { handleWorkerMessage } from '@/workers/cadastreHydrationWorker';
import {
  clearOfflineCadastre,
  forceInMemoryFallback,
  getOfflineCadastreStats,
  getOfflineRecordById,
  OfflineCadastreRecordProvenance,
  resetOfflineCachePolicy,
} from '@/services/offlineCadastreService';
import {
  buildViewportCadastreProxyUrl,
  hydrateViewportCadastreBBox,
  isValidViewportBBox,
  MIN_VIEWPORT_HYDRATION_ZOOM,
} from '@/hooks/useViewportCadastreHydration';
import { useCadastreComparables } from '@/hooks/useCadastreComparables';

describe('Offline cadastre live sync & truthful provenance', () => {
  afterEach(async () => {
    resetOfflineCachePolicy();
    forceInMemoryFallback(false);
    await clearOfflineCadastre();
  });

  it('OmniSearchPalette maps cached offline hits to ESTIMATED (Cached CoCT Cadastre) and demo/synthetic seeds to UNAVAILABLE', () => {
    const cachedHit = {
      id: 'cct-55101',
      erfNumber: '55101',
      isOffline: true,
      _isInstantCadastre: true,
      status: 'cached_offline',
      recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
      sg26Code: 'C01600070005510100000',
    };
    assert.equal(isCachedOfflineHit(cachedHit), true);
    assert.equal(isDemoFixtureHit(cachedHit), false);
    const cachedConf = resolveSearchHitConfidence(cachedHit);
    assert.equal(cachedConf.tier, DataConfidenceTier.ESTIMATED);
    assert.equal(cachedConf.source, 'Cached CoCT Cadastre');

    const syntheticSeedHit = {
      id: 'wcgp-1029',
      erfNumber: '1029',
      isOffline: true,
      status: 'demo',
      recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
      sg26Code: 'C01600070000102900000',
    };
    assert.equal(isDemoFixtureHit(syntheticSeedHit), true);
    assert.equal(isCachedOfflineHit(syntheticSeedHit), false);
    const seedConf = resolveSearchHitConfidence(syntheticSeedHit);
    assert.equal(seedConf.tier, DataConfidenceTier.UNAVAILABLE);
    assert.notEqual(seedConf.tier, DataConfidenceTier.VERIFIED);

    const liveHit = {
      id: 'cct-88001',
      erfNumber: '88001',
      status: 'live',
      sg26Code: 'C01600070008800100000',
    };
    const liveConf = resolveSearchHitConfidence(liveHit);
    assert.equal(liveConf.tier, DataConfidenceTier.VERIFIED);
    assert.equal(liveConf.source, 'CoCT Cadastre');
  });

  it('cadastreHydrationWorker validates live batches, drops Null Island, stamps provenance, and enforces maxRecords', () => {
    const messages: any[] = [];
    const syncedAt = 1_760_000_000_000;

    handleWorkerMessage(
      {
        type: 'HYDRATE_BATCH',
        payload: {
          requestId: 'req-live-42',
          shardKey: 'viewport:test',
          suburb: 'Green Point',
          recordProvenance: 'live_synced_cache',
          syncedAt,
          maxRecords: 1,
          records: [
            { id: 'bad-null', center: { lng: 0, lat: 0 } },
            { id: 'bad-jhb', center: { lng: 28.04, lat: -26.20 } },
            {
              id: 'cct-gp-1',
              center: { lng: 18.411, lat: -33.908 },
              coordinates: [[[18.4109, -33.9079], [18.4111, -33.9079], [18.4111, -33.9081], [18.4109, -33.9079]]],
            },
            {
              id: 'cct-gp-2',
              center: { lng: 18.412, lat: -33.907 },
            },
          ],
        },
      },
      (msg) => messages.push(msg)
    );

    const complete = messages.find((m) => m.type === 'HYDRATION_COMPLETE');
    assert.ok(complete, 'Worker must emit HYDRATION_COMPLETE');
    assert.equal(complete.requestId, 'req-live-42');
    assert.equal(complete.validCount, 1, 'maxRecords cap must bound validated output to 1');
    assert.equal(complete.records[0].id, 'cct-gp-1');
    assert.equal(complete.records[0].recordProvenance, 'live_synced_cache');
    assert.equal(complete.records[0].syncedAt, syncedAt);
  });

  it('hydrateViewportCadastreBBox gates zoom >= 14, validates Cape Town bbox, queries /api/cct-cadastre, and hydrates IndexedDB', async () => {
    forceInMemoryFallback(true);
    await clearOfflineCadastre();

    const validBBox: [number, number, number, number] = [18.408, -33.911, 18.414, -33.905];
    assert.equal(isValidViewportBBox(validBBox), true);
    assert.equal(isValidViewportBBox([-0.01, -0.01, 0.01, 0.01]), false, 'Must reject Null Island bbox');

    let fetchCalls = 0;
    let lastUrl = '';
    const mockFetch = (async (input: RequestInfo | URL) => {
      fetchCalls += 1;
      lastUrl = String(input);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 30011,
              geometry: {
                type: 'Polygon',
                coordinates: [[[18.410, -33.908], [18.411, -33.908], [18.411, -33.909], [18.410, -33.909], [18.410, -33.908]]],
              },
              properties: {
                OBJECTID: 30011,
                PRTY_NMBR: '30011',
                STR_NAME: 'Somerset',
                ADR_NO: '88',
                LU_STR_NAME_TYPE: 'Road',
                OFC_SBRB_NAME: 'Green Point',
                ZONING: 'GR4',
                Shape__Area: 740,
              },
            },
          ],
        }),
      } as Response;
    }) as typeof fetch;

    // Below zoom 14 -> must skip network call
    const belowZoomCount = await hydrateViewportCadastreBBox(validBBox, MIN_VIEWPORT_HYDRATION_ZOOM - 1, {
      fetcher: mockFetch,
      useWorker: false,
      apiBaseUrl: 'http://localhost:3000',
    });
    assert.equal(belowZoomCount, 0);
    assert.equal(fetchCalls, 0);

    // At zoom 14 -> must call /api/cct-cadastre with upstream=parcels&outSR=4326 and hydrate record
    const expectedUrl = buildViewportCadastreProxyUrl(validBBox, { apiBaseUrl: 'http://localhost:3000' });
    assert.ok(expectedUrl.includes('/api/cct-cadastre/query?'));
    assert.ok(expectedUrl.includes('upstream=parcels'));
    assert.ok(expectedUrl.includes('outSR=4326'));
    const expectedOutFields = new URL(expectedUrl).searchParams.get('outFields')?.split(',') ?? [];
    assert.equal(expectedOutFields.includes('TAG_VALUE'), false, 'Viewport hydration must not request nonexistent TAG_VALUE');
    assert.ok(expectedOutFields.includes('PRTY_NMBR'), 'Viewport hydration must request PRTY_NMBR');
    assert.ok(expectedOutFields.includes('OFC_SBRB_NAME'), 'Viewport hydration must request OFC_SBRB_NAME');
    assert.ok(expectedOutFields.includes('Shape__Area'), 'Viewport hydration must request Shape__Area');

    const hydratedCount = await hydrateViewportCadastreBBox(validBBox, MIN_VIEWPORT_HYDRATION_ZOOM, {
      fetcher: mockFetch,
      useWorker: false,
      apiBaseUrl: 'http://localhost:3000',
    });
    assert.equal(fetchCalls, 1);
    assert.ok(lastUrl.includes('/api/cct-cadastre/query?'));
    assert.equal(hydratedCount, 1);

    // HTTP 200 ArcGIS error envelope must reject rather than silently returning 0
    const errorFetch = (async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({
          error: {
            code: 400,
            message: 'Unable to complete operation.',
            details: ["'outFields' parameter is invalid"],
          },
        }),
      }) as Response) as typeof fetch;

    await assert.rejects(
      () =>
        hydrateViewportCadastreBBox(validBBox, MIN_VIEWPORT_HYDRATION_ZOOM, {
          fetcher: errorFetch,
          useWorker: false,
          apiBaseUrl: 'http://localhost:3000',
        }),
      /ArcGIS query error \(400\)/
    );

    const stored = await getOfflineRecordById('cct-30011');
    assert.ok(stored, 'Viewport parcel must be persisted in offline cadastre');
    assert.equal(stored.recordProvenance, OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE);
    assert.equal(typeof stored.syncedAt, 'number');
  });

  it('useCadastreComparables excludes CORE_CAPE_TOWN_SEED_FIXTURES and hydrates Phase 2 live CoCT neighbors into IndexedDB', async () => {
    forceInMemoryFallback(true);
    await clearOfflineCadastre();

    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/app/map',
    });
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

    let remoteRequestedUrl = '';
    const mockRemoteFetcher = (async (input: RequestInfo | URL) => {
      remoteRequestedUrl = String(input);
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4121, -33.9078] },
              properties: {
                SL_LAND_PRCL_KEY: '88201',
                PRTY_NMBR: '88201',
                ZONING: 'GR4',
                STR_NAME: 'High Level',
                ADR_NO: '14',
                OFC_SBRB_NAME: 'Green Point',
                Shape__Area: 650,
              },
            },
          ],
        }),
      } as Response;
    }) as typeof fetch;

    let observedIds: string[] = [];
    const Probe: React.FC = () => {
      const res = useCadastreComparables({
        subject: {
          id: 'cct-99000',
          erfNumber: '99000',
          coordinates: [18.411, -33.908],
          areaSqm: 700,
          zoning: 'GR4',
          suburb: 'Green Point',
          municipalValuationZar: 5_000_000,
        },
        radiusKm: 2,
        zoningMatchOnly: false,
        remoteFetcher: mockRemoteFetcher,
      });
      observedIds = res.comparables.map((c) => c.id);
      return null;
    };

    const container = dom.window.document.getElementById('root')!;
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(React.createElement(Probe));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });

      // Must never inject static seed fixture wcgp-2045 (Green Point)
      assert.equal(observedIds.includes('wcgp-2045'), false, 'Must not inject CORE_CAPE_TOWN_SEED_FIXTURES');
      assert.ok(observedIds.includes('cct-88201'), 'Must return live CoCT spatial neighbor');
      const remoteOutFields = new URL(remoteRequestedUrl, 'http://localhost').searchParams.get('outFields')?.split(',') ?? [];
      assert.ok(remoteOutFields.includes('Shape__Area'), 'Spatial neighbor query must request Shape__Area');
      assert.equal(remoteOutFields.includes('SHAPE_Area'), false, 'Spatial neighbor query must not request nonexistent SHAPE_Area');

      // Phase 2 live neighbor must be hydrated back into offlineCadastreService
      const stats = await getOfflineCadastreStats();
      assert.equal(stats.recordCount, 1);
      const cachedNeighbor = await getOfflineRecordById('cct-88201');
      assert.ok(cachedNeighbor, 'Live neighbor must be written through to offline cadastre');
      assert.equal(cachedNeighbor.recordProvenance, OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE);
      assert.equal(typeof cachedNeighbor.syncedAt, 'number');
    } finally {
      await act(async () => {
        root.unmount();
      });
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
