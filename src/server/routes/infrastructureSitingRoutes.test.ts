/**
 * ============================================================
 * FILE: src/server/routes/infrastructureSitingRoutes.test.ts
 * PURPOSE:
 *   Unit tests for POST /api/infrastructure/siting-screen verifying auth
 *   enforcement, coordinate/profile validation (HTTP 400 on [0, 0] or invalid),
 *   and structured JSON responses across all three asset profiles.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express, { type Request, type Response as ExpressResponse, type RequestHandler } from 'express';
import {
  createInfrastructureSitingRouter,
  handleInfrastructureSitingRequest,
} from './infrastructureSitingRoutes.ts';
import { clearGridCapacityCache } from '../../services/infrastructure/gridCapacityService.ts';
import type { InfrastructureAssetProfile } from '../../types/infrastructureSiting.ts';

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
  if (url.includes('ODP_SPLIT_12/FeatureServer/37')) {
    return new Response(
      JSON.stringify({
        features: [
          {
            attributes: {
              OBJECTID: 11,
              MAINSUBSTATION: 'Koeberg Road Main',
              VOLTAGE: '66/11kV',
              Instld_MVA: 35,
              Firm_MVA: 20,
              Spare: 1,
              NumSpreBkr: 2,
              Year: 2025,
            },
          },
        ],
      }),
      { status: 200 },
    );
  }
  if (url.includes('ODP_SPLIT_6/FeatureServer/8')) {
    return new Response(
      JSON.stringify({
        features: [{ attributes: { OBJECTID: 1 }, geometry: { x: 18.491, y: -33.911 } }],
      }),
      { status: 200 },
    );
  }
  return new Response(JSON.stringify({ features: [] }), { status: 200 });
}) as unknown as typeof fetch;

describe('POST /api/infrastructure/siting-screen', () => {
  it('returns 200 redacted guest teaser when unauthenticated (withholding MVA, breakers, and parcel buffers)', async () => {
    clearGridCapacityCache();
    const req = {
      body: { coordinates: [18.491, -33.911], profile: '5g_mast', zoningCode: 'GI1' },
    } as unknown as Request;
    const { res, getStatus, getBody } = makeRes();

    await handleInfrastructureSitingRequest(req, res, { fetchImpl: okMockFetch });
    assert.equal(getStatus(), 200);
    assert.equal(getBody().mode, 'teaser');
    const data = getBody().data as Record<string, any>;
    assert.equal(data.telemetryLocked, true);
    assert.equal(data.substationSummary.installedMva, null);
    assert.equal(data.substationSummary.firmMva, null);
    assert.equal(data.substationSummary.spareBreakers, null);
    assert.equal(data.bufferSummary.buffersLocked, true);
    assert.equal(data.buffers, undefined);
    assert.ok(data.notices?.statutoryDisclaimer);
    assert.ok(data.notices?.gridCapacityNotice);
    assert.ok(data.notices?.gridSupplyNote);
  });

  it('returns 400 on [0, 0] or invalid coordinates', async () => {
    for (const badCoords of [[0, 0], [200, -33.9], ['bad', -33.9], null]) {
      const req = {
        auth: { uid: 'user-1', tenantId: 'tenant-1' },
        body: { coordinates: badCoords, profile: '5g_mast' },
      } as unknown as Request;
      const { res, getStatus, getBody } = makeRes();

      await handleInfrastructureSitingRequest(req, res, { fetchImpl: okMockFetch });
      assert.equal(getStatus(), 400);
      assert.equal(getBody().code, 'INVALID_SITING_REQUEST');
    }
  });

  it('returns 400 on unsupported asset profile', async () => {
    const req = {
      auth: { uid: 'user-1', tenantId: 'tenant-1' },
      body: { coordinates: [18.491, -33.911], profile: 'nuclear_plant' },
    } as unknown as Request;
    const { res, getStatus, getBody } = makeRes();

    await handleInfrastructureSitingRequest(req, res, { fetchImpl: okMockFetch });
    assert.equal(getStatus(), 400);
    assert.equal(getBody().code, 'INVALID_SITING_REQUEST');
  });

  it('returns 200 structured JSON for all three asset profiles', async () => {
    clearGridCapacityCache();
    const profiles: InfrastructureAssetProfile[] = [
      '5g_mast',
      'ev_charging_hub',
      'grid_scale_bess',
    ];

    for (const profile of profiles) {
      const req = {
        auth: { uid: 'user-1', tenantId: 'tenant-1' },
        body: {
          coordinates: [18.491, -33.911],
          profile,
          zoningCode: 'GI1',
          parcelSg26: 'C0160007000001010000000000',
        },
      } as unknown as Request;
      const { res, getStatus, getBody } = makeRes();

      await handleInfrastructureSitingRequest(req, res, {
        fetchImpl: okMockFetch,
        now: () => new Date('2026-12-30T10:00:00.000Z'),
      });

      assert.equal(getStatus(), 200);
      const data = getBody().data as Record<string, unknown>;
      assert.ok(data, `Expected data payload for ${profile}`);
      assert.equal(data.profile, profile);
      assert.ok(data.scorecard);
      assert.ok(data.substationSummary);
      assert.ok(data.statutory);
      assert.ok(Array.isArray(data.buffers));
      assert.ok(data.notices);
    }
  });

  it('mounts rateLimitMiddleware before requireAuthMiddleware on POST /api/infrastructure/siting-screen', async () => {
    clearGridCapacityCache();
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
      createInfrastructureSitingRouter(requireAuthMiddleware, rateLimiter, {
        fetchImpl: okMockFetch,
        now: () => new Date('2026-12-30T10:00:00.000Z'),
      }),
    );

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const response = await fetch(`http://127.0.0.1:${addr.port}/api/infrastructure/siting-screen`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-token',
        },
        body: JSON.stringify({
          coordinates: [18.491, -33.911],
          profile: '5g_mast',
          zoningCode: 'GI1',
        }),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(callOrder, ['rateLimit', 'requireAuth']);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});
