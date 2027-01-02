/**
 * ============================================================
 * FILE: src/server/routes/liquorSitingRoutes.test.ts
 * PURPOSE:
 *   Unit tests for POST /api/permitwise/liquor/sensitive-sites verifying
 *   authentication enforcement, rate-limit-before-auth middleware ordering
 *   (CodeQL CWE-770), EPSG:4326 [lng, lat] / Null Island [0, 0] HTTP 400
 *   rejection, and HTTP 200 LiquorSensitiveScreeningResult responses.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express, { type Request, type Response as ExpressResponse, type RequestHandler } from 'express';
import {
  createLiquorSitingRouter,
  handleLiquorSensitiveSitesRequest,
} from './liquorSitingRoutes.ts';
import { resetCoctFailoverState } from '../../registry/gisEndpoints.ts';
import type { LiquorSensitiveScreeningResult } from '../../services/permitwise/LiquorSensitiveSiteScreener.ts';

function makeRes(): {
  res: ExpressResponse;
  getStatus: () => number;
  getBody: () => Record<string, unknown>;
} {
  let statusCode = 200;
  let body: Record<string, unknown> = {};
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: Record<string, unknown>) {
      body = payload;
      return this;
    },
  } as unknown as ExpressResponse;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

const okMockFetch = (async (input: Parameters<typeof fetch>[0]) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.includes('Community_Services/MapServer/6')) {
    return new Response(
      JSON.stringify({
        features: [
          {
            attributes: { OBJECTID: 1, INST_NAME: 'Gardens Commercial High School' },
            geometry: { x: 18.4252, y: -33.9245 },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }
  if (url.includes('ODP_SPLIT_2/FeatureServer/13')) {
    return new Response(
      JSON.stringify({ features: [] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }
  if (url.includes('ODP_SPLIT_5/FeatureServer/6')) {
    return new Response(
      JSON.stringify({
        features: [
          {
            attributes: {
              WARD_NAME: '115',
              SUB_CNCL_N: 'Subcouncil 16',
              OFC_SBRB_N: 'CAPE TOWN CITY CENTRE',
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }
  return new Response(
    JSON.stringify({
      elements: [
        {
          type: 'node',
          id: 9001,
          lon: 18.4248,
          lat: -33.9255,
          tags: { amenity: 'place_of_worship', name: 'St George Cathedral' },
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}) as unknown as typeof fetch;

describe('POST /api/permitwise/liquor/sensitive-sites', () => {
  it('returns 401 when unauthenticated', async () => {
    const req = {
      body: { coordinates: [18.4241, -33.9249] },
    } as unknown as Request;
    const { res, getStatus, getBody } = makeRes();

    await handleLiquorSensitiveSitesRequest(req, res, {
      screenerOptions: { fetchFn: okMockFetch, bypassCache: true },
    });
    assert.equal(getStatus(), 401);
    assert.equal(getBody().code, 'UNAUTHENTICATED');
  });

  it('returns 400 on [0, 0] or invalid coordinates', async () => {
    for (const badCoords of [[0, 0], [200, -33.9], ['bad', -33.9], null, undefined]) {
      const req = {
        auth: { uid: 'user-1', tenantId: 'tenant-1' },
        body: { coordinates: badCoords },
      } as unknown as Request;
      const { res, getStatus, getBody } = makeRes();

      await handleLiquorSensitiveSitesRequest(req, res, {
        screenerOptions: { fetchFn: okMockFetch, bypassCache: true },
      });
      assert.equal(getStatus(), 400);
      assert.equal(getBody().code, 'INVALID_LIQUOR_SCREENING_REQUEST');
    }
  });

  it('returns 400 on invalid radiusMeters', async () => {
    for (const badRadius of [-10, 0, '500', Number.NaN]) {
      const req = {
        auth: { uid: 'user-1', tenantId: 'tenant-1' },
        body: { coordinates: [18.4241, -33.9249], radiusMeters: badRadius },
      } as unknown as Request;
      const { res, getStatus, getBody } = makeRes();

      await handleLiquorSensitiveSitesRequest(req, res, {
        screenerOptions: { fetchFn: okMockFetch, bypassCache: true },
      });
      assert.equal(getStatus(), 400);
      assert.equal(getBody().code, 'INVALID_LIQUOR_SCREENING_REQUEST');
    }
  });

  it('returns 200 with a LiquorSensitiveScreeningResult payload for valid Cape Town coordinates', async () => {
    resetCoctFailoverState();
    const req = {
      auth: { uid: 'user-1', tenantId: 'tenant-1' },
      body: { coordinates: [18.4241, -33.9249], radiusMeters: 500 },
    } as unknown as Request;
    const { res, getStatus, getBody } = makeRes();

    await handleLiquorSensitiveSitesRequest(req, res, {
      screenerOptions: { fetchFn: okMockFetch, bypassCache: true },
    });

    assert.equal(getStatus(), 200);
    const payload = getBody() as unknown as LiquorSensitiveScreeningResult;
    assert.equal(payload.completenessStatus, 'COMPLETE');
    assert.equal(payload.clearApprovalBlocked, false);
    assert.equal(payload.radiusMeters, 500);
    assert.deepEqual(payload.coordinates, [18.4241, -33.9249]);
    assert.equal(payload.wardBoundary?.wardNumber, '115');
    assert.equal(payload.summaryCounts.schools, 1);
    assert.equal(payload.summaryCounts.placesOfWorship, 1);
    const school = payload.sites.find((s) => s.category === 'school');
    assert.equal(school?.name, 'Gardens Commercial High School');
  });

  it('mounts rateLimitMiddleware before requireAuthMiddleware on POST /api/permitwise/liquor/sensitive-sites', async () => {
    resetCoctFailoverState();
    const callOrder: string[] = [];

    const rateLimiter: RequestHandler = (_req, _res, next) => {
      callOrder.push('rateLimit');
      next();
    };
    const requireAuthMiddleware: RequestHandler = (req, _res, next) => {
      callOrder.push('requireAuth');
      (req as Request & { auth?: { uid: string; tenantId: string } }).auth = {
        uid: 'user-1',
        tenantId: 'tenant-1',
      };
      next();
    };

    const app = express();
    app.use(express.json());
    app.use(
      createLiquorSitingRouter(requireAuthMiddleware, rateLimiter, {
        screenerOptions: { fetchFn: okMockFetch, bypassCache: true },
      }),
    );

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const response = await fetch(
        `http://127.0.0.1:${addr.port}/api/permitwise/liquor/sensitive-sites`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            coordinates: [18.4241, -33.9249],
            radiusMeters: 500,
          }),
        },
      );
      assert.equal(response.status, 200);
      assert.deepEqual(callOrder, ['rateLimit', 'requireAuth']);
      const json = (await response.json()) as LiquorSensitiveScreeningResult;
      assert.equal(json.completenessStatus, 'COMPLETE');
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});
