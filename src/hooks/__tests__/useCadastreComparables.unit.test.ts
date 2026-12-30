/**
 * ============================================================
 * FILE: src/hooks/__tests__/useCadastreComparables.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared cadastre-backed comparable discovery engine
 *   (useCadastreComparables.ts): filtering, subject-parcel exclusion,
 *   Null Island rejection, CoCT FeatureServer spatial fallback, date-window
 *   gating, provenance tagging, and map:center-on-feature dispatch.
 *
 * RESPONSIBILITIES:
 *   - Verify EPSG:4326 [lng, lat] validation and Null Island rejection
 *   - Verify subject-parcel exclusion across erfNumber and prefixed IDs
 *   - Verify radius, zoning match, and conditional date-window filtering
 *   - Verify median ZAR/m² and municipal roll variance math
 *   - Verify CoCT FeatureServer neighbor parsing never fabricates addresses or prices
 *   - Verify queryFeatureServer AbortSignal composition (AbortSignal.any + fallback)
 *   - Verify fetchCoctSpatialNeighbors uses esriGeometryEnvelope and forwards AbortSignal
 *   - Verify useCadastreComparables stabilizes clamped remoteRadiusM, aborts superseded
 *     parcel requests without stale IndexedDB writes, and parallelizes Phase 1 searches
 *   - Verify map:center-on-feature CustomEvent payload
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  isValidCapeTownCoord,
  extractParcelLngLat,
  scoreAndFilterComparables,
  fetchCoctSpatialNeighbors,
  dispatchCenterOnComparable,
  useCadastreComparables,
  type ComparableCandidateInput,
  type SubjectParcelInput,
} from '../useCadastreComparables';
import {
  COCT_FEATURE_ENDPOINTS,
  queryFeatureServer,
} from '@/agent-core/tools/arcGisQuery';
import {
  clearOfflineCadastre,
  forceInMemoryFallback,
  getOfflineCadastreStats,
  OfflineCadastreRecordProvenance,
  resetOfflineCachePolicy,
  type OfflineParcelMetadata,
} from '@/services/offlineCadastreService';
import { DataConfidenceTier } from '@/types/confidence';

const GREEN_POINT_SUBJECT: SubjectParcelInput = {
  id: 'cct-2045',
  erfNumber: '2045',
  coordinates: [18.411, -33.908],
  areaSqm: 720,
  zoning: 'GR4',
  suburb: 'Green Point',
  municipalValuationZar: 4_850_000,
};

const SAMPLE_CANDIDATES: ComparableCandidateInput[] = [
  // Subject parcel itself (must be excluded by erfNumber / id)
  {
    id: 'wcgp-2045',
    erfNumber: '2045',
    address: '42 Somerset Road, Green Point',
    suburb: 'Green Point',
    zoningCode: 'GR4',
    zoningDescription: 'General Residential 4 (GR4)',
    areaSqm: 720,
    valuationZar: 4_850_000,
    lastSalePrice: null,
    transferDate: null,
    lng: 18.411,
    lat: -33.908,
    source: 'offline_cadastre',
  },
  // Close exact zoning match (~180m away)
  {
    id: 'wcgp-2046',
    erfNumber: '2046',
    address: '50 Somerset Road, Green Point',
    suburb: 'Green Point',
    zoningCode: 'GR4',
    zoningDescription: 'General Residential 4 (GR4)',
    areaSqm: 700,
    valuationZar: 5_250_000,
    lastSalePrice: null,
    transferDate: null,
    lng: 18.4125,
    lat: -33.9072,
    source: 'offline_cadastre',
  },
  // Medium distance different zoning (~750m away)
  {
    id: 'wcgp-2050',
    erfNumber: '2050',
    address: '14 Main Road, Green Point',
    suburb: 'Green Point',
    zoningCode: 'MU2',
    zoningDescription: 'Mixed Use 2 (MU2)',
    areaSqm: 600,
    valuationZar: 4_200_000,
    lastSalePrice: null,
    transferDate: null,
    lng: 18.404,
    lat: -33.9045,
    source: 'offline_cadastre',
  },
  // Distant parcel (~1.6km away)
  {
    id: 'wcgp-2099',
    erfNumber: '2099',
    address: '88 Beach Road, Mouille Point',
    suburb: 'Mouille Point',
    zoningCode: 'GR4',
    zoningDescription: 'General Residential 4 (GR4)',
    areaSqm: 750,
    valuationZar: 6_000_000,
    lastSalePrice: null,
    transferDate: null,
    lng: 18.401,
    lat: -33.896,
    source: 'offline_cadastre',
  },
  // Null Island candidate (must be rejected)
  {
    id: 'wcgp-null',
    erfNumber: '9999',
    address: '0 Null Island Way',
    suburb: 'Unknown',
    zoningCode: 'GR4',
    zoningDescription: 'General Residential 4 (GR4)',
    areaSqm: 700,
    valuationZar: 4_000_000,
    lastSalePrice: null,
    transferDate: null,
    lng: 0,
    lat: 0,
    source: 'offline_cadastre',
  },
];

describe('useCadastreComparables pure engine', () => {
  it('rejects Null Island coordinates and validates EPSG:4326 [lng, lat]', () => {
    assert.strictEqual(isValidCapeTownCoord([0, 0]), false);
    assert.strictEqual(isValidCapeTownCoord([0.00005, -33.908]), false);
    assert.strictEqual(isValidCapeTownCoord([18.411, -0.00005]), false);
    assert.strictEqual(isValidCapeTownCoord([Number.NaN, -33.908]), false);
    assert.strictEqual(isValidCapeTownCoord(null), false);
    assert.strictEqual(isValidCapeTownCoord([18.411, -33.908]), true);

    assert.strictEqual(extractParcelLngLat({ center: { lng: 0, lat: 0 } }), null);
    assert.deepStrictEqual(
      extractParcelLngLat({ center: { lng: 18.411, lat: -33.908 } }),
      [18.411, -33.908]
    );
    assert.deepStrictEqual(
      extractParcelLngLat({ center: [18.465, -33.984] }),
      [18.465, -33.984]
    );
  });

  it('excludes subject parcel and Null Island candidates, and respects radius & zoning filters', () => {
    // 1.0 km radius, any zoning -> should return 2046 (~160m) and 2050 (~750m), excluding subject 2045, distant 2099, and Null Island 9999
    const res1km = scoreAndFilterComparables(GREEN_POINT_SUBJECT, SAMPLE_CANDIDATES, {
      radiusKm: 1.0,
      zoningMatchOnly: false,
    });

    assert.deepStrictEqual(
      res1km.comparables.map((c) => c.erfNumber),
      ['2046', '2050']
    );
    assert.strictEqual(res1km.summary.comparableCount, 2);
    assert.strictEqual(res1km.hasVerifiedTransferDates, false);
    assert.ok(res1km.summary.medianPricePerSqm !== null && res1km.summary.medianPricePerSqm > 0);
    assert.ok(res1km.summary.municipalValuationVariancePct !== null);

    // Every comparable carries COMPUTED valuation provenance and UNAVAILABLE Deeds provenance
    for (const comp of res1km.comparables) {
      assert.strictEqual(comp.valuationProvenance.tier, DataConfidenceTier.COMPUTED);
      assert.strictEqual(comp.deedsProvenance.tier, DataConfidenceTier.UNAVAILABLE);
      assert.strictEqual(comp.lastSalePrice, null);
    }

    // Tightening to 0.5 km excludes 2050 (~750m)
    const res500m = scoreAndFilterComparables(GREEN_POINT_SUBJECT, SAMPLE_CANDIDATES, {
      radiusKm: 0.5,
      zoningMatchOnly: false,
    });
    assert.deepStrictEqual(
      res500m.comparables.map((c) => c.erfNumber),
      ['2046']
    );

    // Enabling Exact Zoning Match at 2.0 km excludes MU2 (2050) and keeps GR4 (2046, 2099)
    const res2kmExact = scoreAndFilterComparables(GREEN_POINT_SUBJECT, SAMPLE_CANDIDATES, {
      radiusKm: 2.0,
      zoningMatchOnly: true,
    });
    assert.deepStrictEqual(
      res2kmExact.comparables.map((c) => c.erfNumber),
      ['2046', '2099']
    );
  });

  it('returns empty results when subject coordinates are Null Island', () => {
    const nullSubject: SubjectParcelInput = {
      ...GREEN_POINT_SUBJECT,
      coordinates: [0, 0],
    };
    const res = scoreAndFilterComparables(nullSubject, SAMPLE_CANDIDATES, {
      radiusKm: 5.0,
      zoningMatchOnly: false,
    });
    assert.strictEqual(res.comparables.length, 0);
    assert.strictEqual(res.summary.comparableCount, 0);
    assert.strictEqual(res.summary.medianPricePerSqm, null);
  });

  it('enables date-window filtering only when verified transfer dates are present', () => {
    const recentDate = new Date();
    recentDate.setMonth(recentDate.getMonth() - 4);
    const oldDate = new Date();
    oldDate.setMonth(oldDate.getMonth() - 30);

    const withDates: ComparableCandidateInput[] = [
      {
        ...SAMPLE_CANDIDATES[1],
        lastSalePrice: 5_400_000,
        transferDate: recentDate.toISOString().slice(0, 10),
        source: 'external_sales',
      },
      {
        ...SAMPLE_CANDIDATES[2],
        lastSalePrice: 4_100_000,
        transferDate: oldDate.toISOString().slice(0, 10),
        source: 'external_sales',
      },
    ];

    const res12m = scoreAndFilterComparables(GREEN_POINT_SUBJECT, withDates, {
      radiusKm: 2.0,
      zoningMatchOnly: false,
      dateWindowMonths: 12,
    });

    assert.strictEqual(res12m.hasVerifiedTransferDates, true);
    assert.deepStrictEqual(
      res12m.comparables.map((c) => c.erfNumber),
      ['2046']
    );
    assert.strictEqual(res12m.comparables[0].deedsProvenance.tier, DataConfidenceTier.VERIFIED);
  });

  it('fetchCoctSpatialNeighbors parses FeatureServer neighbors without fabricating addresses or sale prices', async () => {
    let requestedUrl = '';
    const mockFetcher = (async (input: RequestInfo | URL) => {
      requestedUrl = String(input);
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: {
                type: 'Point',
                coordinates: [18.412, -33.9075],
              },
              properties: {
                SL_LAND_PRCL_KEY: '77701',
                PRTY_NMBR: '77701',
                ZONING: 'GR4',
                LU_LGL_STS_DSCR: 'General Residential 4',
                OFC_SBRB_NAME: 'Green Point',
                Shape__Area: 680,
                // Deliberately no STR_NAME to verify no synthetic address is fabricated
              },
            },
            {
              type: 'Feature',
              geometry: {
                type: 'Point',
                coordinates: [0, 0], // Null Island — must be dropped
              },
              properties: {
                SL_LAND_PRCL_KEY: '77702',
                PRTY_NMBR: '77702',
              },
            },
          ],
        }),
      } as Response;
    }) as typeof fetch;

    const neighbors = await fetchCoctSpatialNeighbors([18.411, -33.908], 2000, mockFetcher);
    assert.ok(requestedUrl.includes('outSR=4326'), 'FeatureServer query must request EPSG:4326');
    const outFields = new URL(requestedUrl, 'http://localhost').searchParams.get('outFields')?.split(',') ?? [];
    assert.ok(outFields.includes('Shape__Area'), 'FeatureServer query must request Shape__Area');
    assert.strictEqual(outFields.includes('SHAPE_Area'), false, 'FeatureServer query must not request nonexistent SHAPE_Area');
    assert.strictEqual(neighbors.length, 1);
    assert.strictEqual(neighbors[0].erfNumber, '77701');
    assert.strictEqual(neighbors[0].areaSqm, 680, 'must parse Shape__Area into areaSqm');
    assert.strictEqual(neighbors[0].address, null, 'must never fabricate street address');
    assert.strictEqual(neighbors[0].lastSalePrice, null, 'must never fabricate Deeds sale price');
    assert.strictEqual(neighbors[0].transferDate, null, 'must never fabricate transfer date');
    assert.strictEqual(neighbors[0].valuationZar, null, 'FeatureServer has no valuation column');
    assert.strictEqual(neighbors[0].source, 'coct_featureserver');
  });

  it('dispatchCenterOnComparable emits map:center-on-feature with [lng, lat] and rejects Null Island', () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>');
    const prevWindow = globalThis.window;
    const prevCustomEvent = globalThis.CustomEvent;
    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;

    const events: unknown[] = [];
    const listener = (e: Event) => events.push((e as CustomEvent).detail);
    dom.window.addEventListener('map:center-on-feature', listener);

    try {
      const rejected = dispatchCenterOnComparable({
        id: 'bad',
        erfNumber: '0',
        displayLabel: 'Null Island',
        lng: 0,
        lat: 0,
      });
      assert.strictEqual(rejected, false);
      assert.strictEqual(events.length, 0);

      const ok = dispatchCenterOnComparable({
        id: 'wcgp-2046',
        erfNumber: '2046',
        displayLabel: '50 Somerset Road, Green Point',
        lng: 18.4125,
        lat: -33.9072,
      });
      assert.strictEqual(ok, true);
      assert.strictEqual(events.length, 1);
      const detail = events[0] as Record<string, any>;
      assert.deepStrictEqual(detail.center, [18.4125, -33.9072]);
      assert.deepStrictEqual(detail.geometry, {
        type: 'Point',
        coordinates: [18.4125, -33.9072],
      });
      assert.strictEqual(detail.parcelId, 'wcgp-2046');
    } finally {
      dom.window.removeEventListener('map:center-on-feature', listener);
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
      dom.window.close();
    }
  });
});

async function withReactDom(
  run: (root: ReturnType<Awaited<typeof import('react-dom/client')>['createRoot']>) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  try {
    await run(root);
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

function makeOfflineRecord(
  id: string,
  erfNumber: string,
  suburb: string,
  lng: number,
  lat: number,
  address: string
): OfflineParcelMetadata {
  return {
    id,
    erfNumber,
    suburb,
    allotmentArea: suburb,
    municipality: 'City of Cape Town',
    address,
    zoningCode: 'GR4',
    zoningDescription: 'General Residential 4 (GR4)',
    valuationZar: 5_000_000,
    extentM2: 700,
    center: { lng, lat },
    hasGeometry: false,
    shardKey: 'test-shard',
    normalizedTokens: [erfNumber, suburb.toLowerCase()],
    provenance: 'offline_cadastre',
    isOffline: true,
    recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
    syncedAt: Date.now(),
  };
}

describe('queryFeatureServer & fetchCoctSpatialNeighbors abort & envelope queries', () => {
  it('queryFeatureServer aborts fetch immediately when caller signal fires and preserves timeout', async () => {
    const callerController = new AbortController();
    let observedSignal: AbortSignal | null | undefined;

    const hangingFetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      observedSignal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(init.signal?.reason ?? new Error('Aborted')),
          { once: true }
        );
      });
    }) as typeof fetch;

    const pending = queryFeatureServer(
      COCT_FEATURE_ENDPOINTS.parcels,
      { center: [18.411, -33.908], timeoutMs: 8_000, signal: callerController.signal },
      hangingFetcher
    );

    assert.ok(observedSignal, 'fetch must receive a composed AbortSignal');
    assert.strictEqual(observedSignal.aborted, false);

    callerController.abort(new Error('caller-cancelled'));
    await assert.rejects(pending, /caller-cancelled|Abort/i);
    assert.strictEqual(observedSignal.aborted, true);

    // Timeout still fires when no caller signal aborts
    const timedOut = queryFeatureServer(
      COCT_FEATURE_ENDPOINTS.parcels,
      { center: [18.411, -33.908], timeoutMs: 25 },
      hangingFetcher
    );
    await assert.rejects(timedOut);
  });

  it('queryFeatureServer falls back safely when AbortSignal.any is unavailable', async () => {
    const originalAny = AbortSignal.any;
    Object.defineProperty(AbortSignal, 'any', {
      value: null as unknown as typeof AbortSignal.any,
      configurable: true,
      writable: true,
    });

    try {
      const callerController = new AbortController();
      let observedSignal: AbortSignal | null | undefined;

      const hangingFetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        observedSignal = init?.signal;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(init.signal?.reason ?? new Error('Aborted')),
            { once: true }
          );
        });
      }) as typeof fetch;

      const pending = queryFeatureServer(
        COCT_FEATURE_ENDPOINTS.parcels,
        { center: [18.411, -33.908], timeoutMs: 8_000, signal: callerController.signal },
        hangingFetcher
      );

      assert.ok(observedSignal, 'fallback must still attach an AbortSignal');
      callerController.abort(new Error('fallback-abort'));
      await assert.rejects(pending, /fallback-abort|Abort/i);
      assert.strictEqual(observedSignal.aborted, true);
    } finally {
      Object.defineProperty(AbortSignal, 'any', {
        value: originalAny,
        configurable: true,
        writable: true,
      });
    }
  });

  it('fetchCoctSpatialNeighbors sends esriGeometryEnvelope bbox and forwards caller AbortSignal', async () => {
    let requestedUrl = '';
    let receivedSignal: AbortSignal | null | undefined;
    const controller = new AbortController();

    const mockFetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requestedUrl = String(input);
      receivedSignal = init?.signal;
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ type: 'FeatureCollection', features: [] }),
      } as Response;
    }) as typeof fetch;

    await fetchCoctSpatialNeighbors([18.411, -33.908], 2000, mockFetcher, controller.signal);

    const searchParams = new URL(requestedUrl).searchParams;
    assert.strictEqual(
      searchParams.get('geometryType'),
      'esriGeometryEnvelope',
      'must query with esriGeometryEnvelope instead of polygon buffer'
    );
    const geom = JSON.parse(searchParams.get('geometry') || '{}') as {
      xmin: number;
      ymin: number;
      xmax: number;
      ymax: number;
      spatialReference?: { wkid: number };
    };
    assert.ok(geom.xmin < 18.411 && geom.xmax > 18.411, 'envelope must bracket center lng');
    assert.ok(geom.ymin < -33.908 && geom.ymax > -33.908, 'envelope must bracket center lat');
    assert.strictEqual(geom.spatialReference?.wkid, 4326);
    assert.ok(receivedSignal, 'must pass AbortSignal to fetch');
    assert.strictEqual(receivedSignal.aborted, false);
    controller.abort();
    assert.strictEqual(receivedSignal.aborted, true, 'aborting caller controller must abort fetch signal');
  });
});

describe('useCadastreComparables hook stability, cancellation, and parallel Phase 1', () => {
  afterEach(async () => {
    resetOfflineCachePolicy();
    forceInMemoryFallback(false);
    await clearOfflineCadastre();
  });

  it('triggers only one remote request when dragging radiusKm across 0.25 to 2.0', async () => {
    forceInMemoryFallback(true);
    await clearOfflineCadastre();

    const localRecords: OfflineParcelMetadata[] = [
      makeOfflineRecord('loc-1', '1001', 'Green Point', 18.4125, -33.9072, '10 Main Rd, Green Point'),
      makeOfflineRecord('loc-2', '1002', 'Green Point', 18.404, -33.9045, '20 Main Rd, Green Point'),
      makeOfflineRecord('loc-3', '1003', 'Green Point', 18.401, -33.896, '30 Beach Rd, Green Point'),
    ];
    const mockSearcher = async () => localRecords;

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

    let latestCount = 0;
    const Probe: React.FC<{ radiusKm: number }> = ({ radiusKm }) => {
      const res = useCadastreComparables({
        subject: GREEN_POINT_SUBJECT,
        radiusKm,
        zoningMatchOnly: false,
        cadastreSearcher: mockSearcher,
        remoteFetcher: mockRemoteFetcher,
      });
      latestCount = res.comparables.length;
      return null;
    };

    await withReactDom(async (root) => {
      await act(async () => {
        root.render(React.createElement(Probe, { radiusKm: 0.25 }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });
      assert.strictEqual(remoteCalls, 1, 'initial mount should trigger one remote request');
      assert.strictEqual(latestCount, 1, 'only 1 local candidate within 250m');

      for (const radiusKm of [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0]) {
        await act(async () => {
          root.render(React.createElement(Probe, { radiusKm }));
        });
      }
      await act(async () => {
        await new Promise((r) => setTimeout(r, 320));
      });

      assert.strictEqual(
        remoteCalls,
        1,
        'dragging radiusKm across 0.25..2.0 must keep clamped remoteRadiusM=2000 and trigger only 1 request'
      );
      assert.strictEqual(latestCount, 3, 'local candidates must re-filter immediately at 2.0 km');
    });
  });

  it('aborts prior remote request on parcel change and skips hydrateLiveCadastreRecords for superseded response', async () => {
    forceInMemoryFallback(true);
    await clearOfflineCadastre();

    const mockSearcher = async () => [] as OfflineParcelMetadata[];

    const signals: AbortSignal[] = [];
    let resolveFirstFetch: ((res: Response) => void) | null = null;
    let fetchCount = 0;

    const mockRemoteFetcher = ((_input: RequestInfo | URL, init?: RequestInit) => {
      fetchCount += 1;
      if (init?.signal) {
        signals.push(init.signal);
      }
      if (fetchCount === 1) {
        // Deliberately ignore abort and resolve manually later to verify stale hydration guard
        return new Promise<Response>((resolve) => {
          resolveFirstFetch = resolve;
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ type: 'FeatureCollection', features: [] }),
      } as Response);
    }) as typeof fetch;

    const parcelA: SubjectParcelInput = {
      ...GREEN_POINT_SUBJECT,
      id: 'cct-parcel-a',
      erfNumber: '2045',
      coordinates: [18.411, -33.908],
      suburb: 'Green Point',
    };
    const parcelB: SubjectParcelInput = {
      ...GREEN_POINT_SUBJECT,
      id: 'cct-parcel-b',
      erfNumber: '3099',
      coordinates: [18.465, -33.984],
      suburb: 'Claremont',
    };

    const Probe: React.FC<{ subject: SubjectParcelInput }> = ({ subject }) => {
      useCadastreComparables({
        subject,
        radiusKm: 2.0,
        zoningMatchOnly: false,
        cadastreSearcher: mockSearcher,
        remoteFetcher: mockRemoteFetcher,
      });
      return null;
    };

    await withReactDom(async (root) => {
      await act(async () => {
        root.render(React.createElement(Probe, { subject: parcelA }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.strictEqual(fetchCount, 1, 'parcel A should start initial remote fetch');
      assert.strictEqual(signals[0].aborted, false);

      // Switch to parcel B while parcel A fetch is still in-flight
      await act(async () => {
        root.render(React.createElement(Probe, { subject: parcelB }));
      });

      assert.strictEqual(signals[0].aborted, true, 'parcel A request signal must abort immediately on parcel switch');

      // Resolve superseded parcel A fetch with a valid neighbor feature
      resolveFirstFetch?.({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.412, -33.9075] },
              properties: {
                SL_LAND_PRCL_KEY: '99111',
                PRTY_NMBR: '99111',
                ZONING: 'GR4',
                OFC_SBRB_NAME: 'Green Point',
                Shape__Area: 650,
              },
            },
          ],
        }),
      } as Response);

      await act(async () => {
        await new Promise((r) => setTimeout(r, 320));
      });

      // Superseded parcel A neighbor must NOT have been written into IndexedDB
      const stats = await getOfflineCadastreStats();
      assert.strictEqual(stats.recordCount, 0, 'superseded response must not hydrate into offline cadastre');
      assert.strictEqual(fetchCount, 2, 'parcel B should fire its debounced remote fetch');
    });
  });

  it('Phase 1 runs suburb and Cape Town searches concurrently and preserves suburb-first deduplication', async () => {
    const startedQueries: string[] = [];
    let releaseSuburb: (() => void) | null = null;
    let capeTownStartedWhileSuburbPending = false;
    let suburbResolved = false;

    const sharedSuburbRec = makeOfflineRecord(
      'cct-shared',
      '5001',
      'Sea Point',
      18.389,
      -33.918,
      '10 Beach Rd, Sea Point (Suburb Hit)'
    );
    const sharedCapeTownRec = makeOfflineRecord(
      'cct-shared',
      '5001',
      'Cape Town',
      18.389,
      -33.918,
      '10 Beach Rd, Cape Town (Broader Hit)'
    );
    const broaderOnlyRec = makeOfflineRecord(
      'cct-broader',
      '5002',
      'Cape Town',
      18.391,
      -33.917,
      '22 Regent Rd, Sea Point'
    );

    const mockSearcher = (async (query: string) => {
      startedQueries.push(query);
      if (query === 'Sea Point') {
        await new Promise<void>((resolve) => {
          releaseSuburb = () => {
            suburbResolved = true;
            resolve();
          };
        });
        return [sharedSuburbRec];
      }
      if (query === 'Cape Town') {
        capeTownStartedWhileSuburbPending = !suburbResolved;
        return [sharedCapeTownRec, broaderOnlyRec];
      }
      return [];
    }) as typeof import('@/services/offlineCadastreService').searchOfflineCadastre;

    let observedComparables: Array<{ id: string; address: string | null }> = [];
    const Probe: React.FC = () => {
      const res = useCadastreComparables({
        subject: {
          id: 'cct-subject-sp',
          erfNumber: '5000',
          coordinates: [18.39, -33.918],
          areaSqm: 700,
          zoning: 'GR4',
          suburb: 'Sea Point',
          municipalValuationZar: 5_000_000,
        },
        radiusKm: 2.0,
        zoningMatchOnly: false,
        enableRemoteFallback: false,
        cadastreSearcher: mockSearcher,
      });
      observedComparables = res.comparables.map((c) => ({ id: c.id, address: c.address }));
      return null;
    };

    await withReactDom(async (root) => {
      await act(async () => {
        root.render(React.createElement(Probe));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });

      assert.deepStrictEqual(startedQueries, ['Sea Point', 'Cape Town']);
      assert.strictEqual(
        capeTownStartedWhileSuburbPending,
        true,
        'Cape Town search must start concurrently before suburb search resolves'
      );

      await act(async () => {
        releaseSuburb?.();
        await new Promise((r) => setTimeout(r, 20));
      });

      assert.strictEqual(observedComparables.length, 2, 'must merge unique suburb and broader records');
      const shared = observedComparables.find((c) => c.id === 'cct-shared');
      assert.strictEqual(
        shared?.address,
        '10 Beach Rd, Sea Point (Suburb Hit)',
        'suburb hit must win deduplication over broader Cape Town hit'
      );
    });
  });
});
