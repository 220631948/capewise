/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/seasonalSpectralDeltaAndFireProviders.unit.test.ts
 * PURPOSE:
 *   Unit tests for SeasonalSpectralDeltaProvider, NearestFireStationProvider,
 *   and PropertySpatialContextService registry-managed dossier enrichment.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { SpectralSampleResult } from '@/types/earthObservation';
import {
  SeasonalSpectralDeltaProvider,
  SEASONAL_SPECTRAL_DELTA_PROVIDER_ID,
} from '@/services/geospatialProviders/SeasonalSpectralDeltaProvider';
import {
  NearestFireStationProvider,
  NEAREST_FIRE_STATION_PROVIDER_ID,
} from '@/services/geospatialProviders/NearestFireStationProvider';
import { GeospatialProviderRegistry } from '@/services/geospatialProviders/GeospatialProviderRegistry';
import { PropertySpatialContextService } from '@/services/PropertySpatialContextService';
import { clearNearestFireStationCache } from '@/services/infrastructure/nearestFireStationService';

function makeMeasuredSample(
  acquisitionDate: string,
  ndvi: number,
  ndwi = 0.12,
  nbr = 0.25,
): SpectralSampleResult {
  return {
    status: 'measured',
    bbox: [18.42, -33.93, 18.43, -33.92],
    sceneId: `S2_${acquisitionDate}`,
    acquisitionDate,
    cloudCoverPercent: 5,
    indexComputed: true,
    ndvi: { mean: ndvi, min: ndvi - 0.05, max: ndvi + 0.05, p25: ndvi - 0.02, p75: ndvi + 0.02, validPixels: 16 },
    ndwi: { mean: ndwi, min: ndwi - 0.02, max: ndwi + 0.02, p25: ndwi - 0.01, p75: ndwi + 0.01, validPixels: 16 },
    nbr: { mean: nbr, min: nbr - 0.02, max: nbr + 0.02, p25: nbr - 0.01, p75: nbr + 0.01, validPixels: 16 },
    scl: {
      totalPixels: 16,
      validPixels: 16,
      cloudMaskedPixels: 0,
      darkShadowPixels: 0,
    },
    provenance: {
      evidenceTier: 1,
      provider: 'Element84 Earth Search',
      collection: 'sentinel-2-l2a',
      attribution: 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC',
      retrievedAt: '2026-12-30T10:00:00Z',
      sceneId: `S2_${acquisitionDate}`,
      acquisitionDate,
      assetUrls: {},
    },
  };
}

function makeUnavailableSample(reason: string): SpectralSampleResult {
  return {
    status: 'no_clear_scene',
    bbox: [18.42, -33.93, 18.43, -33.92],
    indexComputed: false,
    indexUnavailableReason: reason,
    ndvi: null,
    ndwi: null,
    nbr: null,
    scl: null,
    provenance: {
      evidenceTier: 1,
      provider: 'Element84 Earth Search',
      collection: 'sentinel-2-l2a',
      attribution: 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC',
      retrievedAt: '2026-12-30T10:00:00Z',
      sceneId: '',
      acquisitionDate: '',
      assetUrls: {},
    },
  };
}

