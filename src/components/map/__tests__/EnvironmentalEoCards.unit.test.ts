/**
 * ============================================================
 * FILE: src/components/map/__tests__/EnvironmentalEoCards.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying Sentinel-2 COG reflectance sampling wiring,
 *   radiometric scaling / nodata / allowlist guards, NDVI threshold parity
 *   across all EO cards, PropertySpatialContextCard deduplication, and
 *   EnvironmentalSummaryCard live + unavailable states with zero hardcoded values.
 *
 * RESPONSIBILITIES:
 *   - Assert classifyNdviPresentation matches StacSentinelProvider.classifyCanopyHealth
 *     across all threshold boundaries (>0.5, >=0.3, >=0.1, <0.1).
 *   - Assert EnvironmentalSummaryCard renders live Sentinel-2 NDVI & heat resilience
 *     and explicit unavailable states for water/slope/LST, with zero hardcoded metrics.
 *   - Assert PropertySpatialContextCard contains exactly one Sentinel-2 card and uses
 *     the shared threshold utility.
 *   - Assert StacSentinelProvider default reflectance sampler, custom override,
 *     GeospatialProviderRegistry singleton sharing, and COG allowlist/nodata/scaling.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  StacSentinelProvider,
  stacSentinelProvider,
  classifyCanopyHealth,
  type PropertyEarthObservationSummary,
  type StacSceneSummary,
} from '@/services/geospatialProviders/StacSentinelProvider';
import { GeospatialProviderRegistry } from '@/services/geospatialProviders/GeospatialProviderRegistry';
import { dataGovernor } from '@/services/DataGovernor';
import {
  calibrateReflectance,
  clearSentinelCogCache,
  createCogReflectanceSampler,
  type BandWindowReader,
} from '@/services/earthObservation/sentinelCogSampler';
import { validateNdviAssetUrl } from '@/services/earthObservation/ndviService';
import {
  classifyNdviPresentation,
  formatSignedNdvi,
} from '@/utils/ndviThresholds';
import { EnvironmentalSummaryCard } from '@/components/map/EnvironmentalSummaryCard';
import { PropertySpatialContextCard } from '@/components/map/PropertySpatialContextCard';

const BANNED_HARDCODED_STRINGS = [
  '0.42 - Moderate',
  'Elevated (LST)',
  'Dry Surface',
  '4% Slope',
  'Google Earth Engine',
];

describe('NDVI threshold parity across StacSentinelProvider and frontend helpers', () => {
  it('matches classifyCanopyHealth ratings across all boundaries (>0.5, >=0.3, >=0.1, <0.1)', () => {
    const samples = [0.85, 0.5001, 0.5, 0.35, 0.3, 0.2999, 0.1, 0.0999, 0, -0.25];
    for (const ndvi of samples) {
      const backend = classifyCanopyHealth(ndvi).rating;
      const frontend = classifyNdviPresentation(ndvi).tier;
      assert.equal(
        frontend,
        backend,
        `Threshold mismatch at NDVI=${ndvi}: frontend=${frontend} vs backend=${backend}`,
      );
    }
  });

  it('formats signed NDVI without +- prefixes or -0.00', () => {
    assert.equal(formatSignedNdvi(0.54), '+0.54');
    assert.equal(formatSignedNdvi(-0.15), '-0.15');
    assert.equal(formatSignedNdvi(-0.0001), '0.00');
    assert.equal(formatSignedNdvi(0), '+0.00');
  });
});

describe('Sentinel-2 COG calibration, nodata, allowlist, and StacSentinelProvider default sampler', () => {
  beforeEach(() => {
    dataGovernor.clear();
    clearSentinelCogCache();
  });

  afterEach(() => {
    dataGovernor.clear();
    clearSentinelCogCache();
    stacSentinelProvider.setDefaultReflectanceSampler(null);
  });

  it('applies Sentinel-2 L2A radiometric scale/offset and rejects nodata pixels', () => {
    assert.equal(calibrateReflectance(0, { scale: 0.0001, offset: -0.1, nodata: 0 }), null);
    assert.equal(calibrateReflectance(Number.NaN, { scale: 0.0001, offset: -0.1, nodata: 0 }), null);
    const refl = calibrateReflectance(5500, { scale: 0.0001, offset: -0.1, nodata: 0 });
    assert.ok(refl !== null && Math.abs(refl - 0.45) < 1e-6);
  });

  it('rejects non-allowlisted COG URLs and non-HTTPS hosts', () => {
    assert.throws(() => validateNdviAssetUrl('http://sentinel-cogs.s3.us-west-2.amazonaws.com/B04.tif'));
    assert.throws(() => validateNdviAssetUrl('https://evil.example.com/B04.tif'));
    assert.throws(() => validateNdviAssetUrl('https://sentinel-cogs.s3.us-west-2.amazonaws.com.evil.test/B04.tif'));
    assert.ok(
      validateNdviAssetUrl('https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/34/H/BH/B04.tif'),
    );
  });

  it('invokes default reflectance sampler in StacSentinelProvider and allows customReflectanceSampler override', async () => {
    const provider = new StacSentinelProvider();
    const baseUrl = 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/34/H/BH/2026/12/S2B_UNIT';
    const scene: StacSceneSummary = {
      id: 'S2B_UNIT_DEFAULT_SAMPLER',
      datetime: new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString(),
      cloudCoverPercent: 1.5,
      projEpsg: 32734,
      processingBaseline: '05.11',
      assets: {
        redUrl: `${baseUrl}/B04.tif`,
        nirUrl: `${baseUrl}/B08.tif`,
        sclUrl: `${baseUrl}/SCL.tif`,
      },
      rasterBands: {
        red: { scale: 0.0001, offset: -0.1, nodata: 0 },
        nir: { scale: 0.0001, offset: -0.1, nodata: 0 },
        scl: { nodata: 0 },
      },
    };

    const validReader: BandWindowReader = async (url) => {
      if (url.endsWith('B04.tif')) {
        return {
          data: new Uint16Array(16).fill(1500),
          width: 4,
          height: 4,
          origin: [261800, 6243260],
          resolution: [10, -10],
          epsg: 32734,
          imageWidth: 10980,
          imageHeight: 10980,
        };
      }
      if (url.endsWith('B08.tif')) {
        return {
          data: new Uint16Array(16).fill(5500),
          width: 4,
          height: 4,
          origin: [261800, 6243260],
          resolution: [10, -10],
          epsg: 32734,
          imageWidth: 10980,
          imageHeight: 10980,
        };
      }
      return {
        data: new Uint8Array(4).fill(4),
        width: 2,
        height: 2,
        origin: [261800, 6243260],
        resolution: [20, -20],
        epsg: 32734,
        imageWidth: 5490,
        imageHeight: 5490,
      };
    };

    provider.setDefaultReflectanceSampler(createCogReflectanceSampler({ readBandWindow: validReader }));

    const liveRes = await provider.getParcelObservation(18.4241, -33.9249, {
      customSceneFetcher: async () => [scene],
      forceFresh: true,
    });

    assert.equal(liveRes.state, 'LIVE');
    assert.ok(liveRes.data);
    assert.equal(liveRes.data.indexComputed, true);
    assert.equal(liveRes.data.ndvi, 0.8);
    assert.equal(liveRes.data.canopyHealthRating, 'EXCELLENT');
    assert.equal(liveRes.data.urbanHeatResilienceIndex, 'HIGH');

    // customReflectanceSampler returning null overrides default sampler cleanly
    const overrideRes = await provider.getParcelObservation(18.4241, -33.9249, {
      customSceneFetcher: async () => [scene],
      customReflectanceSampler: async () => null,
      forceFresh: true,
    });
    assert.equal(overrideRes.data?.indexComputed, false);
    assert.equal(overrideRes.data?.ndvi, null);
  });

  it('shares the stacSentinelProvider singleton inside GeospatialProviderRegistry', () => {
    const registryProvider = GeospatialProviderRegistry.getInstance().getStacSentinelProvider();
    assert.strictEqual(registryProvider, stacSentinelProvider);
  });
});

describe('EnvironmentalSummaryCard — live and unavailable states with zero hardcoded metrics', () => {
  it('renders live Sentinel-2 NDVI and heat resilience while marking unmeasured feeds unavailable', () => {
    const liveObservation: PropertyEarthObservationSummary = {
      parcelCoordinates: [18.4241, -33.9249],
      bbox: [18.4221, -33.9269, 18.4261, -33.9229],
      sceneId: 'S2B_34HBH_20261225_0_L2A',
      acquisitionDate: '2026-12-25T08:49:55Z',
      cloudCoverPercent: 2.1,
      fallbackApplied: false,
      ndvi: 0.56,
      reflectanceRed: 0.08,
      reflectanceNir: 0.28,
      indexComputed: true,
      canopyHealthRating: 'EXCELLENT',
      canopyHealthDescription: 'Dense, vigorous green canopy.',
      urbanHeatResilienceIndex: 'HIGH',
      urbanHeatResilienceDescription: 'Substantial tree canopy cooling.',
      burnScarRiskTier: 'LOW',
      burnScarRiskDescription: 'Low burn scar risk.',
      lifecycleStatus: 'LIVE',
      retrievedAt: '2026-12-30T10:00:00Z',
      attribution: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
    };

    const html = renderToStaticMarkup(
      React.createElement(EnvironmentalSummaryCard, {
        featureId: 'erf-123',
        earthObservation: liveObservation,
      }),
    );

    assert.ok(html.includes('+0.56'));
    assert.ok(html.includes('Dense Canopy'));
    assert.ok(html.includes('HIGH'));
    assert.ok(html.includes('2026-12-25'));
    assert.ok(html.includes('Surface water telemetry not connected'));
    assert.ok(html.includes('SRTM slope telemetry not connected'));

    for (const banned of BANNED_HARDCODED_STRINGS) {
      assert.ok(!html.includes(banned), `Must not render hardcoded string "${banned}"`);
    }
  });

  it('renders explicit unavailable states with zero hardcoded metrics on AreaDetailPage (no coords)', () => {
    const html = renderToStaticMarkup(
      React.createElement(EnvironmentalSummaryCard, {
        featureId: 'claremont',
      }),
    );

    assert.ok(html.includes('Unavailable'));
    assert.ok(html.includes('Select a parcel with coordinates'));
    assert.ok(html.includes('Landsat LST telemetry not connected'));
    assert.ok(html.includes('Surface water telemetry not connected'));
    assert.ok(html.includes('SRTM slope telemetry not connected'));

    for (const banned of BANNED_HARDCODED_STRINGS) {
      assert.ok(!html.includes(banned), `Must not render hardcoded string "${banned}"`);
    }
  });
});

describe('PropertySpatialContextCard — single Sentinel-2 card and unified thresholds', () => {
  it('renders exactly one Sentinel-2 Earth Observation card and removes duplicate conflicting thresholds', () => {
    const html = renderToStaticMarkup(
      React.createElement(PropertySpatialContextCard, {
        feature: {
          id: 'erf-99',
          erfNumber: '99',
          center: [18.4241, -33.9249],
        } as unknown as Parameters<typeof PropertySpatialContextCard>[0]['feature'],
      }),
    );

    const cardMatches = html.match(/Earth Observation \(Sentinel-2 STAC/g) ?? [];
    assert.equal(cardMatches.length, 1, 'PropertySpatialContextCard must render exactly one Sentinel-2 card');

    const source = fs.readFileSync(
      fileURLToPath(new URL('../PropertySpatialContextCard.tsx', import.meta.url)),
      'utf8',
    );
    assert.ok(source.includes('classifyNdviPresentation'), 'Must use shared classifyNdviPresentation helper');
    assert.ok(!source.includes('eo.ndvi >= 0.4'), 'Must not contain legacy conflicting >= 0.4 threshold');
    assert.ok(!source.includes('eo.ndvi >= 0.2'), 'Must not contain legacy conflicting >= 0.2 threshold');
  });
});
