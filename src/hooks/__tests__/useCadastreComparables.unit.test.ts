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
  computeRadiusBbox,
  COCT_SPATIAL_NEIGHBOR_MAX_FEATURES,
  dispatchCenterOnComparable,
  useCadastreComparables,
  resetSpatialNeighborCoordinator,
  REMOTE_FALLBACK_DEBOUNCE_MS,
  type ComparableCandidateInput,
  type SubjectParcelInput,
} from '../useCadastreComparables';
import {
  COCT_FEATURE_ENDPOINTS,
  queryFeatureServer,
  queryFeatureServerWithMeta,
} from '@/agent-core/tools/arcGisQuery';
import {
  createSpatialNeighborCoordinator,
  type SpatialNeighborFetchResponse,
} from '@/services/spatialNeighborCoordinator';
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
                type: 'Polygon',
                coordinates: [
                  [
                    [18.4119, -33.9076],
                    [18.4121, -33.9076],
                    [18.4121, -33.9074],
                    [18.4119, -33.9074],
                    [18.4119, -33.9076],
                  ],
                ],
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

    const { neighbors, complete, completeUpToRadiusMeters } = await fetchCoctSpatialNeighbors(
      [18.411, -33.908],
      2000,
      mockFetcher
    );
    assert.ok(requestedUrl.includes('outSR=4326'), 'FeatureServer query must request EPSG:4326');
    const parsedUrl = new URL(requestedUrl, 'http://localhost');
    assert.strictEqual(
      parsedUrl.searchParams.get('geometryType'),
      'esriGeometryEnvelope',
      'fetchCoctSpatialNeighbors must use lightweight bbox envelope queries'
    );
    assert.strictEqual(
      parsedUrl.searchParams.get('resultRecordCount'),
      String(COCT_SPATIAL_NEIGHBOR_MAX_FEATURES),
      'fetchCoctSpatialNeighbors must request up to 100 features'
    );
    assert.strictEqual(
      parsedUrl.searchParams.get('orderByFields'),
      'SL_LAND_PRCL_KEY ASC',
      'fetchCoctSpatialNeighbors must request deterministic ordering'
    );
    const envelope = JSON.parse(parsedUrl.searchParams.get('geometry') || '{}');
    assert.ok(
      typeof envelope.xmin === 'number' &&
        typeof envelope.ymin === 'number' &&
        typeof envelope.xmax === 'number' &&
        typeof envelope.ymax === 'number' &&
        envelope.xmin < 18.411 &&
        envelope.xmax > 18.411 &&
        envelope.ymin < -33.908 &&
        envelope.ymax > -33.908,
      'envelope geometry must bracket subject coordinates in WGS84'
    );
    const outFields = parsedUrl.searchParams.get('outFields')?.split(',') ?? [];
    assert.ok(outFields.includes('Shape__Area'), 'FeatureServer query must request Shape__Area');
    assert.strictEqual(outFields.includes('SHAPE_Area'), false, 'FeatureServer query must not request nonexistent SHAPE_Area');
    assert.strictEqual(complete, true, '2 raw features without exceededTransferLimit must be marked complete');
    assert.strictEqual(completeUpToRadiusMeters, 2000);
    assert.strictEqual(neighbors.length, 1);
    assert.strictEqual(neighbors[0].erfNumber, '77701');
    assert.strictEqual(neighbors[0].areaSqm, 410, 'must compute geodesic WGS84 area from polygon geometry instead of Shape__Area');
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
          // Node's AbortSignal.timeout() uses an unref'd timer, so a mock
          // fetcher with no real socket needs a ref'd keep-alive timer until
          // the signal aborts (cleared immediately in the abort handler).
          const keepAlive = setTimeout(() => {
            reject(new Error('Expected AbortSignal.timeout(25) to abort before safety timer'));
          }, 2_000);
          const onAbort = () => {
            clearTimeout(keepAlive);
            reject(new DOMException('Timeout', 'TimeoutError'));
          };
          if (timeoutObservedSignal?.aborted) {
            onAbort();
            return;
          }
          timeoutObservedSignal?.addEventListener('abort', onAbort, { once: true });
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
            if (fallbackSignal?.aborted) {
              reject(new DOMException('Aborted fallback', 'AbortError'));
              return;
            }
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

  it('fetchCoctSpatialNeighbors marks complete=false on exceededTransferLimit or feature cap hit', async () => {
    // 1. exceededTransferLimit: true with fewer than 100 features -> complete: false
    const limitFlagFetcher = (async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({
        type: 'FeatureCollection',
        exceededTransferLimit: true,
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [18.412, -33.9075] },
            properties: { SL_LAND_PRCL_KEY: '1', PRTY_NMBR: '1' },
          },
        ],
      }),
    })) as unknown as typeof fetch;

    const flagged = await fetchCoctSpatialNeighbors([18.411, -33.908], 5000, limitFlagFetcher);
    assert.strictEqual(flagged.neighbors.length, 1);
    assert.strictEqual(
      flagged.complete,
      false,
      'exceededTransferLimit=true must mark result incomplete'
    );

    // 2. Raw feature count === 100 (even if some features are dropped for Null Island) -> complete: false
    const cappedFeatures = Array.from({ length: COCT_SPATIAL_NEIGHBOR_MAX_FEATURES }, (_, idx) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: idx < 5 ? [0, 0] : [18.412 + idx * 0.0001, -33.9075],
      },
      properties: {
        SL_LAND_PRCL_KEY: String(1000 + idx),
        PRTY_NMBR: String(1000 + idx),
      },
    }));

    const capHitFetcher = (async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({
        type: 'FeatureCollection',
        features: cappedFeatures,
      }),
    })) as unknown as typeof fetch;

    const capped = await fetchCoctSpatialNeighbors([18.411, -33.908], 5000, capHitFetcher);
    assert.strictEqual(capped.neighbors.length, COCT_SPATIAL_NEIGHBOR_MAX_FEATURES - 5);
    assert.strictEqual(
      capped.complete,
      false,
      'raw feature count === maxFeatures must mark result incomplete even after filtering'
    );
  });
});

