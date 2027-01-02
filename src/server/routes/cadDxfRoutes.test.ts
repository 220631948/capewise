/**
 * ============================================================
 * FILE: src/server/routes/cadDxfRoutes.test.ts
 * PURPOSE:
 *   HTTP router integration tests for CapeWise CAD DXF export routes:
 *   - POST /api/cad/dxf/preview (public, rate-limited 2D JSON preview)
 *   - POST /api/cad/dxf/massing (authenticated, rate-limited 3D DXF attachment)
 *   Covers happy paths (200), auth rejection (401), rate-limit rejection (429)
 *   on both routes, Zod and typed DxfGeometryValidationError failures (400),
 *   and unexpected runtime failures returning safe generic HTTP 500 responses.
 *
 * RESPONSIBILITIES:
 *   - Verify Express router wiring, auth + limiter middleware, typed 400 vs
 *     500 error boundaries, and DXF attachment headers offline
 *
 * ARCHITECTURE ROLE:
 *   Sibling HTTP router test for src/server/routes/cadDxfRoutes.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./cadDxfRoutes.ts
 *   - ../../services/cad/dxfEnvelopeExporter.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type RequestHandler } from 'express';
import { createCadDxfRouter } from './cadDxfRoutes.ts';
import {
  DXF_LAYER_BOUNDARY,
  DXF_LAYER_MASSING,
} from '../../services/cad/dxfEnvelopeExporter.ts';

const VALID_RING: ReadonlyArray<readonly [number, number]> = [
  [18.4718, -34.0578],
  [18.4721, -34.0578],
  [18.4721, -34.0581],
  [18.4718, -34.0581],
  [18.4718, -34.0578],
];

function createFakeAuthMiddleware(): RequestHandler {
  return (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ code: 'UNAUTHENTICATED', message: 'Authentication required.' });
      return;
    }
    (req as { auth?: unknown }).auth = {
      identity: {
        uid: 'architect-1',
        role: 'super_admin',
        isSuperAdmin: true,
      },
    };
    next();
  };
}

async function withTestServer(
  router: express.Router,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use(router);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('createCadDxfRouter HTTP routes', () => {
  it('returns 200 JSON for 2D preview and 200 application/dxf attachment for authenticated 3D massing', async () => {
    const router = createCadDxfRouter(createFakeAuthMiddleware());

    await withTestServer(router, async (baseUrl) => {
      const previewRes = await fetch(`${baseUrl}/api/cad/dxf/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ring: VALID_RING,
          zoningCode: 'SR1',
          erfNumber: '1029',
          coordinateMode: 'local_metric',
        }),
      });
      assert.equal(previewRes.status, 200);
      const previewBody = (await previewRes.json()) as {
        data: { dxf: string; summary: { includeMassing: boolean } };
      };
      assert.equal(previewBody.data.summary.includeMassing, false);
      assert.ok(previewBody.data.dxf.includes(DXF_LAYER_BOUNDARY));
      assert.ok(!previewBody.data.dxf.includes(DXF_LAYER_MASSING));

      const massingRes = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer architect-1',
        },
        body: JSON.stringify({
          ring: VALID_RING,
          zoningCode: 'GR2',
          erfNumber: '2048/RE',
          coordinateMode: 'georeferenced_lo19',
        }),
      });
      assert.equal(massingRes.status, 200);
      assert.equal(massingRes.headers.get('content-type'), 'application/dxf; charset=utf-8');
      assert.ok(
        massingRes.headers.get('content-disposition')?.includes('capewise-erf-2048-RE-massing.dxf'),
      );
      assert.equal(massingRes.headers.get('x-content-type-options'), 'nosniff');
      const dxfText = await massingRes.text();
      assert.ok(dxfText.includes(DXF_LAYER_MASSING));
      assert.ok(dxfText.includes('3DFACE'));
    });
  });

  it('returns 401 when POST /api/cad/dxf/massing is called without authentication', async () => {
    const router = createCadDxfRouter(createFakeAuthMiddleware());

    await withTestServer(router, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ring: VALID_RING, zoningCode: 'SR1' }),
      });
      assert.equal(res.status, 401);
      const body = (await res.json()) as { code: string };
      assert.equal(body.code, 'UNAUTHENTICATED');
    });
  });

  it('invokes rate limiter on both preview and massing routes and returns 429 when rejected', async () => {
    const limitedPaths: string[] = [];
    const rejectingLimiter: RequestHandler = (req, res) => {
      limitedPaths.push(req.path);
      res.status(429).json({ code: 'RATE_LIMITED', message: 'Too many requests.' });
    };

    const router = createCadDxfRouter(createFakeAuthMiddleware(), rejectingLimiter);

    await withTestServer(router, async (baseUrl) => {
      const previewRes = await fetch(`${baseUrl}/api/cad/dxf/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ring: VALID_RING, zoningCode: 'SR1' }),
      });
      assert.equal(previewRes.status, 429);

      const massingRes = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer architect-1',
        },
        body: JSON.stringify({ ring: VALID_RING, zoningCode: 'SR1' }),
      });
      assert.equal(massingRes.status, 429);
    });

    assert.deepEqual(limitedPaths, ['/api/cad/dxf/preview', '/api/cad/dxf/massing']);
  });

  it('returns 400 for schema violations, Null-Island rings, and UTM projection bounds errors', async () => {
    const router = createCadDxfRouter(createFakeAuthMiddleware());

    await withTestServer(router, async (baseUrl) => {
      // 1. Zod schema validation failure (<3 vertices)
      const shortRingRes = await fetch(`${baseUrl}/api/cad/dxf/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ring: [
            [18.47, -34.05],
            [18.48, -34.05],
          ],
          zoningCode: 'SR1',
        }),
      });
      assert.equal(shortRingRes.status, 400);
      const shortBody = (await shortRingRes.json()) as { code: string };
      assert.equal(shortBody.code, 'INVALID_CAD_REQUEST');

      // 2. Typed DxfGeometryValidationError for Null-Island vertex on preview
      const nullIslandPreviewRes = await fetch(`${baseUrl}/api/cad/dxf/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ring: [
            [0, 0],
            [0.00001, 0],
            [0.00001, 0.00001],
          ],
          zoningCode: 'SR1',
        }),
      });
      assert.equal(nullIslandPreviewRes.status, 400);
      const nullIslandBody = (await nullIslandPreviewRes.json()) as { code: string; message: string };
      assert.equal(nullIslandBody.code, 'CAD_GEOMETRY_ERROR');
      assert.match(nullIslandBody.message, /Null-Island/i);

      // 3. Typed DxfGeometryValidationError for UTM 34S latitude outside [-80, 84] on massing
      const outOfBoundsUtmRes = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer architect-1',
        },
        body: JSON.stringify({
          ring: [
            [18.4718, -85.0],
            [18.4721, -85.0],
            [18.4721, -85.001],
            [18.4718, -85.001],
          ],
          zoningCode: 'SR1',
          coordinateMode: 'utm_34s',
        }),
      });
      assert.equal(outOfBoundsUtmRes.status, 400);
      const utmBody = (await outOfBoundsUtmRes.json()) as { code: string; message: string };
      assert.equal(utmBody.code, 'CAD_GEOMETRY_ERROR');
      assert.match(utmBody.message, /UTM 34S/i);
    });
  });

  it('returns 500 with a generic message on unexpected exporter failures without leaking internal errors in production', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const origConsoleError = console.error;
    console.error = () => {};

    const router = createCadDxfRouter(createFakeAuthMiddleware(), undefined, {
      exportParcelDxfEnvelope: () => {
        throw new Error('secret internal memory corruption');
      },
    });

    try {
      process.env.NODE_ENV = 'production';
      await withTestServer(router, async (baseUrl) => {
        const previewRes = await fetch(`${baseUrl}/api/cad/dxf/preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ring: VALID_RING, zoningCode: 'SR1' }),
        });
        assert.equal(previewRes.status, 500);
        const previewBody = (await previewRes.json()) as { code: string; error: string };
        assert.equal(previewBody.code, 'CAD_DXF_PREVIEW_ERROR');
        assert.equal(previewBody.error, 'DXF preview could not be generated.');
        assert.ok(!previewBody.error.includes('secret internal memory corruption'));

        const massingRes = await fetch(`${baseUrl}/api/cad/dxf/massing`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer architect-1',
          },
          body: JSON.stringify({ ring: VALID_RING, zoningCode: 'SR1' }),
        });
        assert.equal(massingRes.status, 500);
        const massingBody = (await massingRes.json()) as { code: string; error: string };
        assert.equal(massingBody.code, 'CAD_DXF_MASSING_ERROR');
        assert.equal(massingBody.error, '3D DXF massing export failed.');
        assert.ok(!massingBody.error.includes('secret internal memory corruption'));
      });
    } finally {
      console.error = origConsoleError;
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
    }
  });

  it('forwards lo19AxisOrientation on POST /api/cad/dxf/corridor/preview and /api/cad/dxf/corridor', async () => {
    const router = createCadDxfRouter(createFakeAuthMiddleware());
    const corridorCoords = [
      [18.4700, -33.9600],
      [18.4700, -33.9650],
    ];

    await withTestServer(router, async (baseUrl) => {
      const previewRes = await fetch(`${baseUrl}/api/cad/dxf/corridor/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          coordinates: corridorCoords,
          halfWidthMeters: 15,
          corridorName: 'Main Rd FTTH',
          coordinateMode: 'georeferenced_lo19',
          lo19AxisOrientation: 'cad_right_handed',
        }),
      });
      assert.equal(previewRes.status, 200);
      const previewBody = (await previewRes.json()) as {
        data: {
          dxf: string;
          summary: { lo19AxisOrientation: string | null; crsConvention: string };
        };
      };
      assert.equal(previewBody.data.summary.lo19AxisOrientation, 'cad_right_handed');
      assert.match(previewBody.data.summary.crsConvention, /CAD North-Up/i);
      assert.ok(previewBody.data.dxf.includes('CAD Easting=-Y(Westing), Northing=-X(Southing)'));

      const downloadRes = await fetch(`${baseUrl}/api/cad/dxf/corridor`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer architect-1',
        },
        body: JSON.stringify({
          coordinates: corridorCoords,
          halfWidthMeters: 15,
          corridorName: 'Main Rd FTTH',
          coordinateMode: 'georeferenced_lo19',
          lo19AxisOrientation: 'cad_right_handed',
        }),
      });
      assert.equal(downloadRes.status, 200);
      assert.equal(downloadRes.headers.get('content-type'), 'application/dxf; charset=utf-8');
      const dxfText = await downloadRes.text();
      assert.ok(dxfText.includes('CAD Easting=-Y(Westing), Northing=-X(Southing)'));
    });
  });
});
