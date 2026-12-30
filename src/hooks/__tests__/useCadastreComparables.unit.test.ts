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
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  isValidCapeTownCoord,
  extractParcelLngLat,
  scoreAndFilterComparables,
  fetchCoctSpatialNeighbors,
  dispatchCenterOnComparable,
  type ComparableCandidateInput,
  type SubjectParcelInput,
} from '../useCadastreComparables';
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

    const errorFetcher = (async () =>
      ({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          error: {
            code: 400,
            message: 'Unable to complete operation.',
            details: ["'outFields' parameter is invalid"],
          },
        }),
      }) as Response) as typeof fetch;

    await assert.rejects(
      () => fetchCoctSpatialNeighbors([18.411, -33.908], 2000, errorFetcher),
      /ArcGIS query error \(400\)/
    );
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
