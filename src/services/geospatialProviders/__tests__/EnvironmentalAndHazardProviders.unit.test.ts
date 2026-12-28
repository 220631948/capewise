/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/EnvironmentalAndHazardProviders.unit.test.ts
 * PURPOSE:
 *   Offline unit tests for StacSentinelProvider, OpenMeteoWeatherProvider,
 *   FirmsFireProvider, UsgsSeismicProvider, and OsmTransportProvider.
 *
 * RESPONSIBILITIES:
 *   - Verify checkHealth(), discoverLayers(), and getLayerMetadata() across all 5 providers
 *   - Verify strict EPSG:4326 bounds, finite number, and Null-Island [0,0] guardrails
 *   - Verify mirror/endpoint fallback, fail-soft degradation, and mandatory legal attributions
 *   - Verify pure NDVI & WMO helpers and reset DataGovernor cache in afterEach
 *
 * ARCHITECTURE ROLE:
 *   CI-discovered offline unit test suite for environmental, hazard, and transit providers.
 *
 * KEY ELEMENTS:
 *   - StacSentinelProvider, computeNdvi, classifyCanopyHealth, classifyUrbanHeatResilience, classifyBurnScarRisk
 *   - OpenMeteoWeatherProvider, FirmsFireProvider, UsgsSeismicProvider, OsmTransportProvider
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/DataGovernor
 *   - ../StacSentinelProvider, ../OpenMeteoWeatherProvider
 *   - ../FirmsFireProvider, ../UsgsSeismicProvider, ../OsmTransportProvider
 *
 * DATA FLOW:
 *   Input: Stubbed globalThis.fetch responses and Cape Town coordinates
 *   Output: GovernedResponse, health, discovery, and attribution assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created offline unit tests for 5 environmental/hazard/transit providers.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { dataGovernor } from '@/services/DataGovernor';
import {
  StacSentinelProvider,
  computeNdvi,
  classifyCanopyHealth,
  classifyUrbanHeatResilience,
  classifyBurnScarRisk,
} from '../StacSentinelProvider';
import { OpenMeteoWeatherProvider } from '../OpenMeteoWeatherProvider';
import { FirmsFireProvider } from '../FirmsFireProvider';
import { UsgsSeismicProvider } from '../UsgsSeismicProvider';
import { OsmTransportProvider } from '../OsmTransportProvider';

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_API_BASE = process.env.API_BASE_URL;

