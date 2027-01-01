/**
 * ============================================================
 * FILE: src/services/environmental/__tests__/coastalWuiUnderwriting.unit.test.ts
 * PURPOSE:
 *   Unit and regression test suite for the live spatial coastal and WUI
 *   peril underwriting engine covering:
 *   - Bounded WCG spatial client (Coastal Management Line & Biodiversity Network)
 *   - Deterministic NVFFA (Act 101 of 1998) firebreak rule evaluator
 *   - ClimateResilienceService live coastal + WUI evaluation & UNKNOWN_COVERAGE
 *   - wildfireRiskService multi-provider telemetry composition & timeout isolation
 *   - ParcelPotentialService & POST /api/environmental/risk propagation
 *   - WildfireRiskCard & EnvironmentalHazardCard live & UNKNOWN_COVERAGE rendering
 * ============================================================
 */

import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ErfRecord } from '@/types/spatial';
import type { NormalizedStacScene } from '@/types/earthObservation';
import type { OpenMeteoWeatherObservation } from '@/services/geospatialProviders/OpenMeteoWeatherProvider';
import {
  measurePointToGeometryDistanceMeters,
  queryWcgBiodiversityNetwork,
  queryWcgCoastalManagementLine,
  resetWcgBoundaryCache,
  type WcgBoundaryProximityResult,
} from '@/services/spatial/wcgSpatialBoundaryClient';
import { evaluateNvffaFirebreakObligations } from '@/services/environmental/nvffaFirebreakEvaluator';
import { ClimateResilienceService } from '@/services/planning/ClimateResilienceService';
import { ParcelPotentialService } from '@/services/planning/ParcelPotentialService';
import {
  aggregateWildfireRiskScore,
  classifyFireWeatherSeverity,
  EnvironmentalRiskInputError,
  queryWildfireRisk,
} from '@/services/environmental/wildfireRiskService';
import { handleEnvironmentalRiskRequest } from '@/server/routes/environmentalRiskRoutes';
import { WildfireRiskCard } from '@/components/environmental/WildfireRiskCard';
import { EnvironmentalHazardCard } from '@/components/planning/EnvironmentalHazardCard';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';

const FIXED_NOW = new Date('2026-11-15T09:30:00.000Z');

// Representative Cape Peninsula & Helderberg coordinates [lng, lat]
const HOUT_BAY: [number, number] = [18.356, -34.042];
const NOORDHOEK: [number, number] = [18.372, -34.104];
const CONSTANTIA: [number, number] = [18.418, -34.012];
const SOMERSET_WEST: [number, number] = [18.843, -34.078];
const ATLANTIC_SEABOARD: [number, number] = [18.377, -33.949];

function makeGeoJsonResponse(features: unknown[], status = 200): Response {
  return new Response(
    JSON.stringify({
      type: 'FeatureCollection',
      features,
    }),
    {
      status,
      headers: { 'content-type': 'application/geo+json' },
    },
  );
}

function makeParcel(id: string, suburb: string, coords: [number, number]): ErfRecord {
  return {
    id,
    erfNumber: id,
    suburb,
    zoning: 'SR1',
    areaSqm: 950,
    center: { lng: coords[0], lat: coords[1] },
  } as unknown as ErfRecord;
}

const FIRMS_FIXTURE = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'hotspot-houtbay-1',
      geometry: { type: 'Point', coordinates: [18.362, -34.045] },
      properties: {
        acq_datetime: '2026-11-15T06:00:00.000Z',
        brightness: 352.4,
        confidence: 'high',
        satellite: 'N20',
      },
    },
  ],
};

const HOT_DRY_WINDY_WEATHER: OpenMeteoWeatherObservation = {
  temperatureC: 33,
  apparentTemperatureC: 34,
  relativeHumidityPercent: 18,
  precipitationMm: 0,
  windSpeedKmh: 44,
  windDirectionDegrees: 145,
  windGustsKmh: 58,
  weatherCode: 0,
  conditionDescription: 'Clear sky',
  isDay: true,
  timestamp: '2026-11-15T09:15:00.000Z',
  stationCoordinates: HOUT_BAY,
};

