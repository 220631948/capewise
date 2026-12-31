/**
 * ============================================================
 * FILE: src/server/routes/acquisitionRadarRoutes.test.ts
 * PURPOSE:
 *   Unit tests for Acquisition Radar Express routes verifying that both
 *   GET /api/planning/acquisition-radar/preview and GET /api/planning/acquisition-radar
 *   return HTTP 200 with fail-closed upstream-unavailable JSON envelopes and
 *   preserve authentication middleware on the full route.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial authoring for fail-closed Acquisition Radar routes.
 *   - 2026-12-31: Awaited async live-join handlers and stubbed upstream ArcGIS
 *     fetches cleanly so outage fail-closed assertions stay deterministic offline.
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
import { resetAcquisitionRadarCache } from '../../services/planning/acquisitionRadarService.ts';
import { resetSuburbStressCache } from '../../services/suburbStressService.ts';

async function withUpstreamOutage<T>(fn: () => Promise<T>): Promise<T> {
  const prevFetch = globalThis.fetch;
  resetSuburbStressCache();
  resetAcquisitionRadarCache();
  globalThis.fetch = (async (input: string | URL | globalThis.Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith('http://127.0.0.1:')) {
      return prevFetch(input, init);
    }
    return new globalThis.Response('Service Unavailable', { status: 503 });
  }) as typeof fetch;

  try {
    return await fn();
  } finally {
    globalThis.fetch = prevFetch;
    resetSuburbStressCache();
    resetAcquisitionRadarCache();
  }
}

function createMockResponse() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;

  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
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
    getBody: () => body,
    getHeader: (name: string) => headers[name.toLowerCase()],
  };
}

describe('acquisitionRadarRoutes', () => {
  it('returns HTTP 200 fail-closed JSON envelope from handleAcquisitionRadarPreview on upstream outage', async () => {
    await withUpstreamOutage(async () => {
      const req = { query: { suburb: 'WOODSTOCK' } } as unknown as Request;
      const mock = createMockResponse();

      await handleAcquisitionRadarPreview(req, mock.res);

      assert.equal(mock.getStatus(), 200);
      assert.equal(mock.getHeader('cache-control'), 'public, max-age=300');
      const payload = mock.getBody() as {
        data: {
          items: unknown[];
          totalMatched: number;
          truncatedForPublic: boolean;
          maxPerSuburb: number | null;
          dataStatus: string;
          disclaimer: string;
        };
      };
      assert.deepEqual(payload.data.items, []);
      assert.equal(payload.data.totalMatched, 0);
      assert.equal(payload.data.truncatedForPublic, false);
      assert.equal(payload.data.maxPerSuburb, 3);
      assert.equal(payload.data.dataStatus, 'upstream-unavailable');
      assert.ok(payload.data.disclaimer.length > 0);
    });
  });

  it('returns HTTP 200 fail-closed JSON envelope from handleAcquisitionRadarFull on upstream outage', async () => {
    await withUpstreamOutage(async () => {
      const req = { query: { suburb: 'BELLVILLE', limit: '25' } } as unknown as Request;
      const mock = createMockResponse();

      await handleAcquisitionRadarFull(req, mock.res);

      assert.equal(mock.getStatus(), 200);
      const payload = mock.getBody() as {
        data: {
          items: unknown[];
          totalMatched: number;
          truncatedForPublic: boolean;
          maxPerSuburb: number | null;
          dataStatus: string;
          disclaimer: string;
        };
      };
      assert.deepEqual(payload.data.items, []);
      assert.equal(payload.data.totalMatched, 0);
      assert.equal(payload.data.truncatedForPublic, false);
      assert.equal(payload.data.maxPerSuburb, null);
      assert.equal(payload.data.dataStatus, 'upstream-unavailable');
      assert.ok(payload.data.disclaimer.length > 0);
    });
  });

  it('mounts public preview and auth-guarded full routes via createAcquisitionRadarRouter', async () => {
    await withUpstreamOutage(async () => {
      const app = express();
      let authCalled = false;
      app.use(
        createAcquisitionRadarRouter((req, res, next) => {
          authCalled = true;
          if (req.headers.authorization !== 'Bearer test-token') {
            res.status(401).json({ error: 'Unauthorized' });
            return;
          }
          next();
        }),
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
        assert.equal(authRes.status, 200);
        const authJson = (await authRes.json()) as {
          data: { items: unknown[]; totalMatched: number; dataStatus: string };
        };
        assert.deepEqual(authJson.data.items, []);
        assert.equal(authJson.data.totalMatched, 0);
        assert.equal(authJson.data.dataStatus, 'upstream-unavailable');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });
});