describe('StacSentinelProvider', () => {
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
    dataGovernor.clear();
  });

  it('computes NDVI accurately and classifies canopy, heat resilience, and burn scar risk', () => {
    assert.equal(computeNdvi(0.6, 0.2), 0.5);
    assert.equal(computeNdvi(0, 0), 0);
    assert.throws(() => computeNdvi(Number.NaN, 0.2), /SpatialBoundaryFailure/);

    assert.equal(classifyCanopyHealth(0.65).rating, 'EXCELLENT');
    assert.equal(classifyCanopyHealth(0.35).rating, 'MODERATE');
    assert.equal(classifyCanopyHealth(0.15).rating, 'SPARSE');
    assert.equal(classifyCanopyHealth(0.02).rating, 'DEGRADED');

    assert.equal(classifyUrbanHeatResilience(0.65).tier, 'HIGH');
    assert.equal(classifyUrbanHeatResilience(0.35).tier, 'MODERATE');
    assert.equal(classifyUrbanHeatResilience(0.15).tier, 'LOW');
    assert.equal(classifyUrbanHeatResilience(-0.1).tier, 'VULNERABLE');

    assert.equal(classifyBurnScarRisk(-0.1).tier, 'LOW');
    assert.equal(classifyBurnScarRisk(0.05).tier, 'HIGH');
    assert.equal(classifyBurnScarRisk(0.55, true).tier, 'ELEVATED');
    assert.equal(classifyBurnScarRisk(0.3, false).tier, 'MODERATE');
  });

  it('checks health, discovers 3 Sentinel-2 layers, and rotates STAC fallback endpoint', async () => {
    const provider = new StacSentinelProvider();
    assert.match(provider.defaultAttribution, /Copernicus Sentinel-2/);

    globalThis.fetch = (async () => new Response('{}', { status: 200 })) as typeof fetch;
    assert.equal((await provider.checkHealth()).status, 'ready');

    globalThis.fetch = (async () => new Response('Error', { status: 503 })) as typeof fetch;
    assert.equal((await provider.checkHealth()).status, 'degraded');

    globalThis.fetch = (async () => {
      throw new Error('offline');
    }) as typeof fetch;
    assert.equal((await provider.checkHealth()).status, 'offline');

    const layers = await provider.discoverLayers();
    assert.equal(layers.length, 3);
    assert.ok((await provider.getLayerMetadata('sentinel2-cct-ndvi')) !== null);

    await assert.rejects(() => provider.findClearestScene([0, 0, 0, 0]), /Null-Island/);

    const urls: string[] = [];
    globalThis.fetch = (async (url) => {
      urls.push(String(url));
      if (urls.length === 1) {
        return new Response('Primary down', { status: 502 });
      }
      return new Response(
        JSON.stringify({
          features: [
            { id: 'S2_FALLBACK', properties: { datetime: '2026-12-20T08:00:00Z', 'eo:cloud_cover': 6.0 }, assets: {} },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const clearest = await provider.findClearestScene([18.4, -33.95, 18.45, -33.9]);
    assert.equal(clearest?.id, 'S2_FALLBACK');
    assert.equal(new URL(urls[1]).hostname, 'planetarycomputer.microsoft.com');
  });

  it('getParcelObservation enforces coordinate guards and applies >15% cloud fallback', async () => {
    const provider = new StacSentinelProvider();

    await assert.rejects(() => provider.getParcelObservation(0, 0), /Null-Island/);
    await assert.rejects(() => provider.getParcelObservation(Number.NaN, -33.9), /finite numbers/);
    await assert.rejects(() => provider.getParcelObservation(200, -33.9), /SpatialBoundaryFailure/);

    const nowIso = new Date().toISOString();
    const olderIso = new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString();

    const governed = await provider.getParcelObservation(18.4241, -33.9249, {
      forceFresh: true,
      customSceneFetcher: async () => [
        { id: 'S2_CLOUDY', datetime: nowIso, cloudCoverPercent: 45, assets: {} },
        { id: 'S2_CLEAR', datetime: olderIso, cloudCoverPercent: 5, assets: {} },
      ],
      customReflectanceSampler: async () => ({ nir: 0.6, red: 0.2 }),
    });

    assert.ok(governed.data);
    assert.equal(governed.data.sceneId, 'S2_CLEAR');
    assert.equal(governed.data.fallbackApplied, true);
    assert.equal(governed.data.originalScene?.sceneId, 'S2_CLOUDY');
    assert.equal(governed.data.ndvi, 0.5);
    assert.match(governed.data.attribution, /Copernicus Sentinel-2/);
  });
});

describe('OpenMeteoWeatherProvider', () => {
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
    dataGovernor.clear();
  });

  it('checks health, discovers weather layer, translates WMO codes, and enforces coordinate guards', async () => {
    const provider = new OpenMeteoWeatherProvider();
    assert.equal(provider.defaultAttribution, 'Weather data by Open-Meteo.com (CC BY 4.0)');
    assert.equal(provider.translateWmoCode(0), 'Clear sky');
    assert.equal(provider.translateWmoCode(95), 'Thunderstorm');
    assert.equal(provider.translateWmoCode(999), 'Variable conditions');

    globalThis.fetch = (async () => new Response('{}', { status: 200 })) as typeof fetch;
    assert.equal((await provider.checkHealth()).status, 'ready');

    globalThis.fetch = (async () => new Response('Error', { status: 500 })) as typeof fetch;
    assert.equal((await provider.checkHealth()).status, 'degraded');

    globalThis.fetch = (async () => {
      throw new Error('network error');
    }) as typeof fetch;
    assert.equal((await provider.checkHealth()).status, 'offline');

    const layers = await provider.discoverLayers();
    assert.equal(layers.length, 1);
    assert.equal((await provider.getLayerMetadata('open-meteo-current-weather'))?.attribution, provider.defaultAttribution);

    await assert.rejects(() => provider.getObservation(0, 0), /Null-Island/);
    await assert.rejects(() => provider.getObservation(190, -33.9), /SpatialBoundaryFailure/);

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          current: {
            temperature_2m: 24.5,
            apparent_temperature: 23.8,
            relative_humidity_2m: 58,
            precipitation: 0,
            wind_speed_10m: 28,
            wind_direction_10m: 145,
            wind_gusts_10m: 42,
            weather_code: 1,
            is_day: 1,
            time: '2026-12-28T12:00',
          },
        }),
        { status: 200 },
      )) as typeof fetch;

    const res = await provider.getObservation(18.4241, -33.9249);
    assert.equal(res.state, 'LIVE');
    assert.equal(res.data?.temperatureC, 24.5);
    assert.equal(res.data?.conditionDescription, 'Mainly clear');
    assert.equal(res.sourceAttribution, provider.defaultAttribution);
  });
});