const SENTINEL_SCENES: NormalizedStacScene[] = [
  {
    id: 'S2B_34HBH_20261110_0_L2A',
    acquisitionDate: '2026-11-10T08:42:00.000Z',
    cloudCoverPercent: 4.2,
    assets: {
      red: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/B04.tif',
      nir: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/B08.tif',
    },
    provenance: {
      evidenceTier: 1,
      provider: 'Element84 Earth Search',
      collection: 'sentinel-2-l2a',
      attribution: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
      retrievedAt: '2026-11-15T09:30:00.000Z',
      sceneId: 'S2B_34HBH_20261110_0_L2A',
      acquisitionDate: '2026-11-10T08:42:00.000Z',
      assetUrls: {
        red: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/B04.tif',
        nir: 'https://sentinel-cogs.s3.us-west-2.amazonaws.com/B08.tif',
      },
    },
  },
];

describe('1. WCG Spatial Boundary Client', () => {
  beforeEach(() => {
    resetWcgBoundaryCache();
  });

  test('rejects Null Island [0, 0] and out-of-range coordinates with UNKNOWN_COVERAGE', async () => {
    const nullCoastal = await queryWcgCoastalManagementLine([0, 0], { nowMs: FIXED_NOW.getTime() });
    assert.equal(nullCoastal.status, 'unavailable');
    assert.equal(nullCoastal.coverageStatus, 'UNKNOWN_COVERAGE');
    assert.equal(nullCoastal.distanceMeters, null);
    assert.equal(nullCoastal.unavailableReason, 'invalid_coordinates');

    const outOfRangeWui = await queryWcgBiodiversityNetwork([181, -34], { nowMs: FIXED_NOW.getTime() });
    assert.equal(outOfRangeWui.status, 'unavailable');
    assert.equal(outOfRangeWui.coverageStatus, 'UNKNOWN_COVERAGE');
    assert.equal(outOfRangeWui.unavailableReason, 'invalid_coordinates');
  });

  test('computes metric distance to LineString Coastal Management Line and Polygon Biodiversity Network', async () => {
    // Line ~60m west of Atlantic Seaboard parcel
    const coastalRes = await queryWcgCoastalManagementLine(ATLANTIC_SEABOARD, {
      nowMs: FIXED_NOW.getTime(),
      fetchImpl: async (url) => {
        assert.match(String(url), /SpatialDataWarehouse\/CoCT_Management_Boundaries\/MapServer\/0\/query/);
        return makeGeoJsonResponse([
          {
            type: 'Feature',
            properties: { NAME: 'Atlantic Seaboard CML Segment 4' },
            geometry: {
              type: 'LineString',
              coordinates: [
                [18.37635, -33.952],
                [18.37635, -33.946],
              ],
            },
          },
        ]);
      },
    });
    assert.equal(coastalRes.status, 'available');
    assert.equal(coastalRes.coverageStatus, 'AVAILABLE');
    assert.ok(coastalRes.distanceMeters !== null && coastalRes.distanceMeters >= 45 && coastalRes.distanceMeters <= 80);
    assert.equal(coastalRes.nearestFeatureName, 'Atlantic Seaboard CML Segment 4');

    // Polygon ~55m north of Hout Bay parcel
    const wuiRes = await queryWcgBiodiversityNetwork(HOUT_BAY, {
      nowMs: FIXED_NOW.getTime(),
      fetchImpl: async (url) => {
        assert.match(String(url), /SpatialDataWarehouse\/Conservation\/MapServer\/8\/query/);
        return makeGeoJsonResponse([
          {
            type: 'Feature',
            properties: { CBA_NAME: 'Table Mountain Fynbos CBA 1a' },
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [18.352, -34.0415],
                  [18.360, -34.0415],
                  [18.360, -34.038],
                  [18.352, -34.038],
                  [18.352, -34.0415],
                ],
              ],
            },
          },
        ]);
      },
    });
    assert.equal(wuiRes.status, 'available');
    assert.equal(wuiRes.coverageStatus, 'AVAILABLE');
    assert.ok(wuiRes.distanceMeters !== null && wuiRes.distanceMeters >= 40 && wuiRes.distanceMeters <= 75);
    assert.equal(wuiRes.nearestFeatureName, 'Table Mountain Fynbos CBA 1a');
  });

  test('supports MultiPolygon and MultiLineString geometries and detects inside-polygon intersection (0m)', () => {
    const inside = measurePointToGeometryDistanceMeters(NOORDHOEK, {
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [18.37, -34.106],
            [18.375, -34.106],
            [18.375, -34.102],
            [18.37, -34.102],
            [18.37, -34.106],
          ],
        ],
      ],
    });
    assert.ok(inside !== null);
    assert.equal(inside.intersects, true);
    assert.equal(inside.distanceMeters, 0);

    const multiLine = measurePointToGeometryDistanceMeters(SOMERSET_WEST, {
      type: 'MultiLineString',
      coordinates: [
        [
          [18.843, -34.077],
          [18.845, -34.077],
        ],
      ],
    });
    assert.ok(multiLine !== null && multiLine.distanceMeters > 90 && multiLine.distanceMeters < 130);
  });

  test('fails closed to UNKNOWN_COVERAGE on HTTP 503, timeout, ArcGIS error, and empty upstream layer', async () => {
    const httpErr = await queryWcgCoastalManagementLine(HOUT_BAY, {
      nowMs: FIXED_NOW.getTime(),
      fetchImpl: async () => new Response('Service Unavailable', { status: 503 }),
    });
    assert.equal(httpErr.coverageStatus, 'UNKNOWN_COVERAGE');
    assert.equal(httpErr.unavailableReason, 'http_503');

    const timeoutErr = await queryWcgBiodiversityNetwork(HOUT_BAY, {
      nowMs: FIXED_NOW.getTime(),
      timeoutMs: 10,
      fetchImpl: (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        }),
    });
    assert.equal(timeoutErr.coverageStatus, 'UNKNOWN_COVERAGE');
    assert.equal(timeoutErr.unavailableReason, 'timeout');

    const emptyLayer = await queryWcgCoastalManagementLine(CONSTANTIA, {
      nowMs: FIXED_NOW.getTime(),
      fetchImpl: async () => makeGeoJsonResponse([]),
    });
    assert.equal(emptyLayer.coverageStatus, 'UNKNOWN_COVERAGE');
    assert.equal(emptyLayer.unavailableReason, 'empty_upstream');
  });
});