describe('useCadastreComparables hook lifecycle & concurrency', () => {
  afterEach(() => {
    resetSpatialNeighborCoordinator();
  });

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

  it('dragging radiusKm from 0.25 to 2.0 preserves 250m initial radius and debounces intermediate steps', async () => {
    forceInMemoryFallback(true);
    await clearOfflineCadastre();
    const env = setupDom();

    const capturedUrls: string[] = [];
    const mockRemoteFetcher = (async (input: RequestInfo | URL) => {
      capturedUrls.push(String(input));
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ type: 'FeatureCollection', features: [] }),
      } as Response;
    }) as typeof fetch;

    // Provide 2 local candidates at different distances (300m and 900m) to verify
    // localWithinRadiusCount changes (0 -> 1 -> 2, still < 5) do NOT fire un-debounced fetches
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
      assert.strictEqual(
        capturedUrls.length,
        1,
        'initial mount at 0.25 km should fire 1 single-ring remote request'
      );
      const firstGeom = JSON.parse(
        new URL(capturedUrls[0]).searchParams.get('geometry') ?? '{}'
      ) as { ymax: number; ymin: number };
      const firstLatSpanDeg = firstGeom.ymax - firstGeom.ymin;
      assert.ok(
        firstLatSpanDeg < 0.01,
        `expected 250m bbox (~0.0045 deg lat span), got ${firstLatSpanDeg}`
      );

      for (const radiusKm of [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0]) {
        await act(async () => {
          root.render(React.createElement(Probe, { radiusKm }));
        });
      }
      await act(async () => {
        await new Promise((r) => setTimeout(r, REMOTE_FALLBACK_DEBOUNCE_MS + 60));
      });

      assert.strictEqual(
        capturedUrls.length,
        3,
        'intermediate drag steps must debounce away so only initial 250m (1 ring) + final 2000m (2 rings) execute'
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

  it('passes a 500m radius envelope to fetchCoctSpatialNeighbors instead of clamping up to 2000m', async () => {
    forceInMemoryFallback(true);
    await clearOfflineCadastre();
    const env = setupDom();

    const capturedUrls: string[] = [];
    const mockRemoteFetcher = (async (input: RequestInfo | URL) => {
      capturedUrls.push(String(input));
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ type: 'FeatureCollection', features: [] }),
      } as Response;
    }) as typeof fetch;

    const emptySearcher = (async () => []) as typeof import('@/services/offlineCadastreService').searchOfflineCadastre;

    const Probe: React.FC = () => {
      useCadastreComparables({
        subject: GREEN_POINT_SUBJECT,
        radiusKm: 0.5,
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
        root.render(React.createElement(Probe));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.strictEqual(capturedUrls.length, 1, 'should issue one remote query for 500m');
      const parsed = new URL(capturedUrls[0]);
      const geom = JSON.parse(parsed.searchParams.get('geometry') ?? '{}') as {
        xmin: number;
        ymin: number;
        xmax: number;
        ymax: number;
      };
      const expected500m = computeRadiusBbox(GREEN_POINT_SUBJECT.coordinates!, 500);
      assert.ok(
        Math.abs(geom.xmin - expected500m[0]) < 1e-6 &&
          Math.abs(geom.ymin - expected500m[1]) < 1e-6 &&
          Math.abs(geom.xmax - expected500m[2]) < 1e-6 &&
          Math.abs(geom.ymax - expected500m[3]) < 1e-6,
        '500m search must query a 500m envelope rather than clamping up to 2000m'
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

describe('queryFeatureServer AbortSignal propagation', () => {
  it('aborts in-flight FeatureServer queries when caller AbortSignal fires', async () => {
    const controller = new AbortController();
    let observedSignal: AbortSignal | undefined;

    const mockFetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      observedSignal = init?.signal ?? undefined;
      return await new Promise<Response>((_resolve, reject) => {
        if (init?.signal?.aborted) {
          reject(init.signal.reason ?? new Error('Aborted'));
          return;
        }
        init?.signal?.addEventListener(
          'abort',
          () => reject(init.signal?.reason ?? new Error('Aborted')),
          { once: true }
        );
      });
    }) as typeof fetch;

    const queryPromise = queryFeatureServer(
      COCT_FEATURE_ENDPOINTS.parcels,
      {
        bbox: [18.40, -33.92, 18.42, -33.90],
        timeoutMs: 8_000,
        signal: controller.signal,
      },
      mockFetcher
    );

    controller.abort(new Error('caller-cancelled'));
    await assert.rejects(queryPromise, /caller-cancelled|aborted/i);
    assert.ok(observedSignal, 'fetcher must receive a composed AbortSignal');
    assert.strictEqual(observedSignal.aborted, true, 'composed signal must abort when caller aborts');
  });

  it('falls back cleanly when AbortSignal.any is unavailable', async () => {
    const originalAny = AbortSignal.any;
    (AbortSignal as unknown as { any?: typeof AbortSignal.any }).any = undefined;

    try {
      const controller = new AbortController();
      let observedSignal: AbortSignal | undefined;

      const mockFetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        observedSignal = init?.signal ?? undefined;
        return await new Promise<Response>((_resolve, reject) => {
          if (init?.signal?.aborted) {
            reject(init.signal.reason ?? new Error('Aborted'));
            return;
          }
          init?.signal?.addEventListener(
            'abort',
            () => reject(init.signal?.reason ?? new Error('Aborted')),
            { once: true }
          );
        });
      }) as typeof fetch;

      const queryPromise = queryFeatureServer(
        COCT_FEATURE_ENDPOINTS.parcels,
        {
          bbox: [18.40, -33.92, 18.42, -33.90],
          timeoutMs: 8_000,
          signal: controller.signal,
        },
        mockFetcher
      );

      controller.abort(new Error('fallback-cancelled'));
      await assert.rejects(queryPromise, /fallback-cancelled|aborted/i);
      assert.ok(observedSignal, 'fallback must still attach an AbortSignal');
      assert.strictEqual(observedSignal.aborted, true);
    } finally {
      (AbortSignal as unknown as { any?: typeof AbortSignal.any }).any = originalAny;
    }
  });

  it('passes orderByFields and throws on HTTP 200 ArcGIS error payloads or non-array features without poisoning coordinator cache', async () => {
    let capturedUrl = '';
    const orderByFetcher = (async (input: RequestInfo | URL) => {
      capturedUrl = String(input);
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ type: 'FeatureCollection', features: [] }),
      } as Response;
    }) as typeof fetch;

    await queryFeatureServer(
      COCT_FEATURE_ENDPOINTS.parcels,
      {
        bbox: [18.40, -33.92, 18.42, -33.90],
        orderByFields: 'SL_LAND_PRCL_KEY ASC',
      },
      orderByFetcher
    );
    assert.strictEqual(
      new URL(capturedUrl).searchParams.get('orderByFields'),
      'SL_LAND_PRCL_KEY ASC',
      'queryFeatureServer must pass orderByFields to the query string'
    );

    const coordinator = createSpatialNeighborCoordinator();

    // 1. HTTP 200 ArcGIS { error: { code, message } } payload must throw with code & message and leave cache empty
    const arcGisErrorFetcher = (async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({
        error: {
          code: 400,
          message: 'Unable to complete operation.',
        },
      }),
    })) as unknown as typeof fetch;

    await assert.rejects(
      () =>
        coordinator.query({
          center: [18.411, -33.908],
          radiusMeters: 2000,
          queryFn: (center, radiusM, signal) =>
            fetchCoctSpatialNeighbors(center, radiusM, arcGisErrorFetcher, signal),
        }),
      /400.*Unable to complete operation\./
    );
    assert.strictEqual(
      coordinator.getStats().cacheSize,
      0,
      'HTTP 200 ArcGIS error payload must not poison spatialNeighborCoordinator cache'
    );

    // 2. HTTP 200 response with non-array features must throw and leave cache empty
    const badFeaturesFetcher = (async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({
        type: 'FeatureCollection',
        features: null,
      }),
    })) as unknown as typeof fetch;

    await assert.rejects(
      () =>
        coordinator.query({
          center: [18.411, -33.908],
          radiusMeters: 2000,
          queryFn: (center, radiusM, signal) =>
            fetchCoctSpatialNeighbors(center, radiusM, badFeaturesFetcher, signal),
        }),
      /features/i
    );
    assert.strictEqual(
      coordinator.getStats().cacheSize,
      0,
      'HTTP 200 non-array features payload must not poison spatialNeighborCoordinator cache'
    );
  });
});

