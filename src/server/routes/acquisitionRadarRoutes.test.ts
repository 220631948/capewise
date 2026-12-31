/**
 * ============================================================
 * FILE: src/server/routes/acquisitionRadarRoutes.test.ts
 * PURPOSE:
 *   Route unit tests for GET /api/planning/acquisition-radar/preview
 *   and authenticated GET /api/planning/acquisition-radar.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  handleAcquisitionRadarFull,
  handleAcquisitionRadarPreview,
} from './acquisitionRadarRoutes.ts';
import type { AcquisitionRadarResult } from '../../services/planning/acquisitionRadarService.ts';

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

describe('acquisitionRadarRoutes', () => {
  it('returns demo-seed preview items on public /preview route without live dataset codes', () => {
    const mock = createMockRes();
    handleAcquisitionRadarPreview(createMockReq({ suburb: 'WOODSTOCK' }), mock.res);

    assert.equal(mock.getStatus(), 200);
    assert.equal(mock.getHeader('cache-control'), 'public, max-age=300');
    const payload = mock.getBody() as { data: AcquisitionRadarResult };
    assert.equal(payload.data.dataStatus, 'illustrative-preview');
    assert.equal(payload.data.maxPerSuburb, 3);
    assert.equal(payload.data.items.length, 3);
    for (const item of payload.data.items) {
      assert.equal(item.provenance, 'demo-seed');
    }
  });

  it('returns live joined records with private cache header on authenticated route', async () => {
    const liveResult: AcquisitionRadarResult = {
      items: [
        {
          id: 'live-parow',
          suburb: 'PAROW',
          label: 'Parow Municipal Corridor',
          zoningBand: 'MU2',
          gvDeltaPct: 20.0,
          pipelineCases12m: 12,
          substationSpareMva: 11.4,
          paperBulkHeadroomRatio: 1.6,
          energizableStatus: 'ENERGIZABLE',
          udzEligible: true,
          disposalActive: true,
          radarScore: 77,
          provenance: 'DATA-031/DATA-032/DATA-033/DATA-041',
        },
      ],
      totalMatched: 1,
      truncatedForPublic: false,
      maxPerSuburb: null,
      dataStatus: 'live',
      unavailableReason: null,
      disclaimer: 'Live rankings assembled from approved City of Cape Town open datasets.',
      retrievedAt: '2026-12-30T10:00:00.000Z',
    };

    const mock = createMockRes();
    await handleAcquisitionRadarFull(createMockReq(), mock.res, {
      getLiveRadar: async () => liveResult,
    });

    assert.equal(mock.getStatus(), 200);
    assert.equal(mock.getHeader('cache-control'), 'private, max-age=300');
    const payload = mock.getBody() as { data: AcquisitionRadarResult };
    assert.equal(payload.data.dataStatus, 'live');
    assert.equal(payload.data.items[0].id, 'live-parow');
  });

  it('fails closed with HTTP 503 and Cache-Control: no-store when live datasets are unavailable', async () => {
    const outageResult: AcquisitionRadarResult = {
      items: [],
      totalMatched: 0,
      truncatedForPublic: false,
      maxPerSuburb: null,
      dataStatus: 'upstream-unavailable',
      unavailableReason: 'http_503',
      disclaimer: 'Live rankings assembled from approved City of Cape Town open datasets.',
      retrievedAt: '2026-12-30T10:00:00.000Z',
    };

    const mock = createMockRes();
    await handleAcquisitionRadarFull(createMockReq(), mock.res, {
      getLiveRadar: async () => outageResult,
    });

    assert.equal(mock.getStatus(), 503);
    assert.equal(mock.getHeader('cache-control'), 'no-store');
    const payload = mock.getBody() as { code: string; data: AcquisitionRadarResult };
    assert.equal(payload.code, 'UPSTREAM_UNAVAILABLE');
    assert.equal(payload.data.items.length, 0);
  });
});