describe('2. NVFFA (Act 101 of 1998) Firebreak Rule Evaluator', () => {
  test('flags mandatory firebreak and FPA membership within 100m WUI buffer', () => {
    const res = evaluateNvffaFirebreakObligations({
      wuiDistanceMeters: 45,
      wuiBoundaryStatus: 'available',
      fireWeatherElevated: true,
    });
    assert.equal(res.status, 'MANDATORY_INTERFACE');
    assert.equal(res.firebreakPreparationRequired, true);
    assert.equal(res.fpaMembershipAdvisory, true);
    assert.equal(res.defensibleSpaceRequiredMeters, 30);
    assert.match(res.statutoryCitation, /Act 101 of 1998/);
  });

  test('fails closed to UNKNOWN_COVERAGE when WUI distance is unavailable', () => {
    const res = evaluateNvffaFirebreakObligations({
      wuiDistanceMeters: null,
      wuiBoundaryStatus: 'unavailable',
    });
    assert.equal(res.status, 'UNKNOWN_COVERAGE');
    assert.equal(res.firebreakPreparationRequired, null);
    assert.equal(res.fpaMembershipAdvisory, true);
  });
});

describe('3. ClimateResilienceService live coastal and WUI underwriting', () => {
  test('eliminates suburb-text wildfire matching: Hout Bay & Noordhoek score Critical/Severe from WUI geometry, not Constantia string match', async () => {
    const makeAvailableBoundary = (
      layer: 'coastal_management_line' | 'biodiversity_network',
      distanceMeters: number,
      name: string,
    ): WcgBoundaryProximityResult => ({
      layer,
      status: 'available',
      coverageStatus: 'AVAILABLE',
      distanceMeters,
      intersects: distanceMeters === 0,
      nearestFeatureName: name,
      featureCount: 1,
      searchRadiusMeters: 3_000,
      queriedAt: FIXED_NOW.toISOString(),
      endpoint: 'https://gis.westerncape.gov.za/mock',
      source: 'Western Cape Government Spatial Data Warehouse',
      unavailableReason: null,
    });

    // Hout Bay adjacent to fynbos edge (40m) and coastal line (85m)
    const houtBayProfile = await ClimateResilienceService.assessParcelResilience(
      makeParcel('hb-401', 'Hout Bay', HOUT_BAY),
      {
        now: () => FIXED_NOW,
        coastalBoundaryEvaluator: async () =>
          makeAvailableBoundary('coastal_management_line', 85, 'Hout Bay CML'),
        wuiBoundaryEvaluator: async () =>
          makeAvailableBoundary('biodiversity_network', 40, 'Karbonkelberg Fynbos Edge'),
      },
    );

    const hbWui = houtBayProfile.hazards.find((h) => h.hazard === 'wildland_fire_wui');
    const hbCoastal = houtBayProfile.hazards.find((h) => h.hazard === 'coastal_storm_surge');
    assert.equal(hbWui?.exposureRating, 'Critical');
    assert.equal(hbWui?.bufferDistanceM, 40);
    assert.equal(hbWui?.coverageStatus, 'AVAILABLE');
    assert.equal(hbCoastal?.exposureRating, 'Severe');
    assert.equal(hbCoastal?.bufferDistanceM, 85);
    assert.equal(houtBayProfile.nvffaObligations?.status, 'MANDATORY_INTERFACE');
    assert.equal(houtBayProfile.hasUnknownCoverage, false);

    // Constantia parcel far from conservation boundary (1200m) must NOT be forced to Severe by suburb name
    const constantiaProfile = await ClimateResilienceService.assessParcelResilience(
      makeParcel('con-88', 'Constantia', CONSTANTIA),
      {
        now: () => FIXED_NOW,
        coastalBoundaryEvaluator: async () =>
          makeAvailableBoundary('coastal_management_line', 4_500, 'False Bay CML'),
        wuiBoundaryEvaluator: async () =>
          makeAvailableBoundary('biodiversity_network', 1_200, 'Cecilia Forest Edge'),
      },
    );
    const conWui = constantiaProfile.hazards.find((h) => h.hazard === 'wildland_fire_wui');
    assert.equal(conWui?.exposureRating, 'Low');
    assert.equal(conWui?.bufferDistanceM, 1_200);
    assert.notEqual(
      constantiaProfile.hazards.find((h) => h.hazard === 'coastal_storm_surge')?.exposureRating,
      'None',
    );
  });

  test('fails closed to UNKNOWN_COVERAGE (never None or Low) when live WCG layers are offline', async () => {
    const profile = await ClimateResilienceService.assessParcelResilience(
      makeParcel('nh-204', 'Noordhoek', NOORDHOEK),
      {
        now: () => FIXED_NOW,
        fetchImpl: async () => new Response('offline', { status: 503 }),
      },
    );

    const coastal = profile.hazards.find((h) => h.hazard === 'coastal_storm_surge');
    const wui = profile.hazards.find((h) => h.hazard === 'wildland_fire_wui');
    assert.equal(coastal?.coverageStatus, 'UNKNOWN_COVERAGE');
    assert.notEqual(coastal?.exposureRating, 'None');
    assert.notEqual(coastal?.exposureRating, 'Low');
    assert.equal(wui?.coverageStatus, 'UNKNOWN_COVERAGE');
    assert.notEqual(wui?.exposureRating, 'None');
    assert.notEqual(wui?.exposureRating, 'Low');
    assert.equal(profile.hasUnknownCoverage, true);
  });

  test('rejects Null-Island [0, 0] parcel coordinates', async () => {
    await assert.rejects(
      ClimateResilienceService.assessParcelResilience(makeParcel('null-1', 'Cape Town', [0, 0])),
      /Null Island|EPSG:4326/i,
    );
  });
});