describe('SeasonalSpectralDeltaProvider', () => {
  it('executes recent and prior STAC COG queries in parallel and returns measured deltas', async () => {
    let activeCalls = 0;
    let peakConcurrency = 0;
    let totalCalls = 0;

    const provider = new SeasonalSpectralDeltaProvider({
      sampleCog: async (_input, deps) => {
        totalCalls += 1;
        activeCalls += 1;
        peakConcurrency = Math.max(peakConcurrency, activeCalls);
        await new Promise((resolve) => setTimeout(resolve, 25));
        activeCalls -= 1;

        const targetYear = deps?.now?.().getUTCFullYear() ?? 2026;
        const targetMonth = deps?.now?.().getUTCMonth() ?? 11;
        if (targetYear === 2026 && targetMonth >= 9) {
          return makeMeasuredSample('2026-12-15T08:30:00Z', 0.52, 0.14, 0.34);
        }
        return makeMeasuredSample('2026-06-20T08:30:00Z', 0.40, 0.10, 0.24);
      },
      now: () => new Date('2026-12-30T10:00:00Z'),
    });

    const result = await provider.getSeasonalSpectralDelta(18.4241, -33.9249);
    assert.equal(peakConcurrency, 2, 'Recent and prior STAC COG queries must execute concurrently');
    assert.equal(totalCalls, 2);
    assert.equal(result.status, 'measured');
    assert.equal(result.unavailableReason, null);
    assert.equal(result.recentNdvi, 0.52);
    assert.equal(result.priorNdvi, 0.40);
    assert.equal(result.ndviDelta, 0.12);
    assert.equal(result.ndwiDelta, 0.04);
    assert.equal(result.nbrDelta, 0.1);
  });

  it('returns partial status with explicit missing-window reason when only one period succeeds', async () => {
    const priorMissingProvider = new SeasonalSpectralDeltaProvider({
      sampleCog: async (_input, deps) => {
        const ms = deps?.now?.().getTime() ?? 0;
        const cutoff = new Date('2026-09-01T00:00:00Z').getTime();
        if (ms > cutoff) {
          return makeMeasuredSample('2026-12-10T08:30:00Z', 0.48, 0.11, 0.31);
        }
        return makeUnavailableSample('100% cloud cover in prior window');
      },
      now: () => new Date('2026-12-30T10:00:00Z'),
    });

    const recentOnly = await priorMissingProvider.getSeasonalSpectralDelta(18.4241, -33.9249);
    assert.equal(recentOnly.status, 'partial');
    assert.equal(recentOnly.recentNdvi, 0.48);
    assert.equal(recentOnly.priorNdvi, null);
    assert.equal(recentOnly.ndviDelta, null);
    assert.ok(
      recentOnly.unavailableReason?.includes('Prior 180-day seasonal window unavailable'),
      `Expected missing prior window reason, got: ${recentOnly.unavailableReason}`,
    );

    const recentRejectedProvider = new SeasonalSpectralDeltaProvider({
      sampleCog: async (_input, deps) => {
        const ms = deps?.now?.().getTime() ?? 0;
        const cutoff = new Date('2026-09-01T00:00:00Z').getTime();
        if (ms > cutoff) {
          throw new Error('STAC search timed out');
        }
        return makeMeasuredSample('2026-06-15T08:30:00Z', 0.39, 0.08, 0.22);
      },
      now: () => new Date('2026-12-30T10:00:00Z'),
    });

    const priorOnly = await recentRejectedProvider.getSeasonalSpectralDelta(18.4241, -33.9249);
    assert.equal(priorOnly.status, 'partial');
    assert.equal(priorOnly.recentNdvi, null);
    assert.equal(priorOnly.priorNdvi, 0.39);
    assert.equal(priorOnly.ndviDelta, null);
    assert.ok(
      priorOnly.unavailableReason?.includes('Recent 60-day seasonal window unavailable'),
      `Expected missing recent window reason, got: ${priorOnly.unavailableReason}`,
    );
  });

  it('caches repeated coordinate lookups within TTL and bounds cache entries', async () => {
    let calls = 0;
    let currentTime = new Date('2026-12-30T10:00:00Z').getTime();
    const provider = new SeasonalSpectralDeltaProvider({
      sampleCog: async () => {
        calls += 1;
        return makeMeasuredSample('2026-12-10T08:30:00Z', 0.45);
      },
      ttlMs: 60_000,
      maxEntries: 2,
      now: () => new Date(currentTime),
    });

    await provider.getSeasonalSpectralDelta(18.4241, -33.9249);
    assert.equal(calls, 2);

    // Repeat within TTL -> cache hit, zero extra STAC calls
    await provider.getSeasonalSpectralDelta(18.4241, -33.9249);
    assert.equal(calls, 2);

    // Add 2 more coordinates to trigger bounded maxEntries eviction (maxEntries = 2)
    await provider.getSeasonalSpectralDelta(18.4500, -33.9500);
    await provider.getSeasonalSpectralDelta(18.4900, -33.9900);
    assert.equal(provider.getCacheSize(), 2);

    // Advance past TTL -> forces refresh
    currentTime += 61_000;
    await provider.getSeasonalSpectralDelta(18.4900, -33.9900);
    assert.equal(calls, 8);
  });
});

