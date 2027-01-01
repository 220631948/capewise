/**
 * ============================================================
 * FILE: src/server/services/dossierEnrichmentHooks.test.ts
 * PURPOSE:
 *   Unit tests for createServerDossierEnrichmentHooks() and
 *   PropertySpatialContextService.assemblePropertyDossier() hook provenance.
 *
 * RESPONSIBILITIES:
 *   - Verify recent and prior Sentinel-2 COG epoch lookups execute concurrently.
 *   - Verify single-epoch COG failure isolation preserves surviving epoch values
 *     with null deltas and populates unavailableReason only when both epochs fail.
 *   - Verify provenanceTrail records nearestFireStation and seasonalSpectralDelta
 *     across available/measured, unavailable, rejected, and omitted hook scenarios.
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - Deferred barrier concurrency test for Promise.allSettled COG reads
 *   - Single-epoch rejection and dual-epoch failure tests
 *   - PropertySpatialContextService provenanceTrail matrix tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./dossierEnrichmentHooks.ts
 *   - ../../services/PropertySpatialContextService.ts
 *   - ../../services/DataGovernor.ts
 *   - ../../types/earthObservation.ts
 *
 * DATA FLOW:
 *   Input: Injected mock fire station & COG sampler dependencies + mocked provider fetch
 *   Output: Strict assertions on concurrency, delta payloads, and provenanceTrail items
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to verify parallel COG sampling, single-epoch isolation,
 *     and dossier hook provenance completeness.
 *
 * AI AGENT NOTES:
 *   - Always restore globalThis.fetch and clear dataGovernor cache in afterEach.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServerDossierEnrichmentHooks } from './dossierEnrichmentHooks.ts';
import {
  PropertySpatialContextService,
  type SeasonalSpectralDelta,
} from '../../services/PropertySpatialContextService.ts';
import { dataGovernor } from '../../services/DataGovernor.ts';
import type { NearestFireStationSummary } from '../../services/infrastructure/nearestFireStationService.ts';
import type {
  Bbox,
  SpectralIndexStats,
  SpectralSampleResult,
} from '../../types/earthObservation.ts';

const ORIGINAL_FETCH = globalThis.fetch;

function makeStats(mean: number): SpectralIndexStats {
  return {
    mean,
    min: Number((mean - 0.05).toFixed(4)),
    max: Number((mean + 0.05).toFixed(4)),
    p25: Number((mean - 0.02).toFixed(4)),
    p75: Number((mean + 0.02).toFixed(4)),
    validPixels: 16,
  };
}

function makeMeasuredCogResult(
  bbox: Bbox,
  acquisitionDate: string,
  means: { ndvi: number; ndwi: number; nbr: number },
): SpectralSampleResult {
  return {
    status: 'measured',
    indexComputed: true,
    bbox,
    sceneId: `S2A_${acquisitionDate}`,
    acquisitionDate,
    cloudCoverPercent: 4.2,
    ndvi: makeStats(means.ndvi),
    ndwi: makeStats(means.ndwi),
    nbr: makeStats(means.nbr),
    scl: { totalPixels: 16, validPixels: 16, cloudMaskedPixels: 0, darkShadowPixels: 0 },
    provenance: {
      evidenceTier: 1,
      provider: 'Element84 Earth Search',
      collection: 'sentinel-2-l2a',
      attribution: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
      retrievedAt: '2026-12-30T12:00:00.000Z',
      sceneId: `S2A_${acquisitionDate}`,
      acquisitionDate,
      assetUrls: {},
    },
  };
}

function makeUnavailableCogResult(bbox: Bbox, reason: string): SpectralSampleResult {
  return {
    status: 'cloud_masked',
    indexComputed: false,
    indexUnavailableReason: reason,
    bbox,
    ndvi: null,
    ndwi: null,
    nbr: null,
    scl: { totalPixels: 16, validPixels: 0, cloudMaskedPixels: 16, darkShadowPixels: 0 },
    provenance: {
      evidenceTier: 1,
      provider: 'Element84 Earth Search',
      collection: 'sentinel-2-l2a',
      attribution: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
      retrievedAt: '2026-12-30T12:00:00.000Z',
      sceneId: 'none',
      acquisitionDate: '',
      assetUrls: {},
    },
  };
}

function createSilentProviderFetch(): typeof fetch {
  return (async () =>
    new Response(JSON.stringify({ type: 'FeatureCollection', features: [], elements: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
}

beforeEach(() => {
  dataGovernor.clear();
});

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  dataGovernor.clear();
});

describe('createServerDossierEnrichmentHooks — parallel COG reads & failure isolation', () => {
  it('executes recent and prior Sentinel-2 COG lookups concurrently and computes deltas', async () => {
    const fixedNow = new Date('2026-12-30T12:00:00.000Z');
    let startedCount = 0;
    let releaseFirst!: () => void;
    let notifyBothStarted!: () => void;
    const bothStarted = new Promise<void>((resolve) => {
      notifyBothStarted = resolve;
    });
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const observedTimestamps: number[] = [];

    const hooks = createServerDossierEnrichmentHooks({
      now: () => fixedNow,
      searchAndSampleSentinelCog: async (query, deps) => {
        startedCount += 1;
        const epochTime = deps?.now ? deps.now().getTime() : 0;
        observedTimestamps.push(epochTime);

        if (startedCount === 1) {
          // Wait until the second call starts — proves concurrent execution (sequential would deadlock)
          await Promise.race([
            bothStarted,
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('Expected concurrent COG invocation')), 500),
            ),
          ]);
          await firstGate;
          return makeMeasuredCogResult(query.bbox, '2026-12-20', {
            ndvi: 0.482,
            ndwi: -0.11,
            nbr: 0.315,
          });
        }

        notifyBothStarted();
        releaseFirst();
        return makeMeasuredCogResult(query.bbox, '2026-06-25', {
          ndvi: 0.362,
          ndwi: -0.05,
          nbr: 0.215,
        });
      },
    });

    assert.ok(hooks.resolveSeasonalSpectralDelta);
    const result = await hooks.resolveSeasonalSpectralDelta([18.4241, -33.9249]);

    assert.strictEqual(startedCount, 2);
    assert.strictEqual(observedTimestamps.length, 2);
    assert.strictEqual(observedTimestamps[0], fixedNow.getTime());
    assert.strictEqual(observedTimestamps[1], fixedNow.getTime() - 180 * 24 * 3600 * 1000);

    assert.strictEqual(result.status, 'measured');
    assert.strictEqual(result.recentNdvi, 0.482);
    assert.strictEqual(result.priorNdvi, 0.362);
    assert.strictEqual(result.ndviDelta, 0.12);
    assert.strictEqual(result.ndwiDelta, -0.06);
    assert.strictEqual(result.nbrDelta, 0.1);
    assert.strictEqual(result.recentSceneDate, '2026-12-20');
    assert.strictEqual(result.priorSceneDate, '2026-06-25');
    assert.strictEqual(result.unavailableReason, null);
    assert.strictEqual(
      result.attribution,
      'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling',
    );
  });

  it('preserves prior epoch measurements with null deltas when recent epoch rejects', async () => {
    let callIndex = 0;
    const hooks = createServerDossierEnrichmentHooks({
      now: () => new Date('2026-12-30T12:00:00.000Z'),
      searchAndSampleSentinelCog: async (query) => {
        callIndex += 1;
        if (callIndex === 1) {
          throw new Error('Recent STAC timeout');
        }
        return makeMeasuredCogResult(query.bbox, '2026-06-25', {
          ndvi: 0.41,
          ndwi: -0.08,
          nbr: 0.27,
        });
      },
    });

    assert.ok(hooks.resolveSeasonalSpectralDelta);
    const result = await hooks.resolveSeasonalSpectralDelta([18.4241, -33.9249]);

    assert.strictEqual(result.status, 'measured');
    assert.strictEqual(result.recentNdvi, null);
    assert.strictEqual(result.recentNdwi, null);
    assert.strictEqual(result.recentNbr, null);
    assert.strictEqual(result.recentSceneDate, null);
    assert.strictEqual(result.priorNdvi, 0.41);
    assert.strictEqual(result.priorNdwi, -0.08);
    assert.strictEqual(result.priorNbr, 0.27);
    assert.strictEqual(result.priorSceneDate, '2026-06-25');
    assert.strictEqual(result.ndviDelta, null);
    assert.strictEqual(result.ndwiDelta, null);
    assert.strictEqual(result.nbrDelta, null);
    assert.strictEqual(result.unavailableReason, null);
  });

  it('preserves recent epoch measurements with null deltas when prior epoch rejects', async () => {
    let callIndex = 0;
    const hooks = createServerDossierEnrichmentHooks({
      now: () => new Date('2026-12-30T12:00:00.000Z'),
      searchAndSampleSentinelCog: async (query) => {
        callIndex += 1;
        if (callIndex === 2) {
          throw new Error('Prior STAC timeout');
        }
        return makeMeasuredCogResult(query.bbox, '2026-12-20', {
          ndvi: 0.52,
          ndwi: -0.14,
          nbr: 0.33,
        });
      },
    });

    assert.ok(hooks.resolveSeasonalSpectralDelta);
    const result = await hooks.resolveSeasonalSpectralDelta([18.4241, -33.9249]);

    assert.strictEqual(result.status, 'measured');
    assert.strictEqual(result.recentNdvi, 0.52);
    assert.strictEqual(result.recentNdwi, -0.14);
    assert.strictEqual(result.recentNbr, 0.33);
    assert.strictEqual(result.recentSceneDate, '2026-12-20');
    assert.strictEqual(result.priorNdvi, null);
    assert.strictEqual(result.priorNdwi, null);
    assert.strictEqual(result.priorNbr, null);
    assert.strictEqual(result.priorSceneDate, null);
    assert.strictEqual(result.ndviDelta, null);
    assert.strictEqual(result.ndwiDelta, null);
    assert.strictEqual(result.nbrDelta, null);
    assert.strictEqual(result.unavailableReason, null);
  });

  it('returns unavailable status with populated unavailableReason when both epochs fail', async () => {
    const hooksBothReject = createServerDossierEnrichmentHooks({
      now: () => new Date('2026-12-30T12:00:00.000Z'),
      searchAndSampleSentinelCog: async () => {
        throw new Error('STAC unreachable');
      },
    });

    assert.ok(hooksBothReject.resolveSeasonalSpectralDelta);
    const rejectedResult = await hooksBothReject.resolveSeasonalSpectralDelta([18.4241, -33.9249]);
    assert.strictEqual(rejectedResult.status, 'unavailable');
    assert.strictEqual(rejectedResult.recentNdvi, null);
    assert.strictEqual(rejectedResult.priorNdvi, null);
    assert.strictEqual(rejectedResult.ndviDelta, null);
    assert.ok(rejectedResult.unavailableReason && rejectedResult.unavailableReason.length > 0);

    const hooksCloudMasked = createServerDossierEnrichmentHooks({
      now: () => new Date('2026-12-30T12:00:00.000Z'),
      searchAndSampleSentinelCog: async (query) =>
        makeUnavailableCogResult(query.bbox, 'All pixels masked by cloud cover'),
    });

    assert.ok(hooksCloudMasked.resolveSeasonalSpectralDelta);
    const maskedResult = await hooksCloudMasked.resolveSeasonalSpectralDelta([18.4241, -33.9249]);
    assert.strictEqual(maskedResult.status, 'unavailable');
    assert.strictEqual(maskedResult.unavailableReason, 'All pixels masked by cloud cover');
  });

  it('wires default COG reflectanceSampler and allows custom reflectanceSampler injection', () => {
    const defaultHooks = createServerDossierEnrichmentHooks();
    assert.strictEqual(typeof defaultHooks.reflectanceSampler, 'function');

    const customSampler = async () => ({ nir: 0.45, red: 0.15 });
    const injectedHooks = createServerDossierEnrichmentHooks({
      reflectanceSampler: customSampler,
    });
    assert.strictEqual(injectedHooks.reflectanceSampler, customSampler);
  });
});

describe('PropertySpatialContextService.assemblePropertyDossier — hook provenanceTrail', () => {
  it('records LIVE/CONFIRMED provenance for available fire station and measured spectral delta', async () => {
    globalThis.fetch = createSilentProviderFetch();
    const fireStationSummary: NearestFireStationSummary = {
      status: 'available',
      name: 'Roeland Street Fire Station',
      distanceMeters: 620,
      coordinates: [18.4285, -33.929],
      source: 'City of Cape Town Open Data Portal',
      dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
      retrievedAt: '2026-12-30T11:55:00.000Z',
      unavailableReason: null,
    };
    const spectralDeltaSummary: SeasonalSpectralDelta = {
      status: 'measured',
      recentNdvi: 0.45,
      recentNdwi: -0.1,
      recentNbr: 0.3,
      recentSceneDate: '2026-12-20',
      priorNdvi: 0.4,
      priorNdwi: -0.08,
      priorNbr: 0.25,
      priorSceneDate: '2026-06-20',
      ndviDelta: 0.05,
      ndwiDelta: -0.02,
      nbrDelta: 0.05,
      attribution: 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling',
      unavailableReason: null,
    };

    const dossier = await PropertySpatialContextService.getInstance().assemblePropertyDossier(
      { coordinates: [18.4241, -33.9249] },
      {
        resolveNearestFireStation: async () => fireStationSummary,
        resolveSeasonalSpectralDelta: async () => spectralDeltaSummary,
      },
    );

    const fireProv = dossier.provenanceTrail.find(
      (p) => p.layer === 'Nearest Fire Station Proximity',
    );
    assert.ok(fireProv, 'Nearest Fire Station provenance entry must be present');
    assert.ok(fireProv.source.includes('City of Cape Town Open Data Portal'));
    assert.ok(fireProv.source.includes('ODP_SPLIT_5/7 (Fire Stations)'));
    assert.strictEqual(fireProv.license, 'OGL-CCT Open Government Licence');
    assert.strictEqual(fireProv.lifecycleState, 'LIVE');
    assert.strictEqual(fireProv.confidence, 'CONFIRMED');
    assert.strictEqual(fireProv.retrievedAt, '2026-12-30T11:55:00.000Z');

    const spectralProv = dossier.provenanceTrail.find(
      (p) => p.layer === 'Sentinel-2 Seasonal Spectral Delta (COG)',
    );
    assert.ok(spectralProv, 'Seasonal Spectral Delta provenance entry must be present');
    assert.strictEqual(
      spectralProv.source,
      'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling',
    );
    assert.strictEqual(spectralProv.license, 'Copernicus Open Access / CC BY 4.0');
    assert.strictEqual(spectralProv.lifecycleState, 'LIVE');
    assert.strictEqual(spectralProv.confidence, 'CONFIRMED');
    assert.ok(spectralProv.retrievedAt.length > 0);
  });

  it('records UNAVAILABLE/UNVERIFIED provenance when hooks return unavailable statuses', async () => {
    globalThis.fetch = createSilentProviderFetch();
    const dossier = await PropertySpatialContextService.getInstance().assemblePropertyDossier(
      { coordinates: [18.4241, -33.9249] },
      {
        resolveNearestFireStation: async () => ({
          status: 'unavailable',
          name: null,
          distanceMeters: null,
          coordinates: null,
          source: 'City of Cape Town Open Data Portal',
          dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
          retrievedAt: '2026-12-30T11:56:00.000Z',
          unavailableReason: 'timeout',
        }),
        resolveSeasonalSpectralDelta: async () => ({
          status: 'unavailable',
          recentNdvi: null,
          recentNdwi: null,
          recentNbr: null,
          recentSceneDate: null,
          priorNdvi: null,
          priorNdwi: null,
          priorNbr: null,
          priorSceneDate: null,
          ndviDelta: null,
          ndwiDelta: null,
          nbrDelta: null,
          attribution: 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling',
          unavailableReason: 'cloud_masked',
        }),
      },
    );

    const fireProv = dossier.provenanceTrail.find(
      (p) => p.layer === 'Nearest Fire Station Proximity',
    );
    assert.ok(fireProv);
    assert.strictEqual(fireProv.lifecycleState, 'UNAVAILABLE');
    assert.strictEqual(fireProv.confidence, 'UNVERIFIED');
    assert.strictEqual(fireProv.retrievedAt, '2026-12-30T11:56:00.000Z');

    const spectralProv = dossier.provenanceTrail.find(
      (p) => p.layer === 'Sentinel-2 Seasonal Spectral Delta (COG)',
    );
    assert.ok(spectralProv);
    assert.strictEqual(spectralProv.lifecycleState, 'UNAVAILABLE');
    assert.strictEqual(spectralProv.confidence, 'UNVERIFIED');
  });

  it('records UNAVAILABLE/UNVERIFIED provenance and null payloads when hooks are omitted or reject', async () => {
    globalThis.fetch = createSilentProviderFetch();

    const omittedDossier = await PropertySpatialContextService.getInstance().assemblePropertyDossier({
      coordinates: [18.4241, -33.9249],
    });
    assert.strictEqual(omittedDossier.environmentalContext.nearestFireStation, null);
    assert.strictEqual(omittedDossier.environmentalContext.seasonalSpectralDelta, null);

    const omittedFireProv = omittedDossier.provenanceTrail.find(
      (p) => p.layer === 'Nearest Fire Station Proximity',
    );
    const omittedSpectralProv = omittedDossier.provenanceTrail.find(
      (p) => p.layer === 'Sentinel-2 Seasonal Spectral Delta (COG)',
    );
    assert.ok(omittedFireProv);
    assert.ok(omittedSpectralProv);
    assert.strictEqual(omittedFireProv.lifecycleState, 'UNAVAILABLE');
    assert.strictEqual(omittedFireProv.confidence, 'UNVERIFIED');
    assert.strictEqual(omittedSpectralProv.lifecycleState, 'UNAVAILABLE');
    assert.strictEqual(omittedSpectralProv.confidence, 'UNVERIFIED');

    const rejectedDossier = await PropertySpatialContextService.getInstance().assemblePropertyDossier(
      { coordinates: [18.4241, -33.9249] },
      {
        resolveNearestFireStation: async () => {
          throw new Error('CoCT ODP outage');
        },
        resolveSeasonalSpectralDelta: async () => {
          throw new Error('STAC outage');
        },
      },
    );
    assert.strictEqual(rejectedDossier.environmentalContext.nearestFireStation, null);
    assert.strictEqual(rejectedDossier.environmentalContext.seasonalSpectralDelta, null);

    const rejectedFireProv = rejectedDossier.provenanceTrail.find(
      (p) => p.layer === 'Nearest Fire Station Proximity',
    );
    const rejectedSpectralProv = rejectedDossier.provenanceTrail.find(
      (p) => p.layer === 'Sentinel-2 Seasonal Spectral Delta (COG)',
    );
    assert.ok(rejectedFireProv);
    assert.ok(rejectedSpectralProv);
    assert.strictEqual(rejectedFireProv.lifecycleState, 'UNAVAILABLE');
    assert.strictEqual(rejectedFireProv.confidence, 'UNVERIFIED');
    assert.strictEqual(rejectedSpectralProv.lifecycleState, 'UNAVAILABLE');
    assert.strictEqual(rejectedSpectralProv.confidence, 'UNVERIFIED');
  });
});