describe('FirmsFireProvider', () => {
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
    if (ORIGINAL_API_BASE === undefined) {
      delete process.env.API_BASE_URL;
    } else {
      process.env.API_BASE_URL = ORIGINAL_API_BASE;
    }
    dataGovernor.clear();
  });

  it('checks health, discovers VIIRS layer, enforces coordinate guards, and scores nearby hotspots', async () => {
    const provider = new FirmsFireProvider();
    assert.match(provider.defaultAttribution, /NASA FIRMS/);
    assert.equal((await provider.checkHealth()).status, 'ready');
    assert.equal((await provider.discoverLayers()).length, 1);
    assert.ok((await provider.getLayerMetadata('firms-active-fires-wc')) !== null);

    await assert.rejects(() => provider.getPropertyFireRisk(0, 0), /Null-Island/);
    await assert.rejects(() => provider.getPropertyFireRisk(18.4, -95), /SpatialBoundaryFailure/);

    // Missing API_BASE_URL fails soft to empty hotspots
    delete process.env.API_BASE_URL;
    assert.deepEqual(await provider.fetchActiveHotspots(), []);

    // With API_BASE_URL and nearby hotspot (<5km), wuiRiskTier becomes EXTREME
    process.env.API_BASE_URL = 'https://capewise.test';
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          features: [
            {
              id: 'viirs-1',
              geometry: { type: 'Point', coordinates: [18.425, -33.925] },
              properties: { brightness: 345, confidence: 'high', acq_date: '2026-12-28', satellite: 'N20' },
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch;

    const risk = await provider.getPropertyFireRisk(18.4241, -33.9249);
    assert.equal(risk.data?.activeFireCountRegional, 1);
    assert.equal(risk.data?.wuiRiskTier, 'EXTREME');
    assert.match(risk.data?.attribution ?? '', /NASA FIRMS/);
  });
});