describe('PropertySpatialContextService — registry-managed fire station and spectral providers', () => {
  const ORIGINAL_FETCH = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
    clearNearestFireStationCache();
    const registry = GeospatialProviderRegistry.getInstance();
    registry.unregisterProvider(NEAREST_FIRE_STATION_PROVIDER_ID);
    registry.unregisterProvider(SEASONAL_SPECTRAL_DELTA_PROVIDER_ID);
  });

  it('populates nearestFireStation, seasonalSpectralDelta, and provenanceTrail without passing hooks', async () => {
    globalThis.fetch = (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch;

    const registry = GeospatialProviderRegistry.getInstance();
    registry.registerProvider(
      new NearestFireStationProvider({
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              features: [
                {
                  geometry: { type: 'Point', coordinates: [18.428, -33.922] },
                  properties: { FIRE_STN_NAME: 'Roeland Street Fire Station' },
                },
              ],
            }),
            { status: 200 },
          ),
      }),
    );
    registry.registerProvider(
      new SeasonalSpectralDeltaProvider({
        sampleCog: async (_input, deps) => {
          const ms = deps?.now?.().getTime() ?? 0;
          const cutoff = new Date('2026-09-01T00:00:00Z').getTime();
          if (ms > cutoff) {
            return makeMeasuredSample('2026-12-15T08:30:00Z', 0.51, 0.12, 0.30);
          }
          return makeUnavailableSample('Cloud cover exceeded 25%');
        },
        now: () => new Date('2026-12-30T10:00:00Z'),
      }),
    );

    const dossier = await PropertySpatialContextService.getInstance().assemblePropertyDossier({
      erfNumber: '9876',
      coordinates: [18.4241, -33.9249],
      suburb: 'Gardens',
    });

    assert.equal(dossier.environmentalContext.nearestFireStation?.status, 'available');
    assert.equal(dossier.environmentalContext.nearestFireStation?.name, 'Roeland Street Fire Station');
    assert.equal(dossier.environmentalContext.seasonalSpectralDelta?.status, 'partial');
    assert.equal(dossier.environmentalContext.seasonalSpectralDelta?.recentNdvi, 0.51);

    const fireStationProv = dossier.provenanceTrail.find(
      (p) => p.layer === 'Nearest Fire Station Proximity',
    );
    const spectralProv = dossier.provenanceTrail.find(
      (p) => p.layer === 'Sentinel-2 Seasonal Spectral Delta (COG)',
    );
    assert.ok(fireStationProv, 'CoCT Fire Stations provenance entry must be appended');
    assert.equal(fireStationProv.lifecycleState, 'LIVE');
    assert.equal(fireStationProv.confidence, 'CONFIRMED');

    assert.ok(spectralProv, 'Sentinel-2 Seasonal Spectral Delta provenance entry must be appended');
    assert.equal(spectralProv.lifecycleState, 'RECENT');
    assert.equal(spectralProv.confidence, 'PROBABLE');
  });

  it('remains safe when server-only providers are not registered (browser environment)', async () => {
    globalThis.fetch = (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch;

    const registry = GeospatialProviderRegistry.getInstance();
    registry.unregisterProvider(NEAREST_FIRE_STATION_PROVIDER_ID);
    registry.unregisterProvider(SEASONAL_SPECTRAL_DELTA_PROVIDER_ID);

    const dossier = await PropertySpatialContextService.getInstance().assemblePropertyDossier({
      erfNumber: '9877',
      coordinates: [18.4241, -33.9249],
      suburb: 'Gardens',
    });

    assert.equal(dossier.environmentalContext.nearestFireStation, null);
    assert.equal(dossier.environmentalContext.seasonalSpectralDelta, null);
    const fireStationProv = dossier.provenanceTrail.find(
      (p) => p.layer === 'Nearest Fire Station Proximity',
    );
    const spectralProv = dossier.provenanceTrail.find(
      (p) => p.layer === 'Sentinel-2 Seasonal Spectral Delta (COG)',
    );
    assert.equal(fireStationProv?.lifecycleState, 'UNAVAILABLE');
    assert.equal(spectralProv?.lifecycleState, 'UNAVAILABLE');
  });
});
