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
  getActiveScreeningTariff,
  getCachedScreeningMetrics,
  getSuburbMetric,
  handleGetScreeningMetricsRequest,
} from '../src/services/solar/screeningTileService.ts';
import { TariffExpiredError } from '../src/services/solar/tariffPlanStore.ts';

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

  test('getActiveScreeningTariff resolves FY2026/27 CoCT plan and fails closed past effectiveTo', () => {
    const active = getActiveScreeningTariff(new Date('2026-12-28T00:00:00Z').getTime());
    assert.equal(active.id, 'coct-residential-home-user-2026-2027');
    assert.equal(active.effectiveFiscalYear, '2026/2027');
    assert.ok(active.sourceUrl?.startsWith('https://www.capetown.gov.za/'));

    assert.throws(
      () => getActiveScreeningTariff(new Date('2027-07-01T00:00:00Z').getTime()),
      (err: unknown) => err instanceof TariffExpiredError && err.code === 'TARIFF_EXPIRED'
    );
  });
});
