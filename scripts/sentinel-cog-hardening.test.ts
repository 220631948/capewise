/**
 * ============================================================
 * FILE: scripts/sentinel-cog-hardening.test.ts
 * PURPOSE:
 *   Unit and route tests for Sentinel-2 COG sampler hardening:
 *   - Optional-band (green/swir22) Promise.allSettled partitioning, degradedBands
 *     telemetry, 60s degraded cache TTL, and strict fail-closed red/nir/scl checks
 *   - Refcounted in-flight cancellation (partial abort keeps upstream alive;
 *     last-waiter abort cancels upstream and cleans up map entries)
 *   - Shared deadline budget across multi-window STAC searches and candidate scenes
 *   - Route-level request close abort and deadline enforcement in ndviRoutes.ts
 *   - Deduplicated monotonic buildLookbackWindows() and accurate empty-result copy
 *
 * RESPONSIBILITIES:
 *   - Deterministically verify all deadline, cancellation, telemetry, and lookback
 *     invariants without live network access.
 *
 * ARCHITECTURE ROLE:
 *   Automated Node test suite discovered by scripts/qa/run-discovered-tests.mjs.
 *
 * KEY ELEMENTS:
 *   - Optional-band degradation & fail-closed tests
 *   - Refcounted in-flight sharing & abort tests
 *   - Shared deadline budget tests
 *   - Route close & deadline tests
 *   - buildLookbackWindows & singleWindowOnly tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:events
 *   - @/services/earthObservation/sentinelCogSampler
 *   - @/server/routes/ndviRoutes
 *
 * DATA FLOW:
 *   Input: synthetic COG band windows, mock STAC responses, mock Express req/res
 *   Output: assertions on SpectralSampleResult, AbortSignal state, HTTP status/headers
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for COG deadlines, refcounted cancellation, and band telemetry.
 *   - 2026-12-31: Aliased Express Request/Response type imports to avoid shadowing global Fetch Response in CodeQL.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import {
  buildLookbackWindows,
  clearSentinelCogCache,
  sampleSentinelCogParcel,
  searchAndSampleSentinelCog,
  type BandWindowData,
  type BandWindowReader,
  type CogSceneInput,
} from '@/services/earthObservation/sentinelCogSampler';
import {
  DEFAULT_SPECTRAL_ROUTE_DEADLINE_MS,
  createSpectralSampleHandler,
} from '@/server/routes/ndviRoutes';

const TEST_BBOX: [number, number, number, number] = [18.4237, -33.9252, 18.4242, -33.9248];
const ALLOWED_BASE =
  'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/34/H/BH/2026/12/S2B_HARDEN';

function makeScene(id: string, overrides?: Partial<CogSceneInput['assets']>): CogSceneInput {
  return {
    id,
    acquisitionDate: '2026-12-25T08:49:55Z',
    cloudCoverPercent: 2.5,
    projEpsg: 32734,
    processingBaseline: '05.11',
    assets: {
      red: `${ALLOWED_BASE}/${id}/B04.tif`,
      nir: `${ALLOWED_BASE}/${id}/B08.tif`,
      green: `${ALLOWED_BASE}/${id}/B03.tif`,
      swir22: `${ALLOWED_BASE}/${id}/B12.tif`,
      scl: `${ALLOWED_BASE}/${id}/SCL.tif`,
      ...overrides,
    },
    rasterBands: {
      red: { scale: 0.0001, offset: -0.1, nodata: 0 },
      nir: { scale: 0.0001, offset: -0.1, nodata: 0 },
      green: { scale: 0.0001, offset: -0.1, nodata: 0 },
      swir22: { scale: 0.0001, offset: -0.1, nodata: 0 },
      scl: { nodata: 0 },
    },
  };
}

function makeBand10(dn: number): BandWindowData {
  return {
    data: new Uint16Array(16).fill(dn),
    width: 4,
    height: 4,
    origin: [261800, 6243260],
    resolution: [10, -10],
    epsg: 32734,
    imageWidth: 10980,
    imageHeight: 10980,
  };
}

function makeBand20(dn: number, isScl = false): BandWindowData {
  return {
    data: isScl ? new Uint8Array(4).fill(dn) : new Uint16Array(4).fill(dn),
    width: 2,
    height: 2,
    origin: [261800, 6243260],
    resolution: [20, -20],
    epsg: 32734,
    imageWidth: 5490,
    imageHeight: 5490,
  };
}

function makeMockRes() {
  const emitter = new EventEmitter();
  const out = {
    statusCode: 0,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
  };
  let writableEnded = false;
  const res = Object.assign(emitter, {
    get writableEnded() {
      return writableEnded;
    },
    status(code: number) {
      out.statusCode = code;
      return this;
    },
    json(data: unknown) {
      out.body = data;
      writableEnded = true;
      return this;
    },
    setHeader(name: string, val: string) {
      out.headers[name.toLowerCase()] = val;
      return this;
    },
  });
  return { out, res: res as unknown as ExpressResponse };
}

function makeStacFeature(id: string) {
  return {
    id,
    properties: {
      datetime: '2026-12-25T08:49:55Z',
      'eo:cloud_cover': 1.5,
      'proj:epsg': 32734,
      's2:processing_baseline': '05.11',
    },
    assets: {
      red: { href: `${ALLOWED_BASE}/${id}/B04.tif` },
      nir: { href: `${ALLOWED_BASE}/${id}/B08.tif` },
      green: { href: `${ALLOWED_BASE}/${id}/B03.tif` },
      swir22: { href: `${ALLOWED_BASE}/${id}/B12.tif` },
      scl: { href: `${ALLOWED_BASE}/${id}/SCL.tif` },
    },
  };
}

describe('Sentinel-2 COG Sampler — Optional-Band Partitioning & Telemetry', () => {
  it('returns measured NDVI and populates degradedBands when optional green or swir22 fails', async () => {
    clearSentinelCogCache();
    const scene = makeScene('OPT_FAIL_GREEN');
    const reader: BandWindowReader = async (url) => {
      if (url.endsWith('B04.tif')) return makeBand10(1500);
      if (url.endsWith('B08.tif')) return makeBand10(5500);
      if (url.endsWith('B03.tif')) throw new Error('S3 503 on B03');
      if (url.endsWith('B12.tif')) return makeBand20(2000);
      return makeBand20(4, true);
    };

    const res = await sampleSentinelCogParcel({ bbox: TEST_BBOX, scene }, { readBandWindow: reader });
    assert.equal(res.status, 'measured');
    assert.equal(res.indexComputed, true);
    assert.ok(res.ndvi && res.ndvi.mean > 0.7, `expected valid NDVI, got ${res.ndvi?.mean}`);
    assert.equal(res.ndwi, null);
    assert.ok(res.nbr !== null, 'NBR should still be computed when only green fails');
    assert.deepEqual(res.degradedBands, ['green']);

    clearSentinelCogCache();
    const bothFailScene = makeScene('OPT_FAIL_BOTH');
    const bothFailReader: BandWindowReader = async (url) => {
      if (url.endsWith('B04.tif')) return makeBand10(1500);
      if (url.endsWith('B08.tif')) return makeBand10(5500);
      if (url.endsWith('B03.tif')) throw new Error('B03 timeout');
      if (url.endsWith('B12.tif')) throw new Error('B12 timeout');
      return makeBand20(4, true);
    };
    const bothRes = await sampleSentinelCogParcel(
      { bbox: TEST_BBOX, scene: bothFailScene },
      { readBandWindow: bothFailReader },
    );
    assert.equal(bothRes.status, 'measured');
    assert.equal(bothRes.indexComputed, true);
    assert.ok(bothRes.ndvi !== null);
    assert.equal(bothRes.ndwi, null);
    assert.equal(bothRes.nbr, null);
    assert.deepEqual(bothRes.degradedBands, ['green', 'swir22']);
  });

  it('caches degraded results for 60s so optional bands recover quickly, while omitting degradedBands when assets are absent', async () => {
    clearSentinelCogCache();
    const scene = makeScene('DEGRADED_TTL');
    let failGreen = true;
    let nowMs = Date.parse('2026-12-31T10:00:00Z');
    const reader: BandWindowReader = async (url) => {
      if (url.endsWith('B04.tif')) return makeBand10(1500);
      if (url.endsWith('B08.tif')) return makeBand10(5500);
      if (url.endsWith('B03.tif')) {
        if (failGreen) throw new Error('transient B03 error');
        return makeBand10(1800);
      }
      if (url.endsWith('B12.tif')) return makeBand20(2000);
      return makeBand20(4, true);
    };

    const first = await sampleSentinelCogParcel(
      { bbox: TEST_BBOX, scene },
      { readBandWindow: reader, now: () => new Date(nowMs) },
    );
    assert.deepEqual(first.degradedBands, ['green']);
    assert.equal(first.ndwi, null);

    // At +30s, degraded cache entry is still valid.
    failGreen = false;
    nowMs += 30_000;
    const cached = await sampleSentinelCogParcel(
      { bbox: TEST_BBOX, scene },
      { readBandWindow: reader, now: () => new Date(nowMs) },
    );
    assert.deepEqual(cached.degradedBands, ['green']);

    // At +65s, 60s degraded TTL has expired and optional green recovers.
    nowMs += 35_000;
    const recovered = await sampleSentinelCogParcel(
      { bbox: TEST_BBOX, scene },
      { readBandWindow: reader, now: () => new Date(nowMs) },
    );
    assert.equal(recovered.degradedBands, undefined);
    assert.ok(recovered.ndwi !== null, 'NDWI should recover once 60s degraded cache expires');

    // Scene without green/swir22 assets does not report degradedBands.
    clearSentinelCogCache();
    const minimalScene = makeScene('MINIMAL_ASSETS', { green: undefined, swir22: undefined });
    const minimal = await sampleSentinelCogParcel(
      { bbox: TEST_BBOX, scene: minimalScene },
      { readBandWindow: reader },
    );
    assert.equal(minimal.status, 'measured');
    assert.equal(minimal.degradedBands, undefined);
  });

  it('still fails closed when required red, nir, or requested scl band rejects', async () => {
    for (const failingBand of ['B04.tif', 'B08.tif', 'SCL.tif'] as const) {
      clearSentinelCogCache();
      const scene = makeScene(`STRICT_${failingBand}`);
      const reader: BandWindowReader = async (url) => {
        if (url.endsWith(failingBand)) throw new Error(`fatal ${failingBand} error`);
        if (url.endsWith('B04.tif')) return makeBand10(1500);
        if (url.endsWith('B08.tif')) return makeBand10(5500);
        if (url.endsWith('B03.tif')) return makeBand10(1800);
        if (url.endsWith('B12.tif')) return makeBand20(2000);
        return makeBand20(4, true);
      };
      const res = await sampleSentinelCogParcel({ bbox: TEST_BBOX, scene }, { readBandWindow: reader });
      assert.equal(res.status, 'upstream_unavailable', `expected fail-closed on ${failingBand}`);
      assert.equal(res.indexComputed, false);
      assert.equal(res.ndvi, null);
    }
  });
});

describe('Sentinel-2 COG Sampler — Refcounted In-Flight Cancellation', () => {
  it('keeps upstream COG read running when one of two concurrent callers aborts', async () => {
    clearSentinelCogCache();
    const scene = makeScene('REFCOUNT_PARTIAL');
    let readerCalls = 0;
    let upstreamSignal: AbortSignal | undefined;
    let releaseRead!: () => void;
    const readGate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });

    const reader: BandWindowReader = async (url, _bbox, options) => {
      readerCalls++;
      if (url.endsWith('B04.tif')) {
        upstreamSignal = options.signal;
        await readGate;
        return makeBand10(1500);
      }
      if (url.endsWith('B08.tif')) return makeBand10(5500);
      if (url.endsWith('B03.tif')) return makeBand10(1800);
      if (url.endsWith('B12.tif')) return makeBand20(2000);
      return makeBand20(4, true);
    };

    const ac1 = new AbortController();
    const ac2 = new AbortController();

    const p1 = sampleSentinelCogParcel({ bbox: TEST_BBOX, scene }, { readBandWindow: reader, signal: ac1.signal });
    const p2 = sampleSentinelCogParcel({ bbox: TEST_BBOX, scene }, { readBandWindow: reader, signal: ac2.signal });

    // Caller 1 aborts; Caller 1 rejects immediately, but upstream stays active for Caller 2.
    ac1.abort();
    await assert.rejects(() => p1, { name: 'AbortError' });
    assert.ok(upstreamSignal, 'expected upstream signal to be passed to reader');
    assert.equal(upstreamSignal.aborted, false, 'upstream read must not abort while Caller 2 is still waiting');

    releaseRead();
    const res2 = await p2;
    assert.equal(res2.status, 'measured');
    assert.equal(res2.indexComputed, true);
    assert.equal(readerCalls, 5, 'both callers must share a single 5-band upstream read');
  });

  it('aborts the upstream COG read when the last caller aborts and cleans up inFlight state', async () => {
    clearSentinelCogCache();
    const scene = makeScene('REFCOUNT_ALL_ABORT');
    let upstreamSignal: AbortSignal | undefined;
    let invocations = 0;

    const reader: BandWindowReader = async (url, _bbox, options) => {
      if (url.endsWith('B04.tif')) {
        invocations++;
        upstreamSignal = options.signal;
        if (invocations === 1) {
          return new Promise<BandWindowData | null>((_resolve, reject) => {
            options.signal?.addEventListener(
              'abort',
              () => {
                const err = new Error('upstream aborted');
                err.name = 'AbortError';
                reject(err);
              },
              { once: true },
            );
          });
        }
        return makeBand10(1500);
      }
      if (url.endsWith('B08.tif')) return makeBand10(5500);
      if (url.endsWith('B03.tif')) return makeBand10(1800);
      if (url.endsWith('B12.tif')) return makeBand20(2000);
      return makeBand20(4, true);
    };

    const ac1 = new AbortController();
    const ac2 = new AbortController();
    const p1 = sampleSentinelCogParcel({ bbox: TEST_BBOX, scene }, { readBandWindow: reader, signal: ac1.signal });
    const p2 = sampleSentinelCogParcel({ bbox: TEST_BBOX, scene }, { readBandWindow: reader, signal: ac2.signal });

    ac1.abort();
    await assert.rejects(() => p1, { name: 'AbortError' });
    assert.equal(upstreamSignal?.aborted, false);

    ac2.abort();
    await assert.rejects(() => p2, { name: 'AbortError' });
    assert.equal(upstreamSignal?.aborted, true, 'upstream read must abort when the last waiter aborts');

    // A fresh caller afterwards must start a new read cleanly without joining the aborted entry.
    const fresh = await sampleSentinelCogParcel({ bbox: TEST_BBOX, scene }, { readBandWindow: reader });
    assert.equal(fresh.status, 'measured');
    assert.equal(invocations, 2);
  });

  it('rejects immediately on pre-aborted deps.signal without invoking reader', async () => {
    clearSentinelCogCache();
    let called = false;
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
      () =>
        sampleSentinelCogParcel(
          { bbox: TEST_BBOX, scene: makeScene('PRE_ABORT') },
          {
            signal: ac.signal,
            readBandWindow: async () => {
              called = true;
              return makeBand10(1500);
            },
          },
        ),
      { name: 'AbortError' },
    );
    assert.equal(called, false);
  });
});

describe('Sentinel-2 COG Sampler — Shared Deadline Budget & Lookback Windows', () => {
  it('stops multi-window and multi-scene retries once the shared deadline budget expires', async () => {
    clearSentinelCogCache();
    let stacCalls = 0;
    const slowStacFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      stacCalls++;
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, 120);
        init?.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(t);
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true },
        );
      });
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const stacTimedOut = await searchAndSampleSentinelCog(
      { bbox: TEST_BBOX, daysLookback: 60, maxCloudCover: 25 },
      { fetchImpl: slowStacFetch, timeoutMs: 40 },
    );
    assert.equal(stacTimedOut.status, 'upstream_unavailable');
    assert.equal(stacTimedOut.unavailableReason, 'timeout');
    assert.equal(stacCalls, 1, 'expired budget must stop before trying the 120-day fallback window');

    // Multi-scene test: STAC returns 3 scenes; scene 1 exhausts the shared budget so scenes 2 & 3 are skipped.
    clearSentinelCogCache();
    const scenesAttempted: string[] = [];
    const multiSceneFetch = (async () =>
      new Response(
        JSON.stringify({
          features: [makeStacFeature('SCENE_1'), makeStacFeature('SCENE_2'), makeStacFeature('SCENE_3')],
        }),
        { status: 200 },
      )) as unknown as typeof fetch;

    const slowCogReader: BandWindowReader = async (url, _bbox, options) => {
      const match = url.match(/SCENE_\d/);
      if (match && !scenesAttempted.includes(match[0])) {
        scenesAttempted.push(match[0]);
      }
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, 120);
        options.signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(t);
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true },
        );
      });
      return makeBand10(1500);
    };

    const cogTimedOut = await searchAndSampleSentinelCog(
      { bbox: TEST_BBOX, daysLookback: 60, maxCloudCover: 25 },
      { fetchImpl: multiSceneFetch, readBandWindow: slowCogReader, timeoutMs: 50 },
    );
    assert.equal(cogTimedOut.status, 'upstream_unavailable');
    assert.equal(cogTimedOut.unavailableReason, 'timeout');
    assert.deepEqual(scenesAttempted, ['SCENE_1'], 'expired budget must stop before sampling subsequent scenes');
  });

  it('deduplicates buildLookbackWindows for daysLookback >= 120 and reports actual days for singleWindowOnly', async () => {
    assert.deepEqual(buildLookbackWindows(60, false), [60, 120]);
    assert.deepEqual(buildLookbackWindows(120, false), [120]);
    assert.deepEqual(buildLookbackWindows(180, false), [180]);
    assert.deepEqual(buildLookbackWindows(45, true), [45]);

    let callsFor120 = 0;
    const emptyFetch = (async () => {
      callsFor120++;
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const res120 = await searchAndSampleSentinelCog(
      { bbox: TEST_BBOX, daysLookback: 120, maxCloudCover: 25 },
      { fetchImpl: emptyFetch },
    );
    assert.equal(callsFor120, 1, 'daysLookback=120 must not issue duplicate STAC searches');
    assert.equal(res120.status, 'no_clear_scene');
    assert.match(res120.indexUnavailableReason ?? '', /within 120 days\./);

    const resSingle = await searchAndSampleSentinelCog(
      { bbox: TEST_BBOX, daysLookback: 45, maxCloudCover: 25 },
      { fetchImpl: emptyFetch, singleWindowOnly: true },
    );
    assert.equal(resSingle.status, 'no_clear_scene');
    assert.match(resSingle.indexUnavailableReason ?? '', /within 45 days\./);
    assert.ok(!(resSingle.indexUnavailableReason ?? '').includes('undefined'));
  });
});

describe('NDVI Route — Request Close Abort & Route Deadline Budget', () => {
  it('aborts sampleSpectra on premature req close events', async () => {
    let observedSignal: AbortSignal | undefined;
    const handler = createSpectralSampleHandler(async (_query, deps) => {
      observedSignal = deps?.signal;
      return new Promise((_resolve, reject) => {
        deps?.signal?.addEventListener(
          'abort',
          () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true },
        );
      });
    });

    const req = Object.assign(new EventEmitter(), {
      query: { lng: '18.4241', lat: '-33.9249' },
      aborted: false,
      complete: false,
    });
    const { out, res } = makeMockRes();

    const pending = handler(req as unknown as ExpressRequest, res);
    // Emit premature close while request is still in-flight.
    req.emit('close');
    await pending;

    assert.ok(observedSignal?.aborted, 'sampleSpectra signal must abort on premature req close');
    assert.equal(out.statusCode, 0, 'handler must not write a response after client disconnect');
  });

  it('enforces route deadline before the 20s browser client cutoff and returns 504 STAC_TIMEOUT', async () => {
    assert.ok(
      DEFAULT_SPECTRAL_ROUTE_DEADLINE_MS < 20_000,
      `default route deadline (${DEFAULT_SPECTRAL_ROUTE_DEADLINE_MS}ms) must be under 20s client timeout`,
    );

    let receivedTimeoutMs: number | undefined;
    let signalAborted = false;
    const handler = createSpectralSampleHandler(
      async (_query, deps) => {
        receivedTimeoutMs = deps?.timeoutMs;
        return new Promise((_resolve, reject) => {
          deps?.signal?.addEventListener(
            'abort',
            () => {
              signalAborted = true;
              const err = new Error('deadline exceeded');
              err.name = 'AbortError';
              reject(err);
            },
            { once: true },
          );
        });
      },
      { routeDeadlineMs: 40 },
    );

    const req = Object.assign(new EventEmitter(), {
      query: { lng: '18.4241', lat: '-33.9249' },
      aborted: false,
      complete: true,
    });
    const { out, res } = makeMockRes();

    await handler(req as unknown as ExpressRequest, res);
    assert.equal(receivedTimeoutMs, 40);
    assert.equal(signalAborted, true);
    assert.equal(out.statusCode, 504);
    assert.equal(out.headers['cache-control'], 'no-store');
    assert.equal((out.body as { code?: string })?.code, 'STAC_TIMEOUT');
  });

  it('sets a short 60s Cache-Control max-age when degradedBands are present', async () => {
    const handler = createSpectralSampleHandler(async (query) => ({
      status: 'measured',
      indexComputed: true,
      bbox: query.bbox,
      sceneId: 'S2B_DEG',
      acquisitionDate: '2026-12-25T08:49:55Z',
      cloudCoverPercent: 1.0,
      ndvi: { mean: 0.5, min: 0.4, max: 0.6, p25: 0.45, p75: 0.55, validPixels: 16 },
      ndwi: null,
      nbr: { mean: 0.2, min: 0.1, max: 0.3, p25: 0.15, p75: 0.25, validPixels: 4 },
      scl: { totalPixels: 16, validPixels: 16, cloudMaskedPixels: 0, darkShadowPixels: 0 },
      degradedBands: ['green'],
      provenance: {
        evidenceTier: 1,
        provider: 'Element84 Earth Search',
        collection: 'sentinel-2-l2a',
        attribution: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
        retrievedAt: '2026-12-31T10:00:00Z',
        sceneId: 'S2B_DEG',
        acquisitionDate: '2026-12-25T08:49:55Z',
        assetUrls: {},
      },
    }));

    const { out, res } = makeMockRes();
    await handler({ query: { lng: '18.4241', lat: '-33.9249' } } as unknown as ExpressRequest, res);
    assert.equal(out.statusCode, 200);
    assert.equal(out.headers['cache-control'], 'public, max-age=60');
  });
});
