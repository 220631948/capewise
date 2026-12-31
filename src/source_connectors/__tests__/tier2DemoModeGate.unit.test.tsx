/**
 * ============================================================
 * FILE: src/source_connectors/__tests__/tier2DemoModeGate.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying that Tier-2 synthetic cadastre short-circuits in
 *   `searchCCTParcels` and `getLiveErfRecord` are gated behind
 *   `isSyntheticSeedHydrationAllowed()`, that demo-mode Tier-2 features carry
 *   synthetic provenance, and that `useErfSearch` excludes demo/synthetic
 *   features from `hydrateLiveCadastreRecords` while labeling them `status: 'demo'`.
 *
 * RESPONSIBILITIES:
 *   - Verify production mode (`isSyntheticSeedHydrationAllowed() === false`)
 *     bypasses `findTier2ParcelByQuery` and `findTier2ParcelByCoords` and queries
 *     live CoCT FeatureServer endpoints instead.
 *   - Verify demo mode (`isSyntheticSeedHydrationAllowed() === true`) still keeps
 *     `searchCCTParcels` and `getLiveErfRecord` live-only (no Tier-2 fixture
 *     short-circuits), while `resolveParcelByErf` only resolves demo fixtures
 *     with `DEMO_FIXTURE_CADASTRE` provenance when explicitly injected.
 *   - Verify `useErfSearch.searchSuggestions` excludes synthetic/demo features
 *     from `hydrateLiveCadastreRecords` and assigns `status: 'demo'`.
 *
 * ARCHITECTURE ROLE:
 *   Regression gate discovered by `npm run test:discover` protecting live
 *   cadastre lookups and offline IndexedDB cache integrity.
 *
 * KEY ELEMENTS:
 *   - `searchCCTParcels`, `getLiveErfRecord`, `CADASTRE_PARCELS_STORE_PROVENANCE`
 *   - `useErfSearch`
 *   - `isSyntheticSeedHydrationAllowed`, `OfflineCadastreRecordProvenance`,
 *     `getOfflineCadastreStats`, `getOfflineRecordById`
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/source_connectors/cctOpenDataClient
 *   - @/services/offlineCadastreService
 *   - @/hooks/useErfSearch, @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input: search queries, Cape Town CBD coordinates, mocked fetch responses,
 *          and `CAPEWISE_DEMO_MODE` toggles
 *   Output: assertions on fetch invocation, feature provenance, ParcelRecord
 *           status, and offlineCadastreService contents
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Updated demo-mode connector test after removing Tier-2 fixture
 *     short-circuits from `cctOpenDataClient.ts` and extracting `CADASTRE_PARCELS_STORE`
 *     to `src/fixtures/cadastreDemoFixtures.ts`.
 *   - 2026-12-30: Created unit tests for Tier-2 demo-mode gating and
 *     useErfSearch synthetic hydration exclusion.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test, { after, afterEach } from 'node:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import {
  clearOfflineCadastre,
  forceInMemoryFallback,
  getOfflineCadastreStats,
  getOfflineRecordById,
  initializeOfflineCadastre,
  isSyntheticSeedHydrationAllowed,
  OfflineCadastreRecordProvenance,
  resetOfflineCachePolicy,
} from '@/services/offlineCadastreService';

const originalDemoEnv = process.env.CAPEWISE_DEMO_MODE;

after(async () => {
  if (originalDemoEnv === undefined) {
    delete process.env.CAPEWISE_DEMO_MODE;
  } else {
    process.env.CAPEWISE_DEMO_MODE = originalDemoEnv;
  }
  try {
    const [{ terminate }, { db }] = await Promise.all([
      import('firebase/firestore'),
      import('@/lib/firebase'),
    ]);
    if (db) await terminate(db);
  } catch {
    // Firestore was not initialized or already terminated
  }
});

afterEach(async () => {
  if (originalDemoEnv === undefined) {
    delete process.env.CAPEWISE_DEMO_MODE;
  } else {
    process.env.CAPEWISE_DEMO_MODE = originalDemoEnv;
  }
  resetOfflineCachePolicy();
  forceInMemoryFallback(false);
  await clearOfflineCadastre();
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'HTMLElement',
    'Element',
    'Node',
    'MutationObserver',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
  }

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, val] of saved.entries()) {
        (globalThis as Record<string, unknown>)[key] = val;
      }
      dom.window.close();
    },
  };
}

async function mountErfHook(container: HTMLElement) {
  const [{ createRoot }, { useErfSearch }, { AuthContext }] = await Promise.all([
    import('react-dom/client'),
    import('@/hooks/useErfSearch'),
    import('@/contexts/AuthContext'),
  ]);

  let latest!: ReturnType<typeof useErfSearch>;
  function Harness() {
    latest = useErfSearch();
    return null;
  }

  const root: Root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(
        AuthContext.Provider,
        { value: { user: null, claims: null, loading: false } as never },
        React.createElement(Harness),
      ),
    );
  });

  return {
    getCurrent: () => latest,
    unmount: () => {
      act(() => {
        root.unmount();
      });
    },
  };
}

function makeLiveParcelCollection(objectId: number, erfNumber: string, suburb: string, lng: number, lat: number) {
  return {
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
          STR_NAME: 'MAIN',
          ADR_NO: '101',
          LU_STR_NAME_TYPE: 'ROAD',
          OFC_SBRB_NAME: suburb,
          ZONING: 'GR2',
          Shape__Area: 615,
        },
      },
    ],
  };
}

test('searchCCTParcels bypasses Tier-2 fixtures in production mode and queries live ArcGIS endpoint', async () => {
  delete process.env.CAPEWISE_DEMO_MODE;
  assert.equal(isSyntheticSeedHydrationAllowed(), false);

  const { cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  const requestedUrls: string[] = [];

  forceInMemoryFallback(true);
  await clearOfflineCadastre();

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requestedUrls.push(String(input));
    return new Response(
      JSON.stringify(makeLiveParcelCollection(991001, '991001', 'CLAREMONT', 18.465, -33.981)),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const { searchCCTParcels } = await import('@/source_connectors/cctOpenDataClient');
    const result = await searchCCTParcels('Claremont');

    assert.equal(requestedUrls.length, 1, 'Production searchCCTParcels must query the live endpoint');
    assert.ok(requestedUrls[0].includes('FeatureServer'), 'Request must target live ArcGIS FeatureServer');
    assert.equal(result.features.length, 1);
    assert.equal(result.features[0].properties.OBJECTID, 991001);
    assert.equal(result.features[0].properties.recordProvenance, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('getLiveErfRecord bypasses Tier-2 coordinate box in production mode and queries live ArcGIS endpoints', async () => {
  delete process.env.CAPEWISE_DEMO_MODE;
  assert.equal(isSyntheticSeedHydrationAllowed(), false);

  const { cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  const requestedUrls: string[] = [];

  forceInMemoryFallback(true);
  await clearOfflineCadastre();

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requestedUrls.push(url);
    return new Response(
      JSON.stringify(makeLiveParcelCollection(882200, '882200', 'CAPE TOWN CITY CENTRE', 18.4201, -33.9251)),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const { getLiveErfRecord } = await import('@/source_connectors/cctOpenDataClient');
    // Inside the Cape Town CBD Tier-2 fixture center (18.4200, -33.9250)
    const record = await getLiveErfRecord(18.4201, -33.9251);

    assert.ok(requestedUrls.length >= 1, 'Production getLiveErfRecord must query live ArcGIS endpoints');
    assert.ok(record, 'Expected live parcel record');
    assert.equal(record.status, 'live');
    assert.equal(record.objectId, 882200);
    assert.notEqual(record.id, 'wcgp-6721');
  } finally {
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('searchCCTParcels and getLiveErfRecord stay live-only even in demo mode; explicit tier2Store injection tags DEMO_FIXTURE_CADASTRE', async () => {
  process.env.CAPEWISE_DEMO_MODE = 'true';
  assert.equal(isSyntheticSeedHydrationAllowed(), true);

  const { cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  const requestedUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requestedUrls.push(String(input));
    return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const [
      { searchCCTParcels, getLiveErfRecord, resolveParcelByErf, clearCctConnectorCaches },
      { CADASTRE_PARCELS_STORE, CADASTRE_PARCELS_STORE_PROVENANCE },
    ] = await Promise.all([
      import('@/source_connectors/cctOpenDataClient'),
      import('@/fixtures/cadastreDemoFixtures'),
    ]);
    clearCctConnectorCaches();

    const searchResult = await searchCCTParcels('Claremont Demo Check');
    assert.ok(requestedUrls.length >= 1, 'Demo mode searchCCTParcels must still query live endpoint rather than short-circuiting');
    assert.deepEqual(searchResult.features, []);

    const coordResult = await getLiveErfRecord(18.4202, -33.9252);
    assert.equal(coordResult, null, 'Demo mode getLiveErfRecord must not hijack coordinates with Tier-2 fixtures');

    const explicitDemo = await resolveParcelByErf('5890', {
      tier2Store: CADASTRE_PARCELS_STORE,
      searchFn: async () => ({ type: 'FeatureCollection', features: [] }),
    });
    assert.ok(explicitDemo, 'Explicit tier2Store injection should resolve demo fixture');
    assert.equal(explicitDemo.provenance, CADASTRE_PARCELS_STORE_PROVENANCE);
    assert.equal(explicitDemo.isDemoFixture, true);
  } finally {
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('useErfSearch excludes demo-tagged searchCCTParcels features from hydrateLiveCadastreRecords and marks them status demo', async () => {
  process.env.CAPEWISE_DEMO_MODE = 'true';
  assert.equal(isSyntheticSeedHydrationAllowed(), true);

  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  forceInMemoryFallback(true);
  await clearOfflineCadastre();

  globalThis.fetch = (async () => {
    return new Response(JSON.stringify({ results: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const hook = await mountErfHook(container);
  try {
    // Initialize demo seeds explicitly before snapshotting so searchOfflineCadastre
    // does not lazily trigger initializeOfflineCadastre during the test assertion.
    await initializeOfflineCadastre();
    const statsBefore = await getOfflineCadastreStats();

    await act(async () => {
      await hook.getCurrent().searchSuggestions('5890');
    });

    const results = hook.getCurrent().results;
    const claremontHit = results.find((r) => r.erfNumber === '5890');
    assert.ok(claremontHit, 'Expected Claremont Tier-2 demo fixture in demo mode results');
    assert.equal(claremontHit.status, 'demo', 'Demo fixture must be labeled status: demo, never live');

    await new Promise((resolve) => setTimeout(resolve, 20));
    const hydratedByCctId = await getOfflineRecordById('cct-5890');
    assert.equal(hydratedByCctId, null, 'Demo fixture must NOT be hydrated as cct-5890 in offlineCadastreService');
    const statsAfter = await getOfflineCadastreStats();
    assert.equal(
      statsAfter.recordCount,
      statsBefore.recordCount,
      'Zero new synthetic features should be written to offlineCadastreService by searchSuggestions',
    );
  } finally {
    hook.unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('useErfSearch queries live endpoint, returns status live, and hydrates live parcel in production mode', async () => {
  delete process.env.CAPEWISE_DEMO_MODE;
  assert.equal(isSyntheticSeedHydrationAllowed(), false);

  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  forceInMemoryFallback(true);
  await clearOfflineCadastre();

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('FeatureServer') || url.includes('/api/proxy')) {
      return new Response(
        JSON.stringify(makeLiveParcelCollection(774411, '774411', 'CLAREMONT', 18.465, -33.981)),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ results: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const hook = await mountErfHook(container);
  try {
    await act(async () => {
      await hook.getCurrent().searchSuggestions('Claremont Live Check');
    });

    const results = hook.getCurrent().results;
    const liveHit = results.find((r) => r.id === 'cct-774411');
    assert.ok(liveHit, 'Expected live CoCT parcel in production mode results');
    assert.equal(liveHit.status, 'live');

    // Allow fire-and-forget live hydration to flush in-memory store
    await new Promise((resolve) => setTimeout(resolve, 20));
    const hydratedLive = await getOfflineRecordById('cct-774411');
    assert.ok(hydratedLive, 'Expected live CoCT parcel to be hydrated into offlineCadastreService');
    assert.equal(hydratedLive.recordProvenance, OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE);
  } finally {
    hook.unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});
