/**
 * ============================================================
 * FILE: src/services/solar/googleSolarAdapter.test.ts
 * PURPOSE:
 *   Unit tests for the shared Google Solar adapter and modelled-yield
 *   normalizer: quality tier URL encoding, HIGH -> MEDIUM -> LOW fallback,
 *   non-404 no-retry behavior, bounded AbortSignal.timeout abort handling,
 *   and empty solarPanelConfigs / missing panelCapacityWatts handling.
 *
 * RESPONSIBILITIES:
 *   - Verify buildSolarInsightsUrl encodes HIGH, MEDIUM, and LOW
 *   - Verify sequential 404 fallback and imageryQuality reporting
 *   - Verify immediate failure on HTTP 400, 403, 429, and 500 (no retry)
 *   - Verify AbortSignal.timeout aborts stalled upstream requests cleanly
 *   - Verify normalizeSolarSummary never invents yield or peak kW
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./solarProviderKey.ts, ./googleSolarAdapter.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildSolarInsightsUrl } from './solarProviderKey.ts';
import {
  fetchGoogleSolarBuildingInsights,
  normalizeSolarSummary,
} from './googleSolarAdapter.ts';

const SAMPLE_SOLAR_POTENTIAL = {
  maxArrayPanelsCount: 20,
  maxArrayAreaMeters2: 40,
  maxSunshineHoursPerYear: 1920.4,
  carbonOffsetFactorKgPerMwh: 428.9,
  panelCapacityWatts: 450,
  solarPanelConfigs: [
    { panelsCount: 4, yearlyEnergyDcKwh: 2800 },
    { panelsCount: 20, yearlyEnergyDcKwh: 14600 },
    { panelsCount: 12, yearlyEnergyDcKwh: 8700 },
  ],
};

describe('buildSolarInsightsUrl quality tiers', () => {
  it('encodes HIGH, MEDIUM, and LOW requiredQuality values', () => {
    for (const quality of ['HIGH', 'MEDIUM', 'LOW'] as const) {
      const url = buildSolarInsightsUrl({
        lat: -33.9249,
        lng: 18.4241,
        key: 'test-key',
        quality,
      });
      assert.ok(url.includes(`requiredQuality=${quality}`), `expected requiredQuality=${quality} in ${url}`);
    }
  });
});

describe('normalizeSolarSummary', () => {
  it('selects the maximum-panel solarPanelConfigs entry and derives kW from panelCapacityWatts', () => {
    const summary = normalizeSolarSummary({
      imageryQuality: 'MEDIUM',
      solarPotential: SAMPLE_SOLAR_POTENTIAL,
    });
    assert.equal(summary.maxArrayPanelsCount, 20);
    assert.equal(summary.maxArrayAreaMeters2, 40);
    assert.equal(summary.maxSunshineHoursPerYear, 1920.4);
    assert.equal(summary.carbonOffsetFactorKgPerMwh, 428.9);
    assert.equal(summary.panelCapacityWatts, 450);
    assert.equal(summary.maxConfigPanelsCount, 20);
    assert.equal(summary.yearlyEnergyDcKwh, 14600);
    assert.equal(summary.estimatedCapacityKw, 9.0);
    assert.equal(summary.imageryQuality, 'MEDIUM');
    assert.equal(summary.hasModelledYield, true);
  });

  it('omits yearlyEnergyDcKwh when solarPanelConfigs is missing or empty', () => {
    const emptySummary = normalizeSolarSummary({
      imageryQuality: 'HIGH',
      solarPotential: {
        maxArrayPanelsCount: 16,
        maxArrayAreaMeters2: 32,
        panelCapacityWatts: 400,
        solarPanelConfigs: [],
      },
    });
    assert.equal(emptySummary.yearlyEnergyDcKwh, null);
    assert.equal(emptySummary.hasModelledYield, false);
    assert.equal(emptySummary.estimatedCapacityKw, 6.4);
  });

  it('omits estimatedCapacityKw when panelCapacityWatts is missing (no 400W invention)', () => {
    const summary = normalizeSolarSummary({
      solarPotential: {
        maxArrayPanelsCount: 16,
        maxArrayAreaMeters2: 32,
        solarPanelConfigs: [{ panelsCount: 16, yearlyEnergyDcKwh: 10500 }],
      },
    });
    assert.equal(summary.panelCapacityWatts, null);
    assert.equal(summary.estimatedCapacityKw, null);
    assert.equal(summary.yearlyEnergyDcKwh, 10500);
    assert.equal(summary.imageryQuality, null);
  });
});

describe('fetchGoogleSolarBuildingInsights', () => {
  it('falls back from HIGH (404) to MEDIUM (200) and reports imageryQuality MEDIUM', async () => {
    const requestedUrls: string[] = [];
    const seenSignals = new Set<AbortSignal>();

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      requestedUrls.push(url);
      if (init?.signal) seenSignals.add(init.signal);
      if (url.includes('requiredQuality=HIGH')) {
        return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
      }
      if (url.includes('requiredQuality=MEDIUM')) {
        return new Response(
          JSON.stringify({ solarPotential: SAMPLE_SOLAR_POTENTIAL }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected request: ${url}`);
    };

    const result = await fetchGoogleSolarBuildingInsights({
      lat: -33.9249,
      lng: 18.4241,
      apiKey: 'offline-key',
      timeoutMs: 5_000,
      fetchImpl: mockFetch,
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.imageryQuality, 'MEDIUM');
      assert.equal(result.payload.imageryQuality, 'MEDIUM');
      assert.equal(result.summary.yearlyEnergyDcKwh, 14600);
      assert.equal(result.summary.estimatedCapacityKw, 9.0);
    }
    assert.equal(requestedUrls.length, 2);
    assert.ok(requestedUrls[0].includes('requiredQuality=HIGH'));
    assert.ok(requestedUrls[1].includes('requiredQuality=MEDIUM'));
    assert.equal(seenSignals.size, 1, 'must share a single AbortSignal across fallback tiers');
  });

  it('falls back from HIGH (404) and MEDIUM (404) to LOW (200) and reports imageryQuality LOW', async () => {
    const requestedQualities: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const q = url.searchParams.get('requiredQuality') ?? '';
      requestedQualities.push(q);
      if (q === 'LOW') {
        return new Response(
          JSON.stringify({ imageryQuality: 'LOW', solarPotential: SAMPLE_SOLAR_POTENTIAL }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
    };

    const result = await fetchGoogleSolarBuildingInsights({
      lat: -33.9249,
      lng: 18.4241,
      apiKey: 'offline-key',
      timeoutMs: 5_000,
      fetchImpl: mockFetch,
    });

    assert.deepEqual(requestedQualities, ['HIGH', 'MEDIUM', 'LOW']);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.imageryQuality, 'LOW');
    }
  });

  it('returns not-found when HIGH, MEDIUM, and LOW all return 404', async () => {
    let calls = 0;
    const mockFetch: typeof fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
    };

    const result = await fetchGoogleSolarBuildingInsights({
      lat: -33.9249,
      lng: 18.4241,
      apiKey: 'offline-key',
      fetchImpl: mockFetch,
    });

    assert.equal(calls, 3);
    assert.equal(result.ok, false);
    if (result.ok === false) {
      assert.equal(result.reason, 'not-found');
      assert.equal(result.status, 404);
    }
  });

  it('does not retry on non-404 HTTP errors (400, 403, 429, 500)', async () => {
    for (const status of [400, 403, 429, 500]) {
      let calls = 0;
      const mockFetch: typeof fetch = async () => {
        calls += 1;
        return new Response(JSON.stringify({ error: { code: status } }), { status });
      };

      const result = await fetchGoogleSolarBuildingInsights({
        lat: -33.9249,
        lng: 18.4241,
        apiKey: 'offline-key',
        fetchImpl: mockFetch,
      });

      assert.equal(calls, 1, `HTTP ${status} must not trigger quality fallback retries`);
      assert.equal(result.ok, false);
      if (result.ok === false) {
        assert.equal(result.reason, 'http-error');
        assert.equal(result.status, status);
      }
    }
  });

  it('aborts cleanly via AbortSignal.timeout when upstream stalls', async () => {
    const mockFetch: typeof fetch = async (_input, init) => {
      return await new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (!signal) {
          reject(new Error('Expected AbortSignal'));
          return;
        }
        if (signal.aborted) {
          reject(signal.reason ?? new DOMException('Timed out', 'TimeoutError'));
          return;
        }
        const keepAlive = setTimeout(() => {}, 5_000);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(keepAlive);
            reject(signal.reason ?? new DOMException('Timed out', 'TimeoutError'));
          },
          { once: true },
        );
      });
    };

    const started = Date.now();
    const result = await fetchGoogleSolarBuildingInsights({
      lat: -33.9249,
      lng: 18.4241,
      apiKey: 'offline-key',
      timeoutMs: 60,
      fetchImpl: mockFetch,
    });
    const elapsedMs = Date.now() - started;

    assert.equal(result.ok, false);
    if (result.ok === false) {
      assert.equal(result.reason, 'timeout');
    }
    assert.ok(elapsedMs < 1_000, `expected bounded abort, took ${elapsedMs}ms`);
  });
});
