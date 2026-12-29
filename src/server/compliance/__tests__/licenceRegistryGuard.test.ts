/**
 * ============================================================
 * FILE: src/server/compliance/__tests__/licenceRegistryGuard.test.ts
 * PURPOSE:
 *   Unit and integration tests for:
 *     - src/server/compliance/licenceRegistryGuard.ts
 *     - src/server/compliance/openMeteoConfig.ts
 *     - src/services/geospatialProviders/OpenMeteoWeatherProvider.ts
 *     - scripts/quality/licence-gate.mjs hardened rules
 * ============================================================
 */

import { describe, test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DatasetLicenceBlockedError,
  assertDatasetCleared,
  buildDatasetLicenceBlockedPayload,
  clearLicenceRegistryOverrideForTests,
  getDatasetLicenceEntry,
  isDatasetCleared,
  setLicenceRegistryOverrideForTests,
} from '../licenceRegistryGuard.ts';
import {
  OPEN_METEO_COMMERCIAL_AIR_QUALITY_HOST,
  OPEN_METEO_COMMERCIAL_WEATHER_HOST,
  buildOpenMeteoAirQualityUrl,
  buildOpenMeteoWeatherUrl,
  getAllowedOpenMeteoProxyHosts,
  resolveOpenMeteoConfig,
} from '../openMeteoConfig.ts';
import { OpenMeteoWeatherProvider } from '../../../services/geospatialProviders/OpenMeteoWeatherProvider.ts';

afterEach(() => {
  clearLicenceRegistryOverrideForTests();
});

describe('licenceRegistryGuard — startup docs/planning/08-licence-registry.json defaults', () => {
  test('blocks DATA-016, DATA-018, and DATA-028 by default', () => {
    for (const id of ['DATA-016', 'DATA-018', 'DATA-028']) {
      assert.equal(isDatasetCleared(id), false, `${id} must be blocked by default`);
      assert.throws(
        () => assertDatasetCleared(id),
        (err: unknown) => {
          assert.ok(err instanceof DatasetLicenceBlockedError);
          assert.equal(err.status, 503);
          assert.equal(err.code, 'DATASET_LICENCE_BLOCKED');
          assert.equal(err.reason, 'licence-blocked');
          assert.equal(err.datasetId, id);
          return true;
        },
      );
    }
  });

  test('clears CoCT open-data datasets DATA-019 through DATA-027', () => {
    for (let n = 19; n <= 27; n++) {
      const id = `DATA-0${n}`;
      assert.equal(isDatasetCleared(id), true, `${id} must remain cleared`);
      const entry = assertDatasetCleared(id);
      assert.equal(entry.id, id);
      assert.equal(entry.reviewRequired, false);
    }
  });

  test('blocks unknown dataset IDs and malformed/missing registry fail-closed', () => {
    assert.equal(isDatasetCleared('DATA-999'), false);
    const payload = buildDatasetLicenceBlockedPayload('DATA-016');
    assert.equal(payload.status, 'unavailable');
    assert.equal(payload.code, 'DATASET_LICENCE_BLOCKED');
    assert.equal(payload.reason, 'licence-blocked');
    assert.equal(payload.datasetId, 'DATA-016');

    setLicenceRegistryOverrideForTests(null);
    assert.equal(isDatasetCleared('DATA-019'), false, 'null registry must fail closed');
  });

  test('enforces all commercial clearance rules strictly', () => {
    setLicenceRegistryOverrideForTests({
      datasets: {
        'TEST-PERMITTED': {
          id: 'TEST-PERMITTED',
          status: 'open',
          licence: 'open',
          reviewRequired: false,
          commercialUse: 'permitted',
        },
        'TEST-ATTRIBUTION': {
          id: 'TEST-ATTRIBUTION',
          status: 'city-owned',
          licence: 'city-owned',
          reviewRequired: false,
          commercialUse: 'permitted-with-attribution',
        },
        'TEST-REVIEW-TRUE': {
          id: 'TEST-REVIEW-TRUE',
          status: 'open',
          licence: 'open',
          reviewRequired: true,
          commercialUse: 'permitted',
        },
        'TEST-RESTRICTED-LICENCE': {
          id: 'TEST-RESTRICTED-LICENCE',
          status: 'open',
          licence: 'restricted',
          reviewRequired: false,
          commercialUse: 'permitted',
        },
        'TEST-UNKNOWN-STATUS': {
          id: 'TEST-UNKNOWN-STATUS',
          status: 'UNKNOWN',
          licence: 'open',
          reviewRequired: false,
          commercialUse: 'permitted',
        },
        'TEST-UNVERIFIED': {
          id: 'TEST-UNVERIFIED',
          status: 'REVIEW',
          licence: 'custom',
          reviewRequired: false,
          commercialUse: 'unverified',
        },
        'TEST-BLOCKED': {
          id: 'TEST-BLOCKED',
          status: 'REVIEW',
          licence: 'restricted',
          reviewRequired: false,
          commercialUse: 'blocked-pending-review',
        },
      },
    });

    assert.equal(isDatasetCleared('TEST-PERMITTED'), true);
    assert.equal(isDatasetCleared('TEST-ATTRIBUTION'), true);
    assert.equal(isDatasetCleared('TEST-REVIEW-TRUE'), false);
    assert.equal(isDatasetCleared('TEST-RESTRICTED-LICENCE'), false);
    assert.equal(isDatasetCleared('TEST-UNKNOWN-STATUS'), false);
    assert.equal(isDatasetCleared('TEST-UNVERIFIED'), false);
    assert.equal(isDatasetCleared('TEST-BLOCKED'), false);
  });

  test('includes Open-Meteo Weather (DATA-031) and Air Quality (DATA-032) entries in registry', () => {
    const weather = getDatasetLicenceEntry('DATA-031');
    const aq = getDatasetLicenceEntry('DATA-032');
    assert.ok(weather, 'DATA-031 must exist in 08-licence-registry.json');
    assert.ok(aq, 'DATA-032 must exist in 08-licence-registry.json');
    assert.match(weather.provider ?? '', /Open-Meteo/i);
    assert.match(aq.provider ?? '', /Open-Meteo/i);
  });
});

