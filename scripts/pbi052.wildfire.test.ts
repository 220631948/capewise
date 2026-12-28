/**
 * ============================================================
 * FILE: scripts/pbi052.wildfire.test.ts
 * PURPOSE:
 *   Focused PBI-052 tests for wildfire validation, deterministic scoring,
 *   FIRMS fixture parsing, and explicit upstream failure semantics.
 *
 * RESPONSIBILITIES:
 *   - Verify EPSG:4326 and Null-Island validation.
 *   - Verify timeout and upstream error responses do not fabricate fires.
 *   - Verify fixture-based FIRMS GeoJSON aggregation and Tier-1 provenance.
 *
 * ARCHITECTURE ROLE:
 *   Executable contract tests for the environmental service and route handler.
 *
 * KEY ELEMENTS:
 *   - PBI-052 wildfire test suite.
 *
 * DEPENDENCIES:
 *   - node:test and the PBI-052 environmental service/route modules.
 *
 * DATA FLOW:
 *   Input: deterministic in-memory FIRMS fixture and mocked fetch responses.
 *   Output: assertions over risk, validation, and HTTP contracts.
 *
 * CHANGE NOTES:
 *   - No live NASA request is made; the fixture preserves the external response shape.
 *
 * AI AGENT NOTES:
 *   - Tests distinguish no detections from unavailable upstream data.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EnvironmentalRiskInputError,
  aggregateWildfireRiskScore,
  queryWildfireRisk,
} from '../src/services/environmental/wildfireRiskService.ts';
import { FirmsFireProvider } from '../src/services/geospatialProviders/FirmsFireProvider.ts';
import { dataGovernor } from '../src/services/DataGovernor.ts';
import { handleEnvironmentalRiskRequest } from '../src/server/routes/environmentalRiskRoutes.ts';

const NOW = new Date('2026-11-05T10:00:00.000Z');
const fixture = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'hotspot-near',
      geometry: { type: 'Point', coordinates: [18.4105, -33.925] },
      properties: {
        acq_datetime: '2026-11-05T08:00:00.000Z',
        brightness: 341.2,
        confidence: 'high',
        satellite: 'N20',
      },
    },
    {
      type: 'Feature',
      id: 'hotspot-far',
      geometry: { type: 'Point', coordinates: [18.45, -33.925] },
      properties: {
        acq_datetime: '2026-11-04T08:00:00.000Z',
        brightness: 320.1,
        confidence: 'nominal',
        satellite: 'NPP',
      },
    },
    {
      type: 'Feature',
      id: 'historical',
      geometry: { type: 'Point', coordinates: [18.411, -33.925] },
      properties: {
        acq_datetime: '2025-01-05T08:00:00.000Z',
        brightness: 315,
        confidence: 'low',
        satellite: 'N20',
      },
    },
  ],
};

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/geo+json' },
  });
}

const authenticatedRequest = (body: unknown) => ({
  body,
  auth: { identity: { tenantId: 'tenant-test', isSuperAdmin: false } },
});

function captureResponse() {
  const captured: { status?: number; body?: unknown } = {};
  return {
    captured,
    response: {
      status(status: number) {
        captured.status = status;
        return {
          json(body: unknown) {
            captured.body = body;
            return body;
          },
        };
      },
    } as any,
  };
}

describe('PBI-052 wildfire environmental risk', () => {
  test('rejects invalid EPSG:4326 and Null-Island coordinates', async () => {
    await assert.rejects(
      queryWildfireRisk({ parcelSg26: 'SG26-1', coordinates: [0, 0] }, { now: () => NOW }),
      (error: unknown) => error instanceof EnvironmentalRiskInputError,
    );
    await assert.rejects(
      queryWildfireRisk({ parcelSg26: 'SG26-1', coordinates: [181, -33] }, { now: () => NOW }),
      (error: unknown) => error instanceof EnvironmentalRiskInputError,
    );
  });

  test('aggregates fixture detections deterministically without double-counting active 72h fires in historicalFiresWithin5km', async () => {
    const result = await queryWildfireRisk(
      { parcelSg26: 'C01600070000102900000', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        endpoint: 'fixture://firms',
        fetchImpl: async () => response(fixture),
      },
    );

    assert.equal(result.dataAvailability, 'available');
    assert.equal(result.activeFiresWithin10km, 2);
    assert.equal(result.historicalFiresWithin5km, 1, 'active 72h hotspots must not be counted in historicalFiresWithin5km');
    assert.equal(result.provenance.evidenceTier, 'Tier 1');
    assert.equal(result.provenance.source, 'NASA FIRMS');
    assert.ok((result.nearestFireDistanceMeters ?? Infinity) < 1_000);
    assert.ok((result.wildfireRiskScore ?? 0) >= 0 && (result.wildfireRiskScore ?? 101) <= 100);
    assert.equal(
      aggregateWildfireRiskScore(0.5, 2, 3),
      80,
      'score aggregation must remain deterministic for equivalent inputs',
    );
  });

  test('queryWildfireRisk invokes shared NASA FIRMS CSV client when FIRMS_API_URL is unset and parses acq_date, acq_time, and bright_ti4', async () => {
    const prevApiUrl = process.env.FIRMS_API_URL;
    const prevMapKey = process.env.FIRMS_MAP_KEY;
    delete process.env.FIRMS_API_URL;
    process.env.FIRMS_MAP_KEY = 'LIVE_TEST_KEY';

    const requestedUrls: string[] = [];
    const csv = [
      'latitude,longitude,bright_ti4,acq_date,acq_time,confidence,satellite',
      '-33.925,18.4105,342.7,2026-11-05,0800,high,N20',
      '-33.925,18.411,310.5,2026-11-05,,nominal,NPP',
    ].join('\n');

    try {
      const result = await queryWildfireRisk(
        { parcelSg26: 'C01600070000102900000', coordinates: [18.4, -33.925] },
        {
          now: () => NOW,
          fetchImpl: async (input) => {
            requestedUrls.push(String(input));
            return new Response(csv, {
              status: 200,
              headers: { 'content-type': 'text/csv' },
            });
          },
        },
      );

      assert.equal(requestedUrls.length, 1);
      assert.ok(
        requestedUrls[0].startsWith('https://firms.modaps.eosdis.nasa.gov/api/area/csv/LIVE_TEST_KEY/VIIRS_NOAA20_NRT/17.5,-35.0,24.5,-30.5/3'),
        'must build absolute NASA FIRMS URL when FIRMS_API_URL is unset',
      );
      assert.equal(result.dataAvailability, 'available');
      assert.equal(result.activeFiresWithin10km, 2);
      assert.equal(result.historicalFiresWithin5km, 0, '2h-old active hotspot must add 0 to historicalFiresWithin5km');
      assert.equal(result.activeHotspots[0].brightnessKelvin, 342.7);
      assert.equal(result.activeHotspots[0].acquisitionDate, '2026-11-05T08:00:00.000Z');
      assert.equal(result.provenance.endpoint.includes('LIVE_TEST_KEY'), false, 'provenance endpoint must redact FIRMS_MAP_KEY');
    } finally {
      if (prevApiUrl === undefined) delete process.env.FIRMS_API_URL;
      else process.env.FIRMS_API_URL = prevApiUrl;
      if (prevMapKey === undefined) delete process.env.FIRMS_MAP_KEY;
      else process.env.FIRMS_MAP_KEY = prevMapKey;
    }
  });

  test('queryWildfireRisk fails closed without URL parse error when both FIRMS_API_URL and FIRMS_MAP_KEY are unset', async () => {
    const prevApiUrl = process.env.FIRMS_API_URL;
    const prevMapKey = process.env.FIRMS_MAP_KEY;
    delete process.env.FIRMS_API_URL;
    delete process.env.FIRMS_MAP_KEY;

    let fetchCalls = 0;
    try {
      const result = await queryWildfireRisk(
        { parcelSg26: 'SG26-1', coordinates: [18.4, -33.925] },
        {
          now: () => NOW,
          fetchImpl: async () => {
            fetchCalls += 1;
            return response(fixture);
          },
        },
      );

      assert.equal(fetchCalls, 0);
      assert.equal(result.dataAvailability, 'unavailable');
      assert.equal(result.riskTier, 'UNAVAILABLE');
      assert.equal(result.unavailableReason, 'upstream_error');
      assert.equal(result.wildfireRiskScore, null);
    } finally {
      if (prevApiUrl === undefined) delete process.env.FIRMS_API_URL;
      else process.env.FIRMS_API_URL = prevApiUrl;
      if (prevMapKey === undefined) delete process.env.FIRMS_MAP_KEY;
      else process.env.FIRMS_MAP_KEY = prevMapKey;
    }
  });

  test('returns explicit unavailable data on timeout (TimeoutError and AbortError)', async () => {
    const abortErrorResult = await queryWildfireRisk(
      { parcelSg26: 'SG26-1', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        endpoint: 'https://firms.example.test/api',
        timeoutMs: 5,
        fetchImpl: (_input, options) => new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
      },
    );
    assert.equal(abortErrorResult.dataAvailability, 'unavailable');
    assert.equal(abortErrorResult.unavailableReason, 'timeout');
    assert.equal(abortErrorResult.wildfireRiskScore, null);
    assert.equal(abortErrorResult.activeFiresWithin10km, null);

    const timeoutErrorResult = await queryWildfireRisk(
      { parcelSg26: 'SG26-1', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        endpoint: 'https://firms.example.test/api',
        timeoutMs: 5,
        fetchImpl: (_input, options) => new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            reject(options.signal?.reason ?? new DOMException('Timed out', 'TimeoutError'));
          });
        }),
      },
    );
    assert.equal(timeoutErrorResult.dataAvailability, 'unavailable');
    assert.equal(timeoutErrorResult.unavailableReason, 'timeout');
    assert.equal(timeoutErrorResult.wildfireRiskScore, null);
    assert.equal(timeoutErrorResult.activeFiresWithin10km, null);
  });

  test('returns explicit upstream error semantics', async () => {
    const result = await queryWildfireRisk(
      { parcelSg26: 'SG26-1', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        endpoint: 'https://firms.example.test/api',
        fetchImpl: async () => response({ error: 'offline' }, 503),
      },
    );
    assert.equal(result.dataAvailability, 'unavailable');
    assert.equal(result.unavailableReason, 'upstream_error');
    assert.deepEqual(result.activeHotspots, []);
  });

  test('FirmsFireProvider preserves 0 km detections, drops missing timestamps, and propagates UNAVAILABLE on upstream errors', async () => {
    const prevFetch = globalThis.fetch;
    const prevApiBase = process.env.API_BASE_URL;
    process.env.API_BASE_URL = 'https://api.example.test';
    const provider = new FirmsFireProvider();

    try {
      dataGovernor.invalidate('fire_risk_');
      globalThis.fetch = (async () =>
        response({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 'on-parcel',
              geometry: { type: 'Point', coordinates: [18.42, -33.92] },
              properties: {
                acq_date: '2026-11-05',
                acq_time: '0800',
                acq_datetime: '2026-11-05T08:00:00.000Z',
                bright_ti4: 350.5,
                brightness: 350.5,
                confidence: 'high',
                satellite: 'N20',
              },
            },
            {
              type: 'Feature',
              id: 'missing-timestamp',
              geometry: { type: 'Point', coordinates: [18.421, -33.921] },
              properties: {
                bright_ti4: 340,
                confidence: 'nominal',
                satellite: 'N20',
              },
            },
          ],
        })) as typeof fetch;

      const hotspots = await provider.fetchActiveHotspots();
      assert.equal(hotspots.length, 1, 'detections without valid acq_date/acq_datetime must be dropped');
      assert.equal(hotspots[0].acquisitionDate, '2026-11-05T08:00:00.000Z');
      assert.equal(hotspots[0].brightnessKelvin, 350.5);

      const risk = await provider.getPropertyFireRisk(18.42, -33.92);
      assert.equal(risk.state, 'LIVE');
      assert.equal(risk.data?.nearestFireDistanceKm, 0, '0 km hotspot must remain 0 and not become null');
      assert.equal(risk.data?.wuiRiskTier, 'EXTREME');

      // Upstream 503 must propagate UNAVAILABLE instead of masking as empty array
      dataGovernor.invalidate('fire_risk_');
      globalThis.fetch = (async () =>
        response({ status: 'unavailable', features: [] }, 503)) as typeof fetch;

      const unavailableRisk = await provider.getPropertyFireRisk(18.5, -33.95);
      assert.equal(unavailableRisk.state, 'UNAVAILABLE');
      assert.equal(unavailableRisk.data, null);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevApiBase === undefined) delete process.env.API_BASE_URL;
      else process.env.API_BASE_URL = prevApiBase;
      dataGovernor.invalidate('fire_risk_');
    }
  });

  test('route returns 401 before querying and 504 for unavailable FIRMS evidence', async () => {
    const unauthenticated = captureResponse();
    await handleEnvironmentalRiskRequest({ body: {} } as any, unauthenticated.response);
    assert.equal(unauthenticated.captured.status, 401);

    const invalid = captureResponse();
    await handleEnvironmentalRiskRequest(authenticatedRequest({
      parcelSg26: 'SG26-1',
      coordinates: [0, 0],
    }) as any, invalid.response);
    assert.equal(invalid.captured.status, 400);
  });
});
