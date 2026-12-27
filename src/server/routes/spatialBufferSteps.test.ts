/**
 * ============================================================
 * FILE: src/server/routes/spatialBufferSteps.test.ts
 * PURPOSE:
 *   HTTP route regression tests verifying `POST /api/spatial/buffer`
 *   and `POST /api/spatial/jobs/buffer` validate and cap `req.body.steps`
 *   via `validateSpatialBufferStepsMiddleware`, rejecting oversized and
 *   malformed values with HTTP 400 (`STEPS_TOO_LARGE` / `INVALID_STEPS`).
 *
 * RESPONSIBILITIES:
 *   - Verify `POST /api/spatial/buffer` returns HTTP 200 for default (omitted),
 *     minimum (4), and maximum (256) steps with expected polygon ring sizes.
 *   - Verify `POST /api/spatial/buffer` rejects `steps=5000` (and `257`) with
 *     HTTP 400 + `STEPS_TOO_LARGE` without invoking `getBufferPolygon`.
 *   - Verify `POST /api/spatial/jobs/buffer` returns HTTP 202 with normalized
 *     steps for valid payloads and rejects `steps=5000`, `0`, `-1`, `1.5`,
 *     `null`, `true`, and `"64"` with HTTP 400 without enqueuing a job.
 *
 * ARCHITECTURE ROLE:
 *   HTTP route security regression suite auto-discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - Ephemeral Express server mounting `validateSpatialBufferStepsMiddleware`
 *   - Sync buffer and async job buffer HTTP request assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http
 *   - express
 *   - ./spatialBufferSteps.ts, ../../services/spatialAnalysisBus.ts
 *
 * DATA FLOW:
 *   Input: HTTP POST JSON payloads to `/api/spatial/buffer` and `/api/spatial/jobs/buffer`.
 *   Output: Assertions on HTTP status codes, structured error codes, and side-effect counts.
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to prevent regression of CWE-400 uncapped `steps` on spatial buffer routes.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';

import {
  validateSpatialBufferStepsMiddleware,
  resolveValidatedBufferSteps,
} from './spatialBufferSteps.ts';
import { getBufferPolygon } from '../../services/spatialAnalysisBus.ts';

let activeServer: http.Server | undefined;

async function startSpatialBufferTestServer() {
  let bufferCalls = 0;
  const enqueuedProposals: Array<Record<string, unknown>> = [];

  const app = express();
  app.use(express.json());

  app.post('/api/spatial/buffer', validateSpatialBufferStepsMiddleware, (req, res) => {
    const { center, radiusMeters } = req.body || {};
    const validatedSteps = resolveValidatedBufferSteps(res);
    bufferCalls += 1;
    const feature = getBufferPolygon(center, radiusMeters, { steps: validatedSteps, units: 'meters' });
    res.json({ feature, steps: validatedSteps });
  });

  app.post('/api/spatial/jobs/buffer', validateSpatialBufferStepsMiddleware, (req, res) => {
    const { center, radiusMeters } = req.body || {};
    const validatedSteps = resolveValidatedBufferSteps(res);
    const proposal = { operation: 'buffer', center, radiusMeters, steps: validatedSteps };
    enqueuedProposals.push(proposal);
    res.status(202).json({ jobId: 'test-job-1', proposal });
  });

  const srv = http.createServer(app);
  srv.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  activeServer = srv;
  const port = (srv.address() as { port: number }).port;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    getBufferCalls: () => bufferCalls,
    enqueuedProposals,
  };
}

afterEach(async () => {
  if (activeServer) {
    const srv = activeServer;
    activeServer = undefined;
    await new Promise<void>((resolve, reject) => srv.close((err) => (err ? reject(err) : resolve())));
  }
});

const VALID_PAYLOAD = {
  center: [18.4241, -33.9249],
  radiusMeters: 500,
};

describe('POST /api/spatial/buffer and POST /api/spatial/jobs/buffer step validation', () => {
  it('allows omitted steps (default 64), min (4), and max (256) on /api/spatial/buffer', async () => {
    const { baseUrl, getBufferCalls } = await startSpatialBufferTestServer();

    const defaultRes = await fetch(`${baseUrl}/api/spatial/buffer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(VALID_PAYLOAD),
    });
    assert.equal(defaultRes.status, 200);
    const defaultBody = await defaultRes.json() as { feature: GeoJSON.Feature<GeoJSON.Polygon>; steps: number };
    assert.equal(defaultBody.steps, 64);
    assert.equal(defaultBody.feature.geometry.coordinates[0].length, 257);

    const minRes = await fetch(`${baseUrl}/api/spatial/buffer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...VALID_PAYLOAD, steps: 4 }),
    });
    assert.equal(minRes.status, 200);
    const minBody = await minRes.json() as { feature: GeoJSON.Feature<GeoJSON.Polygon>; steps: number };
    assert.equal(minBody.steps, 4);
    assert.equal(minBody.feature.geometry.coordinates[0].length, 17);

    const maxRes = await fetch(`${baseUrl}/api/spatial/buffer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...VALID_PAYLOAD, steps: 256 }),
    });
    assert.equal(maxRes.status, 200);
    const maxBody = await maxRes.json() as { feature: GeoJSON.Feature<GeoJSON.Polygon>; steps: number };
    assert.equal(maxBody.steps, 256);
    assert.equal(maxBody.feature.geometry.coordinates[0].length, 1025);
    assert.equal(getBufferCalls(), 3);
  });

  it('rejects steps=5000 and steps=257 with HTTP 400 STEPS_TOO_LARGE on both endpoints', async () => {
    const { baseUrl, getBufferCalls, enqueuedProposals } = await startSpatialBufferTestServer();

    for (const endpoint of ['/api/spatial/buffer', '/api/spatial/jobs/buffer']) {
      for (const steps of [257, 5000]) {
        const res = await fetch(`${baseUrl}${endpoint}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...VALID_PAYLOAD, steps }),
        });
        assert.equal(res.status, 400, `${endpoint} should reject steps=${steps} with 400`);
        const body = await res.json() as { code: string; error: string };
        assert.equal(body.code, 'STEPS_TOO_LARGE');
      }
    }

    assert.equal(getBufferCalls(), 0, 'buffer helper must not be invoked for oversized steps');
    assert.equal(enqueuedProposals.length, 0, 'job must not be enqueued for oversized steps');
  });

  it('rejects invalid step types, floats, null, and values < 4 with HTTP 400 INVALID_STEPS on both endpoints', async () => {
    const { baseUrl, getBufferCalls, enqueuedProposals } = await startSpatialBufferTestServer();

    const invalidSteps: unknown[] = [0, -1, 3, 1.5, null, true, false, '64'];
    for (const endpoint of ['/api/spatial/buffer', '/api/spatial/jobs/buffer']) {
      for (const steps of invalidSteps) {
        const res = await fetch(`${baseUrl}${endpoint}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...VALID_PAYLOAD, steps }),
        });
        assert.equal(res.status, 400, `${endpoint} should reject steps=${JSON.stringify(steps)} with 400`);
        const body = await res.json() as { code: string; error: string };
        assert.equal(body.code, 'INVALID_STEPS');
      }
    }

    assert.equal(getBufferCalls(), 0);
    assert.equal(enqueuedProposals.length, 0);
  });

  it('enqueues valid /api/spatial/jobs/buffer requests with normalized steps', async () => {
    const { baseUrl, enqueuedProposals } = await startSpatialBufferTestServer();

    const res = await fetch(`${baseUrl}/api/spatial/jobs/buffer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(VALID_PAYLOAD),
    });
    assert.equal(res.status, 202);
    assert.equal(enqueuedProposals.length, 1);
    assert.equal(enqueuedProposals[0].steps, 64);
  });
});