describe('4. wildfireRiskService multi-source telemetry composition and timeout isolation', () => {
  test('composes FIRMS, WCG WUI distance, CoCT fire station, Open-Meteo weather, Sentinel-2 NDVI, and NVFFA rules', async () => {
    const result = await queryWildfireRisk(
      { parcelSg26: 'C01600070000401000000', coordinates: HOUT_BAY },
      {
        now: () => FIXED_NOW,
        endpoint: 'fixture://firms',
        fetchImpl: async () => makeGeoJsonResponse(FIRMS_FIXTURE.features),
        wuiEvaluator: async () => ({
          layer: 'biodiversity_network',
          status: 'available',
          coverageStatus: 'AVAILABLE',
          distanceMeters: 65,
          intersects: false,
          nearestFeatureName: 'TMNP Fynbos Edge',
          featureCount: 2,
          searchRadiusMeters: 3_000,
          queriedAt: FIXED_NOW.toISOString(),
          endpoint: 'https://gis.westerncape.gov.za/mock',
          source: 'Western Cape Government Spatial Data Warehouse',
          unavailableReason: null,
        }),
        fireStationLookup: async () => ({
          status: 'available',
          name: 'Hout Bay Fire Station',
          distanceMeters: 3_100,
          coordinates: [18.359, -34.044],
          source: 'City of Cape Town Open Data Portal',
          dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
          retrievedAt: FIXED_NOW.toISOString(),
          unavailableReason: null,
        }),
        weatherLookup: async () => HOT_DRY_WINDY_WEATHER,
        ndviLookup: async () => SENTINEL_SCENES,
      },
    );

    assert.equal(result.dataAvailability, 'available');
    assert.equal(result.wuiDistanceMeters, 65);
    assert.equal(result.wuiBoundaryStatus, 'available');
    assert.equal(result.wuiCoverageStatus, 'AVAILABLE');
    assert.equal(result.nearestFireStation?.status, 'available');
    assert.equal(result.nearestFireStation?.name, 'Hout Bay Fire Station');
    assert.equal(result.nearestFireStation?.distanceMeters, 3_100);
    assert.equal(result.fireWeather?.status, 'available');
    assert.equal(result.fireWeather?.fireWeatherSeverity, 'EXTREME');
    assert.match(result.fireWeather?.attribution ?? '', /Open-Meteo\.com \(CC BY 4\.0\)/);
    assert.equal(result.vegetationFuel?.status, 'available');
    assert.equal(result.vegetationFuel?.sceneId, 'S2B_34HBH_20261110_0_L2A');
    assert.match(result.vegetationFuel?.attribution ?? '', /Copernicus Sentinel-2/);
    assert.equal(result.nvffaObligations?.status, 'MANDATORY_INTERFACE');
    assert.equal(result.factorProvenance?.length, 5);
    assert.equal(result.riskTier, 'EXTREME');

    // Verify deterministic composite scoring preserves 3-arg baseline and adds bounded adjustments
    assert.equal(aggregateWildfireRiskScore(0.5, 2, 1), 72);
    assert.equal(classifyFireWeatherSeverity(HOT_DRY_WINDY_WEATHER), 'EXTREME');
  });

  test('isolates per-provider timeouts/outages without failing the entire response or fabricating safe scores', async () => {
    const result = await queryWildfireRisk(
      { parcelSg26: 'C01600070000401000000', coordinates: SOMERSET_WEST },
      {
        now: () => FIXED_NOW,
        enrichmentTimeoutMs: 25,
        endpoint: 'fixture://firms',
        fetchImpl: async () => makeGeoJsonResponse([]),
        wuiEvaluator: () => new Promise(() => {}), // hangs -> isolated timeout
        fireStationLookup: async () => {
          throw new Error('CoCT ODP offline');
        },
        weatherLookup: () => new Promise(() => {}), // hangs -> isolated timeout
        ndviLookup: async () => [], // empty upstream
      },
    );

    assert.equal(result.dataAvailability, 'available');
    assert.equal(result.wuiDistanceMeters, null);
    assert.equal(result.wuiBoundaryStatus, 'unavailable');
    assert.equal(result.wuiCoverageStatus, 'UNKNOWN_COVERAGE');
    assert.equal(result.wuiUnavailableReason, 'timeout');
    assert.equal(result.nearestFireStation?.coverageStatus, 'UNKNOWN_COVERAGE');
    assert.equal(result.fireWeather?.coverageStatus, 'UNKNOWN_COVERAGE');
    assert.equal(result.fireWeather?.unavailableReason, 'timeout');
    assert.equal(result.vegetationFuel?.coverageStatus, 'UNKNOWN_COVERAGE');
    assert.equal(result.vegetationFuel?.unavailableReason, 'empty_upstream');
    assert.equal(result.nvffaObligations?.status, 'UNKNOWN_COVERAGE');
  });

  test('rejects Null Island [0, 0]', async () => {
    await assert.rejects(
      queryWildfireRisk({ parcelSg26: 'SG26-NULL', coordinates: [0, 0] }),
      (err: unknown) => err instanceof EnvironmentalRiskInputError,
    );
  });
});

