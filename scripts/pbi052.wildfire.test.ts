/**
 * ============================================================
 * FILE: scripts/pbi052.wildfire.test.ts
 * PURPOSE:
 *   Focused PBI-052 tests for wildfire validation, deterministic scoring,
 *   shared FIRMS CSV/GeoJSON parsing, non-overlapping history windows,
 *   explicit upstream failure semantics, FirmsFireProvider 0 km & timestamp
 *   fixes, and Phase 2 SANBI WUI + Open-Meteo wind biophysical modifiers.
 *
 * RESPONSIBILITIES:
 *   - Verify EPSG:4326 and Null-Island validation.
 *   - Verify shared FIRMS module works without FIRMS_API_URL and fails closed
 *     when FIRMS_MAP_KEY is missing.
 *   - Verify zero 72-hour active-window double-counting in historicalFiresWithin5km.
 *   - Verify acq_date, acq_time, acq_datetime, and bright_ti4 parsing.
 *   - Verify combined FIRMS + SANBI WUI + Open-Meteo wind scoring weights.
 *   - Verify graceful partial provenance when SANBI or Open-Meteo times out.
 *   - Verify FirmsFireProvider preserves exact 0 km distances and never
 *     fabricates timestamps.
 *
 * ARCHITECTURE ROLE:
 *   Executable contract tests for the environmental service, adapters, and route.
 *
 * KEY ELEMENTS:
 *   - PBI-052 wildfire Phase 1 & Phase 2 test suite.
 *
 * DEPENDENCIES:
 *   - node:test and the PBI-052 environmental service/adapter/route modules.
 *
 * DATA FLOW:
 *   Input: deterministic in-memory FIRMS, SANBI, and Open-Meteo fixtures.
 *   Output: assertions over risk, validation, biophysical provenance, and HTTP contracts.
 *
 * CHANGE NOTES:
 *   - Updated for Phase 1 contract fixes and Phase 2 biophysical WUI/wind scoring.
 *
 * AI AGENT NOTES:
 *   - No live NASA, SANBI, or Open-Meteo network calls are made.
 * ============================================================
 */

import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  EnvironmentalRiskInputError,
  aggregateWildfireRiskScore,
  queryWildfireRisk,
} from '../src/services/environmental/wildfireRiskService.ts';
import {
  clearSanbiWuiCache,
  querySanbiWuiFuel,
} from '../src/services/environmental/sanbiWuiAdapter.ts';
import {
  clearOpenMeteoWindCache,
  isWindBlowingTowardParcel,
  queryOpenMeteoWind,
} from '../src/services/environmental/openMeteoWindAdapter.ts';
import { FirmsFireProvider } from '../src/services/geospatialProviders/FirmsFireProvider.ts';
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
        bright_ti4: 341.2,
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

