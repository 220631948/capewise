/**
 * ============================================================
 * FILE: src/server/routes/acquisitionRadarRoutes.test.ts
 * PURPOSE:
 *   Unit and HTTP integration tests for Acquisition Radar Express routes:
 *   - GET /api/planning/acquisition-radar/preview returns HTTP 200 fail-closed
 *     upstream-unavailable JSON envelope with zero hardcoded seed rows.
 *   - GET /api/planning/acquisition-radar returns live joined records with
 *     private cache header on success, fails closed with HTTP 503 and
 *     Cache-Control: no-store on upstream outage, and enforces auth middleware.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Merged fail-closed preview and router integration tests with
 *     async live join and HTTP 503 outage caching tests.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import type { Request, Response } from 'express';
import {
  createAcquisitionRadarRouter,
  handleAcquisitionRadarFull,
  handleAcquisitionRadarPreview,
} from './acquisitionRadarRoutes.ts';
import type { AcquisitionRadarResult } from '../../services/planning/acquisitionRadarService.ts';

function createMockResponse() {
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
  it('returns HTTP 200 fail-closed JSON envelope from handleAcquisitionRadarPreview', () => {
    const mock = createMockResponse();
    handleAcquisitionRadarPreview(createMockReq({ suburb: 'WOODSTOCK' }), mock.res);

    assert.equal(mock.getStatus(), 200);
    assert.equal(mock.getHeader('cache-control'), 'public, max-age=300');
    const payload = mock.getBody() as { data: AcquisitionRadarResult };
    assert.deepEqual(payload.data.items, []);
    assert.equal(payload.data.totalMatched, 0);
    assert.equal(payload.data.truncatedForPublic, false);
    assert.equal(payload.data.maxPerSuburb, 3);
    assert.equal(payload.data.dataStatus, 'upstream-unavailable');
    assert.ok(payload.data.disclaimer.length > 0);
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

    const mock = createMockResponse();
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

    const mock = createMockResponse();
    await handleAcquisitionRadarFull(createMockReq(), mock.res, {
      getLiveRadar: async () => outageResult,
    });

    assert.equal(mock.getStatus(), 503);
    assert.equal(mock.getHeader('cache-control'), 'no-store');
    const payload = mock.getBody() as { code: string; data: AcquisitionRadarResult };
    assert.equal(payload.code, 'UPSTREAM_UNAVAILABLE');
    assert.equal(payload.data.items.length, 0);
  });

  it('mounts public preview and auth-guarded full routes via createAcquisitionRadarRouter', async () => {
    const app = express();
    let authCalled = false;
    const outageResult: AcquisitionRadarResult = {
      items: [],
      totalMatched: 0,
      truncatedForPublic: false,
      maxPerSuburb: null,
      dataStatus: 'upstream-unavailable',
      unavailableReason: 'http_503',
      disclaimer: 'Live rankings assembled from approved City of Cape Town open datasets.',
      retrievedAt: '2026-12-31T00:00:00.000Z',
    };
    app.use(
      createAcquisitionRadarRouter(
        (req, res, next) => {
          authCalled = true;
          if (req.headers.authorization !== 'Bearer test-token') {
            res.status(401).json({ error: 'Unauthorized' });
            return;
          }
          next();
        },
        undefined,
        { getLiveRadar: async () => outageResult },
      ),
    );

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      const baseUrl = `http://127.0.0.1:${address.port}`;

      const previewRes = await fetch(`${baseUrl}/api/planning/acquisition-radar/preview?suburb=WOODSTOCK`);
      assert.equal(previewRes.status, 200);
      const previewJson = (await previewRes.json()) as {
        data: { items: unknown[]; totalMatched: number; dataStatus: string };
      };
      assert.deepEqual(previewJson.data.items, []);
      assert.equal(previewJson.data.totalMatched, 0);
      assert.equal(previewJson.data.dataStatus, 'upstream-unavailable');

      const unauthRes = await fetch(`${baseUrl}/api/planning/acquisition-radar`);
      assert.equal(unauthRes.status, 401);
      assert.equal(authCalled, true);

      const authRes = await fetch(`${baseUrl}/api/planning/acquisition-radar`, {
        headers: { Authorization: 'Bearer test-token' },
      });
      assert.equal(authRes.status, 503);
      assert.equal(authRes.headers.get('cache-control'), 'no-store');
      const authJson = (await authRes.json()) as {
        code: string;
        data: { items: unknown[]; totalMatched: number; dataStatus: string };
      };
      assert.equal(authJson.code, 'UPSTREAM_UNAVAILABLE');
      assert.deepEqual(authJson.data.items, []);
      assert.equal(authJson.data.totalMatched, 0);
      assert.equal(authJson.data.dataStatus, 'upstream-unavailable');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