describe('5. ParcelPotentialService & POST /api/environmental/risk propagation', () => {
  test('ParcelPotentialService propagates per-factor coverage, statutory citations, and provenance timestamps', async () => {
    const profile = await ParcelPotentialService.evaluateParcelPotential(
      makeParcel('sw-101', 'Somerset West', SOMERSET_WEST),
      'tenant-underwriter',
      {
        climateOptions: {
          now: () => FIXED_NOW,
          fetchImpl: async () => new Response('offline', { status: 503 }),
        },
      },
    );

    assert.equal(profile.climateHasUnknownCoverage, true);
    assert.ok(Array.isArray(profile.climateHazardCoverage) && profile.climateHazardCoverage.length === 6);
    assert.match(profile.climateExposureSummary, /UNKNOWN_COVERAGE/);
    assert.ok(
      profile.climateHazardCoverage.some(
        (h) => h.hazard === 'coastal_storm_surge' && h.coverageStatus === 'UNKNOWN_COVERAGE' && Boolean(h.statutoryCitation),
      ),
    );
    assert.ok(
      profile.climateHazardCoverage.some(
        (h) => h.hazard === 'wildland_fire_wui' && h.coverageStatus === 'UNKNOWN_COVERAGE' && /Act 101 of 1998/.test(h.statutoryCitation ?? ''),
      ),
    );
  });

  test('POST /api/environmental/risk returns enriched data and partialOutage meta', async () => {
    const captured: {
      status?: number;
      body?: {
        data: { wuiDistanceMeters: number | null; wuiBoundaryStatus?: string };
        meta: {
          partialOutage: boolean;
          unavailableFactors: string[];
          statutoryCitations: string[];
        };
      };
    } = {};
    const res = {
      status(code: number) {
        captured.status = code;
        return {
          json(payload: unknown) {
            captured.body = payload as typeof captured.body;
            return payload;
          },
        };
      },
    } as unknown as Parameters<typeof handleEnvironmentalRiskRequest>[1];

    await handleEnvironmentalRiskRequest(
      {
        auth: { identity: { tenantId: 'tenant-1', isSuperAdmin: false } },
        body: { parcelSg26: 'C01600070000401000000', coordinates: HOUT_BAY },
      } as unknown as Parameters<typeof handleEnvironmentalRiskRequest>[0],
      res,
      {
        now: () => FIXED_NOW,
        endpoint: 'fixture://firms',
        fetchImpl: async () => makeGeoJsonResponse(FIRMS_FIXTURE.features),
        wuiEvaluator: async () => ({
          layer: 'biodiversity_network',
          status: 'available',
          coverageStatus: 'AVAILABLE',
          distanceMeters: 80,
          intersects: false,
          nearestFeatureName: 'TMNP Edge',
          featureCount: 1,
          searchRadiusMeters: 3_000,
          queriedAt: FIXED_NOW.toISOString(),
          endpoint: 'https://gis.westerncape.gov.za/mock',
          source: 'Western Cape Government Spatial Data Warehouse',
          unavailableReason: null,
        }),
        fireStationLookup: async () => ({
          status: 'unavailable',
          name: null,
          distanceMeters: null,
          coordinates: null,
          source: 'City of Cape Town Open Data Portal',
          dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
          retrievedAt: FIXED_NOW.toISOString(),
          unavailableReason: 'timeout',
        }),
      },
    );

    assert.equal(captured.status, 200);
    assert.equal(captured.body.data.wuiDistanceMeters, 80);
    assert.equal(captured.body.data.wuiBoundaryStatus, 'available');
    assert.equal(captured.body.meta.partialOutage, true);
    assert.ok(captured.body.meta.unavailableFactors.includes('nearest_fire_station'));
    assert.ok(captured.body.meta.statutoryCitations.some((c: string) => c.includes('Act 101 of 1998')));
  });
});

