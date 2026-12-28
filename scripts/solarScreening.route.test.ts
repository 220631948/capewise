/**
 * ============================================================
 * FILE: scripts/solarScreening.route.test.ts
 * PURPOSE:
 *   Unit and handler tests for pre-computed Cape Town solar screening
 *   metrics caching, getSuburbMetric lookups, and GET /api/solar/screening.
 *
 * RUN:
 *   npx tsx --test scripts/solarScreening.route.test.ts
 * ============================================================
 */

import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  clearScreeningMetricsCache,
  computeSuburbOpportunityScore,
  DEFAULT_PANEL_DENSITY_KW_PER_M2,
  DEFAULT_PERFORMANCE_RATIO,
  DEFAULT_ROOF_PACKING_FACTOR,
  generateScreeningTiles,
  getCachedScreeningMetrics,
  getSuburbMetric,
  handleGetScreeningMetricsRequest,
} from '../src/services/solar/screeningTileService.ts';

function createMockRes() {
  const captured = { status: 200, body: undefined as any };
  const res = {
    status(code: number) {
      captured.status = code;
      return this;
    },
    json(payload: any) {
      captured.body = payload;
      return this;
    },
  } as unknown as Response;
  return { res, captured };
}

describe('Solar Screening Metrics Cache & GET /api/solar/screening', () => {
  beforeEach(() => {
    clearScreeningMetricsCache();
  });

  test('computes and caches Cape Town suburb metrics offline without live PVGIS calls', async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      throw new Error('Live network fetch must not be called during cached screening read');
    }) as typeof fetch;

    try {
      const first = await getCachedScreeningMetrics();
      assert.equal(fetchCalls, 0, 'Must make zero live PVGIS HTTP calls');
      assert.ok(first.suburbCount >= 8, 'Expected at least 8 Cape Town suburbs');
      assert.equal(first.metrics.length, first.suburbCount * 4, 'Expected 4 metrics per suburb');

      const cbdRoi = getSuburbMetric('cape_town_cbd', 'roi');
      assert.ok(cbdRoi, 'getSuburbMetric must return cached Cape Town CBD ROI metric');
      assert.equal(cbdRoi.unit, 'ZAR/yr');
      assert.ok(cbdRoi.value > 0, 'Expected positive modelled ROI value');
      assert.equal(cbdRoi.provenance, 'Modelled');

      const stellenbosch = getSuburbMetric('stellenbosch', 'capacity');
      assert.ok(stellenbosch, 'Stellenbosch suburbId must be normalized without leading whitespace');
      assert.equal(stellenbosch.suburbId, 'stellenbosch');

      const second = await getCachedScreeningMetrics({ metric: 'payback' });
      assert.equal(second.generatedAt, first.generatedAt, 'Subsequent reads must hit in-memory cache');
      assert.equal(second.metrics.length, first.suburbCount);
      assert.ok(second.metrics.every((m) => m.metric === 'payback'));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('GET /api/solar/screening returns 200 with metrics and validates ?metric query', async () => {
    const { res, captured } = createMockRes();
    await handleGetScreeningMetricsRequest({ query: {} } as unknown as Request, res);
    assert.equal(captured.status, 200);
    assert.equal(captured.body.status, 'ok');
    assert.ok(Array.isArray(captured.body.metrics) && captured.body.metrics.length >= 32);

    const filtered = createMockRes();
    await handleGetScreeningMetricsRequest({ query: { metric: 'co2' } } as unknown as Request, filtered.res);
    assert.equal(filtered.captured.status, 200);
    assert.ok(filtered.captured.body.metrics.every((m: any) => m.metric === 'co2'));

    const invalid = createMockRes();
    await handleGetScreeningMetricsRequest({ query: { metric: 'invalid_metric' } } as unknown as Request, invalid.res);
    assert.equal(invalid.captured.status, 400);
    assert.equal(invalid.captured.body.code, 'INVALID_METRIC');
  });

  test('computes realistic rooftop capacity, yield, ROI, and CO2 from roof area', () => {
    const suburb = {
      suburbId: 'test_north_roof',
      suburbName: 'Test North Roof',
      centroid: [18.4241, -33.9249] as [number, number],
      estimatedRoofAreaM2: 100,
    };
    const annualGhKwhM2 = 2000;
    const metrics = computeSuburbOpportunityScore(suburb, { annualGhKwhM2 });
    const byMetric = new Map(metrics.map((m) => [m.metric, m]));

    const expectedKwp = 100 * DEFAULT_ROOF_PACKING_FACTOR * DEFAULT_PANEL_DENSITY_KW_PER_M2; // 14.7 kWp
    const expectedYieldKwh = expectedKwp * annualGhKwhM2 * 1 * (1 - 0.2) * DEFAULT_PERFORMANCE_RATIO; // 19,992 kWh/yr
    const expectedCo2 = Math.round(((expectedYieldKwh * 0.93) / 1000) * 10) / 10;

    assert.equal(byMetric.get('capacity')?.value, Math.round(expectedKwp * 10) / 10);
    assert.equal(byMetric.get('capacity')?.value, 14.7);
    assert.equal(byMetric.get('co2')?.value, expectedCo2);
    assert.ok(
      (byMetric.get('roi')?.value ?? 0) > 50_000 && (byMetric.get('roi')?.value ?? 0) < 100_000,
      `Expected realistic annual ROI for 14.7 kWp roof, got ${byMetric.get('roi')?.value}`
    );
  });

  test('payback varies with site irradiance, shading, and orientation instead of cancelling to a constant', () => {
    const suburb = {
      suburbId: 'test_suburb',
      suburbName: 'Test Suburb',
      centroid: [18.4241, -33.9249] as [number, number],
      estimatedRoofAreaM2: 100,
    };

    const sunnyUnshaded = computeSuburbOpportunityScore(
      suburb,
      { annualGhKwhM2: 2200 },
      { azimuthDegrees: 0, shadingFactor: 0.1 }
    );
    const moderate = computeSuburbOpportunityScore(
      suburb,
      { annualGhKwhM2: 1800 },
      { azimuthDegrees: 30, shadingFactor: 0.25 }
    );
    const shadedLowIrradiance = computeSuburbOpportunityScore(
      suburb,
      { annualGhKwhM2: 1400 },
      { azimuthDegrees: 60, shadingFactor: 0.5 }
    );

    const paybackSunny = sunnyUnshaded.find((m) => m.metric === 'payback')!.value;
    const paybackModerate = moderate.find((m) => m.metric === 'payback')!.value;
    const paybackShaded = shadedLowIrradiance.find((m) => m.metric === 'payback')!.value;

    assert.ok(paybackSunny > 0, 'Sunny site should have positive payback');
    assert.ok(
      paybackSunny < paybackModerate && paybackModerate < paybackShaded,
      `Expected payback to increase as irradiance drops and shading grows: sunny=${paybackSunny}, moderate=${paybackModerate}, shaded=${paybackShaded}`
    );
    assert.notEqual(paybackSunny, paybackShaded, 'Payback must not be constant across site conditions');
  });

  test('guards against zero or negative ROI when irradiance, orientation, or shading yields zero output', () => {
    const suburb = {
      suburbId: 'test_zero_yield',
      suburbName: 'Test Zero Yield',
      centroid: [18.4241, -33.9249] as [number, number],
      estimatedRoofAreaM2: 100,
    };

    const zeroIrradiance = computeSuburbOpportunityScore(suburb, { annualGhKwhM2: 0 });
    const fullShading = computeSuburbOpportunityScore(suburb, { annualGhKwhM2: 2000 }, { shadingFactor: 1 });
    const southFacing = computeSuburbOpportunityScore(suburb, { annualGhKwhM2: 2000 }, { azimuthDegrees: 180 });
    const zeroRoof = computeSuburbOpportunityScore(
      { ...suburb, estimatedRoofAreaM2: 0 },
      { annualGhKwhM2: 2000 }
    );

    for (const [label, metrics] of [
      ['zeroIrradiance', zeroIrradiance],
      ['fullShading', fullShading],
      ['southFacing', southFacing],
      ['zeroRoof', zeroRoof],
    ] as const) {
      const payback = metrics.find((m) => m.metric === 'payback')!.value;
      const roi = metrics.find((m) => m.metric === 'roi')!.value;
      assert.equal(roi, 0, `${label}: expected 0 ROI`);
      assert.equal(payback, 0, `${label}: expected 0 payback instead of Infinity/NaN`);
      assert.ok(Number.isFinite(payback), `${label}: payback must be finite`);
    }
  });

  test('reports accurate cold vs warm PVGIS cache hits and null PMTiles output in generateScreeningTiles', async () => {
    const cold = await generateScreeningTiles({ offlineOnly: true });
    assert.equal(cold.outputPath, null, 'No PMTiles archive is written yet; outputPath must be null');
    assert.equal(cold.storageMode, 'in-memory', 'storageMode must be in-memory');
    assert.ok(
      cold.pvgisCacheHitRate < 100,
      `Cold run must not report 100% PVGIS cache hits (got ${cold.pvgisCacheHitRate}%)`
    );

    const warm = await generateScreeningTiles({ offlineOnly: true });
    assert.equal(warm.outputPath, null);
    assert.equal(warm.storageMode, 'in-memory');
    assert.equal(warm.pvgisCacheHitRate, 100, 'Warm run must hit shared PvgisCache for all suburbs');

    clearScreeningMetricsCache();
    const coldAgain = await generateScreeningTiles({ offlineOnly: true });
    assert.equal(
      coldAgain.pvgisCacheHitRate,
      cold.pvgisCacheHitRate,
      'clearScreeningMetricsCache must clear the shared PvgisCache back to a cold state'
    );
  });
});
