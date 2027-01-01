/**
 * ============================================================
 * FILE: scripts/pbi047.pvgisAdapter.test.ts
 * PURPOSE:
 *   Comprehensive node:test suite for PBI-047 (PVGIS TMY Meteorological Adapter
 *   & Parameter-Hash Cache).
 *
 * RUN:
 *   npx tsx --test scripts/pbi047.pvgisAdapter.test.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs, { existsSync, rmSync } from 'node:fs';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  computeParameterHash,
  PvgisCache,
  PVGIS_CACHE_TTL_MS,
} from '../src/services/solar/pvgisCache.ts';

import {
  validateCapeTownCoordinates,
  buildPvgisTmyUrl,
  parsePvgisTmyResponse,
  fetchPvgisTmy,
  clearGoldenFixtureCache,
  CAPE_TOWN_BOUNDS,
  PROVENANCE_TAG,
} from '../src/services/solar/pvgisAdapter.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = resolve(__dirname, '../fixtures/pvgis');

describe('PBI-047: Deterministic Parameter Hash Generation', () => {
  it('generates deterministic SHA-256 hash for identical parameters', () => {
    const hash1 = computeParameterHash(-33.9249, 18.4241, 2005, 2020);
    const hash2 = computeParameterHash(-33.9249, 18.4241, 2005, 2020);
    assert.equal(typeof hash1, 'string');
    assert.equal(hash1.length, 64);
    assert.equal(hash1, hash2);
  });

  it('rounds coordinates to 4 decimal places, creating consistent hashes for minor precision jitter', () => {
    const hash1 = computeParameterHash(-33.92491, 18.42412, 2005, 2020);
    const hash2 = computeParameterHash(-33.92494, 18.42411, 2005, 2020);
    assert.equal(hash1, hash2);
  });

  it('produces distinct hashes for different coordinates or date bounds', () => {
    const cityBowl = computeParameterHash(-33.9249, 18.4241);
    const bellville = computeParameterHash(-33.8943, 18.6294);
    const differentYears = computeParameterHash(-33.9249, 18.4241, 2010, 2020);

    assert.notEqual(cityBowl, bellville);
    assert.notEqual(cityBowl, differentYears);
  });
});

describe('PBI-047: Parameter-Hash Cache (Decisions D-20, D-21, D-36)', () => {
  it('records cache miss on empty cache', async () => {
    const cache = new PvgisCache();
    const result = await cache.get('non_existent_key');
    assert.equal(result, null);
    const stats = cache.getStats();
    assert.equal(stats.hits, 0);
    assert.equal(stats.misses, 1);
  });

  it('stores and retrieves cached entries before TTL expiration', async () => {
    const cache = new PvgisCache();
    const key = 'test_key';
    const data = { yield: 1885 };

    await cache.set(key, data);
    assert.equal(await cache.has(key), true);

    const retrieved = await cache.get(key);
    assert.deepEqual(retrieved, data);
    assert.equal(cache.getStats().hits, 1);
  });

  it('expires entries after TTL elapsed, while preserving last-known-good fallback', async () => {
    const ttlMs = 1000;
    const cache = new PvgisCache({ ttlMs });
    const key = 'expiring_key';
    const payload = { yield: 1910 };

    const t0 = 100000;
    await cache.set(key, payload, t0);

    // Active access at t0 + 500ms
    assert.equal(await cache.has(key, t0 + 500), true);
    assert.deepEqual(await cache.get(key, t0 + 500), payload);

    // Expired access at t0 + 1500ms
    assert.equal(await cache.has(key, t0 + 1500), false);
    assert.equal(await cache.get(key, t0 + 1500), null);

    // Decision D-21: getLastKnownGood recovers expired payload
    const fallback = await cache.getLastKnownGood(key);
    assert.deepEqual(fallback, payload);
  });

  it('supports filesystem persistence and recovery using async I/O with zero sync fs calls', async () => {
    const tempCacheDir = resolve(__dirname, '.temp_pvgis_cache_test');
    if (existsSync(tempCacheDir)) {
      rmSync(tempCacheDir, { recursive: true, force: true });
    }

    const origExistsSync = fs.existsSync;
    const origReadFileSync = fs.readFileSync;
    const origMkdirSync = fs.mkdirSync;
    const origWriteFileSync = fs.writeFileSync;
    let syncFsCalls = 0;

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
    syncBuiltinESMExports();

    try {
      const diskCache = new PvgisCache({ cacheDir: tempCacheDir, persistToDisk: true });
      const key = 'disk_persisted_key';
      await diskCache.set(key, { kwh: 1935 });

      // Create new cache instance pointing to same directory
      const freshCache = new PvgisCache({ cacheDir: tempCacheDir, persistToDisk: true });
      assert.equal(await freshCache.has(key), true);
      const recovered = await freshCache.get(key);
      assert.deepEqual(recovered, { kwh: 1935 });
      assert.equal(freshCache.getStats().diskHits, 1);
      assert.equal(syncFsCalls, 0, 'PvgisCache disk persistence must not invoke synchronous fs APIs');
    } finally {
      fs.existsSync = origExistsSync;
      fs.readFileSync = origReadFileSync;
      fs.mkdirSync = origMkdirSync;
      fs.writeFileSync = origWriteFileSync;
      syncBuiltinESMExports();
      if (existsSync(tempCacheDir)) {
        rmSync(tempCacheDir, { recursive: true, force: true });
      }
    }
  });
});

describe('PBI-047: Cape Town Bounding Box & URL Construction (Decision D-19)', () => {
  it('validates canonical Cape Town coordinates successfully', () => {
    assert.doesNotThrow(() => validateCapeTownCoordinates(-33.9249, 18.4241)); // City Bowl
    assert.doesNotThrow(() => validateCapeTownCoordinates(-33.8943, 18.6294)); // Bellville
    assert.doesNotThrow(() => validateCapeTownCoordinates(-34.0757, 18.8433)); // Somerset West
    assert.doesNotThrow(() => validateCapeTownCoordinates(-34.1350, 18.3550)); // Simon's Town
  });

  it('rejects coordinates outside the Cape Town bounding box (-34.5 to -33.5 lat, 18.2 to 19.2 lon)', () => {
    assert.throws(
      () => validateCapeTownCoordinates(-26.2041, 28.0473), // Johannesburg
      /OUT_OF_BOUNDS/
    );
    assert.throws(
      () => validateCapeTownCoordinates(-33.9249, 25.6022), // Gqeberha
      /OUT_OF_BOUNDS/
    );
    assert.throws(
      () => validateCapeTownCoordinates(0, 0), // Null Island
      /OUT_OF_BOUNDS/
    );
  });

  it('rejects non-numeric or NaN coordinates', () => {
    assert.throws(() => validateCapeTownCoordinates(NaN, 18.4241), /INVALID_COORDINATES/);
    assert.throws(() => validateCapeTownCoordinates(-33.9249, Infinity), /INVALID_COORDINATES/);
  });

  it('builds strict HTTP GET URL with 4-decimal precision and outputformat=json', () => {
    const urlString = buildPvgisTmyUrl({
      lat: -33.924912,
      lon: 18.424119,
      startyear: 2005,
      endyear: 2020,
    });

    const parsed = new URL(urlString);
    assert.equal(parsed.protocol, 'https:');
    assert.equal(parsed.hostname, 're.jrc.ec.europa.eu');
    assert.equal(parsed.pathname, '/api/v6/meteorological/typical-meteorological-year');
    assert.equal(parsed.searchParams.get('lat'), '-33.9249');
    assert.equal(parsed.searchParams.get('lon'), '18.4241');
    assert.equal(parsed.searchParams.get('outputformat'), 'json');
    assert.equal(parsed.searchParams.get('startyear'), '2005');
    assert.equal(parsed.searchParams.get('endyear'), '2020');
  });
});

describe('PBI-047: Golden Benchmark Fixtures & Solar Profile Accuracy', () => {
  it('resolves Cape Town City Bowl golden fixture with realistic annual G(h) ~1885 kWh/m2', async () => {
    const dataset = await fetchPvgisTmy({
      lat: -33.9249,
      lon: 18.4241,
      offlineOnly: true,
      fixturesDir: FIXTURES_DIR,
    });

    assert.equal(dataset.provenance, PROVENANCE_TAG);
    assert.equal(dataset.location.latitude, -33.9249);
    assert.equal(dataset.location.longitude, 18.4241);
    assert.equal(dataset.monthlyAggregates.length, 12);

    // Cape Town expected annual total is ~1800-2000 kWh/m2/year
    assert.ok(dataset.annualGhKwhM2 >= 1800 && dataset.annualGhKwhM2 <= 2000, `Annual G(h) ${dataset.annualGhKwhM2} out of expected range`);
    assert.equal(dataset.annualGhKwhM2, 1885.0);
  });

  it('resolves Bellville golden fixture with realistic annual G(h) ~1935 kWh/m2', async () => {
    const dataset = await fetchPvgisTmy({
      lat: -33.8943,
      lon: 18.6294,
      offlineOnly: true,
      fixturesDir: FIXTURES_DIR,
    });

    assert.equal(dataset.provenance, PROVENANCE_TAG);
    assert.equal(dataset.annualGhKwhM2, 1935.0);
  });

  it('resolves Somerset West golden fixture with realistic annual G(h) ~1910 kWh/m2', async () => {
    const dataset = await fetchPvgisTmy({
      lat: -34.0757,
      lon: 18.8433,
      offlineOnly: true,
      fixturesDir: FIXTURES_DIR,
    });

    assert.equal(dataset.provenance, PROVENANCE_TAG);
    assert.equal(dataset.annualGhKwhM2, 1910.0);
  });

  it('demonstrates distinct summer vs winter solar and temperature profiles within +/- 2% tolerance', async () => {
    const dataset = await fetchPvgisTmy({
      lat: -33.9249,
      lon: 18.4241,
      offlineOnly: true,
      fixturesDir: FIXTURES_DIR,
    });

    const jan = dataset.monthlyAggregates.find((m) => m.month === 1)!;
    const jun = dataset.monthlyAggregates.find((m) => m.month === 6)!;

    // Summer G(h) (Jan ~232.5 kWh/m2) is > 3x winter G(h) (Jun ~71.5 kWh/m2)
    assert.ok(jan.ghSumKwhM2 >= 225 && jan.ghSumKwhM2 <= 240);
    assert.ok(jun.ghSumKwhM2 >= 68 && jun.ghSumKwhM2 <= 75);
    assert.ok(jan.ghSumKwhM2 > jun.ghSumKwhM2 * 3);

    // Temperature profile: Summer warm (~21.6°C), winter cool (~13.5°C)
    assert.ok(jan.avgT2m >= 20.0 && jan.avgT2m <= 23.0);
    assert.ok(jun.avgT2m >= 12.0 && jun.avgT2m <= 15.0);
  });

  it('memoizes parsed golden fixtures across concurrent reads and does not cache read failures', async () => {
    clearGoldenFixtureCache();
    const origReadFile = fsPromises.readFile;
    let readFileCalls = 0;

    fsPromises.readFile = ((...args: Parameters<typeof fsPromises.readFile>) => {
      readFileCalls++;
      return (origReadFile as (...a: unknown[]) => Promise<unknown>)(...args);
    }) as typeof fsPromises.readFile;
    syncBuiltinESMExports();

    try {
      // 5 concurrent lookups for the same fixture file should trigger only 1 disk read
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          fetchPvgisTmy({
            lat: -33.9249,
            lon: 18.4241,
            offlineOnly: true,
            fixturesDir: FIXTURES_DIR,
          })
        )
      );
      assert.equal(results.length, 5);
      assert.ok(results.every((d) => d.annualGhKwhM2 === 1885.0));
      assert.equal(readFileCalls, 1, 'Expected single memoized async readFile for concurrent golden fixture lookups');

      // Missing/unreadable fixture must not be cached (subsequent attempt tries disk again)
      await assert.rejects(
        () =>
          fetchPvgisTmy({
            lat: -33.9249,
            lon: 18.4241,
            offlineOnly: true,
            fixturesDir: '/dev/null',
          }),
        /NO_METEOROLOGICAL_DATA/
      );
      const callsAfterFirstMiss = readFileCalls;
      await assert.rejects(
        () =>
          fetchPvgisTmy({
            lat: -33.9249,
            lon: 18.4241,
            offlineOnly: true,
            fixturesDir: '/dev/null',
          }),
        /NO_METEOROLOGICAL_DATA/
      );
      assert.equal(readFileCalls, callsAfterFirstMiss + 1, 'Unreadable fixture failures must be evicted rather than cached');
    } finally {
      fsPromises.readFile = origReadFile;
      syncBuiltinESMExports();
    }
  });
});

describe('PBI-047: Zero Synthetic Fallback & Error Handling', () => {
  it('fails closed with explicit NO_METEOROLOGICAL_DATA when offline and no fixture exists', async () => {
    // Unseen coordinate inside Cape Town with no fixture
    await assert.rejects(
      async () => {
        await fetchPvgisTmy({
          lat: -34.1500,
          lon: 18.4500,
          offlineOnly: true,
          fixturesDir: FIXTURES_DIR,
        });
      },
      /NO_METEOROLOGICAL_DATA/
    );
  });

  it('recovers using last-known-good cache upon network failure (Decision D-21)', async () => {
    const cache = new PvgisCache();
    const hash = computeParameterHash(-33.9249, 18.4241);

    const initialDataset = await fetchPvgisTmy({
      lat: -33.9249,
      lon: 18.4241,
      offlineOnly: true,
      fixturesDir: FIXTURES_DIR,
      cache,
    });

    // Mock failing fetchFn
    const failingFetch = async () => {
      throw new Error('ECONNREFUSED: Network unreachable');
    };

    const recovered = await fetchPvgisTmy({
      lat: -33.9249,
      lon: 18.4241,
      fetchFn: failingFetch as any,
      cache,
    });

    assert.equal(recovered.provenance, PROVENANCE_TAG);
    assert.equal(recovered.metadata.cached, true);
  });

  it('fails closed when network fails and no cached fallback exists', async () => {
    const failingFetch = async () => {
      throw new Error('ETIMEDOUT: Connection timed out');
    };

    await assert.rejects(
      async () => {
        await fetchPvgisTmy({
          lat: -34.1800,
          lon: 18.5200,
          fetchFn: failingFetch as any,
          fixturesDir: '/dev/null',
        });
      },
      /NO_METEOROLOGICAL_DATA/
    );
  });
});