describe('6. UI Cards render live underwriting metrics and fail-closed UNKNOWN_COVERAGE banners', () => {
  test('WildfireRiskCard renders live WUI, fire station, fire weather, Sentinel-2 NDVI, and NVFFA obligations', () => {
    const html = renderToStaticMarkup(
      React.createElement(WildfireRiskCard, {
        assessment: {
          parcelSg26: 'C01600070000401000000',
          wildfireRiskScore: 88,
          riskTier: 'EXTREME',
          nearestFireDistanceMeters: 620,
          activeFiresWithin10km: 1,
          historicalFiresWithin5km: 4,
          activeHotspots: [],
          wuiDistanceMeters: 65,
          wuiBoundaryStatus: 'available',
          wuiCoverageStatus: 'AVAILABLE',
          wuiUnavailableReason: null,
          nearestFireStation: {
            status: 'available',
            coverageStatus: 'AVAILABLE',
            name: 'Hout Bay Fire Station',
            distanceMeters: 3_100,
            source: 'City of Cape Town Open Data Portal',
            retrievedAt: FIXED_NOW.toISOString(),
            unavailableReason: null,
          },
          fireWeather: {
            status: 'available',
            coverageStatus: 'AVAILABLE',
            temperatureC: 33,
            relativeHumidityPercent: 18,
            windSpeedKmh: 44,
            windGustsKmh: 58,
            conditionDescription: 'Clear sky',
            fireWeatherSeverity: 'EXTREME',
            attribution: 'Weather data by Open-Meteo.com (CC BY 4.0)',
            observedAt: FIXED_NOW.toISOString(),
            unavailableReason: null,
          },
          vegetationFuel: {
            status: 'available',
            coverageStatus: 'AVAILABLE',
            sceneId: 'S2B_34HBH_20261110_0_L2A',
            acquisitionDate: '2026-11-10T08:42:00.000Z',
            cloudCoverPercent: 4,
            attribution: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
            retrievedAt: FIXED_NOW.toISOString(),
            unavailableReason: null,
          },
          nvffaObligations: evaluateNvffaFirebreakObligations({
            wuiDistanceMeters: 65,
            wuiBoundaryStatus: 'available',
            fireWeatherElevated: true,
          }),
          dataAvailability: 'available',
          provenance: {
            source: 'NASA FIRMS',
            evidenceTier: 'Tier 1',
            attribution: 'NASA LANCE / FIRMS',
            queriedAt: FIXED_NOW.toISOString(),
            queryWindowHours: 72,
            endpoint: 'in-process://nasa-firms',
          },
        },
      }),
    );

    assert.ok(html.includes('65 m'));
    assert.ok(html.includes('Hout Bay Fire Station'));
    assert.ok(html.includes('3.1 km'));
    assert.ok(html.includes('44 km/h'));
    assert.ok(html.includes('Open-Meteo (CC BY 4.0)'));
    assert.ok(html.includes('Copernicus Sentinel-2'));
    assert.ok(html.includes('MANDATORY_INTERFACE'));
    assert.ok(html.includes('Defensible Space: 30 m'));
  });

  test('WildfireRiskCard and EnvironmentalHazardCard render UNKNOWN_COVERAGE warning banners on outage', () => {
    const wildfireHtml = renderToStaticMarkup(
      React.createElement(WildfireRiskCard, {
        assessment: {
          parcelSg26: 'C01600070000401000000',
          wildfireRiskScore: null,
          riskTier: 'UNAVAILABLE',
          nearestFireDistanceMeters: null,
          activeFiresWithin10km: null,
          historicalFiresWithin5km: null,
          activeHotspots: [],
          wuiDistanceMeters: null,
          wuiBoundaryStatus: 'unavailable',
          wuiCoverageStatus: 'UNKNOWN_COVERAGE',
          wuiUnavailableReason: 'timeout',
          dataAvailability: 'unavailable',
          unavailableReason: 'timeout',
          provenance: {
            source: 'NASA FIRMS',
            evidenceTier: 'Tier 1',
            attribution: 'NASA LANCE / FIRMS',
            queriedAt: FIXED_NOW.toISOString(),
            queryWindowHours: 72,
            endpoint: 'in-process://nasa-firms',
          },
        },
      }),
    );
    assert.ok(wildfireHtml.includes('UNKNOWN_COVERAGE'));
    assert.ok(wildfireHtml.includes('wildfire-unknown-coverage-banner'));
    assert.ok(wildfireHtml.includes('bg-state-warning-bg'));

    const hazardAssessment = EnvironmentalHazardService.evaluateCoordinate(ATLANTIC_SEABOARD);
    const hazardHtml = renderToStaticMarkup(
      React.createElement(EnvironmentalHazardCard, {
        assessment: hazardAssessment,
        coastalManagementLine: {
          status: 'unavailable',
          coverageStatus: 'UNKNOWN_COVERAGE',
          distanceMeters: null,
          intersects: false,
          nearestFeatureName: null,
          queriedAt: FIXED_NOW.toISOString(),
          source: 'Western Cape Government Spatial Data Warehouse',
          unavailableReason: 'timeout',
        },
      }),
    );
    assert.ok(hazardHtml.includes('coastal-management-line-panel'));
    assert.ok(hazardHtml.includes('UNKNOWN_COVERAGE'));
    assert.ok(hazardHtml.includes('NEM:ICMA Act 24 of 2008, Section 15'));
    assert.ok(hazardHtml.includes('bg-state-warning-bg'));
  });
});