describe('spatialNeighborCoordinator', () => {
  it('deduplicates concurrent identical-radius requests and serves repeat visits & narrower radii from complete cache entries', async () => {
    let currentTime = 1_000_000;
    const coordinator = createSpatialNeighborCoordinator({
      maxEntries: 4,
      ttlMs: 60_000,
      now: () => currentTime,
    });

    let callCount = 0;
    let resolveUpstream!: (res: SpatialNeighborFetchResponse<ComparableCandidateInput>) => void;
    const queryFn = () => {
      callCount += 1;
      return new Promise<SpatialNeighborFetchResponse<ComparableCandidateInput>>((resolve) => {
        resolveUpstream = resolve;
      });
    };

    const p1 = coordinator.query({
      center: [18.411001, -33.908001],
      radiusMeters: 5000,
      queryFn,
    });
    const p2 = coordinator.query({
      center: [18.411002, -33.908002],
      radiusMeters: 5000,
      queryFn,
    });

    assert.strictEqual(callCount, 1, 'concurrent identical requests must share one upstream call');
    assert.strictEqual(coordinator.getStats().inFlightCount, 1);

    resolveUpstream({ neighbors: [SAMPLE_CANDIDATES[1]], complete: true });
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.strictEqual(r1.fromCache, false);
    assert.strictEqual(r2.fromCache, false);
    assert.strictEqual(r1.complete, true);
    assert.strictEqual(r1.neighbors.length, 1);
    assert.strictEqual(r2.neighbors.length, 1);

    // Repeat visit at same radius hits cache with zero network requests
    const repeat = await coordinator.query({
      center: [18.411, -33.908],
      radiusMeters: 5000,
      queryFn,
    });
    assert.strictEqual(repeat.fromCache, true);
    assert.strictEqual(callCount, 1);

    // Narrower radius on same parcel reuses verified-complete cached 5000m response with zero network requests
    const narrowed = await coordinator.query({
      center: [18.411, -33.908],
      radiusMeters: 2000,
      queryFn,
    });
    assert.strictEqual(narrowed.fromCache, true);
    assert.strictEqual(narrowed.complete, true);
    assert.strictEqual(narrowed.neighbors.length, 1);
    assert.strictEqual(callCount, 1);

    // After TTL expires, a new upstream request is issued
    currentTime += 61_000;
    const pExpired = coordinator.query({
      center: [18.411, -33.908],
      radiusMeters: 2000,
      queryFn,
    });
    assert.strictEqual(callCount, 2, 'expired cache entry must trigger a fresh upstream request');
    resolveUpstream({ neighbors: [SAMPLE_CANDIDATES[2]], complete: true });
    const expiredRes = await pExpired;
    assert.strictEqual(expiredRes.fromCache, false);
    assert.strictEqual(expiredRes.neighbors[0].erfNumber, '2050');
  });

  it('does NOT reuse an incomplete 5000m cache entry for narrower 2000m or 500m requests', async () => {
    const coordinator = createSpatialNeighborCoordinator({
      maxEntries: 8,
      ttlMs: 60_000,
    });

    const requestedRadii: number[] = [];
    const queryFn = async (
      _center: [number, number],
      radiusMeters: number
    ): Promise<SpatialNeighborFetchResponse<ComparableCandidateInput>> => {
      requestedRadii.push(radiusMeters);
      if (radiusMeters === 5000) {
        return { neighbors: [SAMPLE_CANDIDATES[1]], complete: false };
      }
      return { neighbors: [SAMPLE_CANDIDATES[2]], complete: false };
    };

    // Populate 5000m with complete: false
    const wide = await coordinator.query({
      center: [18.411, -33.908],
      radiusMeters: 5000,
      queryFn,
    });
    assert.strictEqual(wide.fromCache, false);
    assert.strictEqual(wide.complete, false);
    assert.deepStrictEqual(requestedRadii, [5000]);

    // Exact 5000m still reuses cache even though complete === false
    const wideRepeat = await coordinator.query({
      center: [18.411, -33.908],
      radiusMeters: 5000,
      queryFn,
    });
    assert.strictEqual(wideRepeat.fromCache, true);
    assert.deepStrictEqual(requestedRadii, [5000]);

    // Narrowing to 2000m must NOT reuse incomplete 5000m cache
    const mid = await coordinator.query({
      center: [18.411, -33.908],
      radiusMeters: 2000,
      queryFn,
    });
    assert.strictEqual(mid.fromCache, false);
    assert.strictEqual(mid.neighbors[0].erfNumber, '2050');
    assert.deepStrictEqual(requestedRadii, [5000, 2000]);

    // Narrowing to 500m must NOT reuse incomplete 5000m or 2000m cache
    const tight = await coordinator.query({
      center: [18.411, -33.908],
      radiusMeters: 500,
      queryFn,
    });
    assert.strictEqual(tight.fromCache, false);
    assert.deepStrictEqual(requestedRadii, [5000, 2000, 500]);
  });

  it('does NOT deduplicate concurrent 5000m and 2000m requests onto the same in-flight promise', async () => {
    const coordinator = createSpatialNeighborCoordinator();
    const resolvers = new Map<
      number,
      (res: SpatialNeighborFetchResponse<ComparableCandidateInput>) => void
    >();
    const startedRadii: number[] = [];

    const queryFn = (_center: [number, number], radiusMeters: number) => {
      startedRadii.push(radiusMeters);
      return new Promise<SpatialNeighborFetchResponse<ComparableCandidateInput>>((resolve) => {
        resolvers.set(radiusMeters, resolve);
      });
    };

    const p5000 = coordinator.query({
      center: [18.411, -33.908],
      radiusMeters: 5000,
      queryFn,
    });
    const p2000 = coordinator.query({
      center: [18.411, -33.908],
      radiusMeters: 2000,
      queryFn,
    });
    // Concurrent identical 2000m request MUST still deduplicate with p2000
    const p2000Dup = coordinator.query({
      center: [18.411, -33.908],
      radiusMeters: 2000,
      queryFn,
    });

    assert.deepStrictEqual(
      startedRadii,
      [5000, 2000],
      'concurrent 5000m and 2000m requests must run separately while identical 2000m requests deduplicate'
    );
    assert.strictEqual(coordinator.getStats().inFlightCount, 2);

    resolvers.get(5000)?.({ neighbors: [SAMPLE_CANDIDATES[1]], complete: false });
    resolvers.get(2000)?.({ neighbors: [SAMPLE_CANDIDATES[2]], complete: true });

    const [r5000, r2000, r2000Dup] = await Promise.all([p5000, p2000, p2000Dup]);
    assert.strictEqual(r5000.neighbors[0].erfNumber, '2046');
    assert.strictEqual(r2000.neighbors[0].erfNumber, '2050');
    assert.strictEqual(r2000Dup.neighbors[0].erfNumber, '2050');
  });

  it('uses reference-counted cancellation so one cancelling subscriber does not abort another', async () => {
    const coordinator = createSpatialNeighborCoordinator();
    let upstreamSignal: AbortSignal | null = null;
    let resolveUpstream!: (res: SpatialNeighborFetchResponse<ComparableCandidateInput>) => void;

    const queryFn = (_center: [number, number], _radiusM: number, signal: AbortSignal) => {
      upstreamSignal = signal;
      return new Promise<SpatialNeighborFetchResponse<ComparableCandidateInput>>((resolve, reject) => {
        resolveUpstream = resolve;
        signal.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')), {
          once: true,
        });
      });
    };

    const subA = new AbortController();
    const subB = new AbortController();

    const pA = coordinator.query({
      center: [18.411, -33.908],
      radiusMeters: 2000,
      signal: subA.signal,
      queryFn,
    });
    const pB = coordinator.query({
      center: [18.411, -33.908],
      radiusMeters: 2000,
      signal: subB.signal,
      queryFn,
    });

    // Abort subscriber A while subscriber B is still active
    subA.abort(new Error('subA-unmounted'));
    await assert.rejects(pA, /subA-unmounted|aborted/i);
    assert.strictEqual(
      upstreamSignal?.aborted,
      false,
      'upstream must NOT abort while subscriber B is still awaiting'
    );

    // Subscriber B still receives the resolved result
    resolveUpstream({ neighbors: [SAMPLE_CANDIDATES[1]], complete: true });
    const resB = await pB;
    assert.strictEqual(resB.neighbors.length, 1);

    // Now test aborting ALL subscribers -> upstream must abort immediately
    coordinator.reset();
    let secondUpstreamSignal: AbortSignal | null = null;
    const subC = new AbortController();
    const subD = new AbortController();

    const pC = coordinator.query({
      center: [18.42, -33.91],
      radiusMeters: 2000,
      signal: subC.signal,
      queryFn: (_c, _r, sig) => {
        secondUpstreamSignal = sig;
        return new Promise<SpatialNeighborFetchResponse<ComparableCandidateInput>>((_res, rej) => {
          sig.addEventListener('abort', () => rej(sig.reason ?? new Error('aborted')), {
            once: true,
          });
        });
      },
    });
    const pD = coordinator.query({
      center: [18.42, -33.91],
      radiusMeters: 2000,
      signal: subD.signal,
      queryFn: () => Promise.resolve({ neighbors: [], complete: true }),
    });

    subC.abort();
    await assert.rejects(pC);
    assert.strictEqual(secondUpstreamSignal?.aborted, false);

    subD.abort();
    await assert.rejects(pD);
    assert.strictEqual(
      secondUpstreamSignal?.aborted,
      true,
      'upstream must abort once all subscribers cancel'
    );
    assert.strictEqual(coordinator.getStats().inFlightCount, 0);
  });

  it('bounds in-memory cache size using LRU eviction', async () => {
    const coordinator = createSpatialNeighborCoordinator({ maxEntries: 2, ttlMs: 60_000 });
    let calls = 0;
    const queryFn = async (): Promise<SpatialNeighborFetchResponse<ComparableCandidateInput>> => {
      calls += 1;
      return { neighbors: [SAMPLE_CANDIDATES[1]], complete: true };
    };

    await coordinator.query({ center: [18.41, -33.91], radiusMeters: 2000, queryFn });
    await coordinator.query({ center: [18.42, -33.92], radiusMeters: 2000, queryFn });
    assert.strictEqual(coordinator.getStats().cacheSize, 2);

    // Touch first parcel so second becomes LRU
    await coordinator.query({ center: [18.41, -33.91], radiusMeters: 2000, queryFn });
    assert.strictEqual(calls, 2);

    // Adding third parcel evicts second parcel
    await coordinator.query({ center: [18.43, -33.93], radiusMeters: 2000, queryFn });
    assert.strictEqual(coordinator.getStats().cacheSize, 2);
    assert.strictEqual(calls, 3);

    // First parcel is still cached; second parcel must re-fetch
    const firstAgain = await coordinator.query({
      center: [18.41, -33.91],
      radiusMeters: 2000,
      queryFn,
    });
    assert.strictEqual(firstAgain.fromCache, true);
    assert.strictEqual(calls, 3);

    const secondAgain = await coordinator.query({
      center: [18.42, -33.92],
      radiusMeters: 2000,
      queryFn,
    });
    assert.strictEqual(secondAgain.fromCache, false);
    assert.strictEqual(calls, 4);
  });
});

