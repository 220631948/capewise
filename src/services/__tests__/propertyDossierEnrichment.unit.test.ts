/**
 * ============================================================
 * FILE: src/services/__tests__/propertyDossierEnrichment.unit.test.ts
 * PURPOSE:
 *   Targeted unit tests verifying parallel Sentinel-2 COG enrichment hooks,
 *   end-to-end AbortSignal propagation, shared request deadline enforcement,
 *   listener cleanup, fail-loud enrichment provenance in
 *   PropertySpatialContextService, and x-capewise-provenance header resolution.
 *
 * RESPONSIBILITIES:
 *   - Verify sampleSentinelCogParcel forwards deps.signal abort to reader calls
 *     and cleans up abort listeners in finally
 *   - Verify searchAndSampleSentinelCog enforces a shared remaining deadline
 *     across STAC search windows and COG band reads
 *   - Verify findNearestFireStation propagates deps.signal and enforces timeoutMs
 *   - Verify PropertySpatialContextService logs rejected/unavailable hooks,
 *     returns structured status: 'unavailable' payloads, appends accurate
 *     LIVE/CACHED/UNAVAILABLE provenance items, and keeps omitted hooks silent
 *   - Verify createPropertyDossierEnrichmentHooks runs recent and 180-day prior
 *     Sentinel-2 windows concurrently with singleWindowOnly and bounded timeoutMs
 *   - Verify resolveDossierProvenanceHeader returns verified/partial/degraded
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI unit test suite executed by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../PropertySpatialContextService
 *   - ../earthObservation/sentinelCogSampler
 *   - ../infrastructure/nearestFireStationService
 *   - ../../server/routes/propertyDossierEnrichment
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial authoring for parallel dossier COG hooks, request
 *     budgets, abort propagation, and fail-loud enrichment provenance.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  PropertySpatialContextService,
  type DossierProvenanceItem,
  type SeasonalSpectralDelta,
} from '../PropertySpatialContextService';
import {
  clearSentinelCogCache,
  sampleSentinelCogParcel,
  searchAndSampleSentinelCog,
  type BandWindowReader,
  type CogSceneInput,
} from '../earthObservation/sentinelCogSampler';
import {
  clearNearestFireStationCache,
  findNearestFireStation,
  type NearestFireStationSummary,
} from '../infrastructure/nearestFireStationService';
import {
  PROPERTY_DOSSIER_ENRICHMENT_BUDGET_MS,
  createPropertyDossierEnrichmentHooks,
  resolveDossierProvenanceHeader,
} from '../../server/routes/propertyDossierEnrichment';
import { dataGovernor } from '../DataGovernor';
import { resetCoctFailoverState } from '../../registry/gisEndpoints';
import type { SpectralSampleResult } from '../../types/earthObservation';

const CAPE_TOWN_COORDS: [number, number] = [18.4241, -33.9249];
const CAPE_TOWN_BBOX: [number, number, number, number] = [18.4235, -33.9255, 18.4247, -33.9243];

const SAMPLE_SCENE: CogSceneInput = {
  id: 'S2A_34HBH_20261201_0_L2A',
  acquisitionDate: '2026-12-01T08:30:00Z',
  cloudCoverPercent: 4.2,
  projEpsg: 32734,
  processingBaseline: '05.10',
  assets: {
    red: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/34/H/BH/2026/12/S2A_34HBH_20261201_0_L2A/B04.tif',
    nir: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/34/H/BH/2026/12/S2A_34HBH_20261201_0_L2A/B08.tif',
  },
};

function makeMeasuredSpectralResult(sceneId: string, ndviMean: number, acquisitionDate: string): SpectralSampleResult {
  return {
    status: 'measured',
    indexComputed: true,
    bbox: CAPE_TOWN_BBOX,
    sceneId,
    acquisitionDate,
    cloudCoverPercent: 5,
    ndvi: { mean: ndviMean, min: ndviMean, max: ndviMean, p25: ndviMean, p75: ndviMean, validPixels: 16 },
    ndwi: { mean: -0.1, min: -0.1, max: -0.1, p25: -0.1, p75: -0.1, validPixels: 16 },
    nbr: { mean: 0.2, min: 0.2, max: 0.2, p25: 0.2, p75: 0.2, validPixels: 16 },
    scl: { totalPixels: 16, validPixels: 16, cloudMaskedPixels: 0, darkShadowPixels: 0 },
    provenance: {
      evidenceTier: 1,
      provider: 'Element84 Earth Search',
      collection: 'sentinel-2-l2a',
      attribution: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
      retrievedAt: '2026-12-31T00:00:00.000Z',
      sceneId,
      acquisitionDate,
      assetUrls: {},
    },
  };
}

describe('sentinelCogSampler — AbortSignal propagation and shared deadline enforcement', () => {
  beforeEach(() => {
    clearSentinelCogCache();
  });

  it('forwards deps.signal abort to reader calls and removes the abort listener in finally', async () => {
    const callerController = new AbortController();
    let addListenerCalls = 0;
    let removeListenerCalls = 0;
    const origAdd = callerController.signal.addEventListener.bind(callerController.signal);
    const origRemove = callerController.signal.removeEventListener.bind(callerController.signal);
    callerController.signal.addEventListener = ((...args: Parameters<AbortSignal['addEventListener']>) => {
      addListenerCalls += 1;
      return origAdd(...args);
    }) as AbortSignal['addEventListener'];
    callerController.signal.removeEventListener = ((...args: Parameters<AbortSignal['removeEventListener']>) => {
      removeListenerCalls += 1;
      return origRemove(...args);
    }) as AbortSignal['removeEventListener'];

    const readerSignals: AbortSignal[] = [];
    const reader: BandWindowReader = (_url, _bbox, options) =>
      new Promise((_resolve, reject) => {
        if (options.signal) {
          readerSignals.push(options.signal);
          options.signal.addEventListener(
            'abort',
            () => {
              const err = new Error('aborted by caller');
              err.name = 'AbortError';
              reject(err);
            },
            { once: true },
          );
        }
      });

    const samplePromise = sampleSentinelCogParcel(
      { bbox: CAPE_TOWN_BBOX, scene: SAMPLE_SCENE },
      { readBandWindow: reader, signal: callerController.signal, timeoutMs: 5_000 },
    );

    // Wait a tick for reader calls to start, then abort the caller signal
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(readerSignals.length >= 2, 'Expected red and nir reader calls to receive abort signals');
    assert.ok(readerSignals.every((s) => !s.aborted), 'Reader signals should start non-aborted');

    callerController.abort(new Error('client disconnected'));
    const result = await samplePromise;

    assert.equal(result.status, 'upstream_unavailable');
    assert.equal(result.indexComputed, false);
    assert.equal(result.unavailableReason, 'timeout');
    assert.ok(readerSignals.every((s) => s.aborted), 'All underlying reader signals must abort when deps.signal aborts');
    assert.equal(addListenerCalls, 1);
    assert.equal(removeListenerCalls, 1, 'Abort listener must be removed in finally');
  });

  it('enforces a shared remaining deadline across STAC search and COG band reads', async () => {
    const stacFeature = {
      id: 'S2A_34HBH_20261215_0_L2A',
      properties: {
        datetime: '2026-12-15T08:30:00Z',
        'eo:cloud_cover': 3.0,
        'proj:epsg': 32734,
        's2:processing_baseline': '05.10',
      },
      assets: {
        red: { href: SAMPLE_SCENE.assets.red },
        nir: { href: SAMPLE_SCENE.assets.nir },
      },
    };

    let fetchCount = 0;
    const slowStacFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      fetchCount += 1;
      // Consume ~60ms of a 120ms shared budget in STAC search
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, 60);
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
      return new Response(JSON.stringify({ features: [stacFeature, { ...stacFeature, id: 'S2A_34HBH_20261214_0_L2A' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    let readerCalls = 0;
    const stallingReader: BandWindowReader = (_url, _bbox, options) => {
      readerCalls += 1;
      return new Promise((_resolve, reject) => {
        options.signal?.addEventListener(
          'abort',
          () => {
            const err = new Error('cog read timed out');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true },
        );
      });
    };

    const started = Date.now();
    const res = await searchAndSampleSentinelCog(
      { bbox: CAPE_TOWN_BBOX, daysLookback: 60, maxCloudCover: 25 },
      {
        fetchImpl: slowStacFetch,
        readBandWindow: stallingReader,
        timeoutMs: 130,
        now: () => new Date('2026-12-31T00:00:00Z'),
      },
    );
    const elapsedMs = Date.now() - started;

    assert.equal(res.status, 'upstream_unavailable');
    assert.equal(res.indexComputed, false);
    assert.equal(res.unavailableReason, 'timeout');
    assert.equal(fetchCount, 1, 'Must not start second STAC window after shared deadline expires');
    assert.equal(readerCalls, 2, 'Must not start second scene after shared deadline expires');
    assert.ok(elapsedMs < 400, `Expected shared deadline to bound total runtime well under 400ms, took ${elapsedMs}ms`);
  });
});

describe('findNearestFireStation — AbortSignal propagation and timeoutMs budget', () => {
  beforeEach(() => {
    clearNearestFireStationCache();
    resetCoctFailoverState();
  });

  it('aborts in-flight CoCT lookup immediately when caller signal aborts and removes listener', async () => {
    const callerController = new AbortController();
    let removeCount = 0;
    const origRemove = callerController.signal.removeEventListener.bind(callerController.signal);
    callerController.signal.removeEventListener = ((...args: Parameters<AbortSignal['removeEventListener']>) => {
      removeCount += 1;
      return origRemove(...args);
    }) as AbortSignal['removeEventListener'];

    let observedSignal: AbortSignal | undefined;
    const slowFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      observedSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true },
        );
      });
    }) as typeof fetch;

    const promise = findNearestFireStation(CAPE_TOWN_COORDS, {
      fetchImpl: slowFetch,
      signal: callerController.signal,
      timeoutMs: 5_000,
    });

    await new Promise((r) => setTimeout(r, 15));
    assert.ok(observedSignal && !observedSignal.aborted);

    callerController.abort(new Error('client disconnected'));
    const result = await promise;

    assert.equal(result.status, 'unavailable');
    assert.equal(result.unavailableReason, 'aborted');
    assert.ok(observedSignal?.aborted, 'Fetch signal must abort when caller signal aborts');
    assert.equal(removeCount, 1, 'Abort listener must be removed in finally');
  });

  it('enforces caller-supplied timeoutMs budget', async () => {
    const hangingFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => {
            const err = new Error('timed out');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true },
        );
      });
    }) as typeof fetch;

    const started = Date.now();
    const result = await findNearestFireStation(CAPE_TOWN_COORDS, {
      fetchImpl: hangingFetch,
      timeoutMs: 40,
    });
    const elapsedMs = Date.now() - started;

    assert.equal(result.status, 'unavailable');
    assert.equal(result.unavailableReason, 'timeout');
    assert.ok(elapsedMs < 300, `Expected timeoutMs=40 to resolve promptly, took ${elapsedMs}ms`);
  });
});

describe('createPropertyDossierEnrichmentHooks & resolveDossierProvenanceHeader', () => {
  it('runs recent and 180-day prior Sentinel-2 windows concurrently with singleWindowOnly and bounded budget', async () => {
    const controller = new AbortController();
    assert.ok(
      PROPERTY_DOSSIER_ENRICHMENT_BUDGET_MS < 6_000,
      'Shared enrichment budget must stay below the 6,000ms client abort',
    );

    const callTimestamps: Array<{ dateIso: string; singleWindowOnly?: boolean; timeoutMs?: number; signal?: AbortSignal }> = [];
    let releaseBoth!: () => void;
    let inFlightCount = 0;
    let peakConcurrency = 0;
    const bothStarted = new Promise<void>((resolve) => {
      releaseBoth = resolve;
    });

    const mockCogSampler = async (
      _query: unknown,
      deps?: { now?: () => Date; singleWindowOnly?: boolean; timeoutMs?: number; signal?: AbortSignal },
    ): Promise<SpectralSampleResult> => {
      inFlightCount += 1;
      peakConcurrency = Math.max(peakConcurrency, inFlightCount);
      const dateIso = deps?.now?.().toISOString() ?? '';
      callTimestamps.push({
        dateIso,
        singleWindowOnly: deps?.singleWindowOnly,
        timeoutMs: deps?.timeoutMs,
        signal: deps?.signal,
      });
      if (inFlightCount === 2) {
        releaseBoth();
      }
      await bothStarted;
      inFlightCount -= 1;
      const isRecent = dateIso.startsWith('2026-12-31');
      return makeMeasuredSpectralResult(isRecent ? 'S2_RECENT' : 'S2_PRIOR', isRecent ? 0.55 : 0.40, dateIso);
    };

    const hooks = createPropertyDossierEnrichmentHooks({
      signal: controller.signal,
      budgetMs: PROPERTY_DOSSIER_ENRICHMENT_BUDGET_MS,
      now: () => new Date('2026-12-31T00:00:00.000Z'),
      searchAndSampleSentinelCogFn: mockCogSampler,
    });

    const delta = await hooks.resolveSeasonalSpectralDelta!(CAPE_TOWN_COORDS);

    assert.equal(peakConcurrency, 2, 'Recent and 180-day prior Sentinel-2 windows must run concurrently');
    assert.equal(callTimestamps.length, 2);
    assert.ok(callTimestamps.every((c) => c.singleWindowOnly === true), 'Both calls must set singleWindowOnly: true');
    assert.ok(callTimestamps.every((c) => c.signal === controller.signal), 'Both calls must receive the shared AbortSignal');
    assert.ok(
      callTimestamps.every((c) => typeof c.timeoutMs === 'number' && c.timeoutMs > 0 && c.timeoutMs <= PROPERTY_DOSSIER_ENRICHMENT_BUDGET_MS),
      'Both calls must receive a bounded timeoutMs under the shared budget',
    );
    assert.equal(delta.status, 'measured');
    assert.equal(delta.recentNdvi, 0.55);
    assert.equal(delta.priorNdvi, 0.4);
    assert.equal(delta.ndviDelta, 0.15);
  });

  it('resolves x-capewise-provenance accurately for verified, partial, and degraded trails', () => {
    const baseItem = (lifecycleState: DossierProvenanceItem['lifecycleState']): DossierProvenanceItem => ({
      layer: 'Test Layer',
      source: 'Test Source',
      license: 'CC0',
      attribution: 'Test',
      lifecycleState,
      retrievedAt: '2026-12-31T00:00:00.000Z',
      confidence: lifecycleState === 'UNAVAILABLE' ? 'INFERRED' : 'CONFIRMED',
    });

    assert.equal(
      resolveDossierProvenanceHeader([baseItem('STATIC'), baseItem('LIVE'), baseItem('CACHED')]),
      'verified-multi-provider',
    );
    assert.equal(
      resolveDossierProvenanceHeader([baseItem('STATIC'), baseItem('LIVE'), baseItem('UNAVAILABLE')]),
      'partial-multi-provider',
    );
    assert.equal(
      resolveDossierProvenanceHeader([baseItem('UNAVAILABLE'), baseItem('UNAVAILABLE')]),
      'degraded-multi-provider',
    );
    assert.equal(resolveDossierProvenanceHeader([]), 'degraded-multi-provider');
  });
});

describe('PropertySpatialContextService — fail-loud enrichment hooks and provenance', () => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;

  beforeEach(() => {
    dataGovernor.clear();
    globalThis.fetch = (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  });

  it('logs rejected hooks, returns explicit unavailable summaries, and appends UNAVAILABLE provenance while keeping cadastre fail-soft', async () => {
    const loggedWarnings: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      loggedWarnings.push(args);
    };

    const service = PropertySpatialContextService.getInstance();
    const dossier = await service.assemblePropertyDossier(
      {
        erfNumber: '54321',
        coordinates: CAPE_TOWN_COORDS,
        suburb: 'Gardens',
        zoningCode: 'SR1',
        marketValuationZar: 3_500_000,
      },
      {
        resolveNearestFireStation: async () => {
          throw new Error('CoCT fire station endpoint timed out');
        },
        resolveSeasonalSpectralDelta: async () => {
          throw new Error('Element84 STAC request aborted');
        },
      },
    );

    // Core statutory calculation still succeeds (fail-soft)
    assert.equal(dossier.propertyIdentity.erfNumber, '54321');
    assert.ok(
      dossier.statutoryPlanning.estimatedMonthlyRatesZar !== null &&
        dossier.statutoryPlanning.estimatedMonthlyRatesZar > 0,
    );

    // Explicit unavailable payloads instead of null
    assert.equal(dossier.environmentalContext.nearestFireStation?.status, 'unavailable');
    assert.equal(
      dossier.environmentalContext.nearestFireStation?.unavailableReason,
      'CoCT fire station endpoint timed out',
    );
    assert.equal(dossier.environmentalContext.seasonalSpectralDelta?.status, 'unavailable');
    assert.equal(
      dossier.environmentalContext.seasonalSpectralDelta?.unavailableReason,
      'Element84 STAC request aborted',
    );

    // Provenance entries stamped UNAVAILABLE + UNVERIFIED
    const fireStationProv = dossier.provenanceTrail.find((p) => p.layer === 'Nearest Fire Station Proximity');
    const spectralProv = dossier.provenanceTrail.find(
      (p) => p.layer === 'Sentinel-2 Seasonal Spectral Delta (COG)',
    );
    assert.ok(fireStationProv, 'Fire station provenance entry must be present');
    assert.equal(fireStationProv.lifecycleState, 'UNAVAILABLE');
    assert.equal(fireStationProv.confidence, 'UNVERIFIED');

    assert.ok(spectralProv, 'Seasonal spectral delta provenance entry must be present');
    assert.equal(spectralProv.lifecycleState, 'UNAVAILABLE');
    assert.equal(spectralProv.confidence, 'UNVERIFIED');

    // Structured server logs emitted for both rejected hooks
    const hookLogs = loggedWarnings.filter(
      (entry) => typeof entry[0] === 'string' && entry[0].includes('[PropertySpatialContextService] Enrichment hook'),
    );
    assert.equal(hookLogs.length, 2, 'Expected structured log entries for both failed enrichment hooks');
  });

  it('stamps LIVE/CACHED CONFIRMED provenance for fulfilled hooks and stays silent when hooks are omitted', async () => {
    const loggedWarnings: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      loggedWarnings.push(args);
    };

    const service = PropertySpatialContextService.getInstance();

    // 1. Omitted hooks (client-side fallback path): no false hook failure logs, UNAVAILABLE/UNVERIFIED provenance
    const clientFallbackDossier = await service.assemblePropertyDossier({
      erfNumber: '11111',
      coordinates: CAPE_TOWN_COORDS,
      suburb: 'Gardens',
      zoningCode: 'SR1',
      marketValuationZar: 2_000_000,
    });
    assert.equal(clientFallbackDossier.environmentalContext.nearestFireStation, null);
    assert.equal(clientFallbackDossier.environmentalContext.seasonalSpectralDelta, null);
    const omittedFireStationProv = clientFallbackDossier.provenanceTrail.find(
      (p) => p.layer === 'Nearest Fire Station Proximity',
    );
    const omittedSpectralProv = clientFallbackDossier.provenanceTrail.find(
      (p) => p.layer === 'Sentinel-2 Seasonal Spectral Delta (COG)',
    );
    assert.equal(omittedFireStationProv?.lifecycleState, 'UNAVAILABLE');
    assert.equal(omittedFireStationProv?.confidence, 'UNVERIFIED');
    assert.equal(omittedSpectralProv?.lifecycleState, 'UNAVAILABLE');
    assert.equal(omittedSpectralProv?.confidence, 'UNVERIFIED');
    const falseHookLogs = loggedWarnings.filter(
      (entry) => typeof entry[0] === 'string' && entry[0].includes('[PropertySpatialContextService] Enrichment hook'),
    );
    assert.equal(falseHookLogs.length, 0, 'Omitted hooks must not emit false server-hook failure logs');

    // 2. Fulfilled hooks: CACHED fire station + LIVE seasonal spectral delta
    const fireStationSummary: NearestFireStationSummary = {
      status: 'available',
      name: 'Roeland Street Fire Station',
      distanceMeters: 420,
      coordinates: [18.428, -33.922],
      source: 'City of Cape Town Open Data Portal',
      dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
      retrievedAt: '2026-12-31T00:00:00.000Z',
      unavailableReason: null,
      cached: true,
    };
    const spectralSummary: SeasonalSpectralDelta = {
      status: 'measured',
      recentNdvi: 0.42,
      recentNdwi: -0.15,
      recentNbr: 0.18,
      recentSceneDate: '2026-12-20T08:30:00Z',
      priorNdvi: 0.35,
      priorNdwi: -0.12,
      priorNbr: 0.14,
      priorSceneDate: '2026-06-20T08:30:00Z',
      ndviDelta: 0.07,
      ndwiDelta: -0.03,
      nbrDelta: 0.04,
      attribution: 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling',
      unavailableReason: null,
    };

    const enrichedDossier = await service.assemblePropertyDossier(
      {
        erfNumber: '11111',
        coordinates: CAPE_TOWN_COORDS,
        suburb: 'Gardens',
        zoningCode: 'SR1',
        marketValuationZar: 2_000_000,
      },
      {
        resolveNearestFireStation: async () => fireStationSummary,
        resolveSeasonalSpectralDelta: async () => spectralSummary,
      },
    );

    const fireStationProv = enrichedDossier.provenanceTrail.find(
      (p) => p.layer === 'Nearest Fire Station Proximity',
    );
    const spectralProv = enrichedDossier.provenanceTrail.find(
      (p) => p.layer === 'Sentinel-2 Seasonal Spectral Delta (COG)',
    );
    assert.equal(fireStationProv?.lifecycleState, 'CACHED');
    assert.equal(fireStationProv?.confidence, 'CONFIRMED');
    assert.equal(spectralProv?.lifecycleState, 'LIVE');
    assert.equal(spectralProv?.confidence, 'CONFIRMED');
  });
});
