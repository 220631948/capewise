/**
 * FILE: scripts/pbi-cct-comparables.test.ts
 * PURPOSE: TDD test for the cct_comparables agent-core tool.
 *          Covers Null-Island/range guards, mock FeatureServer responses,
 *          evidence tiering, and absence of invented valuations.
 * STATUS: RED (written before implementation wiring verified)
 * RESPONSIBILITIES:
 *   - Rejects [0,0] Null-Island center
 *   - Rejects out-of-range coordinates
 *   - Returns normalized comparable records from mock FeatureServer
 *   - Tags Tier-1 evidence with cct-open-data source
 *   - Does not invent sale prices or market values
 *   - Handles empty feature results gracefully
 * DEPENDENCIES: node:test, node:assert/strict
 * AI AGENT NOTES:
 *   - No network: injects a mock fetcher returning a GeoJSON FeatureCollection.
 *   - Comparables are spatial neighbours only; asserts no price/valuation fields.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCctComparablesTool } from '@/agent-core/tools/cctComparables';
import {
  COCT_FEATURE_ENDPOINTS,
  queryFeatureServer,
} from '@/agent-core/tools/arcGisQuery';
import { haversineKilometersLngLat } from '@/utils/haversine';

const MOCK_FETCH = async (_input: RequestInfo | URL, _init?: RequestInit) => {
  return new Response(
    JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
          properties: {
            PRTY_NMBR: '1029',
            SG26_CODE: 'C01600000000012300000',
            ZONING: 'SR1',
            LU_LGL_STS_DSCR: 'Single Residential 1: Conventional Housing (SR1)',
            STR_NAME: 'Retreat Road',
            ADR_NO: '5',
            ADR_NO_SFX: '',
            OFC_SBRB_NAME: 'Cafda Village',
            WARD_NAME: 'Subcouncil 20',
          },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [18.4250, -33.9255] },
          properties: {
            PRTY_NMBR: '1030',
            SG26_CODE: 'C01600000000012400000',
            ZONING: 'GR2',
            LU_LGL_STS_DSCR: 'General Residential 2 (GR2)',
            STR_NAME: 'Sea View Drive',
            ADR_NO: '12',
            ADR_NO_SFX: 'A',
            OFC_SBRB_NAME: 'Retreat',
            WARD_NAME: 'Subcouncil 20',
          },
        },
      ],
    } as unknown as string),
    { status: 200, headers: { 'content-type': 'application/geo+json' } }
  );
};

const EMPTY_FETCH = async (_input: RequestInfo | URL, _init?: RequestInit) => {
  return new Response(
    JSON.stringify({ type: 'FeatureCollection', features: [] }),
    { status: 200, headers: { 'content-type': 'application/geo+json' } }
  );
};

const ctx = {
  userId: 'test-user',
  tenantId: 'test-tenant',
  sessionId: 'test-session',
  traceId: 'test-trace',
  budgetRemainingCent: 200,
} as const;

describe('cct_comparables — Null-Island / range guards', () => {
  it('rejects Null-Island [0,0] center', async () => {
    const tool = createCctComparablesTool(MOCK_FETCH);
    await assert.rejects(
      () => tool.handler({ center: [0, 0] } as never, ctx),
      /Null-Island/
    );
  });

  it('rejects out-of-range longitude', async () => {
    const tool = createCctComparablesTool(MOCK_FETCH);
    await assert.rejects(
      () => tool.handler({ center: [200, -33.9] } as never, ctx),
      /out of range/
    );
  });

  it('rejects out-of-range latitude', async () => {
    const tool = createCctComparablesTool(MOCK_FETCH);
    await assert.rejects(
      () => tool.handler({ center: [18.4, 100] } as never, ctx),
      /out of range/
    );
  });

  it('rejects non-finite coordinates', async () => {
    const tool = createCctComparablesTool(MOCK_FETCH);
    await assert.rejects(
      () => tool.handler({ center: [NaN, -33.9] } as never, ctx),
      /finite/
    );
  });
});

describe('cct_comparables — successful FeatureServer response', () => {
  it('returns normalized comparable records with erf, zoning, address', async () => {
    const tool = createCctComparablesTool(MOCK_FETCH);
    const result = await tool.handler(
      { center: [18.4241, -33.9249], radiusMeters: 1000, maxFeatures: 10 },
      ctx
    );

    assert.ok(result.ok !== false);
    const json = result.content.find((c) => c.type === 'json');
    assert.ok(json, 'expected a json content block');
    const data = json.data as Record<string, unknown>;
    const comparables = data.comparables as unknown[];
    assert.equal(comparables.length, 2);

    const first = comparables[0] as Record<string, unknown>;
    assert.equal(first.erfNumber, '1029');
    assert.equal(first.sg26Code, 'C01600000000012300000');
    assert.equal(first.zoningCode, 'SR1');
    assert.equal(first.suburb, 'Cafda Village');
    assert.ok(typeof first.address === 'string' && first.address.length > 0);
    assert.ok(typeof first.distanceMeters === 'number');

    // No invented sale prices or market values
    assert.equal((first as Record<string, unknown>).salePrice, undefined);
    assert.equal((first as Record<string, unknown>).marketValuation, undefined);
  });

  it('tags Tier-1 evidence with cct-open-data source', async () => {
    const tool = createCctComparablesTool(MOCK_FETCH);
    const result = await tool.handler(
      { center: [18.4241, -33.9249] },
      ctx
    );
    const ev = result.evidence[0];
    assert.equal(ev.tier, 1);
    assert.equal(ev.source, 'cct-open-data');
    assert.equal(ev.toolName, 'cct_comparables');
    assert.ok(ev.assertions.some((a) => a.includes('spatial neighbours')));
  });

  it('handles empty feature results gracefully', async () => {
    const tool = createCctComparablesTool(EMPTY_FETCH);
    const result = await tool.handler(
      { center: [18.4241, -33.9249], radiusMeters: 100 },
      ctx
    );
    const json = result.content.find((c) => c.type === 'json');
    const data = json?.data as Record<string, unknown>;
    assert.equal(data.count, 0);
    assert.deepEqual(data.comparables, []);
  });
});

describe('cct_comparables — input normalization', () => {
  it('clamps radiusMeters to allowed bounds', async () => {
    const tool = createCctComparablesTool(MOCK_FETCH);
    const result = await tool.handler(
      { center: [18.4241, -33.9249], radiusMeters: 50_000 },
      ctx
    );
    const json = result.content.find((c) => c.type === 'json');
    const data = json?.data as Record<string, unknown>;
    assert.equal(data.radiusMeters, 10_000);
  });
});

describe('cct_comparables — centroid geodesic distances for Point, Polygon, MultiPolygon', () => {
  it('computes finite rounded geodesic distanceMeters for Point, Polygon, and MultiPolygon parcels', async () => {
    const center: [number, number] = [18.4241, -33.9249];
    const pointCoords: [number, number] = [18.4250, -33.9255];
    const polyCenter: [number, number] = [18.4261, -33.9249];
    const multiPolyCenter: [number, number] = [18.4241, -33.9279];

    const geomFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: pointCoords },
              properties: { PRTY_NMBR: 'P-1' },
            },
            {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [polyCenter[0] - 0.0005, polyCenter[1] - 0.0005],
                    [polyCenter[0] + 0.0005, polyCenter[1] - 0.0005],
                    [polyCenter[0] + 0.0005, polyCenter[1] + 0.0005],
                    [polyCenter[0] - 0.0005, polyCenter[1] + 0.0005],
                    [polyCenter[0] - 0.0005, polyCenter[1] - 0.0005],
                  ],
                ],
              },
              properties: { PRTY_NMBR: 'POLY-1' },
            },
            {
              type: 'Feature',
              geometry: {
                type: 'MultiPolygon',
                coordinates: [
                  [
                    [
                      [multiPolyCenter[0] - 0.0005, multiPolyCenter[1] - 0.0005],
                      [multiPolyCenter[0] + 0.0005, multiPolyCenter[1] - 0.0005],
                      [multiPolyCenter[0] + 0.0005, multiPolyCenter[1] + 0.0005],
                      [multiPolyCenter[0] - 0.0005, multiPolyCenter[1] + 0.0005],
                      [multiPolyCenter[0] - 0.0005, multiPolyCenter[1] - 0.0005],
                    ],
                  ],
                ],
              },
              properties: { PRTY_NMBR: 'MPOLY-1' },
            },
            {
              type: 'Feature',
              geometry: null,
              properties: { PRTY_NMBR: 'NO-GEOM' },
            },
            {
              type: 'Feature',
              geometry: { type: 'Polygon', coordinates: [] },
              properties: { PRTY_NMBR: 'EMPTY-POLY' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/geo+json' } }
      );

    const tool = createCctComparablesTool(geomFetch);
    const result = await tool.handler({ center, radiusMeters: 1000 }, ctx);
    const json = result.content.find((c) => c.type === 'json');
    const comparables = (json?.data as Record<string, unknown>)
      .comparables as Array<Record<string, unknown>>;

    assert.equal(comparables.length, 5);

    const expectedPointDist = Math.round(
      haversineKilometersLngLat(center, pointCoords) * 1000
    );
    const expectedPolyDist = Math.round(
      haversineKilometersLngLat(center, polyCenter) * 1000
    );
    const expectedMultiPolyDist = Math.round(
      haversineKilometersLngLat(center, multiPolyCenter) * 1000
    );

    assert.equal(comparables[0].distanceMeters, expectedPointDist);
    assert.ok(
      typeof comparables[1].distanceMeters === 'number' &&
        Number.isFinite(comparables[1].distanceMeters) &&
        Math.abs(comparables[1].distanceMeters - expectedPolyDist) <= 1,
      `expected Polygon distance ~${expectedPolyDist}m, got ${String(comparables[1].distanceMeters)}`
    );
    assert.ok(
      typeof comparables[2].distanceMeters === 'number' &&
        Number.isFinite(comparables[2].distanceMeters) &&
        Math.abs(comparables[2].distanceMeters - expectedMultiPolyDist) <= 1,
      `expected MultiPolygon distance ~${expectedMultiPolyDist}m, got ${String(comparables[2].distanceMeters)}`
    );
    assert.equal(comparables[3].distanceMeters, null);
    assert.equal(comparables[4].distanceMeters, null);
  });
});

describe('queryFeatureServer — timeouts and ArcGIS HTTP 200 error envelopes', () => {
  it('rejects HTTP 200 ArcGIS error envelopes with code and message', async () => {
    const errorFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          error: { code: 499, message: 'Token Required', details: [] },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );

    await assert.rejects(
      () =>
        queryFeatureServer(
          COCT_FEATURE_ENDPOINTS.parcels,
          { center: [18.4241, -33.9249] },
          errorFetch
        ),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /499/);
        assert.match(err.message, /Token Required/);
        return true;
      }
    );
  });

  it('aborts stalled requests when timeoutMs elapses', async () => {
    let observedSignal: AbortSignal | null = null;
    const stalledFetch: typeof fetch = (_input, init) => {
      observedSignal = init?.signal ?? null;
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) return;
        if (signal.aborted) {
          reject(signal.reason);
          return;
        }
        signal.addEventListener(
          'abort',
          () => {
            reject(signal.reason);
          },
          { once: true }
        );
      });
    };

    await assert.rejects(
      () =>
        queryFeatureServer(
          COCT_FEATURE_ENDPOINTS.parcels,
          { center: [18.4241, -33.9249], timeoutMs: 25 },
          stalledFetch
        ),
      (err: unknown) => {
        assert.ok(err instanceof Error || typeof err === 'object');
        assert.equal(observedSignal?.aborted, true);
        return true;
      }
    );
  });

  it('preserves pre-aborted outer abortable fetch wrapper signals', async () => {
    const outerController = new AbortController();
    outerController.abort();

    const abortableWrapper: typeof fetch = (_input, init) => {
      if (outerController.signal.aborted) {
        const abortErr = new Error('Agent run aborted');
        abortErr.name = 'AbortError';
        return Promise.reject(abortErr);
      }
      const combinedSignal =
        init?.signal && typeof AbortSignal.any === 'function'
          ? AbortSignal.any([init.signal, outerController.signal])
          : init?.signal ?? outerController.signal;
      return Promise.reject(combinedSignal.reason ?? new Error('Unexpected'));
    };

    await assert.rejects(
      () =>
        queryFeatureServer(
          COCT_FEATURE_ENDPOINTS.parcels,
          { center: [18.4241, -33.9249], timeoutMs: 5_000 },
          abortableWrapper
        ),
      /Agent run aborted/
    );
  });
});
