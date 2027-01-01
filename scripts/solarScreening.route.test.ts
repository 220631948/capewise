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
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { performance } from 'node:perf_hooks';
import type { Request, Response } from 'express';
import {
  clearScreeningMetricsCache,
  getCachedScreeningMetrics,
  getSuburbMetric,
  handleGetScreeningMetricsRequest,
} from '../src/services/solar/screeningTileService.ts';
import { clearGoldenFixtureCache } from '../src/services/solar/pvgisAdapter.ts';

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

  test('coalesces concurrent cold calls to one computation with zero sync fs calls and low timer lag', async () => {
    clearScreeningMetricsCache();
    clearGoldenFixtureCache();

    const origExistsSync = fs.existsSync;
    const origReadFileSync = fs.readFileSync;
    const origMkdirSync = fs.mkdirSync;
    const origWriteFileSync = fs.writeFileSync;
    const origAccess = fsPromises.access;
    const origReadFile = fsPromises.readFile;

    let syncFsCalls = 0;
    let accessCalls = 0;
    let readFileCalls = 0;

    fs.existsSync = ((...args: Parameters<typeof fs.existsSync>) => {
      syncFsCalls++;
      return origExistsSync(...args);
    }) as typeof fs.existsSync;
    fs.readFileSync = ((...args: Parameters<typeof fs.readFileSync>) => {
      syncFsCalls++;
      return (origReadFileSync as (...a: unknown[]) => unknown)(...args);
    }) as typeof fs.readFileSync;
    fs.mkdirSync = ((...args: Parameters<typeof fs.mkdirSync>) => {
      syncFsCalls++;
      return (origMkdirSync as (...a: unknown[]) => unknown)(...args);
    }) as typeof fs.mkdirSync;
    fs.writeFileSync = ((...args: Parameters<typeof fs.writeFileSync>) => {
      syncFsCalls++;
      return (origWriteFileSync as (...a: unknown[]) => unknown)(...args);
    }) as typeof fs.writeFileSync;
    fsPromises.access = ((...args: Parameters<typeof fsPromises.access>) => {
      accessCalls++;
      return origAccess(...args);
    }) as typeof fsPromises.access;
    fsPromises.readFile = ((...args: Parameters<typeof fsPromises.readFile>) => {
      readFileCalls++;
      return (origReadFile as (...a: unknown[]) => Promise<unknown>)(...args);
    }) as typeof fsPromises.readFile;
    syncBuiltinESMExports();

    try {
      const timerStart = performance.now();
      const timerLagPromise = new Promise<number>((resolveLag) => {
        setTimeout(() => resolveLag(performance.now() - timerStart), 0);
      });

      const snapshots = await Promise.all(
        Array.from({ length: 10 }, () => getCachedScreeningMetrics())
      );
      const timerLagMs = await timerLagPromise;

      assert.equal(syncFsCalls, 0, 'Cold screening must perform zero synchronous fs calls');
      assert.equal(accessCalls, 1, 'Concurrent cold screening calls must resolve fixturesDir once');
      assert.equal(readFileCalls, 2, 'Concurrent cold screening calls must read the 2 reference fixtures once each');

      const firstGeneratedAt = snapshots[0].generatedAt;
      const expectedSuburbOrder = [
        'cape_town_cbd',
        'sea_point',
        'observatory',
        'woodstock',
        'salt_river',
        'claremont',
        'wynberg',
        'stellenbosch',
      ];
      const observedSuburbOrder = snapshots[0].metrics
        .filter((m) => m.metric === 'roi')
        .map((m) => m.suburbId);

      assert.deepEqual(observedSuburbOrder, expectedSuburbOrder, 'Bounded concurrency must preserve suburb order');
      for (const snapshot of snapshots) {
        assert.equal(snapshot.generatedAt, firstGeneratedAt, 'All concurrent callers must share one coalesced snapshot');
        assert.equal(snapshot.metrics.length, 32);
      }
      assert.ok(timerLagMs < 50, `Expected low event-loop timer lag under 10 concurrent cold calls, got ${timerLagMs.toFixed(2)}ms`);
    } finally {
      fs.existsSync = origExistsSync;
      fs.readFileSync = origReadFileSync;
      fs.mkdirSync = origMkdirSync;
      fs.writeFileSync = origWriteFileSync;
      fsPromises.access = origAccess;
      fsPromises.readFile = origReadFile;
      syncBuiltinESMExports();
    }
  });

  test('clearScreeningMetricsCache prevents in-flight cold computation from repopulating stale cache', async () => {
    clearScreeningMetricsCache();
    clearGoldenFixtureCache();

    const origAccess = fsPromises.access;
    let releaseFirstAccess!: () => void;
    let accessCount = 0;

    fsPromises.access = (async (...args: Parameters<typeof fsPromises.access>) => {
      accessCount++;
      if (accessCount === 1) {
        await new Promise<void>((resolveBarrier) => {
          releaseFirstAccess = resolveBarrier;
        });
      }
      return origAccess(...args);
    }) as typeof fsPromises.access;
    syncBuiltinESMExports();

    try {
      const firstPromise = getCachedScreeningMetrics();
      // Wait a microtask so resolveFixturesDir() is entered and blocked on access()
      await Promise.resolve();

      // Clear cache while first computation is still in flight
      clearScreeningMetricsCache();
      releaseFirstAccess();

      const firstSnapshot = await firstPromise;
      assert.equal(firstSnapshot.metrics.length, 32);

      // Stale computation must NOT have populated the cache
      assert.equal(getSuburbMetric('cape_town_cbd', 'roi'), null, 'Cleared in-flight computation must not repopulate cache');

      // Subsequent call recomputes cleanly and populates cache
      const freshSnapshot = await getCachedScreeningMetrics();
      assert.equal(accessCount, 2, 'Subsequent call after clear must start a fresh computation');
      assert.ok(getSuburbMetric('cape_town_cbd', 'roi'), 'Fresh computation must populate cache');
      assert.equal(freshSnapshot.metrics.length, 32);
    } finally {
      fsPromises.access = origAccess;
      syncBuiltinESMExports();
    }
  });
});
