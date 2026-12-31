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
 *   - Verify map:center-on-feature CustomEvent payload
 *   - Verify queryFeatureServer AbortSignal propagation and fallback without AbortSignal.any
 *   - Verify fetchCoctSpatialNeighbors sends esriGeometryEnvelope and forwards AbortSignal
 *   - Verify useCadastreComparables stabilizes clamped radiusKm, aborts superseded parcel
 *     requests without stale IndexedDB hydration, and runs Phase 1 searches concurrently
 * ============================================================
 */

import { describe, it } from 'node:test';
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
  REMOTE_FALLBACK_DEBOUNCE_MS,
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
  getOfflineRecordById,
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

  it('queryFeatureServer aborts fetch immediately on caller AbortSignal and preserves timeout', async () => {
    const callerController = new AbortController();
    let observedSignal: AbortSignal | undefined;

    const slowFetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      observedSignal = init?.signal ?? undefined;
      return await new Promise<Response>((_resolve, reject) => {
        if (observedSignal?.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        observedSignal?.addEventListener(
          'abort',
          () => reject(new DOMException('Aborted', 'AbortError')),
          { once: true }
        );
      });
    }) as typeof fetch;

    const pending = queryFeatureServer(
      COCT_FEATURE_ENDPOINTS.parcels,
      {
        bbox: [18.4, -33.92, 18.42, -33.9],
        signal: callerController.signal,
      },
      slowFetcher
    );

    callerController.abort();
    await assert.rejects(() => pending, /Aborted|AbortError/);
    assert.ok(observedSignal, 'queryFeatureServer must pass an AbortSignal to fetch');
    assert.strictEqual(observedSignal.aborted, true, 'combined signal must abort when caller aborts');

    // Verify timeout still fires when no caller signal aborts
    let timeoutObservedSignal: AbortSignal | undefined;
    const timeoutPending = queryFeatureServer(
      COCT_FEATURE_ENDPOINTS.parcels,
      {
        bbox: [18.4, -33.92, 18.42, -33.9],
        timeoutMs: 25,
      },
      (async (_input: RequestInfo | URL, init?: RequestInit) => {
        timeoutObservedSignal = init?.signal ?? undefined;
        return await new Promise<Response>((_resolve, reject) => {
          timeoutObservedSignal?.addEventListener(
            'abort',
            () => reject(new DOMException('Timeout', 'TimeoutError')),
            { once: true }
          );
        });
      }) as typeof fetch
    );

    await assert.rejects(() => timeoutPending, /Timeout|TimeoutError/);
    assert.strictEqual(timeoutObservedSignal?.aborted, true, 'timeout signal must abort when timeoutMs elapses');

    // Verify safe fallback when AbortSignal.any is unavailable
    const originalAnyDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
    Reflect.deleteProperty(AbortSignal, 'any');
    try {
      const fallbackController = new AbortController();
      let fallbackSignal: AbortSignal | undefined;
      const fallbackPending = queryFeatureServer(
        COCT_FEATURE_ENDPOINTS.parcels,
        {
          bbox: [18.4, -33.92, 18.42, -33.9],
          signal: fallbackController.signal,
        },
        (async (_input: RequestInfo | URL, init?: RequestInit) => {
          fallbackSignal = init?.signal ?? undefined;
          return await new Promise<Response>((_resolve, reject) => {
            fallbackSignal?.addEventListener(
              'abort',
              () => reject(new DOMException('Aborted fallback', 'AbortError')),
              { once: true }
            );
          });
        }) as typeof fetch
      );

      fallbackController.abort();
      await assert.rejects(() => fallbackPending, /Aborted fallback|AbortError/);
      assert.strictEqual(fallbackSignal?.aborted, true, 'fallback combined signal must abort when caller aborts');
    } finally {
      if (originalAnyDescriptor) {
        Object.defineProperty(AbortSignal, 'any', originalAnyDescriptor);
      }
    }
  });

  it('fetchCoctSpatialNeighbors sends esriGeometryEnvelope bbox and forwards caller AbortSignal', async () => {
    const controller = new AbortController();
    let capturedUrl = '';
    let capturedSignal: AbortSignal | undefined;

    const mockFetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedSignal = init?.signal ?? undefined;
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ type: 'FeatureCollection', features: [] }),
      } as Response;
    }) as typeof fetch;

    await fetchCoctSpatialNeighbors([18.411, -33.908], 2000, mockFetcher, controller.signal);

    const parsed = new URL(capturedUrl);
    assert.strictEqual(
      parsed.searchParams.get('geometryType'),
      'esriGeometryEnvelope',
      'fetchCoctSpatialNeighbors must query with esriGeometryEnvelope'
    );
    const geom = JSON.parse(parsed.searchParams.get('geometry') ?? '{}') as Record<string, unknown>;
    assert.strictEqual(typeof geom.xmin, 'number');
    assert.strictEqual(typeof geom.ymin, 'number');
    assert.strictEqual(typeof geom.xmax, 'number');
    assert.strictEqual(typeof geom.ymax, 'number');
    assert.ok((geom.xmin as number) < 18.411 && (geom.xmax as number) > 18.411);
    assert.ok((geom.ymin as number) < -33.908 && (geom.ymax as number) > -33.908);
    assert.ok(capturedSignal, 'must pass an AbortSignal through to fetch');
    assert.strictEqual(capturedSignal.aborted, false);
    controller.abort();
    assert.strictEqual(capturedSignal.aborted, true, 'caller AbortSignal must propagate to fetch signal');
  });
});

