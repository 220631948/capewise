/**
 * ============================================================
 * FILE: src/server/routes/environmentalRiskRoutes.test.ts
 * PURPOSE:
 *   HTTP & handler unit tests for POST /api/environmental/risk covering:
 *   - Guest preview redaction (omits raw hotspots, exact distances, fire counts)
 *   - Strict per-IP rate limiting (429 RATE_LIMITED) for guest previews
 *   - Fail-closed UNAVAILABLE responses (504 timeout / 502 upstream error)
 *   - Preservation of 401 UNAUTHENTICATED for non-preview unauthenticated requests
 *   - Preservation of full EnvironmentalRiskResult contract for authenticated callers
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  createEnvironmentalRiskRouter,
  handleEnvironmentalRiskRequest,
  redactEnvironmentalRiskPreview,
} from './environmentalRiskRoutes.ts';
import type { EnvironmentalRiskResult } from '../../types/environmentalRisk.ts';

function sampleAvailableResult(parcelSg26 = 'C01600070000102900000'): EnvironmentalRiskResult {
  return {
    parcelSg26,
    wildfireRiskScore: 78,
    riskTier: 'HIGH',
    nearestFireDistanceMeters: 840,
    activeFiresWithin10km: 3,
    historicalFiresWithin5km: 6,
    activeHotspots: [
      {
        id: 'hotspot-1',
        coordinates: [18.4105, -33.925],
        confidence: 'high',
        brightnessKelvin: 342.1,
        acquisitionDate: '2026-11-05T08:00:00.000Z',
        satellite: 'N20',
      },
    ],
    wuiDistanceMeters: null,
    wuiBoundaryStatus: 'unavailable',
    dataAvailability: 'available',
    provenance: {
      source: 'NASA FIRMS',
      evidenceTier: 'Tier 1',
      attribution: 'NASA FIRMS VIIRS / MODIS Active Fire Data',
      queriedAt: '2026-11-05T10:00:00.000Z',
      queryWindowHours: 72,
      endpoint: 'https://firms.modaps.eosdis.nasa.gov/internal-endpoint',
    },
  };
}

function sampleUnavailableResult(
  reason: 'timeout' | 'upstream_error',
  parcelSg26 = 'C01600070000102900000',
): EnvironmentalRiskResult {
  return {
    parcelSg26,
    wildfireRiskScore: null,
    riskTier: 'UNAVAILABLE',
    nearestFireDistanceMeters: null,
    activeFiresWithin10km: null,
    historicalFiresWithin5km: null,
    activeHotspots: [],
    wuiDistanceMeters: null,
    wuiBoundaryStatus: 'unavailable',
    dataAvailability: 'unavailable',
    unavailableReason: reason,
    provenance: {
      source: 'NASA FIRMS',
      evidenceTier: 'Tier 1',
      attribution: 'NASA FIRMS VIIRS / MODIS Active Fire Data',
      queriedAt: '2026-11-05T10:00:00.000Z',
      queryWindowHours: 72,
      endpoint: 'https://firms.modaps.eosdis.nasa.gov/internal-endpoint',
    },
  };
}

async function withTestServer(
  app: express.Express,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe('POST /api/environmental/risk guest preview and auth parity', () => {
  test('redactEnvironmentalRiskPreview strips raw hotspots, distances, fire counts, score, and endpoint', () => {
    const full = sampleAvailableResult();
    const redacted = redactEnvironmentalRiskPreview(full) as unknown as Record<string, unknown>;

    assert.equal(redacted.parcelSg26, full.parcelSg26);
    assert.equal(redacted.riskTier, 'HIGH');
    assert.equal(redacted.dataAvailability, 'available');
    assert.equal(redacted.wuiBoundaryStatus, 'unavailable');
    assert.equal(redacted.previewMode, true);

    assert.equal('activeHotspots' in redacted, false);
    assert.equal('nearestFireDistanceMeters' in redacted, false);
    assert.equal('activeFiresWithin10km' in redacted, false);
    assert.equal('historicalFiresWithin5km' in redacted, false);
    assert.equal('wildfireRiskScore' in redacted, false);
    assert.equal('wuiDistanceMeters' in redacted, false);

    const provenance = redacted.provenance as Record<string, unknown>;
    assert.equal(provenance.source, 'NASA FIRMS');
    assert.equal(provenance.evidenceTier, 'Tier 1');
    assert.equal('endpoint' in provenance, false);
  });

  test('guest preview enforces strict per-IP rate limiting and returns redacted headline payload', async () => {
    const app = express();
    app.use(express.json());

    const strictGuestLimiter = rateLimit({
      windowMs: 60_000,
      max: 2,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        code: 'RATE_LIMITED',
        message: 'Guest wildfire preview rate limit reached.',
      },
    });

    const mockRequireAuth = (req: Request, res: Response, next: NextFunction) => {
      if (req.headers.authorization === 'Bearer valid-session-marker') {
        (req as Request & { auth?: unknown }).auth = {
          identity: { tenantId: 'tenant-1', isSuperAdmin: false },
        };
        next();
        return;
      }
      res.status(401).json({ code: 'UNAUTHENTICATED', message: 'Authentication required.' });
    };

    app.use(
      createEnvironmentalRiskRouter(mockRequireAuth, {
        guestPreviewLimiter: strictGuestLimiter,
        queryWildfireRiskFn: async (q) => sampleAvailableResult(q.parcelSg26),
      }),
    );

    await withTestServer(app, async (baseUrl) => {
      // 1. Unauthenticated full-detail request (without preview: true) stays 401
      const noPreviewRes = await fetch(`${baseUrl}/api/environmental/risk`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600070000102900000',
          coordinates: [18.41, -33.92],
        }),
      });
      assert.equal(noPreviewRes.status, 401);

      // 2. Invalid Bearer token with preview: true must fail closed (401), never downgrade
      const badBearerRes = await fetch(`${baseUrl}/api/environmental/risk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer invalid-session-marker',
        },
        body: JSON.stringify({
          parcelSg26: 'C01600070000102900000',
          coordinates: [18.41, -33.92],
          preview: true,
        }),
      });
      assert.equal(badBearerRes.status, 401);

      // 3. First two guest preview requests succeed with redacted payload
      for (let i = 0; i < 2; i += 1) {
        const res = await fetch(`${baseUrl}/api/environmental/risk`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            parcelSg26: 'C01600070000102900000',
            coordinates: [18.41, -33.92],
            preview: true,
          }),
        });
        assert.equal(res.status, 200);
        const json = (await res.json()) as { data: Record<string, unknown> };
        assert.equal(json.data.riskTier, 'HIGH');
        assert.equal(json.data.previewMode, true);
        assert.equal('activeHotspots' in json.data, false);
        assert.equal('nearestFireDistanceMeters' in json.data, false);
        assert.equal('activeFiresWithin10km' in json.data, false);
        assert.equal('historicalFiresWithin5km' in json.data, false);
      }

      // 4. Third guest preview request from same IP hits strict rate limiter (429)
      const rateLimitedRes = await fetch(`${baseUrl}/api/environmental/risk`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600070000102900000',
          coordinates: [18.41, -33.92],
          preview: true,
        }),
      });
      assert.equal(rateLimitedRes.status, 429);
      const rateLimitedJson = (await rateLimitedRes.json()) as { code: string };
      assert.equal(rateLimitedJson.code, 'RATE_LIMITED');

      // 5. Authenticated caller still receives the full EnvironmentalRiskResult payload
      const authedRes = await fetch(`${baseUrl}/api/environmental/risk`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-session-marker',
        },
        body: JSON.stringify({
          parcelSg26: 'C01600070000102900000',
          coordinates: [18.41, -33.92],
        }),
      });
      assert.equal(authedRes.status, 200);
      const authedJson = (await authedRes.json()) as { data: EnvironmentalRiskResult };
      assert.equal(authedJson.data.activeFiresWithin10km, 3);
      assert.equal(authedJson.data.nearestFireDistanceMeters, 840);
      assert.equal(authedJson.data.activeHotspots.length, 1);
      assert.equal(
        authedJson.data.provenance.endpoint,
        'https://firms.modaps.eosdis.nasa.gov/internal-endpoint',
      );
    });
  });

  test('guest preview returns fail-closed UNAVAILABLE on upstream timeout and error', async () => {
    const capture = () => {
      const state: { status?: number; body?: unknown } = {};
      return {
        state,
        res: {
          status(code: number) {
            state.status = code;
            return {
              json(payload: unknown) {
                state.body = payload;
                return payload;
              },
            };
          },
        } as unknown as Response,
      };
    };

    const timeoutCap = capture();
    await handleEnvironmentalRiskRequest(
      {
        body: {
          parcelSg26: 'C01600070000102900000',
          coordinates: [18.41, -33.92],
          preview: true,
        },
      } as Request,
      timeoutCap.res,
      { queryWildfireRiskFn: async (q) => sampleUnavailableResult('timeout', q.parcelSg26) },
    );

    assert.equal(timeoutCap.state.status, 504);
    const timeoutBody = timeoutCap.state.body as {
      code: string;
      data: Record<string, unknown>;
    };
    assert.equal(timeoutBody.code, 'UPSTREAM_TIMEOUT');
    assert.equal(timeoutBody.data.riskTier, 'UNAVAILABLE');
    assert.equal(timeoutBody.data.dataAvailability, 'unavailable');
    assert.equal(timeoutBody.data.unavailableReason, 'timeout');
    assert.equal('activeHotspots' in timeoutBody.data, false);

    const errorCap = capture();
    await handleEnvironmentalRiskRequest(
      {
        body: {
          parcelSg26: 'C01600070000102900000',
          coordinates: [18.41, -33.92],
          preview: true,
        },
      } as Request,
      errorCap.res,
      { queryWildfireRiskFn: async (q) => sampleUnavailableResult('upstream_error', q.parcelSg26) },
    );

    assert.equal(errorCap.state.status, 502);
    const errorBody = errorCap.state.body as {
      code: string;
      data: Record<string, unknown>;
    };
    assert.equal(errorBody.code, 'UPSTREAM_UNAVAILABLE');
    assert.equal(errorBody.data.riskTier, 'UNAVAILABLE');
    assert.equal(errorBody.data.dataAvailability, 'unavailable');
  });
});