describe('openMeteoConfig — commercial routing and fail-closed defaults', () => {
  test('fails closed when OPEN_METEO_API_KEY is unset and OPEN_METEO_ALLOW_NONCOMMERCIAL is not true', () => {
    const cfg = resolveOpenMeteoConfig({});
    assert.equal(cfg.allowed, false);
    assert.equal(cfg.mode, 'blocked');

    const weather = buildOpenMeteoWeatherUrl({ lat: -33.92, lon: 18.42, current: 'temperature_2m' }, {});
    assert.equal(weather.ok, false);

    const aq = buildOpenMeteoAirQualityUrl({ lat: -33.92, lon: 18.42, current: 'us_aqi' }, {});
    assert.equal(aq.ok, false);

    assert.deepEqual(getAllowedOpenMeteoProxyHosts({}), []);
  });

  test('routes to commercial customer hosts with apikey when OPEN_METEO_API_KEY is configured', () => {
    const env = { OPEN_METEO_API_KEY: 'om-commercial-secret' };
    const cfg = resolveOpenMeteoConfig(env);
    assert.equal(cfg.allowed, true);
    if (cfg.allowed) {
      assert.equal(cfg.mode, 'commercial');
      assert.equal(cfg.weatherHost, OPEN_METEO_COMMERCIAL_WEATHER_HOST);
      assert.equal(cfg.airQualityHost, OPEN_METEO_COMMERCIAL_AIR_QUALITY_HOST);
    }

    const weather = buildOpenMeteoWeatherUrl(
      { lat: -33.92, lon: 18.42, current: 'temperature_2m', timezone: 'Africa/Johannesburg' },
      env,
    );
    assert.equal(weather.ok, true);
    if (weather.ok) {
      const parsed = new URL(weather.url);
      assert.equal(parsed.hostname, OPEN_METEO_COMMERCIAL_WEATHER_HOST);
      assert.equal(parsed.searchParams.get('apikey'), 'om-commercial-secret');
      assert.doesNotMatch(weather.url, /\/\/api\.open-meteo\.com/);
    }

    const aq = buildOpenMeteoAirQualityUrl(
      { lat: -33.92, lon: 18.42, current: 'us_aqi', timezone: 'Africa/Johannesburg' },
      env,
    );
    assert.equal(aq.ok, true);
    if (aq.ok) {
      const parsed = new URL(aq.url);
      assert.equal(parsed.hostname, OPEN_METEO_COMMERCIAL_AIR_QUALITY_HOST);
      assert.equal(parsed.searchParams.get('apikey'), 'om-commercial-secret');
      assert.doesNotMatch(aq.url, /\/\/air-quality-api\.open-meteo\.com/);
    }

    assert.deepEqual(getAllowedOpenMeteoProxyHosts(env), [
      OPEN_METEO_COMMERCIAL_WEATHER_HOST,
      OPEN_METEO_COMMERCIAL_AIR_QUALITY_HOST,
    ]);
  });

  test('OpenMeteoWeatherProvider carries no CC BY 4.0 claim and routes commercially when keyed', async () => {
    const provider = new OpenMeteoWeatherProvider();
    assert.doesNotMatch(provider.defaultAttribution, /CC BY 4\.0/i);
    const layers = await provider.discoverLayers();
    assert.doesNotMatch(layers[0].metadata.license, /CC BY 4\.0/i);

    const prevKey = process.env.OPEN_METEO_API_KEY;
    const prevAllow = process.env.OPEN_METEO_ALLOW_NONCOMMERCIAL;
    const prevFetch = globalThis.fetch;
    try {
      delete process.env.OPEN_METEO_API_KEY;
      delete process.env.OPEN_METEO_ALLOW_NONCOMMERCIAL;
      let fetchCalls = 0;
      globalThis.fetch = (async () => {
        fetchCalls++;
        return new Response('{}', { status: 200 });
      }) as typeof fetch;

      const offlineHealth = await provider.checkHealth();
      assert.equal(offlineHealth.status, 'offline');
      assert.equal(fetchCalls, 0, 'checkHealth must not call keyless Open-Meteo when unconfigured');

      process.env.OPEN_METEO_API_KEY = 'provider-test-key';
      const seenUrls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        seenUrls.push(String(input));
        return new Response(JSON.stringify({ current: { temperature_2m: 20 } }), { status: 200 });
      }) as typeof fetch;

      const healthy = await provider.checkHealth();
      assert.equal(healthy.status, 'ready');
      assert.equal(seenUrls.length, 1);
      assert.equal(new URL(seenUrls[0]).hostname, OPEN_METEO_COMMERCIAL_WEATHER_HOST);
      assert.equal(new URL(seenUrls[0]).searchParams.get('apikey'), 'provider-test-key');
    } finally {
      globalThis.fetch = prevFetch;
      if (prevKey === undefined) delete process.env.OPEN_METEO_API_KEY;
      else process.env.OPEN_METEO_API_KEY = prevKey;
      if (prevAllow === undefined) delete process.env.OPEN_METEO_ALLOW_NONCOMMERCIAL;
      else process.env.OPEN_METEO_ALLOW_NONCOMMERCIAL = prevAllow;
    }
  });
});

