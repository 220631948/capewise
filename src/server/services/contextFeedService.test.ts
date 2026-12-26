/**
 * ============================================================
 * FILE: src/server/services/contextFeedService.test.ts
 * PURPOSE:
 *   Unit, regression, multi-instance cache store, teardown, and before/after
 *   benchmark tests for ContextFeedService and ProxyLruCacheContextStore.
 *
 * RESPONSIBILITIES:
 *   - Verify fresh cache hits within primary TTLs (weather 300s, air-quality 300s,
 *     fires 1800s, seismic 900s) and quantized coordinate sharing
 *   - Verify stale-while-revalidate (SWR) immediate responses with a single
 *     coalesced background refresh and transient outage resilience
 *   - Verify hard-expiry fallback to live fetches and existing error contracts
 *   - Verify pluggable ContextCacheStore multi-instance fleet coalescing
 *   - Verify parallel Open-Meteo + OpenAQ execution with Promise.all
 *   - Verify bounded AbortSignal timeout aborts on all six outbound fetch calls
 *   - Verify zero caching of upstream errors, keyless FIRMS, or unavailable AQ
 *   - Verify clean dispose() teardown with no hanging open handles
 *   - Record before-and-after benchmark metrics (cold latency, SWR latency, burst calls)
 *
 * ARCHITECTURE ROLE:
 *   Automated test suite for src/server/services/contextFeedService.ts,
 *   auto-discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:perf_hooks
 *   - ./contextFeedService.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  ContextFeedService,
  ProxyLruCacheContextStore,
  type ContextCacheRecord,
  type ContextCacheStore,
  type ContextFetchFn,
} from './contextFeedService.ts';

function makeJsonResponse(body: unknown, status = 200): globalThis.Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as globalThis.Response;
}

function makeTextResponse(text: string, status = 200): globalThis.Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => JSON.parse(text),
    text: async () => text,
  } as unknown as globalThis.Response;
}

function abortableWait(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function createSharedExternalStore(now: () => number): ContextCacheStore & {
  records: Map<string, ContextCacheRecord<unknown>>;
  locks: Map<string, number>;
} {
  const records = new Map<string, ContextCacheRecord<unknown>>();
  const locks = new Map<string, number>();

  return {
    records,
    locks,
    async get<T = unknown>(key: string): Promise<ContextCacheRecord<T> | undefined> {
      const rec = records.get(key) as ContextCacheRecord<T> | undefined;
      if (!rec) return undefined;
      if (now() >= rec.staleUntil) {
        records.delete(key);
        return undefined;
      }
      return rec;
    },
    async set<T = unknown>(key: string, record: ContextCacheRecord<T>): Promise<void> {
      records.set(key, record);
    },
    async delete(key: string): Promise<void> {
      records.delete(key);
    },
    async clear(): Promise<void> {
      records.clear();
      locks.clear();
    },
    async acquireRefreshLock(key: string, ttlMs: number): Promise<boolean> {
      const current = now();
      const expiresAt = locks.get(key);
      if (expiresAt !== undefined && current < expiresAt) {
        return false;
      }
      locks.set(key, current + ttlMs);
      return true;
    },
    async releaseRefreshLock(key: string): Promise<void> {
      locks.delete(key);
    },
  };
}

describe('ContextFeedService — SWR lifecycle & caching', () => {
  test('serves fresh hits from ProxyLruCacheContextStore without upstream calls', async () => {
    let nowMs = 10_000;
    let fetchCalls = 0;

    const service = new ContextFeedService({
      now: () => nowMs,
      fetchImpl: async () => {
        fetchCalls += 1;
        return makeJsonResponse({
          features: [
            { geometry: { coordinates: [18.42, -33.92, 5] } },
            { geometry: { coordinates: [-122.0, 37.0, 8] } },
          ],
        });
      },
    });

    try {
      const first = await service.getSeismic();
      assert.equal(first.ok, true);
      if (first.ok) {
        assert.equal(first.payload.features.length, 1);
      }
      assert.equal(fetchCalls, 1);

      // Advance 899s (still inside 900s seismic primary TTL).
      nowMs += 899_000;
      const second = await service.getSeismic();
      assert.equal(second.ok, true);
      assert.equal(fetchCalls, 1, 'fresh hit must not contact upstream');
    } finally {
      service.dispose();
    }
  });

  test('serves stale FIRMS GeoJSON immediately on TTL expiry and triggers one coalesced background refresh', async () => {
    const prevKey = process.env.FIRMS_MAP_KEY;
    process.env.FIRMS_MAP_KEY = 'TEST_FIRMS_KEY';

    let nowMs = 1_000_000;
    let fetchCalls = 0;
    let releaseRefresh!: () => void;
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve;
    });

    const service = new ContextFeedService({
      now: () => nowMs,
      fetchImpl: async () => {
        fetchCalls += 1;
        if (fetchCalls === 1) {
          return makeTextResponse(
            'latitude,longitude,bright_ti4,confidence\n-33.90,18.40,305.2,high'
          );
        }
        await refreshGate;
        return makeTextResponse(
          'latitude,longitude,bright_ti4,confidence\n-33.90,18.40,305.2,high\n-34.00,18.50,315.0,nominal'
        );
      },
    });

    try {
      // Cold fetch populates cache (1800s fresh + 1800s stale).
      const cold = await service.getFires();
      assert.equal(cold.ok, true);
      assert.equal(cold.payload.features.length, 1);
      assert.equal(fetchCalls, 1);

      // Move just past the 1800s primary TTL into the stale window.
      nowMs += 1_800_001;

      // Issue 5 concurrent requests during the stale window.
      const start = performance.now();
      const staleResults = await Promise.all([
        service.getFires(),
        service.getFires(),
        service.getFires(),
        service.getFires(),
        service.getFires(),
      ]);
      const elapsedMs = performance.now() - start;

      for (const r of staleResults) {
        assert.equal(r.ok, true);
        assert.equal(r.payload.features.length, 1, 'stale hit returns last valid snapshot');
      }
      assert.ok(elapsedMs < 50, `SWR hit should not block on upstream (took ${elapsedMs.toFixed(1)}ms)`);
      assert.equal(fetchCalls, 2, 'concurrent stale hits must trigger at most one background refresh');

      // Let background refresh finish and verify next request sees updated data.
      releaseRefresh();
      await service.waitForBackgroundRefreshes();

      const refreshed = await service.getFires();
      assert.equal(refreshed.ok, true);
      assert.equal(refreshed.payload.features.length, 2, 'subsequent request observes refreshed snapshot');
      assert.equal(fetchCalls, 2, 'fresh refreshed entry should not re-fetch');
    } finally {
      service.dispose();
      if (prevKey === undefined) delete process.env.FIRMS_MAP_KEY;
      else process.env.FIRMS_MAP_KEY = prevKey;
    }
  });

  test('serves cached seismic data during transient outage in stale window and surfaces 502 after hard expiry', async () => {
    let nowMs = 500_000;
    let fetchCalls = 0;
    const bgErrors: Array<{ key: string; error: unknown }> = [];

    const service = new ContextFeedService({
      now: () => nowMs,
      onBackgroundError: (key, error) => {
        bgErrors.push({ key, error });
      },
      fetchImpl: async () => {
        fetchCalls += 1;
        if (fetchCalls === 1) {
          return makeJsonResponse({
            features: [{ geometry: { coordinates: [18.42, -33.92, 5] } }],
          });
        }
        if (fetchCalls === 2) {
          throw new Error('USGS transient network blip');
        }
        return makeJsonResponse({}, 502);
      },
    });

    try {
      const warm = await service.getSeismic();
      assert.equal(warm.ok, true);
      assert.equal(fetchCalls, 1);

      // Enter stale window (900s fresh, 900s stale).
      nowMs += 900_500;
      const stale = await service.getSeismic();
      assert.equal(stale.ok, true);
      if (stale.ok) {
        assert.equal(stale.payload.features.length, 1);
      }

      await service.waitForBackgroundRefreshes();
      assert.equal(fetchCalls, 2);
      assert.equal(bgErrors.length, 1, 'failed background refresh must be logged');
      assert.equal(bgErrors[0].key, 'seismic:southern-africa');

      // Advance past hard expiry (900s + 900s = 1800s from initial store).
      nowMs += 900_000;
      const hardExpired = await service.getSeismic();
      assert.equal(hardExpired.ok, false);
      if (!hardExpired.ok) {
        assert.equal(hardExpired.status, 502);
        assert.equal(hardExpired.error, 'USGS feed unreachable');
      }
      assert.equal(fetchCalls, 3);
    } finally {
      service.dispose();
    }
  });

  test('shares quantized weather cache entries across nearby coordinates', async () => {
    let fetchCalls = 0;
    const service = new ContextFeedService({
      fetchImpl: async () => {
        fetchCalls += 1;
        return makeJsonResponse({ current: { temperature_2m: 22.1 } });
      },
    });

    try {
      const a = await service.getWeather(-33.92001, 18.42001);
      const b = await service.getWeather(-33.92004, 18.42004);
      assert.equal(a.ok, true);
      assert.equal(b.ok, true);
      assert.equal(fetchCalls, 1, 'coordinates rounding to same 4 decimals share cache entry');
    } finally {
      service.dispose();
    }
  });

  test('multi-instance shared ContextCacheStore issues at most one upstream fetch per refresh window', async () => {
    let nowMs = 2_000_000;
    let upstreamCalls = 0;
    const sharedStore = createSharedExternalStore(() => nowMs);

    const fetchImpl: ContextFetchFn = async (_url, init) => {
      upstreamCalls += 1;
      await abortableWait(30, init?.signal);
      return makeJsonResponse({
        features: [{ geometry: { coordinates: [18.42, -33.92, 5] } }],
      });
    };

    const instanceA = new ContextFeedService({
      store: sharedStore,
      now: () => nowMs,
      fetchImpl,
      lockWaitPollMs: 5,
      lockWaitMaxMs: 500,
    });
    const instanceB = new ContextFeedService({
      store: sharedStore,
      now: () => nowMs,
      fetchImpl,
      lockWaitPollMs: 5,
      lockWaitMaxMs: 500,
    });

    try {
      // Cold burst across both instances simultaneously -> 1 upstream call across fleet.
      const [coldA, coldB] = await Promise.all([
        instanceA.getSeismic(),
        instanceB.getSeismic(),
      ]);
      assert.equal(coldA.ok, true);
      assert.equal(coldB.ok, true);
      assert.equal(upstreamCalls, 1, 'cold fleet burst must issue at most 1 upstream fetch');

      // Advance into stale window -> both instances serve stale immediately and trigger only 1 background refresh across fleet.
      nowMs += 900_001;
      const [staleA, staleB] = await Promise.all([
        instanceA.getSeismic(),
        instanceB.getSeismic(),
      ]);
      assert.equal(staleA.ok, true);
      assert.equal(staleB.ok, true);

      await Promise.all([
        instanceA.waitForBackgroundRefreshes(),
        instanceB.waitForBackgroundRefreshes(),
      ]);
      assert.equal(upstreamCalls, 2, 'SWR fleet refresh must issue at most 1 background fetch across instances');
    } finally {
      instanceA.dispose();
      instanceB.dispose();
    }
  });
});

describe('ContextFeedService — parallel air quality, timeouts, no error caching, and dispose()', () => {
  test('executes Open-Meteo and OpenAQ lookups in parallel with Promise.all', async () => {
    const prevKey = process.env.OPENAQ_API_KEY;
    process.env.OPENAQ_API_KEY = 'TEST_OPENAQ_KEY';

    const startedOrder: string[] = [];
    let openMeteoFinished = false;
    let openAqStartedBeforeOpenMeteoFinished = false;

    const service = new ContextFeedService({
      fetchImpl: async (url, init) => {
        const parsed = new URL(url);
        if (parsed.hostname === 'air-quality-api.open-meteo.com') {
          startedOrder.push('open-meteo');
          await abortableWait(60, init?.signal);
          openMeteoFinished = true;
          return makeJsonResponse({
            current: { time: '2026-12-26T10:00', us_aqi: 35, pm2_5: 7.5 },
          });
        }
        if (parsed.hostname === 'api.openaq.org' && parsed.pathname === '/v3/locations') {
          startedOrder.push('openaq-locations');
          if (!openMeteoFinished) {
            openAqStartedBeforeOpenMeteoFinished = true;
          }
          await abortableWait(30, init?.signal);
          return makeJsonResponse({
            results: [
              {
                id: 'st-1',
                name: 'Cape Town CBD',
                coordinates: { latitude: -33.92, longitude: 18.42 },
                datetimeLast: { utc: new Date().toISOString() },
              },
            ],
          });
        }
        startedOrder.push('openaq-latest');
        await abortableWait(30, init?.signal);
        return makeJsonResponse({
          results: [
            {
              datetime: { utc: new Date().toISOString() },
              measurements: [{ parameter: 'pm25', value: 9.2 }],
            },
          ],
        });
      },
    });

    try {
      const start = performance.now();
      const result = await service.getAirQuality(-33.92, 18.42);
      const elapsedMs = performance.now() - start;

      assert.equal(result.status, 'available');
      assert.equal(result.measured?.stationId, 'st-1');
      assert.deepEqual(startedOrder, ['open-meteo', 'openaq-locations', 'openaq-latest']);
      assert.equal(
        openAqStartedBeforeOpenMeteoFinished,
        true,
        'OpenAQ location lookup must start before Open-Meteo finishes'
      );
      // Serial would be 60 + 30 + 30 = 120ms; parallel should be ~60ms (well under 110ms).
      assert.ok(
        elapsedMs < 110,
        `Parallel air-quality fetch should complete in ~max(60, 60)ms, took ${elapsedMs.toFixed(1)}ms`
      );
    } finally {
      service.dispose();
      if (prevKey === undefined) delete process.env.OPENAQ_API_KEY;
      else process.env.OPENAQ_API_KEY = prevKey;
    }
  });

  test('enforces bounded AbortSignal timeouts on all six outbound fetch calls', async () => {
    const prevOpenAq = process.env.OPENAQ_API_KEY;
    const prevFirms = process.env.FIRMS_MAP_KEY;
    process.env.OPENAQ_API_KEY = 'TEST_OPENAQ';
    process.env.FIRMS_MAP_KEY = 'TEST_FIRMS';

    const abortedUrls: string[] = [];
    const hangingFetch = (url: string, init?: RequestInit): Promise<globalThis.Response> => {
      assert.ok(init?.signal, `outbound fetch ${url} must receive an AbortSignal`);
      return new Promise<globalThis.Response>((_resolve, reject) => {
        init.signal!.addEventListener(
          'abort',
          () => {
            abortedUrls.push(url);
            reject(init.signal!.reason ?? new Error('Aborted'));
          },
          { once: true }
        );
      });
    };

    try {
      // 1. Weather (Open-Meteo forecast)
      {
        const svc = new ContextFeedService({ fetchTimeoutMs: 25, fetchImpl: hangingFetch });
        await assert.rejects(() => svc.getWeather(-33.92, 18.42), /timed out/i);
        svc.dispose();
      }

      // 2 & 3. Air quality (Open-Meteo + OpenAQ locations both hanging)
      {
        const svc = new ContextFeedService({ fetchTimeoutMs: 25, fetchImpl: hangingFetch });
        const aq = await svc.getAirQuality(-33.92, 18.42);
        assert.equal(aq.status, 'unavailable');
        assert.equal(aq.measured, null);
        assert.match(aq.warnings[0] ?? '', /timed out/i);
        svc.dispose();
      }

      // 4. Air quality (OpenAQ latest hanging after locations succeeds)
      {
        const svc = new ContextFeedService({
          fetchTimeoutMs: 25,
          fetchImpl: async (url, init) => {
            const parsed = new URL(url);
            if (parsed.hostname === 'air-quality-api.open-meteo.com') {
              return makeJsonResponse({ current: { us_aqi: 20, pm2_5: 5 } });
            }
            if (parsed.hostname === 'api.openaq.org' && parsed.pathname === '/v3/locations') {
              return makeJsonResponse({
                results: [
                  {
                    id: 'loc-timeout',
                    name: 'Timeout Station',
                    coordinates: { latitude: -33.92, longitude: 18.42 },
                  },
                ],
              });
            }
            return hangingFetch(url, init);
          },
        });
        const aq = await svc.getAirQuality(-33.92, 18.42);
        assert.equal(aq.status, 'available');
        assert.equal(aq.measured, null, 'timed-out OpenAQ latest fails soft to modelled');
        svc.dispose();
      }

      // 5. Fires (NASA FIRMS CSV)
      {
        const svc = new ContextFeedService({ fetchTimeoutMs: 25, fetchImpl: hangingFetch });
        await assert.rejects(() => svc.getFires(), /timed out/i);
        svc.dispose();
      }

      // 6. Seismic (USGS GeoJSON)
      {
        const svc = new ContextFeedService({ fetchTimeoutMs: 25, fetchImpl: hangingFetch });
        await assert.rejects(() => svc.getSeismic(), /timed out/i);
        svc.dispose();
      }

      const abortedParsed = abortedUrls.map((u) => new URL(u));
      assert.ok(
        abortedParsed.some((u) => u.hostname === 'api.open-meteo.com' && u.pathname === '/v1/forecast'),
        'weather fetch aborted'
      );
      assert.ok(
        abortedParsed.some((u) => u.hostname === 'air-quality-api.open-meteo.com'),
        'open-meteo AQ fetch aborted'
      );
      assert.ok(
        abortedParsed.some((u) => u.hostname === 'api.openaq.org' && u.pathname === '/v3/locations'),
        'openaq locations fetch aborted'
      );
      assert.ok(
        abortedParsed.some((u) => u.hostname === 'api.openaq.org' && u.pathname === '/v3/locations/loc-timeout/latest'),
        'openaq latest fetch aborted'
      );
      assert.ok(
        abortedParsed.some((u) => u.hostname === 'firms.modaps.eosdis.nasa.gov'),
        'FIRMS fetch aborted'
      );
      assert.ok(
        abortedParsed.some((u) => u.hostname === 'earthquake.usgs.gov'),
        'USGS seismic fetch aborted'
      );
      assert.equal(abortedUrls.length, 6, 'all six outbound fetches must abort on timeout');
    } finally {
      if (prevOpenAq === undefined) delete process.env.OPENAQ_API_KEY;
      else process.env.OPENAQ_API_KEY = prevOpenAq;
      if (prevFirms === undefined) delete process.env.FIRMS_MAP_KEY;
      else process.env.FIRMS_MAP_KEY = prevFirms;
    }
  });

  test('never caches upstream errors, keyless FIRMS payloads, or unavailable air-quality responses', async () => {
    const prevFirms = process.env.FIRMS_MAP_KEY;
    const prevOpenAq = process.env.OPENAQ_API_KEY;
    delete process.env.OPENAQ_API_KEY;

    const store = new ProxyLruCacheContextStore();
    let calls = 0;

    const service = new ContextFeedService({
      store,
      fetchImpl: async () => {
        calls += 1;
        return makeJsonResponse({ error: 'upstream fail' }, 503);
      },
    });

    try {
      // Weather 503 -> not cached
      const w1 = await service.getWeather(-33.92, 18.42);
      const w2 = await service.getWeather(-33.92, 18.42);
      assert.equal(w1.ok, false);
      assert.equal(w2.ok, false);
      assert.equal(calls, 2, 'weather error must not be cached');

      // Air quality unavailable -> not cached
      const aq1 = await service.getAirQuality(-33.92, 18.42);
      const aq2 = await service.getAirQuality(-33.92, 18.42);
      assert.equal(aq1.status, 'unavailable');
      assert.equal(aq2.status, 'unavailable');
      assert.equal(calls, 4, 'unavailable air-quality response must not be cached');

      // Seismic 503 -> not cached
      const s1 = await service.getSeismic();
      const s2 = await service.getSeismic();
      assert.equal(s1.ok, false);
      assert.equal(s2.ok, false);
      assert.equal(calls, 6, 'seismic error must not be cached');

      // FIRMS keyless -> not cached
      delete process.env.FIRMS_MAP_KEY;
      const fKeyless = await service.getFires();
      assert.equal(fKeyless.ok, true);
      if (fKeyless.ok) assert.equal(fKeyless.keyless, true);
      assert.equal(store.cache.size, 0, 'keyless FIRMS must never be stored in cache');

      // FIRMS non-OK -> not cached
      process.env.FIRMS_MAP_KEY = 'TEST_KEY';
      const fErr1 = await service.getFires();
      const fErr2 = await service.getFires();
      assert.equal(fErr1.ok, false);
      assert.equal(fErr2.ok, false);
      assert.equal(calls, 8, 'FIRMS upstream error must not be cached');
      assert.equal(store.cache.size, 0, 'cache must remain empty after only errors and keyless calls');
    } finally {
      service.dispose();
      if (prevFirms === undefined) delete process.env.FIRMS_MAP_KEY;
      else process.env.FIRMS_MAP_KEY = prevFirms;
      if (prevOpenAq === undefined) delete process.env.OPENAQ_API_KEY;
      else process.env.OPENAQ_API_KEY = prevOpenAq;
    }
  });

  test('dispose() aborts in-flight background refreshes and leaves no open handles', async () => {
    let nowMs = 10_000;
    let bgAborted = false;
    let calls = 0;

    const service = new ContextFeedService({
      now: () => nowMs,
      fetchTimeoutMs: 60_000,
      fetchImpl: async (_url, init) => {
        calls += 1;
        if (calls === 1) {
          return makeJsonResponse({ features: [] });
        }
        return new Promise<globalThis.Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              bgAborted = true;
              reject(new Error('disposed'));
            },
            { once: true }
          );
        });
      },
    });

    await service.getSeismic();
    nowMs += 900_001; // enter stale window
    await service.getSeismic(); // triggers hanging background refresh
    assert.equal(service.activeBackgroundRefreshCount, 1);

    service.dispose();
    await service.waitForBackgroundRefreshes();

    assert.equal(service.isDisposed, true);
    assert.equal(bgAborted, true, 'dispose() must abort in-flight background refresh');
    assert.equal(service.activeBackgroundRefreshCount, 0);
    assert.equal(service.inFlightCount, 0);
  });
});

describe('ContextFeedService — before-and-after benchmarks', () => {
  test('records cold parallel vs serial latency, TTL-boundary SWR latency, and concurrent burst call counts', async () => {
    const prevOpenAq = process.env.OPENAQ_API_KEY;
    process.env.OPENAQ_API_KEY = 'BENCH_KEY';

    const OPEN_METEO_LATENCY_MS = 50;
    const OPENAQ_LOC_LATENCY_MS = 25;
    const OPENAQ_LATEST_LATENCY_MS = 25;
    const SEISMIC_LATENCY_MS = 50;
    const BURST_SIZE = 20;

    // Baseline (before): serial Open-Meteo + OpenAQ + uncached concurrent burst
    let baselineSeismicCalls = 0;
    const baselineAqStart = performance.now();
    await abortableWait(OPEN_METEO_LATENCY_MS);
    await abortableWait(OPENAQ_LOC_LATENCY_MS);
    await abortableWait(OPENAQ_LATEST_LATENCY_MS);
    const baselineColdAqMs = performance.now() - baselineAqStart;

    const baselineBurstStart = performance.now();
    await Promise.all(
      Array.from({ length: BURST_SIZE }, async () => {
        baselineSeismicCalls += 1;
        await abortableWait(SEISMIC_LATENCY_MS);
      })
    );
    const baselineTtlBoundaryMs = performance.now() - baselineBurstStart;

    // After: ContextFeedService with parallel AQ, single-flight coalescing, and SWR
    let nowMs = 5_000_000;
    let serviceSeismicCalls = 0;
    const service = new ContextFeedService({
      now: () => nowMs,
      fetchImpl: async (url, init) => {
        const parsed = new URL(url);
        if (parsed.hostname === 'air-quality-api.open-meteo.com') {
          await abortableWait(OPEN_METEO_LATENCY_MS, init?.signal);
          return makeJsonResponse({ current: { time: '2026-12-26T10:00', us_aqi: 40, pm2_5: 8 } });
        }
        if (parsed.hostname === 'api.openaq.org' && parsed.pathname === '/v3/locations') {
          await abortableWait(OPENAQ_LOC_LATENCY_MS, init?.signal);
          return makeJsonResponse({
            results: [
              {
                id: 'bench-1',
                name: 'Bench Station',
                coordinates: { latitude: -33.92, longitude: 18.42 },
                datetimeLast: { utc: new Date().toISOString() },
              },
            ],
          });
        }
        if (parsed.hostname === 'api.openaq.org' && parsed.pathname === '/v3/locations/bench-1/latest') {
          await abortableWait(OPENAQ_LATEST_LATENCY_MS, init?.signal);
          return makeJsonResponse({
            results: [
              {
                datetime: { utc: new Date().toISOString() },
                measurements: [{ parameter: 'pm25', value: 9.1 }],
              },
            ],
          });
        }
        serviceSeismicCalls += 1;
        await abortableWait(SEISMIC_LATENCY_MS, init?.signal);
        return makeJsonResponse({
          features: [{ geometry: { coordinates: [18.42, -33.92, 5] } }],
        });
      },
    });

    try {
      const afterAqStart = performance.now();
      const aq = await service.getAirQuality(-33.92, 18.42);
      const afterColdAqMs = performance.now() - afterAqStart;
      assert.equal(aq.status, 'available');
      assert.equal(aq.measured?.stationId, 'bench-1');

      // Concurrent cold burst on seismic: 20 callers -> 1 upstream call
      await Promise.all(Array.from({ length: BURST_SIZE }, () => service.getSeismic()));
      assert.equal(serviceSeismicCalls, 1, '20 concurrent cold misses must coalesce to 1 upstream call');

      // Advance past 900s TTL boundary into stale window
      nowMs += 900_001;
      const afterSwrStart = performance.now();
      await Promise.all(Array.from({ length: BURST_SIZE }, () => service.getSeismic()));
      const afterSwrBoundaryMs = performance.now() - afterSwrStart;
      await service.waitForBackgroundRefreshes();

      assert.equal(serviceSeismicCalls, 2, 'TTL-boundary burst triggers only 1 background refresh');
      assert.ok(
        afterColdAqMs < baselineColdAqMs,
        `Parallel cold AQ (${afterColdAqMs.toFixed(1)}ms) should beat serial baseline (${baselineColdAqMs.toFixed(1)}ms)`
      );
      assert.ok(
        afterSwrBoundaryMs < baselineTtlBoundaryMs,
        `SWR TTL-boundary latency (${afterSwrBoundaryMs.toFixed(1)}ms) should beat blocking baseline (${baselineTtlBoundaryMs.toFixed(1)}ms)`
      );
      assert.equal(baselineSeismicCalls, BURST_SIZE);

      console.log(
        `[BENCHMARK] ContextFeedService: coldAQ ${baselineColdAqMs.toFixed(1)}ms -> ${afterColdAqMs.toFixed(1)}ms | ` +
          `TTL-boundary (${BURST_SIZE}x burst) ${baselineTtlBoundaryMs.toFixed(1)}ms -> ${afterSwrBoundaryMs.toFixed(1)}ms | ` +
          `upstream calls (${BURST_SIZE}x burst) ${baselineSeismicCalls} -> 1`
      );
    } finally {
      service.dispose();
      if (prevOpenAq === undefined) delete process.env.OPENAQ_API_KEY;
      else process.env.OPENAQ_API_KEY = prevOpenAq;
    }
  });
});
