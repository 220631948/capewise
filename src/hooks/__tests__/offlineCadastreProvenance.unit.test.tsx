/**
 * ============================================================
 * FILE: src/hooks/__tests__/offlineCadastreProvenance.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying truthful offline cache provenance, online-first
 *   fetchErfDetails ordering, OmniSearchPalette confidence badge tiers, and
 *   zero synthetic fixture pollution in useCadastreComparables.
 *
 * RESPONSIBILITIES:
 *   - Verify OmniSearchPalette extractConfidenceTier / extractConfidenceSource
 *     never map offline_cadastre / isOffline / _isInstantCadastre hits to
 *     DataConfidenceTier.VERIFIED or 'CoCT Cadastre'.
 *   - Verify useCadastreComparables returns zero synthetic fixtures when the
 *     offline cadastre store is empty and triggers Phase 2 remote lookup.
 *   - Verify useErfSearch.searchSuggestions emits 'cached_offline' (never
 *     'statutory_verified') for offline cadastre hits.
 *   - Verify useErfSearch.fetchErfDetails hits live CoCT lookup before
 *     getOfflineRecordById when online and persists live results as 'live_cache'.
 *
 * ARCHITECTURE ROLE:
 *   Regression suite discovered by `npm run test:discover` and `npm run gates`.
 *
 * KEY ELEMENTS:
 *   - extractConfidenceTier, extractConfidenceSource, isOfflineCadastreHit
 *   - useCadastreComparables, useErfSearch
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/search/OmniSearchPalette
 *   - @/hooks/useCadastreComparables, @/hooks/useErfSearch
 *   - @/services/offlineCadastreService, @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input: Mocked DOM/fetch responses and hydrated offline cadastre records
 *   Output: Node test runner pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created regression test suite for synthetic seed gating and
 *     truthful cache provenance across search and comparables.
 *
 * AI AGENT NOTES:
 *   - Always clearOfflineCadastre() in afterEach so tests stay isolated.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  clearOfflineCadastre,
  forceInMemoryFallback,
  getOfflineRecordById,
  hydrateCadastreRecords,
} from '@/services/offlineCadastreService';
import {
  extractConfidenceSource,
  extractConfidenceTier,
  isOfflineCadastreHit,
} from '@/components/search/OmniSearchPalette';
import {
  useCadastreComparables,
  type UseCadastreComparablesResult,
} from '@/hooks/useCadastreComparables';
import { DataConfidenceTier } from '@/types/confidence';

async function withDom(run: (dom: JSDOM, container: HTMLElement) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  try {
    await run(dom, container);
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).fetch = prevFetch;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('Offline cadastre truthful provenance & zero synthetic seeding', () => {
  afterEach(async () => {
    forceInMemoryFallback(false);
    await clearOfflineCadastre();
  });

  it('OmniSearchPalette maps offline cadastre hits to ESTIMATED + Cached Cadastre even when sg26Code is present', () => {
    const offlineVariants = [
      { id: 'cct-1029', isOffline: true, sg26Code: 'C0160000000010290000000000' },
      { id: 'cct-1030', _isInstantCadastre: true, sg26Code: 'C0160000000010300000000000' },
      { id: 'cct-1031', provenance: 'offline_cadastre', sg26Code: 'C0160000000010310000000000' },
      { id: 'cct-1032', properties: { isOfflineCadastre: true }, sg26Code: 'C0160000000010320000000000' },
      { id: 'cct-1033', status: 'cached_offline', sg26Code: 'C0160000000010330000000000' },
    ];

    for (const hit of offlineVariants) {
      assert.equal(isOfflineCadastreHit(hit), true);
      assert.equal(
        extractConfidenceTier(hit),
        DataConfidenceTier.ESTIMATED,
        `Offline hit ${hit.id} must never map to VERIFIED`
      );
      assert.equal(
        extractConfidenceSource(hit),
        'Cached CoCT Cadastre',
        `Offline hit ${hit.id} must report source 'Cached CoCT Cadastre'`
      );
    }

    const liveHit = {
      id: 'cct-5555',
      status: 'live',
      sg26Code: 'C0160000000055550000000000',
    };
    assert.equal(isOfflineCadastreHit(liveHit), false);
    assert.equal(extractConfidenceTier(liveHit), DataConfidenceTier.VERIFIED);
    assert.equal(extractConfidenceSource(liveHit), 'CoCT Cadastre');

    const googleHit = { id: 'gp-1', _isGooglePlace: true };
    assert.equal(extractConfidenceTier(googleHit), DataConfidenceTier.ESTIMATED);
    assert.equal(extractConfidenceSource(googleHit), 'Google Places');
  });

  it('useCadastreComparables returns zero synthetic fixtures when offline store is empty', async () => {
    forceInMemoryFallback(true);
    await clearOfflineCadastre();

    let remoteCalls = 0;
    const mockRemoteFetcher = (async () => {
      remoteCalls += 1;
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ type: 'FeatureCollection', features: [] }),
      } as Response;
    }) as typeof fetch;

    await withDom(async (_dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);
      let latest!: UseCadastreComparablesResult;

      const Harness: React.FC = () => {
        latest = useCadastreComparables({
          subject: {
            id: 'cct-99001',
            erfNumber: '99001',
            coordinates: [18.411, -33.908],
            areaSqm: 720,
            zoning: 'GR4',
            suburb: 'Green Point',
            municipalValuationZar: 4_850_000,
          },
          radiusKm: 5.0,
          zoningMatchOnly: false,
          remoteFetcher: mockRemoteFetcher,
        });
        return null;
      };

      try {
        await act(async () => {
          root.render(React.createElement(Harness));
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 30));
        });

        assert.equal(latest.comparables.length, 0, 'Must return zero synthetic fixtures when offline store is empty');
        assert.ok(remoteCalls >= 1, 'Phase 2 remote CoCT query must execute cleanly');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('useErfSearch emits cached_offline status for offline hits and runs live fetch before offline cache when online', async () => {
    forceInMemoryFallback(true);
    await clearOfflineCadastre();

    // Pre-populate offline cadastre with a cached record for cct-888111
    await hydrateCadastreRecords(
      [
        {
          id: 'cct-888111',
          objectId: 888111,
          erfNumber: '888111',
          suburb: 'Green Point',
          address: '10 Stale Cache Road, Green Point',
          zoningCode: 'GR4',
          center: { lng: 18.411, lat: -33.908 },
        },
      ],
      { recordOrigin: 'live_cache' }
    );

    await withDom(async (_dom, container) => {
      const [{ createRoot }, { useErfSearch }, { AuthContext }] = await Promise.all([
        import('react-dom/client'),
        import('../useErfSearch'),
        import('@/contexts/AuthContext'),
      ]);

      let liveFetchCalled = false;
      let liveSearchEnabled = false;
      (globalThis as Record<string, unknown>).fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (liveSearchEnabled && (url.includes('888111') || url.includes('OBJECTID') || url.includes('FeatureServer'))) {
          liveFetchCalled = true;
          return new Response(
            JSON.stringify({
              type: 'FeatureCollection',
              features: [
                {
                  type: 'Feature',
                  id: 888111,
                  geometry: {
                    type: 'Polygon',
                    coordinates: [[
                      [18.4108, -33.9078],
                      [18.4112, -33.9078],
                      [18.4112, -33.9082],
                      [18.4108, -33.9082],
                      [18.4108, -33.9078],
                    ]],
                  },
                  properties: {
                    OBJECTID: 888111,
                    TAG_VALUE: '888111',
                    Town_name: 'Green Point',
                    MUNICNAME: 'City of Cape Town',
                    ADRS_STRT_NO: '10',
                    ADRS_STRT_NAME: 'Live Municipal Road',
                    ADRS_SBRB: 'Green Point',
                    ZONING: 'GR4',
                    MARKET_VALUATION: 5200000,
                    Shape__Area: 680,
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ features: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const root = createRoot(container);
      let hookApi!: ReturnType<typeof useErfSearch>;

      const Harness: React.FC = () => {
        hookApi = useErfSearch();
        return null;
      };

      try {
        await act(async () => {
          root.render(
            React.createElement(
              AuthContext.Provider,
              {
                value: {
                  user: null,
                  loading: false,
                  claims: null,
                  signOut: async () => undefined,
                } as any,
              },
              React.createElement(Harness)
            )
          );
        });

        // 1. searchSuggestions must emit cached_offline (never statutory_verified) for offline hits
        await act(async () => {
          await hookApi.searchSuggestions('888111');
        });
        const offlineSuggestion = hookApi.results.find((r) => r.id === 'cct-888111');
        assert.ok(offlineSuggestion, 'Expected offline suggestion for 888111');
        assert.equal(offlineSuggestion.status, 'cached_offline');
        assert.notEqual(offlineSuggestion.status, 'statutory_verified');

        // 2. Online fetchErfDetails must hit live CoCT lookup before offline cache and record live_cache
        liveSearchEnabled = true;
        let fetched: any = null;
        await act(async () => {
          fetched = await hookApi.fetchErfDetails('cct-888111');
        });
        assert.equal(liveFetchCalled, true, 'Online fetchErfDetails must hit live CoCT endpoint before offline cache');
        assert.ok(fetched, 'Expected live fetched parcel');
        assert.equal(fetched.status, 'live');
        assert.ok(String(fetched.address).includes('Live Municipal Road'));

        const cachedInOffline = await getOfflineRecordById(fetched.id);
        assert.ok(cachedInOffline, 'Live fetched parcel should be cached in offline cadastre');
        assert.equal(cachedInOffline.recordOrigin, 'live_cache');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });
});
