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

import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  clearScreeningMetricsCache,
  getCachedScreeningMetrics,
  getSuburbMetric,
  handleGetScreeningMetricsRequest,
} from '../src/services/solar/screeningTileService.ts';
import {
  clearLicenceRegistryOverrideForTests,
  setLicenceRegistryOverrideForTests,
} from '../src/server/compliance/licenceRegistryGuard.ts';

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
    clearLicenceRegistryOverrideForTests();
  });

  afterEach(() => {
    clearLicenceRegistryOverrideForTests();
  });

  test('GET /api/solar/screening fails closed with 503 DATASET_LICENCE_BLOCKED when DATA-016 is blocked', async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      throw new Error('Upstream fetch must not run when DATA-016 is blocked');
    }) as typeof fetch;

    try {
      const { res, captured } = createMockRes();
      await handleGetScreeningMetricsRequest({ query: {} } as unknown as Request, res);
      assert.equal(captured.status, 503);
      assert.equal(captured.body.code, 'DATASET_LICENCE_BLOCKED');
      assert.equal(captured.body.reason, 'licence-blocked');
      assert.equal(captured.body.datasetId, 'DATA-016');
      assert.equal(fetchCalls, 0);
      assert.equal(getSuburbMetric('cape_town_cbd', 'roi'), null, 'Blocked request must not hydrate fixture cache');
    } finally {
      globalThis.fetch = originalFetch;
    }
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

  test('GET /api/solar/screening returns 200 with metrics and validates ?metric query when DATA-016 is cleared', async () => {
    setLicenceRegistryOverrideForTests({
      datasets: {
        'DATA-016': {
          id: 'DATA-016',
          dataset: 'PVGIS v6 — TMY and PV performance',
          status: 'open',
          licence: 'open',
          reviewRequired: false,
          commercialUse: 'permitted-with-attribution',
        },
      },
    });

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
});