describe('useCadastreComparables Phase 1 parallelism and Phase 2 cancellation guards', () => {
  afterEach(async () => {
    resetSpatialNeighborCoordinator();
    forceInMemoryFallback(false);
    await clearOfflineCadastre();
  });

  it('runs Phase 1 suburb and Cape Town searches in parallel and skips IndexedDB hydration when cancelled', async () => {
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

    const requestedQueries: string[] = [];
    const pendingSearchResolvers: Array<(rows: OfflineParcelMetadata[]) => void> = [];
    const mockSearcher = ((query: string) => {
      requestedQueries.push(query);
      return new Promise<OfflineParcelMetadata[]>((resolve) => {
        pendingSearchResolvers.push(resolve);
      });
    }) as unknown as typeof import('@/services/offlineCadastreService').searchOfflineCadastre;

    let remoteSignalAborted = false;
    let resolveRemote!: (res: Response) => void;
    const mockRemoteFetcher = ((_input: RequestInfo | URL, init?: RequestInit) => {
      init?.signal?.addEventListener('abort', () => {
        remoteSignalAborted = true;
      });
      return new Promise<Response>((resolve) => {
        resolveRemote = resolve;
      });
    }) as typeof fetch;

    const Probe: React.FC = () => {
      useCadastreComparables({
        subject: GREEN_POINT_SUBJECT,
        radiusKm: 2,
        zoningMatchOnly: false,
        cadastreSearcher: mockSearcher,
        remoteFetcher: mockRemoteFetcher,
      });
      return null;
    };

    const container = dom.window.document.getElementById('root')!;
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(React.createElement(Probe));
      });

      // Both suburb and Cape Town searches must be kicked off in parallel before either resolves
      assert.deepStrictEqual(
        requestedQueries,
        ['Green Point', 'Cape Town'],
        'Phase 1 must run suburb and Cape Town IndexedDB searches in parallel'
      );

      // Resolve both Phase 1 searches with empty arrays to trigger Phase 2
      await act(async () => {
        for (const resolve of pendingSearchResolvers) {
          resolve([]);
        }
        await new Promise((r) => setTimeout(r, 20));
      });

      // Unmount before Phase 2 resolves -> must abort upstream and skip IndexedDB hydration
      await act(async () => {
        root.unmount();
      });

      assert.strictEqual(remoteSignalAborted, true, 'unmounting must abort in-flight remote fetch');

      // Even if a stale response resolves after cancellation, zero IndexedDB writes may occur
      resolveRemote({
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

      await new Promise((r) => setTimeout(r, 30));
      const stats = await getOfflineCadastreStats();
      assert.strictEqual(
        stats.recordCount,
        0,
        'superseded/cancelled hook must not call hydrateLiveCadastreRecords'
      );
    } finally {
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});

describe('concentric rings, bounded pagination, coverage bounds, and HTTP 200 ArcGIS error validation', () => {
  const makeFeature = (id: string, lng: number, lat: number) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [lng, lat] },
    properties: {
      SL_LAND_PRCL_KEY: id,
      PRTY_NMBR: id,
      ZONING: 'GR4',
      OFC_SBRB_NAME: 'Green Point',
      Shape__Area: 600,
    },
  });

  it('fetchCoctSpatialNeighbors paginates with resultOffset when exceededTransferLimit is true, stops at 3-request cap, deduplicates, and sorts by distance', async () => {
    const requests: Array<{ resultOffset: string | null; orderByFields: string | null; resultRecordCount: string | null; latSpan: number }> = [];

    const mockFetcher = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const geom = JSON.parse(url.searchParams.get('geometry') ?? '{}') as { ymin: number; ymax: number };
      const callIdx = requests.length;
      requests.push({
        resultOffset: url.searchParams.get('resultOffset'),
        orderByFields: url.searchParams.get('orderByFields'),
        resultRecordCount: url.searchParams.get('resultRecordCount'),
        latSpan: geom.ymax - geom.ymin,
      });

      // Request 0: inner 500m ring completes in 1 page with 2 parcels (farther listed first)
      if (callIdx === 0) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({
            type: 'FeatureCollection',
            properties: { exceededTransferLimit: false },
            features: [
              makeFeature('P-MID', 18.414, -33.908), // ~277m
              makeFeature('P-NEAR', 18.4115, -33.908), // ~46m
            ],
          }),
        } as Response;
      }

      // Request 1: outer 5000m ring page 1 (resultOffset=0) returns duplicate P-NEAR + far parcel, exceededTransferLimit=true
      if (callIdx === 1) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({
            type: 'FeatureCollection',
            exceededTransferLimit: true,
            features: [
              makeFeature('P-NEAR', 18.4115, -33.908), // duplicate of inner ring
              makeFeature('P-FAR-2', 18.435, -33.908), // ~2.2km
            ],
          }),
        } as Response;
      }

      // Request 2: outer 5000m ring page 2 (resultOffset=2) still has exceededTransferLimit=true -> hits 3-request cap
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          type: 'FeatureCollection',
          exceededTransferLimit: true,
          features: [
            makeFeature('P-FAR-1', 18.422, -33.908), // ~1.0km
          ],
        }),
      } as Response;
    }) as typeof fetch;

    const result = await fetchCoctSpatialNeighbors([18.411, -33.908], 5000, mockFetcher);

    assert.strictEqual(requests.length, 3, 'must stop at the 3-request cap');
    assert.strictEqual(requests[0].resultOffset, '0');
    assert.strictEqual(requests[1].resultOffset, '0');
    assert.strictEqual(requests[2].resultOffset, '2', 'must advance resultOffset by previous page length');
    assert.ok(requests[0].latSpan < requests[1].latSpan, 'inner 500m ring must precede outer 5000m ring');
    for (const req of requests) {
      assert.strictEqual(req.orderByFields, 'SL_LAND_PRCL_KEY ASC');
      assert.strictEqual(req.resultRecordCount, '100');
    }

    assert.strictEqual(result.complete, false, 'outer ring truncated at request cap');
    assert.strictEqual(
      result.completeUpToRadiusMeters,
      500,
      'inner 500m ring completed so completeUpToRadiusMeters must be 500'
    );
    assert.deepStrictEqual(
      result.neighbors.map((n) => n.erfNumber),
      ['P-NEAR', 'P-MID', 'P-FAR-1', 'P-FAR-2'],
      'neighbors must be deduplicated and sorted by Haversine distance ascending'
    );
  });

  it('SpatialNeighborCoordinator reuses truncated 5000m cache for 500m when completeUpToRadiusMeters >= 500, rejects 2000m, and keeps findInFlight exact', async () => {
    const coordinator = createSpatialNeighborCoordinator({ maxEntries: 8, ttlMs: 60_000 });
    let fetchCount = 0;

    // Seed truncated 5000m entry that is complete up to 500m
    const res5000 = await coordinator.query({
      center: [18.411, -33.908],
      radiusMeters: 5000,
      queryFn: async () => {
        fetchCount += 1;
        return {
          neighbors: [SAMPLE_CANDIDATES[1]],
          complete: false,
          completeUpToRadiusMeters: 500,
        };
      },
    });
    assert.strictEqual(res5000.fromCache, false);
    assert.strictEqual(res5000.complete, false);
    assert.strictEqual(res5000.completeUpToRadiusMeters, 500);
    assert.strictEqual(fetchCount, 1);

    // Narrowing to 500m reuses cached 5000m entry because completeUpToRadiusMeters (500) >= 500
    const res500 = await coordinator.query({
      center: [18.411, -33.908],
      radiusMeters: 500,
      queryFn: async () => {
        fetchCount += 1;
        return { neighbors: [], complete: true, completeUpToRadiusMeters: 500 };
      },
    });
    assert.strictEqual(res500.fromCache, true, '500m request must reuse 5000m cache when completeUpToRadiusMeters >= 500');
    assert.strictEqual(fetchCount, 1);

    // Narrowing to 2000m MUST reject reuse because complete=false and completeUpToRadiusMeters (500) < 2000
    const res2000 = await coordinator.query({
      center: [18.411, -33.908],
      radiusMeters: 2000,
      queryFn: async () => {
        fetchCount += 1;
        return {
          neighbors: [SAMPLE_CANDIDATES[1], SAMPLE_CANDIDATES[2]],
          complete: true,
          completeUpToRadiusMeters: 2000,
        };
      },
    });
    assert.strictEqual(res2000.fromCache, false, '2000m request must NOT reuse truncated 5000m entry');
    assert.strictEqual(res2000.neighbors.length, 2);
    assert.strictEqual(fetchCount, 2);

    // Exact-radius repeat of truncated 5000m entry still reuses cache anytime
    const repeat5000 = await coordinator.query({
      center: [18.411, -33.908],
      radiusMeters: 5000,
      queryFn: async () => {
        fetchCount += 1;
        return { neighbors: [], complete: true, completeUpToRadiusMeters: 5000 };
      },
    });
    assert.strictEqual(repeat5000.fromCache, true, 'exact-radius match must reuse cache anytime');
    assert.strictEqual(fetchCount, 2);

    // Verify findInFlight restricts to exact coordKey + radiusMeters (narrower caller does NOT attach to wider in-flight)
    coordinator.reset();
    let inFlightCalls = 0;
    type CoveragePayload = {
      neighbors: ComparableCandidateInput[];
      complete: boolean;
      completeUpToRadiusMeters: number;
    };
    let resolveWide!: (r: CoveragePayload) => void;
    let resolveNarrow!: (r: CoveragePayload) => void;

    const widePromise = coordinator.query({
      center: [18.42, -33.91],
      radiusMeters: 5000,
      queryFn: () => {
        inFlightCalls += 1;
        return new Promise<CoveragePayload>((resolve) => {
          resolveWide = resolve;
        });
      },
    });

    const narrowPromise = coordinator.query({
      center: [18.42, -33.91],
      radiusMeters: 500,
      queryFn: () => {
        inFlightCalls += 1;
        return new Promise<CoveragePayload>((resolve) => {
          resolveNarrow = resolve;
        });
      },
    });

    assert.strictEqual(inFlightCalls, 2, 'narrower in-flight caller must NOT attach to unverified wider in-flight fetch');
    assert.strictEqual(coordinator.getStats().inFlightCount, 2);

    resolveNarrow({ neighbors: [SAMPLE_CANDIDATES[1]], complete: true, completeUpToRadiusMeters: 500 });
    resolveWide({ neighbors: [SAMPLE_CANDIDATES[2]], complete: false, completeUpToRadiusMeters: 500 });
    const [narrowRes, wideRes] = await Promise.all([narrowPromise, widePromise]);
    assert.strictEqual(narrowRes.neighbors[0].erfNumber, SAMPLE_CANDIDATES[1].erfNumber);
    assert.strictEqual(wideRes.neighbors[0].erfNumber, SAMPLE_CANDIDATES[2].erfNumber);
  });

  it('aborting caller AbortSignal cancels remaining ring/page requests without writing partial results to coordinator cache', async () => {
    const coordinator = createSpatialNeighborCoordinator({ maxEntries: 8, ttlMs: 60_000 });
    const callerController = new AbortController();
    let fetchCalls = 0;

    const mockFetcher = (async () => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        // Abort after inner ring resolves, before outer ring starts
        callerController.abort(new Error('user-cancelled-mid-pagination'));
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({
            type: 'FeatureCollection',
            exceededTransferLimit: false,
            features: [makeFeature('P-INNER', 18.4115, -33.908)],
          }),
        } as Response;
      }
      throw new Error('Second ring should never be fetched after abort');
    }) as typeof fetch;

    await assert.rejects(
      coordinator.query({
        center: [18.411, -33.908],
        radiusMeters: 5000,
        signal: callerController.signal,
        queryFn: (center, radiusMeters, signal) =>
          fetchCoctSpatialNeighbors(center, radiusMeters, mockFetcher, signal),
      }),
      /user-cancelled-mid-pagination|aborted/i
    );

    assert.strictEqual(fetchCalls, 1, 'remaining rings/pages must not be requested after abort');
    assert.strictEqual(
      coordinator.getStats().cacheSize,
      0,
      'aborted multi-ring fetch must NOT write partial results into coordinator cache'
    );
  });

  it('queryFeatureServer and queryFeatureServerWithMeta throw on HTTP 200 ArcGIS error payloads and non-array features, leaving coordinator cache empty', async () => {
    const coordinator = createSpatialNeighborCoordinator({ maxEntries: 8, ttlMs: 60_000 });

    const errorPayloadFetcher = (async () =>
      ({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          error: { code: 400, message: 'Unable to complete operation.' },
        }),
      }) as Response) as typeof fetch;

    await assert.rejects(
      queryFeatureServer(
        COCT_FEATURE_ENDPOINTS.parcels,
        { bbox: [18.40, -33.92, 18.42, -33.90] },
        errorPayloadFetcher
      ),
      /400.*Unable to complete operation/
    );

    await assert.rejects(
      coordinator.query({
        center: [18.411, -33.908],
        radiusMeters: 1000,
        queryFn: (center, radiusMeters, signal) =>
          fetchCoctSpatialNeighbors(center, radiusMeters, errorPayloadFetcher, signal),
      }),
      /400.*Unable to complete operation/
    );
    assert.strictEqual(
      coordinator.getStats().cacheSize,
      0,
      'HTTP 200 ArcGIS error must NOT poison coordinator cache'
    );

    const malformedFeaturesFetcher = (async () =>
      ({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          type: 'FeatureCollection',
          features: null,
        }),
      }) as Response) as typeof fetch;

    await assert.rejects(
      queryFeatureServerWithMeta(
        COCT_FEATURE_ENDPOINTS.parcels,
        { bbox: [18.40, -33.92, 18.42, -33.90] },
        malformedFeaturesFetcher
      ),
      /features is not an array/i
    );

    await assert.rejects(
      coordinator.query({
        center: [18.411, -33.908],
        radiusMeters: 1000,
        queryFn: (center, radiusMeters, signal) =>
          fetchCoctSpatialNeighbors(center, radiusMeters, malformedFeaturesFetcher, signal),
      }),
      /features is not an array/i
    );
    assert.strictEqual(
      coordinator.getStats().cacheSize,
      0,
      'malformed features payload must NOT poison coordinator cache'
    );
  });
});
