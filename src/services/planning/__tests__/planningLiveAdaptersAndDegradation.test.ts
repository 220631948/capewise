/**
 * ============================================================
 * FILE: src/services/planning/__tests__/planningLiveAdaptersAndDegradation.test.ts
 * PURPOSE:
 *   Unit and contract tests verifying that DatasetAdapterService and all
 *   downstream planning services never serve hardcoded Retreat fixtures,
 *   dispatch verified datasets to live CoCT / PostGIS providers with exact
 *   origin tiers and live health probes, compute geodesic buffers and
 *   accessibility bands, and degrade honestly when backends are unconfigured.
 *
 * RESPONSIBILITIES:
 *   - Verify DatasetAdapterService allowlist, Null Island rejection, bbox
 *     containment for Sea Point & Bellville, live-coct / local-postgis /
 *     unavailable origin tiers, and live getDatasetHealth() probes
 *   - Verify HousingSuitabilityService live scoring and UNAVAILABLE flagging
 *   - Verify FifteenMinuteCityService geodesic @turf/circle bands (no trefoil
 *     distortion) and UNAVAILABLE status when transport data is absent
 *   - Verify ParcelPotentialService, InfrastructureDemandService,
 *     ServiceHotspotService, UrbanChangeDetectionService, and
 *     UrbanObservatoryService emit zero Retreat baselines or false Authoritative ratings
 *   - Verify PlanningAgentRuntime returns valid GeoJSON Polygon geometry for
 *     calculate_spatial_buffer and TOOL_NOT_IMPLEMENTED for all 8 unimplemented tools
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite under src/services/planning/__tests__/.
 *
 * KEY ELEMENTS:
 *   - DatasetAdapterService live & PostGIS tests
 *   - HousingSuitabilityService & FifteenMinuteCityService tests
 *   - PlanningAgentRuntime buffer & TOOL_NOT_IMPLEMENTED tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @turf/distance, @turf/helpers
 *   - ../DatasetAdapterService, ../HousingSuitabilityService, ../FifteenMinuteCityService,
 *     ../ParcelPotentialService, ../InfrastructureDemandService, ../ServiceHotspotService,
 *     ../UrbanChangeDetectionService, ../UrbanObservatoryService, ../PlanningAgentRuntime
 *
 * DATA FLOW:
 *   Input: Sea Point and Bellville test parcels plus mocked fetch / PostGIS runners
 *   Output: Deterministic assertions over originTier, geometry, and degradation contracts
 *
 * CHANGE NOTES:
 *   - Created 2026-12-28 for live query and honest degradation verification.
 *
 * AI AGENT NOTES:
 *   - No live external network calls are made; fetchImpl and postgisQuery are injected.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import turfDistance from '@turf/distance';
import { point as turfPoint } from '@turf/helpers';
import { DatasetAdapterService } from '../DatasetAdapterService.ts';
import { HousingSuitabilityService, DEFAULT_HOUSING_WEIGHTS } from '../HousingSuitabilityService.ts';
import { FifteenMinuteCityService } from '../FifteenMinuteCityService.ts';
import { ParcelPotentialService } from '../ParcelPotentialService.ts';
import { InfrastructureDemandService } from '../InfrastructureDemandService.ts';
import { ServiceHotspotService } from '../ServiceHotspotService.ts';
import { UrbanChangeDetectionService } from '../UrbanChangeDetectionService.ts';
import { UrbanObservatoryService } from '../UrbanObservatoryService.ts';
import { PlanningAgentRuntime, UNIMPLEMENTED_PLANNING_TOOLS } from '../PlanningAgentRuntime.ts';
import type { ErfRecord } from '../../../types/spatial.ts';

const SEA_POINT_COORD: [number, number] = [18.3886, -33.9169];
const BELLVILLE_COORD: [number, number] = [18.6294, -33.8998];

const SEA_POINT_BBOX = { minLng: 18.37, minLat: -33.93, maxLng: 18.41, maxLat: -33.90 };
const BELLVILLE_BBOX = { minLng: 18.61, minLat: -33.92, maxLng: 18.65, maxLat: -33.88 };

const SEA_POINT_PARCEL = {
  id: 'cct-sp-441',
  erfNumber: '441',
  address: '12 Main Road, Sea Point, Cape Town',
  suburb: 'Sea Point',
  allotmentArea: 'Sea Point',
  municipality: 'City of Cape Town',
  zoning: 'GB1',
  zoningCategory: 'GB1',
  areaSqm: 1200,
  lastValuation: 8500000,
  center: { lng: SEA_POINT_COORD[0], lat: SEA_POINT_COORD[1] },
} as unknown as ErfRecord;

const BELLVILLE_PARCEL = {
  id: 'cct-bv-882',
  erfNumber: '882',
  address: '45 Voortrekker Road, Bellville, Cape Town',
  suburb: 'Bellville',
  allotmentArea: 'Bellville',
  municipality: 'City of Cape Town',
  zoning: 'MU2',
  zoningCategory: 'MU2',
  areaSqm: 1800,
  lastValuation: 6200000,
  center: { lng: BELLVILLE_COORD[0], lat: BELLVILLE_COORD[1] },
} as unknown as ErfRecord;

const AGENT_CTX = {
  tenantId: 'tenant-test',
  userRole: 'standard_user' as const,
  userId: 'planner-1',
};

describe('DatasetAdapterService live dispatch, origin tiers, and health probes', () => {
  test('never returns Retreat fixtures for Sea Point or Bellville queries', async () => {
    for (const datasetId of [
      'coct_social_facilities',
      'coct_public_transit',
      'coct_flood_zones',
      'coct_biodiversity_network',
      'coct_service_requests',
    ]) {
      const sp = await DatasetAdapterService.queryFeaturesWithMeta(datasetId, SEA_POINT_BBOX, 20);
      const bv = await DatasetAdapterService.queryFeaturesWithMeta(datasetId, BELLVILLE_BBOX, 20);
      assert.equal(sp.features.length, 0, `${datasetId} must not emit fixtures for Sea Point`);
      assert.equal(bv.features.length, 0, `${datasetId} must not emit fixtures for Bellville`);
      assert.equal(sp.originTier, 'unavailable');
      assert.equal(bv.originTier, 'unavailable');
    }
  });

  test('dispatches verified live CoCT FeatureServer (coct_zoning_map) with live-coct originTier and bbox filtering', async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      assert.match(url, /ODP_SPLIT_4\/FeatureServer\/1\/query/);
      assert.match(url, /outSR=4326/);
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              id: 101,
              type: 'Feature',
              properties: { OBJECTID: 101, INT_ZONE_CODE: 'GB1', INT_ZONE_DESC: 'General Business 1' },
              geometry: {
                type: 'Polygon',
                coordinates: [[
                  [18.388, -33.917],
                  [18.389, -33.917],
                  [18.389, -33.916],
                  [18.388, -33.916],
                  [18.388, -33.917],
                ]],
              },
            },
            {
              id: 102,
              type: 'Feature',
              properties: { OBJECTID: 102, INT_ZONE_CODE: 'SR1' },
              geometry: {
                type: 'Polygon',
                coordinates: [[
                  [0, 0],
                  [0.00001, 0],
                  [0.00001, 0.00001],
                  [0, 0],
                ]],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/geo+json' } }
      );
    };

    const res = await DatasetAdapterService.queryFeaturesWithMeta('coct_zoning_map', SEA_POINT_BBOX, 10, {
      fetchImpl: fakeFetch,
    });
    assert.equal(res.originTier, 'live-coct');
    assert.equal(res.features.length, 1, 'Null Island polygon must be filtered out');
    assert.equal(res.features[0].originTier, 'live-coct');
    assert.equal(res.features[0].provenance.originTier, 'live-coct');
  });

  test('dispatches PostGIS-backed datasets with local-postgis originTier', async () => {
    const fakePostgis = async (sqlText: string) => {
      if (sqlText.includes('to_regclass')) {
        return { rows: [{ rel: 'public.properties' }] };
      }
      return {
        rows: [
          {
            id: 7,
            erf_number: '882',
            zoning: 'MU',
            current_valuation_zar: 6200000,
            geojson: JSON.stringify({ type: 'Point', coordinates: BELLVILLE_COORD }),
          },
        ],
      };
    };

    const res = await DatasetAdapterService.queryFeaturesWithMeta('coct_valuation_roll', BELLVILLE_BBOX, 10, {
      postgisQuery: fakePostgis,
    });
    assert.equal(res.originTier, 'local-postgis');
    assert.equal(res.features.length, 1);
    assert.equal(res.features[0].provenance.originTier, 'local-postgis');
  });

  test('createQueryEvidence emits exact origin tiers and never stamps coct-api when unavailable', () => {
    const liveEv = DatasetAdapterService.createQueryEvidence('coct_heritage_inventory', 'p1', 'query', {}, {}, 't1', 'live-coct');
    assert.equal(liveEv.provenance, 'coct-api');
    assert.equal(liveEv.inputs.originTier, 'live-coct');

    const pgEv = DatasetAdapterService.createQueryEvidence('property_observations', 'p1', 'query', {}, {}, 't1', 'local-postgis');
    assert.equal(pgEv.provenance, 'postgres');
    assert.equal(pgEv.inputs.originTier, 'local-postgis');

    const unavailEv = DatasetAdapterService.createQueryEvidence('coct_social_facilities', 'p1', 'query', {}, {}, 't1', 'unavailable');
    assert.equal(unavailEv.provenance, 'custom');
    assert.equal(unavailEv.inputs.originTier, 'unavailable');
    assert.equal(unavailEv.inputs.dataAvailability, 'unavailable');
  });

  test('getDatasetHealth executes real probes for live-coct, local-postgis, and unconfigured datasets', async () => {
    const okHealth = await DatasetAdapterService.getDatasetHealth('coct_zoning_map', {
      fetchImpl: async () => new Response(JSON.stringify({ id: 1 }), { status: 200 }),
    });
    assert.equal(okHealth.liveCheck, 'reachable');
    assert.equal(okHealth.originTier, 'live-coct');
    assert.equal(okHealth.httpStatus, 200);

    const failHealth = await DatasetAdapterService.getDatasetHealth('coct_zoning_map', {
      fetchImpl: async () => new Response('down', { status: 503 }),
    });
    assert.equal(failHealth.liveCheck, 'unreachable');
    assert.equal(failHealth.originTier, 'unavailable');
    assert.equal(failHealth.status, 'unavailable');

    const pgHealth = await DatasetAdapterService.getDatasetHealth('property_observations', {
      postgisQuery: async () => ({ rows: [{ rel: 'public.property_observations' }] }),
    });
    assert.equal(pgHealth.liveCheck, 'reachable');
    assert.equal(pgHealth.originTier, 'local-postgis');

    const unconfHealth = await DatasetAdapterService.getDatasetHealth('coct_social_facilities');
    assert.equal(unconfHealth.liveCheck, 'unconfigured');
    assert.equal(unconfHealth.originTier, 'unavailable');
    assert.equal(unconfHealth.status, 'unavailable');
  });
});

describe('HousingSuitabilityService honest MCDA scoring', () => {
  test('marks unbacked criteria UNAVAILABLE with zero Retreat or Keysers River text for Bellville', async () => {
    const score = await HousingSuitabilityService.evaluateParcelSuitabilityLive(BELLVILLE_PARCEL, DEFAULT_HOUSING_WEIGHTS);
    const serialized = JSON.stringify(score).toLowerCase();
    assert.ok(!serialized.includes('retreat'), 'Must not contain Retreat text');
    assert.ok(!serialized.includes('keysers river'), 'Must not contain Keysers River text');
    assert.equal(score.dataStatus, 'PARTIAL');
    assert.equal(score.unbackedCriteria?.length, 5);
    const unbacked = score.breakdown.filter((b) => b.status === 'unavailable');
    assert.equal(unbacked.length, 5);
    for (const b of unbacked) {
      assert.equal(b.rawScore, 0);
      assert.match(b.contributionNote, /UNAVAILABLE/);
    }
  });
});

describe('FifteenMinuteCityService geodesic bands and UNAVAILABLE degradation', () => {
  test('generates true geodesic circles without trefoil distortion', () => {
    const fc = FifteenMinuteCityService.getIsochronesGeoJSON(SEA_POINT_COORD);
    assert.equal(fc.features.length, 3);
    for (const feature of fc.features) {
      const expectedRadius = Number(feature.properties?.distanceM);
      const ring = (feature.geometry as GeoJSON.Polygon).coordinates[0];
      assert.ok(ring.length >= 64, 'Expected smooth geodesic circle');
      for (const vertex of ring) {
        const d = turfDistance(turfPoint(SEA_POINT_COORD), turfPoint(vertex as [number, number]), { units: 'meters' });
        assert.ok(Math.abs(d - expectedRadius) < 5, `Vertex distance ${d}m drifted from geodesic radius ${expectedRadius}m`);
      }
    }
  });

  test('returns UNAVAILABLE with zero floored scores when transport and social data are absent', async () => {
    const profile = await FifteenMinuteCityService.computeAccessibilityProfile(BELLVILLE_COORD, 'cct-bv-882');
    assert.equal(profile.availability, 'UNAVAILABLE');
    assert.equal(profile.transportDataStatus, 'UNAVAILABLE');
    assert.equal(profile.walkingScore, 0);
    assert.equal(profile.cyclingScore, 0);
    assert.equal(profile.transitScore, 0);
    assert.equal(profile.overallScore, 0);
    assert.ok(!profile.networkDatasetVersion.includes('CoCT-OpenStreetMap-2024.2'));
  });
});

describe('Downstream planning services remove Retreat baselines and false Authoritative ratings', () => {
  test('ParcelPotentialService removes Retreat/Keysers River defaults and flags unbacked dimensions', async () => {
    const profile = await ParcelPotentialService.evaluateParcelPotential(SEA_POINT_PARCEL, 'tenant-test');
    const serialized = JSON.stringify(profile).toLowerCase();
    assert.ok(!serialized.includes('retreat'));
    assert.ok(!serialized.includes('keysers river'));
    assert.ok(!serialized.includes('rail transit station within 650m'));
    assert.equal(profile.scoreBreakdown.infrastructureCapacityScore, 0);
    assert.equal(profile.scoreBreakdown.marketDemandScore, 0);
    assert.equal(profile.dataStatus, 'PARTIAL');
  });

  test('InfrastructureDemandService returns DATA_UNAVAILABLE baseline when none is supplied', () => {
    const sim = InfrastructureDemandService.simulateDemand({
      scenarioName: 'Bellville Infill',
      targetSuburbOrDistrict: 'Bellville',
      projectedNewUnits: 200,
      projectedNewPopulation: 680,
      targetDensityUnitsPerHa: 50,
      implementationYear: 2027,
    }, 'tenant-test');
    const serialized = JSON.stringify(sim).toLowerCase();
    assert.ok(!serialized.includes('retreat'));
    assert.ok(!serialized.includes('cafda'));
    assert.equal(sim.baselineStatus, 'DATA_UNAVAILABLE');
    assert.equal(sim.baseline.existingPopulation, 0);
    assert.equal(sim.projected.waterBaselineComparisonDeltaPct, 0);
  });

  test('ServiceHotspotService, UrbanChangeDetectionService, and UrbanObservatoryService return DATA_UNAVAILABLE', async () => {
    const hotspots = await ServiceHotspotService.aggregateHotspotsWithStatus('Sea Point');
    assert.equal(hotspots.dataStatus, 'DATA_UNAVAILABLE');
    assert.equal(hotspots.clusters.length, 0);

    const changes = await UrbanChangeDetectionService.getObservationsWithStatus('Sea Point');
    assert.equal(changes.dataStatus, 'DATA_UNAVAILABLE');
    assert.equal(changes.observations.length, 0);

    const obs = await UrbanObservatoryService.getObservatoryMetricsWithStatus('suburb', 'Sea Point');
    assert.equal(obs.dataStatus, 'DATA_UNAVAILABLE');
    assert.equal(obs.metrics.length, 0);
  });
});

describe('PlanningAgentRuntime real Turf buffer and TOOL_NOT_IMPLEMENTED envelopes', () => {
  test('calculate_spatial_buffer returns valid GeoJSON Polygon geometry at requested metric radius', async () => {
    const res = await PlanningAgentRuntime.executeTool(
      'calculate_spatial_buffer',
      { coordinates: SEA_POINT_COORD, radiusMeters: 500 },
      AGENT_CTX
    );
    assert.equal(res.success, true);
    assert.equal(res.result.geometry.type, 'Polygon');
    const ring = res.result.geometry.coordinates[0] as [number, number][];
    assert.ok(ring.length >= 10);
    const d = turfDistance(turfPoint(SEA_POINT_COORD), turfPoint(ring[0]), { units: 'meters' });
    assert.ok(Math.abs(d - 500) < 15, `Buffer radius ${d}m drifted from 500m`);
  });

  test('all 8 unimplemented allowlisted tools return structured TOOL_NOT_IMPLEMENTED errors', async () => {
    assert.equal(UNIMPLEMENTED_PLANNING_TOOLS.length, 8);
    for (const tool of UNIMPLEMENTED_PLANNING_TOOLS) {
      const res = await PlanningAgentRuntime.executeTool(tool, {}, AGENT_CTX);
      assert.equal(res.success, false, `${tool} must not return success: true`);
      assert.equal(res.code, 'TOOL_NOT_IMPLEMENTED');
      assert.match(res.error ?? '', /TOOL_NOT_IMPLEMENTED/);
    }
  });
});