function response(body: unknown, status = 200, contentType = 'application/geo+json'): Response {
  const serialized = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(serialized, {
    status,
    headers: { 'content-type': contentType },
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
  beforeEach(() => {
    clearSanbiWuiCache();
    clearOpenMeteoWindCache();
  });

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

  test('aggregates fixture detections deterministically without 72h active double-counting', async () => {
    const result = await queryWildfireRisk(
      { parcelSg26: 'C01600070000102900000', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        endpoint: 'fixture://firms',
        biophysicalEnabled: false,
        fetchImpl: async () => response(fixture),
      },
    );

    assert.equal(result.dataAvailability, 'available');
    assert.equal(result.activeFiresWithin10km, 2);
    assert.equal(
      result.historicalFiresWithin5km,
      1,
      '72-hour active hotspots must be excluded from historicalFiresWithin5km',
    );
    assert.equal(result.activeHotspots[0].brightnessKelvin, 341.2);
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

  test('shared FIRMS module works without FIRMS_API_URL and parses acq_time and bright_ti4', async () => {
    const prevUrl = process.env.FIRMS_API_URL;
    const prevKey = process.env.FIRMS_MAP_KEY;
    delete process.env.FIRMS_API_URL;
    process.env.FIRMS_MAP_KEY = 'LIVE_TEST_KEY';

    const requestedUrls: string[] = [];
    try {
      const csv = [
        'latitude,longitude,bright_ti4,acq_date,acq_time,satellite,confidence',
        '-33.925,18.4105,352.4,2026-11-05,0830,N20,high',
        '-33.925,18.4110,315.0,2025-01-05,1415,NPP,nominal',
      ].join('\n');

      const result = await queryWildfireRisk(
        { parcelSg26: 'SG26-DIRECT', coordinates: [18.4, -33.925] },
        {
          now: () => NOW,
          biophysicalEnabled: false,
          fetchImpl: async (input) => {
            requestedUrls.push(String(input));
            return response(csv, 200, 'text/csv');
          },
        },
      );

      assert.equal(requestedUrls.length, 1);
      assert.match(
        requestedUrls[0],
        /^https:\/\/firms\.modaps\.eosdis\.nasa\.gov\/api\/area\/csv\/LIVE_TEST_KEY\/VIIRS_NOAA20_NRT\//,
      );
      assert.equal(result.dataAvailability, 'available');
      assert.equal(result.activeFiresWithin10km, 1);
      assert.equal(result.historicalFiresWithin5km, 1);
      assert.equal(result.activeHotspots[0].acquisitionDate, '2026-11-05T08:30:00.000Z');
      assert.equal(result.activeHotspots[0].brightnessKelvin, 352.4);
      assert.ok(!result.provenance.endpoint.includes('LIVE_TEST_KEY'), 'API key must be redacted from provenance');
    } finally {
      if (prevUrl === undefined) delete process.env.FIRMS_API_URL;
      else process.env.FIRMS_API_URL = prevUrl;
      if (prevKey === undefined) delete process.env.FIRMS_MAP_KEY;
      else process.env.FIRMS_MAP_KEY = prevKey;
    }
  });

  test('fails closed to UNAVAILABLE when FIRMS_MAP_KEY is missing even if biophysical is enabled', async () => {
    const prevUrl = process.env.FIRMS_API_URL;
    const prevKey = process.env.FIRMS_MAP_KEY;
    delete process.env.FIRMS_API_URL;
    delete process.env.FIRMS_MAP_KEY;

    let sanbiCalled = false;
    let windCalled = false;
    try {
      const result = await queryWildfireRisk(
        { parcelSg26: 'SG26-NOKEY', coordinates: [18.4, -33.925] },
        {
          now: () => NOW,
          biophysicalEnabled: true,
          sanbiFetcher: async () => {
            sanbiCalled = true;
            return {
              available: true,
              wuiDistanceMeters: 50,
              fuelLoadClass: 'VERY_HIGH',
              sourceId: 'sanbi_bgis_biodiversity',
              attribution: 'SANBI',
            };
          },
          windFetcher: async () => {
            windCalled = true;
            return {
              available: true,
              windSpeedKmh: 45,
              windDirectionDegrees: 135,
              windGustsKmh: 65,
              windExposureTier: 'HIGH',
              sourceId: 'open_meteo_flood_risk',
              attribution: 'Open-Meteo',
            };
          },
        },
      );

      assert.equal(result.dataAvailability, 'unavailable');
      assert.equal(result.riskTier, 'UNAVAILABLE');
      assert.equal(result.wildfireRiskScore, null);
      assert.equal(sanbiCalled, false, 'secondary biophysical fetches must not run when FIRMS fails');
      assert.equal(windCalled, false, 'secondary biophysical fetches must not run when FIRMS fails');
    } finally {
      if (prevUrl === undefined) delete process.env.FIRMS_API_URL;
      else process.env.FIRMS_API_URL = prevUrl;
      if (prevKey === undefined) delete process.env.FIRMS_MAP_KEY;
      else process.env.FIRMS_MAP_KEY = prevKey;
    }
  });

  test('returns explicit unavailable data on timeout (TimeoutError and AbortError)', async () => {
    const abortErrorResult = await queryWildfireRisk(
      { parcelSg26: 'SG26-1', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        endpoint: 'fixture://firms',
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
        endpoint: 'fixture://firms',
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
        endpoint: 'fixture://firms',
        fetchImpl: async () => response({ error: 'offline' }, 503),
      },
    );
    assert.equal(result.dataAvailability, 'unavailable');
    assert.equal(result.unavailableReason, 'upstream_error');
    assert.deepEqual(result.activeHotspots, []);
  });

  test('Phase 2 biophysical modifiers elevate score on dry windy WUI parcel with zero active fires', async () => {
    const emptyFirms = { type: 'FeatureCollection', features: [] };
    const sanbiPolygonFixture = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: {
            type: 'Polygon',
            coordinates: [[
              [18.399, -33.926],
              [18.401, -33.926],
              [18.401, -33.924],
              [18.399, -33.924],
              [18.399, -33.926],
            ]],
          },
          properties: {
            VEG_TYPE: 'Peninsula Sandstone Fynbos',
            CBA_CAT: 'CBA1',
          },
        },
      ],
    };
    const openMeteoFixture = {
      current: {
        time: '2026-11-05T10:00',
        wind_speed_10m: 42.5,
        wind_direction_10m: 135,
        wind_gusts_10m: 62.0,
      },
    };

    const result = await queryWildfireRisk(
      { parcelSg26: 'SG26-TMNP', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        endpoint: 'fixture://firms',
        biophysicalEnabled: true,
        fetchImpl: async () => response(emptyFirms),
        sanbiDeps: {
          endpoint: 'fixture://sanbi',
          fetchImpl: async () => response(sanbiPolygonFixture),
        },
        windDeps: {
          endpoint: 'fixture://open-meteo',
          fetchImpl: async () => response(openMeteoFixture, 200, 'application/json'),
        },
      },
    );

    assert.equal(result.dataAvailability, 'available');
    assert.equal(result.activeFiresWithin10km, 0);
    assert.equal(result.wuiDistanceMeters, 0);
    assert.equal(result.biophysicalFactors?.fuelLoadClass, 'VERY_HIGH');
    assert.equal(result.biophysicalFactors?.vegetationType, 'Peninsula Sandstone Fynbos');
    assert.equal(result.biophysicalFactors?.windSpeedKmh, 42.5);
    assert.equal(result.biophysicalFactors?.windDirectionDegrees, 135);
    assert.equal(result.biophysicalFactors?.windGustsKmh, 62);
    assert.equal(result.biophysicalFactors?.windExposureTier, 'HIGH');
    assert.equal(result.biophysicalFactors?.availability.sanbiWui.status, 'available');
    assert.equal(result.biophysicalFactors?.availability.openMeteoWind.status, 'available');
    // WUI modifier (22 + 8 = 30) + Wind modifier (11) = 41 -> MODERATE
    assert.equal(result.wildfireRiskScore, 41);
    assert.equal(result.riskTier, 'MODERATE');
  });

  test('Phase 2 downwind southeaster gale elevates active hotspot composite score', () => {
    // Hotspot SE of parcel: wind from 135 deg blows from hotspot toward parcel
    const parcel: [number, number] = [18.4, -33.925];
    const hotspotSE: [number, number] = [18.44, -33.96];
    assert.equal(isWindBlowingTowardParcel(hotspotSE, parcel, 135), true);
    assert.equal(isWindBlowingTowardParcel(hotspotSE, parcel, 315), false);

    const baseScore = aggregateWildfireRiskScore(5, 1, 0);
    // proximity: 25, active: 10 => 35 (MODERATE)
    assert.equal(baseScore, 35);

    const downwindScore = aggregateWildfireRiskScore(5, 1, 0, {
      wuiDistanceMeters: 200,
      fuelLoadClass: 'HIGH',
      windSpeedKmh: 45,
      windGustsKmh: 64,
      windBlowingTowardParcel: true,
    });
    // base 35 + wui (16 + 5 = 21) + wind (11 + 5 = 16) = 72 (HIGH)
    assert.equal(downwindScore, 72);
    assert.ok(downwindScore > baseScore);
  });

  test('Phase 2 degrades gracefully with partial provenance when SANBI or Open-Meteo times out', async () => {
    const timeoutFetch: typeof fetch = (_input, options) =>
      new Promise((_resolve, reject) => {
        const keepAlive = setTimeout(() => {
          reject(new DOMException('Timed out', 'TimeoutError'));
        }, 50);
        options?.signal?.addEventListener('abort', () => {
          clearTimeout(keepAlive);
          reject(new DOMException('Timed out', 'TimeoutError'));
        });
      });

    const openMeteoFixture = {
      current: {
        wind_speed_10m: 25,
        wind_direction_10m: 140,
        wind_gusts_10m: 35,
      },
    };

    const sanbiTimeoutResult = await queryWildfireRisk(
      { parcelSg26: 'SG26-PARTIAL-SANBI', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        endpoint: 'fixture://firms',
        biophysicalEnabled: true,
        fetchImpl: async () => response(fixture),
        sanbiDeps: { endpoint: 'fixture://sanbi', timeoutMs: 5, fetchImpl: timeoutFetch },
        windDeps: {
          endpoint: 'fixture://open-meteo',
          fetchImpl: async () => response(openMeteoFixture, 200, 'application/json'),
        },
      },
    );

    assert.equal(sanbiTimeoutResult.dataAvailability, 'available');
    assert.equal(sanbiTimeoutResult.wuiDistanceMeters, null, 'must never fabricate 0 m WUI on timeout');
    assert.equal(sanbiTimeoutResult.biophysicalFactors?.fuelLoadClass, null);
    assert.equal(sanbiTimeoutResult.biophysicalFactors?.availability.sanbiWui.status, 'unavailable');
    assert.equal(sanbiTimeoutResult.biophysicalFactors?.availability.sanbiWui.unavailableReason, 'timeout');
    assert.equal(sanbiTimeoutResult.biophysicalFactors?.availability.openMeteoWind.status, 'available');
    assert.equal(sanbiTimeoutResult.biophysicalFactors?.windSpeedKmh, 25);

    const windTimeoutResult = await queryWildfireRisk(
      { parcelSg26: 'SG26-PARTIAL-WIND', coordinates: [18.4, -33.925] },
      {
        now: () => NOW,
        endpoint: 'fixture://firms',
        biophysicalEnabled: true,
        fetchImpl: async () => response(fixture),
        sanbiDeps: {
          endpoint: 'fixture://sanbi',
          bypassCache: true,
          fetchImpl: async () => response({ type: 'FeatureCollection', features: [] }),
        },
        windDeps: {
          endpoint: 'fixture://open-meteo',
          timeoutMs: 5,
          bypassCache: true,
          fetchImpl: timeoutFetch,
        },
      },
    );

    assert.equal(windTimeoutResult.dataAvailability, 'available');
    assert.equal(windTimeoutResult.biophysicalFactors?.windSpeedKmh, null, 'must never fabricate 0 wind on timeout');
    assert.equal(windTimeoutResult.biophysicalFactors?.availability.openMeteoWind.status, 'unavailable');
    assert.equal(windTimeoutResult.biophysicalFactors?.availability.openMeteoWind.unavailableReason, 'timeout');
    assert.equal(windTimeoutResult.biophysicalFactors?.availability.sanbiWui.status, 'available');
  });

  test('SANBI and Open-Meteo adapters cache results on their spatial grids', async () => {
    let sanbiCalls = 0;
    const sanbiFetch: typeof fetch = async () => {
      sanbiCalls += 1;
      return response({ type: 'FeatureCollection', features: [] });
    };
    await querySanbiWuiFuel([18.4001, -33.9251], { now: () => NOW, endpoint: 'fixture://sanbi', fetchImpl: sanbiFetch });
    await querySanbiWuiFuel([18.4002, -33.9252], { now: () => NOW, endpoint: 'fixture://sanbi', fetchImpl: sanbiFetch });
    assert.equal(sanbiCalls, 1, 'nearby coordinates within grid cell should hit SANBI cache');

    let windCalls = 0;
    const windFetch: typeof fetch = async () => {
      windCalls += 1;
      return response({ current: { wind_speed_10m: 18, wind_direction_10m: 180, wind_gusts_10m: 26 } }, 200, 'application/json');
    };
    await queryOpenMeteoWind([18.401, -33.921], { now: () => NOW, endpoint: 'fixture://wind', fetchImpl: windFetch });
    await queryOpenMeteoWind([18.402, -33.922], { now: () => NOW, endpoint: 'fixture://wind', fetchImpl: windFetch });
    assert.equal(windCalls, 1, 'nearby coordinates within weather grid cell should hit Open-Meteo cache');
  });

  test('FirmsFireProvider preserves exact 0 km distance and drops features without timestamps', async () => {
    const provider = new FirmsFireProvider();
    const prevFetch = globalThis.fetch;
    const prevBase = process.env.API_BASE_URL;
    process.env.API_BASE_URL = 'http://fixture.local';

    try {
      globalThis.fetch = (async () =>
        response({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 'zero-km-fire',
              geometry: { type: 'Point', coordinates: [18.42, -33.92] },
              properties: {
                bright_ti4: 340,
                confidence: 'high',
                acq_date: '2026-11-05',
                acq_time: '0830',
                acq_datetime: '2026-11-05T08:30:00.000Z',
                satellite: 'VIIRS_NOAA20',
              },
            },
            {
              type: 'Feature',
              id: 'no-timestamp-fire',
              geometry: { type: 'Point', coordinates: [18.43, -33.92] },
              properties: {
                brightness: 325,
                confidence: 'nominal',
              },
            },
          ],
        })) as typeof fetch;

      const hotspots = await provider.fetchActiveHotspots();
      assert.equal(hotspots.length, 1, 'feature missing acquisition timestamp must not be fabricated');
      assert.equal(hotspots[0].acquisitionDate, '2026-11-05T08:30:00.000Z');

      const summary = await provider.getPropertyFireRisk(18.42, -33.92);
      assert.equal(summary.data?.nearestFireDistanceKm, 0, 'exact 0 km distance must not become null');
      assert.equal(summary.data?.wuiRiskTier, 'EXTREME');
    } finally {
      globalThis.fetch = prevFetch;
      if (prevBase === undefined) delete process.env.API_BASE_URL;
      else process.env.API_BASE_URL = prevBase;
    }
  });

  test('route returns 401 before querying and 400 for invalid coordinates', async () => {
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
