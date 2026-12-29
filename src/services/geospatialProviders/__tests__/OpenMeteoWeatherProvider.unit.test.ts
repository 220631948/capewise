/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/OpenMeteoWeatherProvider.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying that OpenMeteoWeatherProvider passes an AbortSignal
 *   timeout to Open-Meteo fetches in checkHealth and getObservation and handles
 *   timeout errors gracefully.
 *
 * RESPONSIBILITIES:
 *   - Verify checkHealth passes AbortSignal and maps timeout errors to offline
 *   - Verify getObservation passes AbortSignal and degrades to UNAVAILABLE on timeout
 *   - Verify getObservation returns LIVE data when Open-Meteo succeeds
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/DataGovernor
 *   - @/services/geospatialProviders/OpenMeteoWeatherProvider
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to verify AbortSignal.timeout and timeout resilience.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { dataGovernor } from '@/services/DataGovernor';
import { OpenMeteoWeatherProvider } from '@/services/geospatialProviders/OpenMeteoWeatherProvider';

const ORIGINAL_FETCH = globalThis.fetch;

beforeEach(() => {
  dataGovernor.clear();
});

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  dataGovernor.clear();
});

describe('OpenMeteoWeatherProvider — AbortSignal timeout and resilience', () => {
  it('passes AbortSignal in checkHealth and reports ready when healthy', async () => {
    const provider = new OpenMeteoWeatherProvider();
    let receivedSignal = false;

    globalThis.fetch = (async (_url, init) => {
      receivedSignal = Boolean(init?.signal);
      return new Response(JSON.stringify({ current: { temperature_2m: 22.1 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const health = await provider.checkHealth();
    assert.strictEqual(receivedSignal, true, 'checkHealth must pass an AbortSignal');
    assert.strictEqual(health.status, 'ready');
  });

  it('handles TimeoutError gracefully in checkHealth by reporting offline', async () => {
    const provider = new OpenMeteoWeatherProvider();
    let receivedSignal = false;

    globalThis.fetch = (async (_url, init) => {
      receivedSignal = Boolean(init?.signal);
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    }) as typeof fetch;

    const health = await provider.checkHealth();
    assert.strictEqual(receivedSignal, true, 'checkHealth must pass an AbortSignal');
    assert.strictEqual(health.status, 'offline');
    assert.match(health.message, /timed out/i);
  });

  it('passes AbortSignal in getObservation and returns LIVE observation on success', async () => {
    const provider = new OpenMeteoWeatherProvider();
    let receivedSignal = false;

    globalThis.fetch = (async (_url, init) => {
      receivedSignal = Boolean(init?.signal);
      return new Response(
        JSON.stringify({
          current: {
            time: '2026-12-29T08:00',
            temperature_2m: 23.4,
            apparent_temperature: 22.9,
            relative_humidity_2m: 60,
            precipitation: 0,
            wind_speed_10m: 15.2,
            wind_direction_10m: 180,
            wind_gusts_10m: 24.0,
            weather_code: 1,
            is_day: 1,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const result = await provider.getObservation(18.4241, -33.9249);
    assert.strictEqual(receivedSignal, true, 'getObservation must pass an AbortSignal');
    assert.strictEqual(result.state, 'LIVE');
    assert.strictEqual(result.data?.temperatureC, 23.4);
    assert.strictEqual(result.data?.conditionDescription, 'Mainly clear');
  });

  it('handles TimeoutError gracefully in getObservation via DataGovernor UNAVAILABLE state', async () => {
    const provider = new OpenMeteoWeatherProvider();
    let receivedSignal = false;

    globalThis.fetch = (async (_url, init) => {
      receivedSignal = Boolean(init?.signal);
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    }) as typeof fetch;

    const result = await provider.getObservation(18.4312, -33.9312);
    assert.strictEqual(receivedSignal, true, 'getObservation must pass an AbortSignal');
    assert.strictEqual(result.state, 'UNAVAILABLE');
    assert.strictEqual(result.data, null);
    assert.ok(result.error && /timed out/i.test(result.error));
  });
});