describe('useCadastreComparables hook lifecycle & concurrency', () => {
  const setupDom = () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/app/map',
    });
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

    return {
      dom,
      container: dom.window.document.getElementById('root')!,
      cleanup: () => {
        (globalThis as Record<string, unknown>).window = prevWindow;
        (globalThis as Record<string, unknown>).document = prevDocument;
        (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
        dom.window.close();
      },
    };
  };

  const makeOfflineRecord = (
    overrides: Partial<OfflineParcelMetadata> &
      Pick<OfflineParcelMetadata, 'id' | 'erfNumber' | 'suburb' | 'address' | 'center'>
  ): OfflineParcelMetadata => ({
    allotmentArea: overrides.suburb,
    municipality: 'City of Cape Town',
    zoningCode: 'GR4',
    hasGeometry: false,
    shardKey: 'test-shard',
    normalizedTokens: [],
    provenance: 'offline_cadastre',
    recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
    syncedAt: Date.now(),
    isOffline: true,
    ...overrides,
  });

  it('dragging radiusKm from 0.25 to 2.0 triggers only one CoCT FeatureServer request', async () => {
    forceInMemoryFallback(true);
    await clearOfflineCadastre();
    const env = setupDom();

    let remoteCallCount = 0;
    const mockRemoteFetcher = (async () => {
      remoteCallCount += 1;
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ type: 'FeatureCollection', features: [] }),
      } as Response;
    }) as typeof fetch;

    // Provide 2 local candidates at different distances (300m and 900m) to verify
    // localWithinRadiusCount changes (0 -> 1 -> 2, still < 5) do NOT re-trigger remote fetch
    const sparseSearcher = (async (query: string): Promise<OfflineParcelMetadata[]> => {
      if (query.toLowerCase() === 'cape town') return [];
      return [
        makeOfflineRecord({
          id: 'cct-local-1',
          erfNumber: '3001',
          suburb: 'Green Point',
          address: '10 Somerset Road, Green Point',
          center: { lng: 18.414, lat: -33.908 },
        }),
        makeOfflineRecord({
          id: 'cct-local-2',
          erfNumber: '3002',
          suburb: 'Green Point',
          address: '20 Somerset Road, Green Point',
          center: { lng: 18.421, lat: -33.908 },
        }),
      ];
    }) as typeof import('@/services/offlineCadastreService').searchOfflineCadastre;

    const Probe: React.FC<{ radiusKm: number }> = ({ radiusKm }) => {
      useCadastreComparables({
        subject: GREEN_POINT_SUBJECT,
        radiusKm,
        zoningMatchOnly: false,
        cadastreSearcher: sparseSearcher,
        remoteFetcher: mockRemoteFetcher,
      });
      return null;
    };

    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    try {
      await act(async () => {
        root.render(React.createElement(Probe, { radiusKm: 0.25 }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });
      assert.strictEqual(remoteCallCount, 1, 'initial mount should fire 1 remote request');

      for (const radiusKm of [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0]) {
        await act(async () => {
          root.render(React.createElement(Probe, { radiusKm }));
        });
      }
      await act(async () => {
        await new Promise((r) => setTimeout(r, REMOTE_FALLBACK_DEBOUNCE_MS + 60));
      });

      assert.strictEqual(
        remoteCallCount,
        1,
        'dragging radiusKm across 0.25..2.0 must not re-fire identical 2000m requests'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
      resetOfflineCachePolicy();
      forceInMemoryFallback(false);
      await clearOfflineCadastre();
    }
  });

  it('switching parcels aborts prior request and prevents stale hydrateLiveCadastreRecords writes', async () => {
    forceInMemoryFallback(true);
    await clearOfflineCadastre();
    const env = setupDom();

    const capturedSignals: AbortSignal[] = [];
    let resolveFirstFetch: ((res: Response) => void) | null = null;
    let callIndex = 0;

    const mockRemoteFetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      callIndex += 1;
      const currentCall = callIndex;
      if (init?.signal) {
        capturedSignals.push(init.signal);
      }

      if (currentCall === 1) {
        // Deliberately ignore abort and resolve later to verify post-await stale-write guard
        return await new Promise<Response>((resolve) => {
          resolveFirstFetch = resolve;
        });
      }

      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.466, -33.9845] },
              properties: {
                SL_LAND_PRCL_KEY: '55002',
                PRTY_NMBR: '55002',
                ZONING: 'SR1',
                OFC_SBRB_NAME: 'Claremont',
                Shape__Area: 810,
              },
            },
          ],
        }),
      } as Response;
    }) as typeof fetch;

    const emptySearcher = (async () => []) as typeof import('@/services/offlineCadastreService').searchOfflineCadastre;

    const PARCEL_B: SubjectParcelInput = {
      id: 'cct-9902',
      erfNumber: '9902',
      coordinates: [18.465, -33.984],
      areaSqm: 800,
      zoning: 'SR1',
      suburb: 'Claremont',
      municipalValuationZar: 6_000_000,
    };

    const Probe: React.FC<{ subject: SubjectParcelInput }> = ({ subject }) => {
      useCadastreComparables({
        subject,
        radiusKm: 2,
        zoningMatchOnly: false,
        cadastreSearcher: emptySearcher,
        remoteFetcher: mockRemoteFetcher,
      });
      return null;
    };

    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    try {
      await act(async () => {
        root.render(React.createElement(Probe, { subject: GREEN_POINT_SUBJECT }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });
      assert.strictEqual(capturedSignals.length, 1, 'first parcel should start remote request');
      assert.strictEqual(capturedSignals[0].aborted, false);

      // Switch to second parcel before first request resolves
      await act(async () => {
        root.render(React.createElement(Probe, { subject: PARCEL_B }));
      });

      assert.strictEqual(
        capturedSignals[0].aborted,
        true,
        'switching parcels must immediately abort prior in-flight request'
      );

      // Resolve the superseded first request after abort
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
                SL_LAND_PRCL_KEY: '55001',
                PRTY_NMBR: '55001',
                ZONING: 'GR4',
                OFC_SBRB_NAME: 'Green Point',
                Shape__Area: 640,
              },
            },
          ],
        }),
      } as Response);

      // Wait past debounce for second parcel to complete
      await act(async () => {
        await new Promise((r) => setTimeout(r, REMOTE_FALLBACK_DEBOUNCE_MS + 80));
      });

      const staleRecord = await getOfflineRecordById('cct-55001');
      assert.strictEqual(
        staleRecord,
        null,
        'superseded response must never call hydrateLiveCadastreRecords'
      );
      const freshRecord = await getOfflineRecordById('cct-55002');
      assert.ok(freshRecord, 'active parcel response should hydrate into offline cadastre');
      const stats = await getOfflineCadastreStats();
      assert.strictEqual(stats.recordCount, 1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
      resetOfflineCachePolicy();
      forceInMemoryFallback(false);
      await clearOfflineCadastre();
    }
  });

  it('Phase 1 runs suburb and Cape Town searches concurrently and preserves suburb-first deduplication order', async () => {
    const env = setupDom();

    const startedQueries: string[] = [];
    let releaseSuburb: ((records: OfflineParcelMetadata[]) => void) | null = null;
    let releaseBroader: ((records: OfflineParcelMetadata[]) => void) | null = null;

    const concurrentSearcher = (async (query: string): Promise<OfflineParcelMetadata[]> => {
      startedQueries.push(query);
      if (query === 'Green Point') {
        return await new Promise<OfflineParcelMetadata[]>((resolve) => {
          releaseSuburb = resolve;
        });
      }
      return await new Promise<OfflineParcelMetadata[]>((resolve) => {
        releaseBroader = resolve;
      });
    }) as typeof import('@/services/offlineCadastreService').searchOfflineCadastre;

    let observedComparables: Array<{ id: string; address: string | null }> = [];
    const Probe: React.FC = () => {
      const res = useCadastreComparables({
        subject: GREEN_POINT_SUBJECT,
        radiusKm: 2,
        zoningMatchOnly: false,
        enableRemoteFallback: false,
        cadastreSearcher: concurrentSearcher,
      });
      observedComparables = res.comparables.map((c) => ({ id: c.id, address: c.address }));
      return null;
    };

    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    try {
      await act(async () => {
        root.render(React.createElement(Probe));
      });

      // Both queries must be started concurrently BEFORE either resolves
      assert.deepStrictEqual(
        startedQueries,
        ['Green Point', 'Cape Town'],
        'Phase 1 must launch suburb and Cape Town searches concurrently'
      );

      // Resolve broader Cape Town first with a duplicate ID ('cct-shared') to confirm suburb-first deduplication
      await act(async () => {
        releaseBroader?.([
          makeOfflineRecord({
            id: 'cct-shared',
            erfNumber: '4001',
            suburb: 'Cape Town',
            address: 'Broader Version Address',
            center: { lng: 18.412, lat: -33.908 },
          }),
          makeOfflineRecord({
            id: 'cct-broader-only',
            erfNumber: '4002',
            suburb: 'Sea Point',
            address: 'Broader Only Address',
            center: { lng: 18.413, lat: -33.908 },
          }),
        ]);
        releaseSuburb?.([
          makeOfflineRecord({
            id: 'cct-shared',
            erfNumber: '4001',
            suburb: 'Green Point',
            address: 'Suburb Version Address',
            center: { lng: 18.412, lat: -33.908 },
          }),
        ]);
        await new Promise((r) => setTimeout(r, 20));
      });

      const shared = observedComparables.find((c) => c.id === 'cct-shared');
      assert.ok(shared, 'shared record must be present');
      assert.strictEqual(
        shared.address,
        'Suburb Version Address',
        'suburb hit must take precedence over broader Cape Town duplicate'
      );
      assert.ok(
        observedComparables.some((c) => c.id === 'cct-broader-only'),
        'non-duplicate broader Cape Town record must be merged'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });
});
