/**
 * ============================================================
 * FILE: src/server/services/dossierEnrichmentService.test.ts
 * PURPOSE:
 *   Unit tests for the shared server dossier enrichment module:
 *   - Verifies concurrent execution of recent and 180-day prior Sentinel-2
 *     COG lookups inside resolveSeasonalSpectralDelta().
 *   - Verifies status === 'unavailable' with non-null unavailableReason and
 *     preserved single-period readings when all deltas are null.
 *   - Verifies status === 'measured' with unavailableReason === null when at
 *     least one spectral delta is non-null.
 *   - Verifies Null-Island [0, 0] coordinate rejection.
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { SpectralSampleResult } from '../../types/earthObservation.ts';
import {
  createServerDossierEnrichmentHooks,
  resolveSeasonalSpectralDelta,
} from './dossierEnrichmentService.ts';

function makeStats(mean: number, min: number, max: number, validPixels = 16) {
  return {
    mean,
    min,
    max,
    p25: Number(((min + mean) / 2).toFixed(4)),
    p75: Number(((mean + max) / 2).toFixed(4)),
    validPixels,
  };
}

function makeSampleResult(overrides: Partial<SpectralSampleResult> = {}): SpectralSampleResult {
  return {
    status: 'measured',
    bbox: [18.42, -33.93, 18.43, -33.92],
    sceneId: 'S2A_TEST',
    acquisitionDate: '2026-12-15T08:30:00Z',
    cloudCoverPercent: 5,
    indexComputed: true,
    ndvi: makeStats(0.42, 0.3, 0.55),
    ndwi: makeStats(0.12, 0.05, 0.2),
    nbr: makeStats(0.31, 0.2, 0.4),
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
      attribution: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
      retrievedAt: '2026-12-31T00:00:00Z',
      sceneId: 'S2A_TEST',
      acquisitionDate: '2026-12-15T08:30:00Z',
      assetUrls: {},
    },
    ...overrides,
  };
}

describe('dossierEnrichmentService — resolveSeasonalSpectralDelta', () => {
  it('invokes recent and 180-day prior Sentinel-2 lookups concurrently via Promise.all', async () => {
    let startedCount = 0;
    let releaseBoth!: () => void;
    const bothStarted = new Promise<void>((resolve) => {
      releaseBoth = resolve;
    });
    const datesSeen: number[] = [];

    const mockSearchAndSample = async (
      _query: Parameters<typeof import('../../services/earthObservation/sentinelCogSampler.ts').searchAndSampleSentinelCog>[0],
      opts?: Parameters<typeof import('../../services/earthObservation/sentinelCogSampler.ts').searchAndSampleSentinelCog>[1],
    ): Promise<SpectralSampleResult> => {
      const d = opts?.now?.() ?? new Date();
      datesSeen.push(d.getTime());
      startedCount += 1;
      if (startedCount === 2) {
        releaseBoth();
      }
      // If calls were sequential, the first call would wait forever here and time out.
      await bothStarted;
      const isRecent = startedCount === 1 || d.getTime() === Math.max(...datesSeen);
      return isRecent
        ? makeSampleResult({
            acquisitionDate: '2026-12-15T08:30:00Z',
            ndvi: makeStats(0.45, 0.3, 0.6),
            ndwi: makeStats(0.14, 0.1, 0.2),
            nbr: makeStats(0.35, 0.25, 0.45),
          })
        : makeSampleResult({
            acquisitionDate: '2026-06-18T08:30:00Z',
            ndvi: makeStats(0.37, 0.25, 0.5),
            ndwi: makeStats(0.10, 0.05, 0.15),
            nbr: makeStats(0.29, 0.2, 0.38),
          });
    };

    const fixedNow = new Date('2026-12-31T00:00:00Z');
    const result = await resolveSeasonalSpectralDelta([18.4241, -33.9249], {
      searchAndSample: mockSearchAndSample,
      now: () => fixedNow,
    });

    assert.equal(startedCount, 2);
    assert.equal(result.status, 'measured');
    assert.equal(result.unavailableReason, null);
    assert.equal(result.ndviDelta, 0.08);
    assert.equal(result.ndwiDelta, 0.04);
    assert.equal(result.nbrDelta, 0.06);
  });

  it('returns status unavailable with non-null unavailableReason and preserves single-period readings when all deltas are null', async () => {
    const fixedNow = new Date('2026-12-31T00:00:00Z');
    const mockSearchAndSample = async (
      _query: Parameters<typeof import('../../services/earthObservation/sentinelCogSampler.ts').searchAndSampleSentinelCog>[0],
      opts?: Parameters<typeof import('../../services/earthObservation/sentinelCogSampler.ts').searchAndSampleSentinelCog>[1],
    ): Promise<SpectralSampleResult> => {
      const d = opts?.now?.() ?? fixedNow;
      if (d.getTime() === fixedNow.getTime()) {
        return makeSampleResult({
          acquisitionDate: '2026-12-15T08:30:00Z',
          indexComputed: true,
          ndvi: makeStats(0.42, 0.35, 0.5, 12),
          ndwi: makeStats(0.11, 0.05, 0.18, 12),
          nbr: makeStats(0.30, 0.22, 0.38, 12),
        });
      }
      return makeSampleResult({
        acquisitionDate: '2026-06-18T08:30:00Z',
        indexComputed: false,
        indexUnavailableReason: 'All pixels occluded by cloud cover in prior window.',
        ndvi: null,
        ndwi: null,
        nbr: null,
      });
    };

    const result = await resolveSeasonalSpectralDelta([18.4241, -33.9249], {
      searchAndSample: mockSearchAndSample,
      now: () => fixedNow,
    });

    assert.equal(result.status, 'unavailable');
    assert.equal(result.recentNdvi, 0.42);
    assert.equal(result.priorNdvi, null);
    assert.equal(result.ndviDelta, null);
    assert.equal(result.ndwiDelta, null);
    assert.equal(result.nbrDelta, null);
    assert.equal(result.unavailableReason, 'All pixels occluded by cloud cover in prior window.');
  });

  it('rejects Null-Island [0, 0] coordinates', async () => {
    const result = await resolveSeasonalSpectralDelta([0, 0]);
    assert.equal(result.status, 'unavailable');
    assert.equal(result.unavailableReason, 'invalid_coordinates');
  });

  it('createServerDossierEnrichmentHooks returns both enrichment hooks', async () => {
    const hooks = createServerDossierEnrichmentHooks({
      resolveNearestFireStation: async () => ({
        status: 'available',
        name: 'Roeland Street Fire Station',
        distanceMeters: 420,
        coordinates: [18.428, -33.922],
        source: 'City of Cape Town Open Data Portal',
        dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
        retrievedAt: '2026-12-31T00:00:00Z',
        unavailableReason: null,
      }),
      searchAndSample: async () => makeSampleResult(),
      now: () => new Date('2026-12-31T00:00:00Z'),
    });

    const fire = await hooks.resolveNearestFireStation!([18.4241, -33.9249]);
    const spectral = await hooks.resolveSeasonalSpectralDelta!([18.4241, -33.9249]);
    assert.equal(fire.status, 'available');
    assert.equal(fire.name, 'Roeland Street Fire Station');
    assert.equal(spectral.status, 'measured');
    assert.equal(spectral.ndviDelta, 0);
  });
});
