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

  test('aggregates fixture detections deterministically with Tier-1 provenance', async () => {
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
    assert.equal(result.historicalFiresWithin5km, 1, 'active 72h detections must not be counted in historicalFiresWithin5km');
    assert.equal(result.historicalBurnStatus, 'available');
    assert.equal(result.provenance.evidenceTier, 'Tier 1');
    assert.equal(result.provenance.source, 'NASA FIRMS');
    assert.equal(result.provenance.queryWindowHours, 72);
    assert.ok((result.nearestFireDistanceMeters ?? Infinity) < 1_000);
    assert.ok((result.wildfireRiskScore ?? 0) >= 0 && (result.wildfireRiskScore ?? 101) <= 100);
    assert.equal(
      aggregateWildfireRiskScore(0.5, 2, 1),
      72,
      'score aggregation must remain deterministic for equivalent inputs',
    );
    assert.equal(
      aggregateWildfireRiskScore(0.5, 2, 0),
      68,
      'verified 0 historical count contributes 0 of 20 historical points',
    );
    assert.equal(
      aggregateWildfireRiskScore(0.5, 2, null),
      85,
      'unmeasured null history re-normalizes active/proximity weight instead of penalizing as verified 0',
    );
    assert.equal(
      aggregateWildfireRiskScore(null, 0, null),
      0,
      'no active fires with unmeasured history must still score 0 without fabricating risk',
    );
  });

  test('parses NASA FIRMS CSV rows with acq_date, acq_time, and bright_ti4 without double-counting active fires', async () => {
    const csv = [
      'latitude,longitude,bright_ti4,acq_date,acq_time,satellite,confidence',
      '-33.925,18.4105,347.8,2026-11-05,0815,N20,high',
      '-33.925,18.411,318.5,2025-02-10,1430,NPP,nominal',
    ].join('\n');

    const result = await queryWildfireRisk(
      { parcelSg26: 'C01600070000102900000', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        endpoint: 'fixture://firms-csv',
        fetchImpl: async () =>
          new Response(csv, { status: 200, headers: { 'content-type': 'text/csv' } }),
      },
    );

    assert.equal(result.dataAvailability, 'available');
    assert.equal(result.activeFiresWithin10km, 1);
    assert.equal(result.historicalFiresWithin5km, 1);
    assert.equal(result.historicalBurnStatus, 'available');
    assert.equal(result.activeHotspots.length, 1);
    assert.equal(result.activeHotspots[0].acquisitionDate, '2026-11-05T08:15:00.000Z');
    assert.equal(result.activeHotspots[0].brightnessKelvin, 347.8);
    assert.equal(result.activeHotspots[0].satellite, 'N20');
  });

  test('returns explicit unavailable data on timeout (TimeoutError and AbortError)', async () => {
    const abortErrorResult = await queryWildfireRisk(
      { parcelSg26: 'SG26-1', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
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
        fetchImpl: async () => response({ error: 'offline' }, 503),
      },
    );
    assert.equal(result.dataAvailability, 'unavailable');
    assert.equal(result.unavailableReason, 'upstream_error');
    assert.deepEqual(result.activeHotspots, []);
  });

  test('marks 5-year history unavailable on /api/context/fires NRT queries and counts 24-72h detections as active', async () => {
    const nrtFeed = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'hotspot-48h',
          geometry: { type: 'Point', coordinates: [18.4105, -33.925] },
          properties: {
            acq_datetime: '2026-11-03T12:00:00.000Z',
            brightness: 336.4,
            confidence: 'high',
            satellite: 'N20',
          },
        },
      ],
    };

    const result = await queryWildfireRisk(
      { parcelSg26: 'C01600070000102900000', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        endpoint: '/api/context/fires',
        fetchImpl: async () => response(nrtFeed),
      },
    );

    assert.equal(result.dataAvailability, 'available');
    assert.equal(result.activeFiresWithin10km, 1, '48h-old detection must count within 72h active window');
    assert.equal(result.historicalFiresWithin5km, null, 'NRT-only /api/context/fires query must not report 0 historical fires');
    assert.equal(result.historicalBurnStatus, 'unavailable');
    assert.equal(result.provenance.queryWindowHours, 72);

    const directFirmsNrt = await queryWildfireRisk(
      { parcelSg26: 'C01600070000102900000', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        endpoint: 'https://firms.modaps.eosdis.nasa.gov/api/area/csv/KEY/VIIRS_NOAA20_NRT/18.0,-34.6,19.1,-33.4/3',
        fetchImpl: async () => response(nrtFeed),
      },
    );
    assert.equal(directFirmsNrt.historicalFiresWithin5km, null);
    assert.equal(directFirmsNrt.historicalBurnStatus, 'unavailable');

    const spoofedHost = await queryWildfireRisk(
      { parcelSg26: 'C01600070000102900000', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        endpoint: 'https://example.invalid/firms.modaps.eosdis.nasa.gov/VIIRS_NOAA20_NRT',
        fetchImpl: async () => response(fixture),
      },
    );
    assert.equal(spoofedHost.historicalFiresWithin5km, 1);
    assert.equal(spoofedHost.historicalBurnStatus, 'available');
  });

  test('route returns 401 before querying, 400 on Null Island, 200 { data } via in-process loader without API_BASE_URL/FIRMS_API_URL, and 502 when FIRMS_MAP_KEY is unset', async () => {
    const unauthenticated = captureResponse();
    await handleEnvironmentalRiskRequest({ body: {} } as any, unauthenticated.response);
    assert.equal(unauthenticated.captured.status, 401);

    const invalid = captureResponse();
    await handleEnvironmentalRiskRequest(authenticatedRequest({
      parcelSg26: 'SG26-1',
      coordinates: [0, 0],
    }) as any, invalid.response);
    assert.equal(invalid.captured.status, 400);

    const prevFetch = globalThis.fetch;
    const prevKey = process.env.FIRMS_MAP_KEY;
    const prevApiBase = process.env.API_BASE_URL;
    const prevFirmsUrl = process.env.FIRMS_API_URL;
    delete process.env.API_BASE_URL;
    delete process.env.FIRMS_API_URL;

    try {
      // Missing FIRMS_MAP_KEY -> 502 unavailable
      delete process.env.FIRMS_MAP_KEY;
      const missingKey = captureResponse();
      await handleEnvironmentalRiskRequest(authenticatedRequest({
        parcelSg26: 'C01600070000102900000',
        coordinates: [18.4, -33.925],
      }) as any, missingKey.response);
      assert.equal(missingKey.captured.status, 502);
      assert.equal((missingKey.captured.body as any)?.data?.dataAvailability, 'unavailable');

      // Configured FIRMS_MAP_KEY with API_BASE_URL and FIRMS_API_URL unset -> 200 { data }
      process.env.FIRMS_MAP_KEY = 'TEST_IN_PROCESS_KEY';
      const nowMs = Date.now();
      const today = new Date(nowMs - 60 * 60 * 1000).toISOString().slice(0, 10);
      const twoDaysAgo = new Date(nowMs - 48 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const requestedUrls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        requestedUrls.push(String(input));
        const csv = [
          'latitude,longitude,bright_ti4,acq_date,acq_time,satellite,confidence',
          `-33.925,18.4105,342.1,${today},0001,N20,high`,
          `-33.925,18.4205,331.4,${twoDaysAgo},1200,N20,nominal`,
        ].join('\n');
        return new Response(csv, { status: 200, headers: { 'content-type': 'text/csv' } });
      }) as typeof fetch;

      const ok = captureResponse();
      await handleEnvironmentalRiskRequest(authenticatedRequest({
        parcelSg26: 'C01600070000102900000',
        coordinates: [18.4, -33.925],
      }) as any, ok.response);
      assert.equal(ok.captured.status, 200);
      const payload = ok.captured.body as { data: any };
      assert.equal(payload.data.dataAvailability, 'available');
      assert.equal(payload.data.activeFiresWithin10km, 2, 'detections aged 0-24h and 24-72h must both count as active');
      assert.equal(payload.data.historicalFiresWithin5km, null, 'in-process NRT query must mark 5-year history null');
      assert.equal(payload.data.historicalBurnStatus, 'unavailable');
      assert.equal(payload.data.wuiDistanceMeters, null);
      assert.equal(payload.data.wuiBoundaryStatus, 'unavailable');
      assert.equal(payload.data.provenance.queryWindowHours, 72);
      assert.ok(
        payload.data.provenance.endpoint.endsWith('/3'),
        'in-process provenance endpoint must report 3-day NRT window',
      );
      assert.ok(
        !payload.data.provenance.endpoint.includes('TEST_IN_PROCESS_KEY'),
        'FIRMS_MAP_KEY must never leak in response provenance',
      );
      assert.match(
        requestedUrls[0],
        /^https:\/\/firms\.modaps\.eosdis\.nasa\.gov\/api\/area\/csv\/TEST_IN_PROCESS_KEY\/VIIRS_NOAA20_NRT\/[^/]+\/3$/,
      );
    } finally {
      globalThis.fetch = prevFetch;
      if (prevKey !== undefined) process.env.FIRMS_MAP_KEY = prevKey;
      else delete process.env.FIRMS_MAP_KEY;
      if (prevApiBase !== undefined) process.env.API_BASE_URL = prevApiBase;
      else delete process.env.API_BASE_URL;
      if (prevFirmsUrl !== undefined) process.env.FIRMS_API_URL = prevFirmsUrl;
      else delete process.env.FIRMS_API_URL;
    }
  });
});
