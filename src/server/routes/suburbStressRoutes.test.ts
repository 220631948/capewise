/**
 * ============================================================
 * FILE: src/server/routes/suburbStressRoutes.test.ts
 * PURPOSE:
 *   Route unit tests for GET /api/suburbs/stress verifying fail-closed
 *   HTTP 503 + Cache-Control: no-store on upstream outages and HTTP 200 +
 *   Cache-Control: public, max-age=300 on healthy live snapshots.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import { handleSuburbStressRequest } from './suburbStressRoutes.ts';
import type { SuburbStressSnapshot } from '../../services/suburbStressService.ts';

function createMockRes() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
      return res;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as Response;
  return {
    res,
    getStatus: () => statusCode,
    getHeader: (name: string) => headers.get(name.toLowerCase()),
    getBody: () => body,
  };
}

function createMockReq(query: Record<string, string> = {}): Request {
  return { query } as unknown as Request;
}

describe('suburbStressRoutes', () => {
  it('returns HTTP 503 with Cache-Control: no-store when provenance is upstream-unavailable', async () => {
    const unavailableSnapshot: SuburbStressSnapshot = {
      rows: [],
      totalAvailable: 0,
      returnedCount: 0,
      quarantinedCount: 0,
      suppressedCount: 0,
      minSampleFloor: 200,
      suppressionThreshold: 5,
      provenance: 'upstream-unavailable',
      dimensionProvenance: {
        valuations: { datasetId: 'DATA-033', status: 'unavailable', reason: 'http_503' },
        c3ServiceRequests: { datasetId: 'DATA-038', status: 'unavailable', reason: 'http_503' },
        waterBilling: { datasetId: 'DATA-034', status: 'unavailable', reason: 'http_503' },
        arrears: { datasetId: 'DATA-037', status: 'unavailable', reason: 'not_joined' },
      },
      unavailableReason: 'http_503',
      retrievedAt: '2026-12-30T10:00:00.000Z',
      attribution: 'City of Cape Town Open Data Portal',
    };

    const mock = createMockRes();
    await handleSuburbStressRequest(createMockReq(), mock.res, {
      getSnapshot: async () => unavailableSnapshot,
    });

    assert.equal(mock.getStatus(), 503);
    assert.equal(mock.getHeader('cache-control'), 'no-store');
    const payload = mock.getBody() as { code: string; data: SuburbStressSnapshot };
    assert.equal(payload.code, 'UPSTREAM_UNAVAILABLE');
    assert.equal(payload.data.provenance, 'upstream-unavailable');
  });

  it('returns HTTP 200 with Cache-Control: public, max-age=300 when live data succeeds', async () => {
    const liveSnapshot: SuburbStressSnapshot = {
      rows: [
        {
          suburb: 'WOODSTOCK',
          propertyCount: 4120,
          gv2022MedianZar: 2_000_000,
          gv2025MedianZar: 2_400_000,
          gvDeltaPct: 20.0,
          c3OpenCount: null,
          c3Per100Properties: null,
          waterUsageIndex: null,
          arrearsSharePct: null,
          stressScore: null,
          stressTier: 'UNAVAILABLE',
          suppressed: false,
          suppressionReason: null,
          industrialQuarantined: false,
          provenance: 'live-arcgis-valuation-roll',
        },
      ],
      totalAvailable: 1,
      returnedCount: 1,
      quarantinedCount: 0,
      suppressedCount: 0,
      minSampleFloor: 200,
      suppressionThreshold: 5,
      provenance: 'live-arcgis-valuation-roll',
      dimensionProvenance: {
        valuations: { datasetId: 'DATA-033', status: 'live', reason: null },
        c3ServiceRequests: { datasetId: 'DATA-038', status: 'unavailable', reason: 'http_503' },
        waterBilling: { datasetId: 'DATA-034', status: 'unavailable', reason: 'http_503' },
        arrears: { datasetId: 'DATA-037', status: 'unavailable', reason: 'not_joined' },
      },
      unavailableReason: null,
      retrievedAt: '2026-12-30T10:00:00.000Z',
      attribution: 'City of Cape Town Open Data Portal',
    };

    const mock = createMockRes();
    await handleSuburbStressRequest(createMockReq(), mock.res, {
      getSnapshot: async () => liveSnapshot,
    });

    assert.equal(mock.getStatus(), 200);
    assert.equal(mock.getHeader('cache-control'), 'public, max-age=300');
    const payload = mock.getBody() as { data: SuburbStressSnapshot };
    assert.equal(payload.data.provenance, 'live-arcgis-valuation-roll');
    assert.equal(payload.data.rows[0].stressTier, 'UNAVAILABLE');
  });
});