describe('UsgsSeismicProvider', () => {
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
    dataGovernor.clear();
  });

  it('checks health, filters Southern Africa seismic events, and evaluates fault proximity', async () => {
    const provider = new UsgsSeismicProvider();
    assert.match(provider.defaultAttribution, /U\.S\. Geological Survey/);

    globalThis.fetch = (async () => new Response('{}', { status: 200 })) as typeof fetch;
    assert.equal((await provider.checkHealth()).status, 'ready');

    globalThis.fetch = (async () => new Response('Err', { status: 503 })) as typeof fetch;
    assert.equal((await provider.checkHealth()).status, 'degraded');

    globalThis.fetch = (async () => {
      throw new Error('offline');
    }) as typeof fetch;
    assert.equal((await provider.checkHealth()).status, 'offline');

    assert.equal((await provider.discoverLayers()).length, 1);
    assert.ok((await provider.getLayerMetadata('usgs-seismic-regional')) !== null);

    await assert.rejects(() => provider.getPropertySeismicRisk(0, 0), /Null-Island/);
    await assert.rejects(() => provider.getPropertySeismicRisk(Number.POSITIVE_INFINITY, -33.9), /finite numbers/);

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          features: [
            {
              id: 'us-sa-1',
              geometry: { type: 'Point', coordinates: [18.5, -33.9, 12] },
              properties: { title: 'M 4.2 - Table Bay', mag: 4.2, time: Date.now() },
            },
            {
              id: 'us-japan-1',
              geometry: { type: 'Point', coordinates: [139.7, 35.6, 20] },
              properties: { title: 'Outside SA', mag: 5.0, time: Date.now() },
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch;

    const risk = await provider.getPropertySeismicRisk(18.4241, -33.9249);
    assert.equal(risk.data?.regionalEventCount30d, 1);
    assert.equal(risk.data?.nearestEvent?.id, 'us-sa-1');
    assert.equal(risk.data?.baselineHazardTier, 'NOTABLE');
    assert.match(risk.data?.nearestFaultZone ?? '', /Milnerton Fault Zone/);
    assert.equal(risk.data?.attribution, provider.defaultAttribution);
  });
});

describe('OsmTransportProvider', () => {
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
    dataGovernor.clear();
  });

  it('checks health, rotates Overpass mirrors on failure, scores walkability, and preserves ODbL attribution', async () => {
    const provider = new OsmTransportProvider();
    assert.equal(provider.defaultAttribution, '© OpenStreetMap contributors (ODbL 1.0)');
    assert.equal((await provider.checkHealth()).status, 'ready');
    assert.equal((await provider.discoverLayers()).length, 1);
    assert.ok((await provider.getLayerMetadata('osm-transit-stops')) !== null);

    await assert.rejects(() => provider.getPropertyTransitSummary(0, 0), /Null-Island/);
    await assert.rejects(() => provider.getPropertyTransitSummary(181, -33.9), /SpatialBoundaryFailure/);

    const calledMirrors: string[] = [];
    globalThis.fetch = (async (url) => {
      calledMirrors.push(String(url));
      if (calledMirrors.length === 1) {
        return new Response('Rate limited', { status: 429 });
      }
      return new Response(
        JSON.stringify({
          elements: [
            { id: 101, lat: -33.9250, lon: 18.4242, tags: { highway: 'bus_stop', name: 'Adderley MyCiTi' } },
            { id: 102, lat: -33.9224, lon: 18.4262, tags: { railway: 'station', name: 'Cape Town Station' } },
            { id: 103, lat: -33.9235, lon: 18.4255, tags: { amenity: 'taxi', name: 'Station Deck Rank' } },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const summary = await provider.getPropertyTransitSummary(18.4241, -33.9249, 800);
    assert.equal(calledMirrors.length, 2);
    assert.ok(calledMirrors[1].includes('overpass.kumi.systems'));
    assert.ok(summary.data);
    assert.equal(summary.data.busStopsCount500m, 1);
    assert.equal(summary.data.railStationsCount1000m, 1);
    assert.equal(summary.data.taxiRanksCount1000m, 1);
    assert.equal(summary.data.nearestTransitStop?.name, 'Adderley MyCiTi');
    assert.ok(summary.data.transitScore >= 80);
    assert.equal(summary.data.walkabilityAssessment, 'EXCELLENT');
    assert.equal(summary.data.attribution, '© OpenStreetMap contributors (ODbL 1.0)');
  });
});