describe('scripts/quality/licence-gate.mjs — hardened gate rules', () => {
  test('fails on active commercialUse=blocked-pending-review with licence=restricted and status=REVIEW', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'cw-licence-gate-'));
    try {
      const fixturePath = join(tmpDir, 'active-blocked.json');
      writeFileSync(
        fixturePath,
        JSON.stringify({
          registryVersion: 1,
          datasets: {
            'DATA-ACTIVE-BLOCKED': {
              id: 'DATA-ACTIVE-BLOCKED',
              provider: 'Example Provider',
              dataset: 'Unprotected blocked dataset',
              status: 'REVIEW',
              licence: 'restricted',
              reviewRequired: true,
              commercialUse: 'blocked-pending-review',
            },
          },
          gateRules: {
            failOnStatus: ['RESTRICTED', 'UNKNOWN', 'blocked-pending-review'],
          },
        }),
        'utf8',
      );

      const res = spawnSync(
        'node',
        ['scripts/quality/licence-gate.mjs', '--fixture', fixturePath, '--skip-map-layers'],
        { cwd: process.cwd(), encoding: 'utf8' },
      );
      assert.equal(res.status, 1, `Expected licence-gate to fail on active blocked dataset:\n${res.stdout}\n${res.stderr}`);
      assert.match(res.stderr, /DATA-ACTIVE-BLOCKED/);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
