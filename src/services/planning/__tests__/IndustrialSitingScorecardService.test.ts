/**
 * ============================================================
 * FILE: src/services/planning/__tests__/IndustrialSitingScorecardService.test.ts
 * PURPOSE:
 *   Unit and integration tests covering:
 *   - getZoningDetails() resolving GI1, GI2, and RI without fallback to SR1/GI1
 *   - DmsScheduleRepository REQUIRED_DMS_ZONE_CODES containing RI
 *   - DevelopmentRightsService industrial yard-coverage & truck-turning envelopes
 *   - ValhallaNetworkProvider truck/auto costing, 15/30/45 min contours, travel matrix,
 *     Null Island rejection, and fail-closed unavailable/timeout handling
 *   - IndustrialSitingScorecardService full join, Eskom direct-supply caveat,
 *     degraded routing, NEMA EIA flags, and LLM PII scrubbing
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getZoningDetails, COCT_DMS_ZONING_OPTIONS } from '../../../utils/zoningLookup';
import {
  REQUIRED_DMS_ZONE_CODES,
  getZoneRules,
} from '../../permitwise/DmsScheduleRepository';
import { DevelopmentRightsService } from '../DevelopmentRightsService';
import { ValhallaNetworkProvider } from '../../urban/ValhallaNetworkProvider';
import {
  clearIndustrialScorecardCache,
  evaluateIndustrialEiaFlags,
  evaluateIndustrialSitingScorecard,
  IndustrialScorecardInputError,
  scrubIndustrialScorecardForLlm,
  type IndustrialScorecardDependencies,
} from '../IndustrialSitingScorecardService';
import {
  GRID_CAPACITY_STATUTORY_NOTICE,
  GRID_UNMAPPED_SUPPLY_NOTE,
} from '../../infrastructure/gridCapacityService';
import type { GridCapacityResult } from '../../../types/gridCapacity';

const SAMPLE_POLYGON: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.50, -33.90],
      [18.52, -33.90],
      [18.52, -33.92],
      [18.50, -33.92],
      [18.50, -33.90],
    ],
  ],
};

function makeOfficialGridResult(): GridCapacityResult {
  return {
    evidenceTier: 'TIER_1_OFFICIAL_GRID_CAPACITY',
    coordinates: [18.52, -33.89],
    parcelSg26: 'C01600070002048800000',
    transmissionZones: [
      {
        objectId: 1,
        substation: 'Montague Gardens Tx',
        statusCode: 'CO',
        voltageKv: 132,
        installedMva: 120,
        spareBreakers: 2,
        assessmentYear: 2024,
      },
    ],
    distributionZones: [
      {
        objectId: 12,
        mainSubstation: 'Montague Gardens Main',
        voltageKv: 132,
        voltageLabel: '132/11 kV',
        installedMva: 80,
        firmMva: 40,
        firmNumeric: 40,
        spareCapacityFlag: 1,
        transformerCount: 2,
        spareBreakers: 3,
        txDxClass: 'DX',
        existingFault3phKa: 18.2,
        futureFault3phKa: 20.1,
        assessmentYear: 2024,
      },
    ],
    supplyAreaNote: 'Published polygons cover City of Cape Town switching stations and main substations.',
    statutoryNotice: GRID_CAPACITY_STATUTORY_NOTICE,
    provenance: {
      dataset: 'Electricity Transmission & Distribution Capacity',
      datasetId: 'DATA-032',
      attribution: 'City of Cape Town Open Data Portal',
      licence: 'City of Cape Town Open Data Terms of Use',
      retrievedAt: '2026-12-30T10:00:00.000Z',
      sourcesQueried: ['ODP_SPLIT_12/FeatureServer/36', 'ODP_SPLIT_12/FeatureServer/37'],
    },
  };
}

describe('Requirement 1: GI1, GI2, and RI Statutory Zoning Resolution', () => {
  it('resolves GI1, GI2, and RI cleanly without falling back to SR1 or GI1', () => {
    const gi1 = getZoningDetails('GI1');
    const gi2 = getZoningDetails('GI2');
    const ri = getZoningDetails('RI');

    assert.equal(gi1.code, 'GI1');
    assert.equal(gi1.category, 'Industrial');
    assert.equal(gi2.code, 'GI2');
    assert.equal(gi2.category, 'Industrial');
    assert.equal(gi2.far, '2.0');
    assert.equal(ri.code, 'RI');
    assert.equal(ri.category, 'Industrial');
    assert.equal(ri.setbacks.side, '5.0m');

    // Substring collision guard: "General Industrial 1" contains "RI" inside "INDUSTRIAL"
    assert.equal(getZoningDetails('General Industrial 1').code, 'GI1');
    assert.equal(getZoningDetails('General Industrial 2').code, 'GI2');
    assert.equal(getZoningDetails('Risk Industry').code, 'RI');

    const optionCodes = COCT_DMS_ZONING_OPTIONS.map((o) => o.code);
    assert.ok(optionCodes.includes('GI1'));
    assert.ok(optionCodes.includes('GI2'));
    assert.ok(optionCodes.includes('RI'));
  });

  it('includes RI in REQUIRED_DMS_ZONE_CODES and DmsScheduleRepository', () => {
    assert.ok((REQUIRED_DMS_ZONE_CODES as readonly string[]).includes('RI'));
    const riRules = getZoneRules('RI');
    assert.ok(riRules);
    assert.equal(riRules.code, 'RI');
    assert.equal(riRules.category, 'INDUSTRIAL');
    assert.equal(riRules.maxHeightM, 25);
  });
});

describe('Requirement 2: DevelopmentRightsService Industrial Yard & Turning Envelope', () => {
  it('returns non-null yard-coverage ratios and articulated truck turning flags for GI1, GI2, and RI', () => {
    for (const code of ['GI1', 'GI2', 'RI'] as const) {
      const large = DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode: code,
        erfAreaSqm: 4000,
      });
      assert.equal(large.zoningCode, code);
      assert.equal(large.zoningCategory, 'Industrial');
      assert.ok(large.industrialYard, `${code} must return non-null industrialYard`);
      assert.equal(large.industrialYard.maxFootprintSqm, 3000);
      assert.equal(large.industrialYard.remainingOpenYardSqm, 1000);
      assert.equal(large.industrialYard.minOpenYardRatio, 0.25);
      assert.equal(large.industrialYard.openYardAreaRatio, 0.25);
      assert.equal(large.industrialYard.heavyVehicleTurningEnvelope.canFitArticulatedTurningCircle, true);
      assert.equal(large.industrialYard.heavyVehicleTurningEnvelope.status, 'adequate');
    }

    const tight = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'GI2',
      erfAreaSqm: 3000, // 25% remaining = 750 m² (>= 707 m², < 900 m²)
    });
    assert.equal(tight.industrialYard?.heavyVehicleTurningEnvelope.status, 'tight');
    assert.equal(tight.industrialYard?.heavyVehicleTurningEnvelope.canFitArticulatedTurningCircle, true);

    const small = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: 'GI1',
      erfAreaSqm: 1200, // 25% remaining = 300 m² (< 707 m²)
    });
    assert.equal(small.industrialYard?.heavyVehicleTurningEnvelope.status, 'insufficient');
    assert.equal(small.industrialYard?.heavyVehicleTurningEnvelope.canFitArticulatedTurningCircle, false);
  });
});

describe('Requirement 3: ValhallaNetworkProvider Truck/Auto Costing & 15/30/45 Freight Contours', () => {
  it('sends truck costing and parses 15/30/45-minute contours and travel matrix', async () => {
    const capturedBodies: Array<{ url: string; body: Record<string, unknown> }> = [];

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      capturedBodies.push({ url, body });

      if (url.endsWith('/isochrone')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              { type: 'Feature', properties: { contour: 15 }, geometry: SAMPLE_POLYGON },
              { type: 'Feature', properties: { contour: 30 }, geometry: SAMPLE_POLYGON },
              { type: 'Feature', properties: { contour: 45 }, geometry: SAMPLE_POLYGON },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.endsWith('/sources_to_targets')) {
        return new Response(
          JSON.stringify({
            sources_to_targets: [
              [
                { time: 1080, distance: 14.2 },
                { time: 1320, distance: 18.6 },
              ],
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const provider = new ValhallaNetworkProvider({
      baseUrl: 'http://valhalla.internal:8002',
      fetchImpl: mockFetch,
    });

    const contours = await provider.getFreightContours({
      origin: [18.52, -33.89],
      minutes: [15, 30, 45],
      costing: 'truck',
      timeoutMs: 2000,
    });
    assert.equal(contours.status, 'available');
    if (contours.status === 'available') {
      assert.equal(contours.contours.costing, 'truck');
      assert.equal(contours.contours.minutes15.properties?.minutes, 15);
      assert.equal(contours.contours.minutes30.properties?.minutes, 30);
      assert.equal(contours.contours.minutes45.properties?.minutes, 45);
    }

    const matrix = await provider.getTravelMatrix({
      origin: [18.52, -33.89],
      targets: [
        { id: 'port', coordinates: [18.4367, -33.9089] },
        { id: 'airport', coordinates: [18.6017, -33.9648] },
      ],
      costing: 'truck',
      timeoutMs: 2000,
    });
    assert.equal(matrix.status, 'available');
    if (matrix.status === 'available') {
      assert.equal(matrix.entries[0].durationMinutes, 18);
      assert.equal(matrix.entries[0].distanceKm, 14.2);
      assert.equal(matrix.entries[1].durationMinutes, 22);
    }

    assert.equal(capturedBodies[0].body.costing, 'truck');
    assert.equal(capturedBodies[1].body.costing, 'truck');
  });

  it('fails closed with unavailable or timeout when routing container fails and rejects Null Island', async () => {
    const failingFetch = (async () => new Response('down', { status: 503 })) as typeof fetch;
    const provider = new ValhallaNetworkProvider({
      baseUrl: 'http://valhalla.internal:8002',
      fetchImpl: failingFetch,
    });

    const unavailable = await provider.getFreightContours({
      origin: [18.52, -33.89],
      costing: 'truck',
      timeoutMs: 1000,
    });
    assert.equal(unavailable.status, 'unavailable');

    const abortingFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }) as typeof fetch;
    const slowProvider = new ValhallaNetworkProvider({
      baseUrl: 'http://valhalla.internal:8002',
      fetchImpl: abortingFetch,
    });
    const timedOut = await slowProvider.getFreightContours({
      origin: [18.52, -33.89],
      costing: 'auto',
      timeoutMs: 15,
    });
    assert.equal(timedOut.status, 'timeout');

    await assert.rejects(
      () => provider.getFreightContours({ origin: [0, 0], costing: 'truck', timeoutMs: 500 }),
      /Null-Island/i
    );
  });
});

describe('Requirements 4 & 5: IndustrialSitingScorecardService, NEMA EIA Flags & Scrubbing', () => {
  it('joins grid capacity, truck freight times, rail/road proximity, PM10, and EIA flags for a GI2 cold-chain parcel', async () => {
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('ODP_SPLIT_12/FeatureServer/5')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: { LINE_NAME: 'Montague Rail Siding', CLASS: 'Freight' },
                geometry: { paths: [[[18.525, -33.892], [18.53, -33.895]]] },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('ODP_SPLIT_6/FeatureServer/8')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: { ROAD_NAME: 'Koeberg Road', ROAD_CLASS: 'Arterial' },
                geometry: { paths: [[[18.518, -33.889], [18.522, -33.891]]] },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('Air_Quality___Particulate_Matter')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: { STATION: 'Table View', PM10_AVG: 28.4, EXCEEDANCES: 2, PERIOD: '2022–2024' },
                geometry: { x: 18.50, y: -33.83 },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as typeof fetch;

    const scorecard = await evaluateIndustrialSitingScorecard(
      {
        parcelId: 'erf-4001',
        parcelSg26: 'C01600070002048800000',
        coordinates: [18.52, -33.89],
        zoningCode: 'GI2',
        erfAreaSqm: 5000,
        proposedGeneratorMw: 4.0,
        proposedFuelStorageM3: 120,
        proposedAmmoniaTonnes: 6.5,
      },
      {
        fetchImpl: mockFetch,
        gridCapacityFn: async () => makeOfficialGridResult(),
        routingProvider: {
          getTravelMatrix: async ({ targets }) => ({
            status: 'available',
            costing: 'truck',
            networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
            entries: targets.map((t, idx) => ({
              targetId: t.id,
              durationMinutes: 12 + idx * 5,
              distanceKm: 6.5 + idx * 4,
            })),
          }),
          getFreightContours: async () => ({
            status: 'available',
            contours: {
              minutes15: { type: 'Feature', properties: { minutes: 15 }, geometry: SAMPLE_POLYGON },
              minutes30: { type: 'Feature', properties: { minutes: 30 }, geometry: SAMPLE_POLYGON },
              minutes45: { type: 'Feature', properties: { minutes: 45 }, geometry: SAMPLE_POLYGON },
              costing: 'truck',
              networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
            },
          }),
        },
      }
    );

    assert.equal(scorecard.zoning.resolvedCode, 'GI2');
    assert.equal(scorecard.zoning.industrialYard?.maxFootprintSqm, 3750);
    assert.equal(scorecard.zoning.industrialYard?.remainingOpenYardSqm, 1250);
    assert.equal(scorecard.zoning.industrialYard?.heavyVehicleTurningEnvelope.status, 'adequate');
    assert.equal(scorecard.grid.installedMva, 80);
    assert.equal(scorecard.grid.spareBreakers, 3);
    assert.equal(scorecard.freight.status, 'available');
    assert.deepEqual(scorecard.freight.availableContourBandsMinutes, [15, 30, 45]);
    assert.equal(scorecard.freight.destinations[0].truckDriveMinutes, 12);
    assert.equal(scorecard.freight.nearestRailway.featureName, 'Montague Rail Siding');
    assert.equal(scorecard.freight.nearestRoadCenterline.featureName, 'Koeberg Road');
    assert.equal(scorecard.airQualityPm10.annualMeanUgM3, 28.4);

    // All 3 triggered EIA/MHI flags must be 'required'
    const genFlag = scorecard.eiaFlags.find((f) => f.category === 'backup_generator');
    const fuelFlag = scorecard.eiaFlags.find((f) => f.category === 'bulk_fuel_storage');
    const nh3Flag = scorecard.eiaFlags.find((f) => f.category === 'ammonia_refrigeration');
    assert.equal(genFlag?.severity, 'required');
    assert.equal(fuelFlag?.severity, 'required');
    assert.equal(nh3Flag?.severity, 'required');

    // Mandatory statutory notices
    assert.equal(scorecard.statutoryNotices.gridCapacityNotice, GRID_CAPACITY_STATUTORY_NOTICE);
    assert.equal(scorecard.statutoryNotices.eskomDirectSupplyNotice, GRID_UNMAPPED_SUPPLY_NOTE);
    assert.ok(scorecard.statutoryNotices.nemaEiaSignOffNotice.includes('EAP'));
  });

  it('handles Eskom direct-supply unmapped grid and timed-out routing fail-closed while keeping zoning & EIA usable', async () => {
    const failingFetch = (async () => new Response('error', { status: 503 })) as typeof fetch;
    const unmappedGrid: GridCapacityResult = {
      ...makeOfficialGridResult(),
      evidenceTier: 'NO_MAPPED_CAPACITY_ZONE',
      transmissionZones: [],
      distributionZones: [],
      supplyAreaNote: GRID_UNMAPPED_SUPPLY_NOTE,
    };

    const scorecard = await evaluateIndustrialSitingScorecard(
      {
        parcelId: 'erf-dc-01',
        coordinates: [18.55, -33.85],
        zoningCode: 'RI',
        erfAreaSqm: 6000,
      },
      {
        fetchImpl: failingFetch,
        gridCapacityFn: async () => unmappedGrid,
        routingProvider: {
          getTravelMatrix: async () => ({ status: 'timeout', reason: 'Routing timed out after 3000ms.' }),
          getFreightContours: async () => ({ status: 'timeout', reason: 'Routing timed out after 3000ms.' }),
        },
      }
    );

    assert.equal(scorecard.zoning.resolvedCode, 'RI');
    assert.equal(scorecard.grid.isEskomDirectSupplyPossible, true);
    assert.equal(scorecard.grid.supplyAreaNote, GRID_UNMAPPED_SUPPLY_NOTE);
    assert.equal(scorecard.freight.status, 'timeout');
    assert.deepEqual(scorecard.freight.availableContourBandsMinutes, []);
    assert.equal(scorecard.freight.destinations[0].truckDriveMinutes, null);
    assert.ok(scorecard.eiaFlags.length >= 3);
    assert.ok(scorecard.eiaFlags.every((f) => f.severity === 'required'));
  });

  it('rejects Null Island [0, 0] before any GIS or routing call and scrubs PII for LLM payloads', async () => {
    await assert.rejects(
      () =>
        evaluateIndustrialSitingScorecard({
          parcelId: 'null-island',
          coordinates: [0, 0],
          zoningCode: 'GI2',
          erfAreaSqm: 2000,
        }),
      (err) => err instanceof IndustrialScorecardInputError
    );

    const scrubbed = scrubIndustrialScorecardForLlm({
      parcelId: 'erf-1',
      owner: 'Secret Owner Pty Ltd',
      ownerName: 'Jane Doe',
      titleDeedNumber: 'T12345/2020',
      nested: { idNumber: '9001015009087', zoning: 'GI2' },
    });
    assert.equal('owner' in scrubbed, false);
    assert.equal('ownerName' in scrubbed, false);
    assert.equal('titleDeedNumber' in scrubbed, false);
    assert.equal('idNumber' in (scrubbed.nested as Record<string, unknown>), false);
    assert.equal((scrubbed.nested as Record<string, unknown>).zoning, 'GI2');

    // Deterministic EIA flag helper check for elevated PM10
    const pm10Flags = evaluateIndustrialEiaFlags({
      zoningCode: 'GI1',
      isIndustrialZone: true,
      pm10AnnualMeanUgM3: 45,
    });
    assert.ok(pm10Flags.some((f) => f.category === 'air_quality_pm10' && f.severity === 'required'));
  });

  it('caches healthy upstream GIS and Valhalla bundle for 15 minutes while recomputing EIA, zoning, and caller metadata', async () => {
    clearIndustrialScorecardCache();

    let arcgisCalls = 0;
    let matrixCalls = 0;
    let contourCalls = 0;
    let gridCalls = 0;

    const countingFetch = (async (input: RequestInfo | URL) => {
      arcgisCalls += 1;
      const url = String(input);
      if (url.includes('ODP_SPLIT_12/FeatureServer/5')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: { LINE_NAME: 'Montague Rail Siding', CLASS: 'Freight' },
                geometry: { paths: [[[18.531, -33.892], [18.535, -33.895]]] },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('ODP_SPLIT_6/FeatureServer/8')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: { ROAD_NAME: 'Koeberg Road', ROAD_CLASS: 'Arterial' },
                geometry: { paths: [[[18.529, -33.889], [18.532, -33.891]]] },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('Air_Quality___Particulate_Matter')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: { STATION: 'Table View', PM10_AVG: 28.4, EXCEEDANCES: 2, PERIOD: '2022–2024' },
                geometry: { x: 18.50, y: -33.83 },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as typeof fetch;

    const routingProvider: NonNullable<IndustrialScorecardDependencies['routingProvider']> = {
      getTravelMatrix: async ({ targets }) => {
        matrixCalls += 1;
        return {
          status: 'available',
          costing: 'truck',
          networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
          entries: targets.map((t, idx) => ({
            targetId: t.id,
            durationMinutes: 12 + idx * 4,
            distanceKm: 6 + idx * 3,
          })),
        };
      },
      getFreightContours: async () => {
        contourCalls += 1;
        return {
          status: 'available',
          contours: {
            minutes15: { type: 'Feature', properties: { minutes: 15 }, geometry: SAMPLE_POLYGON },
            minutes30: { type: 'Feature', properties: { minutes: 30 }, geometry: SAMPLE_POLYGON },
            minutes45: { type: 'Feature', properties: { minutes: 45 }, geometry: SAMPLE_POLYGON },
            costing: 'truck',
            networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
          },
        };
      },
    };

    const gridCapacityFn = async () => {
      gridCalls += 1;
      return makeOfficialGridResult();
    };

    let currentMs = Date.parse('2026-12-30T10:00:00.000Z');
    const now = () => new Date(currentMs);

    const first = await evaluateIndustrialSitingScorecard(
      {
        parcelId: 'erf-cache-1',
        parcelSg26: 'SG-FIRST',
        coordinates: [18.53111, -33.89111],
        zoningCode: 'GI1',
        erfAreaSqm: 4000,
        proposedGeneratorMw: 0.5,
      },
      { fetchImpl: countingFetch, gridCapacityFn, routingProvider, now },
    );

    assert.equal(arcgisCalls, 3);
    assert.equal(matrixCalls, 1);
    assert.equal(contourCalls, 1);
    assert.equal(gridCalls, 1);
    assert.equal(first.parcelId, 'erf-cache-1');
    assert.equal(first.parcelSg26, 'SG-FIRST');
    assert.equal(first.eiaFlags.find((f) => f.category === 'backup_generator')?.severity, 'threshold_advisory');

    // Repeat within 15 minutes with different EIA inputs, zoning, parcelId, and parcelSg26
    currentMs += 10 * 60 * 1000;
    const second = await evaluateIndustrialSitingScorecard(
      {
        parcelId: 'erf-cache-2',
        parcelSg26: 'SG-SECOND',
        coordinates: [18.53114, -33.89114],
        zoningCode: 'GI2',
        erfAreaSqm: 6000,
        proposedGeneratorMw: 5.0,
        proposedFuelStorageM3: 150,
        proposedAmmoniaTonnes: 8.0,
      },
      { fetchImpl: countingFetch, gridCapacityFn, routingProvider, now },
    );

    assert.equal(arcgisCalls, 3, 'Repeat scorecard hit must issue 0 ArcGIS requests');
    assert.equal(matrixCalls, 1, 'Repeat scorecard hit must issue 0 Valhalla matrix requests');
    assert.equal(contourCalls, 1, 'Repeat scorecard hit must issue 0 Valhalla contour requests');
    assert.equal(gridCalls, 1, 'Repeat scorecard hit must issue 0 gridCapacityFn calls');
    assert.equal(second.parcelId, 'erf-cache-2');
    assert.equal(second.parcelSg26, 'SG-SECOND');
    assert.equal(second.grid.raw.parcelSg26, 'SG-SECOND');
    assert.equal(second.zoning.resolvedCode, 'GI2');
    assert.equal(second.zoning.erfAreaSqm, 6000);
    assert.equal(second.eiaFlags.find((f) => f.category === 'backup_generator')?.severity, 'required');
    assert.equal(second.eiaFlags.find((f) => f.category === 'bulk_fuel_storage')?.severity, 'required');
    assert.equal(second.eiaFlags.find((f) => f.category === 'ammonia_refrigeration')?.severity, 'required');

    // Different costing ('auto') uses a separate cache key
    await evaluateIndustrialSitingScorecard(
      {
        parcelId: 'erf-cache-3',
        coordinates: [18.53111, -33.89111],
        zoningCode: 'GI1',
        erfAreaSqm: 4000,
        costing: 'auto',
      },
      { fetchImpl: countingFetch, gridCapacityFn, routingProvider, now },
    );
    assert.equal(arcgisCalls, 6);
    assert.equal(matrixCalls, 2);
    assert.equal(contourCalls, 2);

    // Advance past 15-minute healthy TTL -> re-fetches
    currentMs += 5 * 60 * 1000 + 1;
    await evaluateIndustrialSitingScorecard(
      {
        parcelId: 'erf-cache-4',
        coordinates: [18.53111, -33.89111],
        zoningCode: 'GI1',
        erfAreaSqm: 4000,
      },
      { fetchImpl: countingFetch, gridCapacityFn, routingProvider, now },
    );
    assert.equal(arcgisCalls, 9);
    assert.equal(matrixCalls, 3);
    assert.equal(contourCalls, 3);
    clearIndustrialScorecardCache();
  });

  it('coalesces 3 concurrent identical scorecard requests into 3 ArcGIS and 2 Valhalla requests total', async () => {
    clearIndustrialScorecardCache();

    let arcgisCalls = 0;
    let matrixCalls = 0;
    let contourCalls = 0;

    const delayedFetch = (async (input: RequestInfo | URL) => {
      arcgisCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      const url = String(input);
      if (url.includes('Air_Quality___Particulate_Matter')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: { STATION: 'Table View', PM10_AVG: 24.0 },
                geometry: { x: 18.50, y: -33.83 },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          features: [
            {
              attributes: { NAME: 'Corridor' },
              geometry: { paths: [[[18.541, -33.881], [18.542, -33.882]]] },
            },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const routingProvider: NonNullable<IndustrialScorecardDependencies['routingProvider']> = {
      getTravelMatrix: async ({ targets }) => {
        matrixCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 15));
        return {
          status: 'available',
          costing: 'truck',
          networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
          entries: targets.map((t) => ({ targetId: t.id, durationMinutes: 15, distanceKm: 10 })),
        };
      },
      getFreightContours: async () => {
        contourCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 15));
        return {
          status: 'available',
          contours: {
            minutes15: { type: 'Feature', properties: { minutes: 15 }, geometry: SAMPLE_POLYGON },
            minutes30: { type: 'Feature', properties: { minutes: 30 }, geometry: SAMPLE_POLYGON },
            minutes45: { type: 'Feature', properties: { minutes: 45 }, geometry: SAMPLE_POLYGON },
            costing: 'truck',
            networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
          },
        };
      },
    };

    const now = () => new Date('2026-12-30T11:00:00.000Z');
    const deps = {
      fetchImpl: delayedFetch,
      gridCapacityFn: async () => makeOfficialGridResult(),
      routingProvider,
      now,
    };

    const [s1, s2, s3] = await Promise.all([
      evaluateIndustrialSitingScorecard(
        { parcelId: 'p-1', parcelSg26: 'SG-1', coordinates: [18.5412, -33.8812], zoningCode: 'GI1', erfAreaSqm: 3000 },
        deps,
      ),
      evaluateIndustrialSitingScorecard(
        { parcelId: 'p-2', parcelSg26: 'SG-2', coordinates: [18.5412, -33.8812], zoningCode: 'GI2', erfAreaSqm: 5000 },
        deps,
      ),
      evaluateIndustrialSitingScorecard(
        { parcelId: 'p-3', parcelSg26: 'SG-3', coordinates: [18.5412, -33.8812], zoningCode: 'RI', erfAreaSqm: 7000 },
        deps,
      ),
    ]);

    assert.equal(arcgisCalls, 3, '3 concurrent scorecard calls must issue exactly 3 ArcGIS requests');
    assert.equal(matrixCalls, 1, '3 concurrent scorecard calls must issue exactly 1 Valhalla matrix request');
    assert.equal(contourCalls, 1, '3 concurrent scorecard calls must issue exactly 1 Valhalla contour request');
    assert.equal(s1.parcelId, 'p-1');
    assert.equal(s2.parcelId, 'p-2');
    assert.equal(s3.parcelId, 'p-3');
    assert.equal(s1.zoning.resolvedCode, 'GI1');
    assert.equal(s2.zoning.resolvedCode, 'GI2');
    assert.equal(s3.zoning.resolvedCode, 'RI');
    clearIndustrialScorecardCache();
  });

  it('expires degraded scorecard entries after 30 seconds on GIS or Valhalla degradation and clears rejected in-flight entries', async () => {
    clearIndustrialScorecardCache();

    let arcgisCalls = 0;
    let routingDegraded = true;
    let shouldThrow = false;

    const healthyFetch = (async (input: RequestInfo | URL) => {
      arcgisCalls += 1;
      const url = String(input);
      if (url.includes('Air_Quality___Particulate_Matter')) {
        return new Response(
          JSON.stringify({
            features: [{ attributes: { STATION: 'Table View', PM10_AVG: 25 }, geometry: { x: 18.5, y: -33.83 } }],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          features: [{ attributes: { NAME: 'Line' }, geometry: { paths: [[[18.56, -33.86], [18.57, -33.87]]] } }],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const routingProvider: NonNullable<IndustrialScorecardDependencies['routingProvider']> = {
      getTravelMatrix: async ({ targets }) => {
        if (routingDegraded) {
          return { status: 'timeout', reason: 'Routing timed out.' };
        }
        return {
          status: 'available',
          costing: 'truck',
          networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
          entries: targets.map((t) => ({ targetId: t.id, durationMinutes: 14, distanceKm: 9 })),
        };
      },
      getFreightContours: async () => {
        if (routingDegraded) {
          return { status: 'unavailable', reason: 'Routing offline.' };
        }
        return {
          status: 'available',
          contours: {
            minutes15: { type: 'Feature', properties: { minutes: 15 }, geometry: SAMPLE_POLYGON },
            minutes30: { type: 'Feature', properties: { minutes: 30 }, geometry: SAMPLE_POLYGON },
            minutes45: { type: 'Feature', properties: { minutes: 45 }, geometry: SAMPLE_POLYGON },
            costing: 'truck',
            networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
          },
        };
      },
    };

    let currentMs = Date.parse('2026-12-30T12:00:00.000Z');
    const now = () => new Date(currentMs);
    const baseDeps = {
      fetchImpl: healthyFetch,
      gridCapacityFn: async () => {
        if (shouldThrow) throw new Error('grid exploded');
        return makeOfficialGridResult();
      },
      routingProvider,
      now,
    };

    const degraded = await evaluateIndustrialSitingScorecard(
      { parcelId: 'erf-deg', coordinates: [18.5611, -33.8611], zoningCode: 'GI2', erfAreaSqm: 5000 },
      baseDeps,
    );
    assert.equal(arcgisCalls, 3);
    assert.equal(degraded.freight.status, 'timeout');

    // Within 30s -> still cached
    routingDegraded = false;
    currentMs += 20_000;
    const stillDegraded = await evaluateIndustrialSitingScorecard(
      { parcelId: 'erf-deg', coordinates: [18.5611, -33.8611], zoningCode: 'GI2', erfAreaSqm: 5000 },
      baseDeps,
    );
    assert.equal(arcgisCalls, 3);
    assert.equal(stillDegraded.freight.status, 'timeout');

    // Past 30s -> expires and recovers
    currentMs += 11_000;
    const recovered = await evaluateIndustrialSitingScorecard(
      { parcelId: 'erf-deg', coordinates: [18.5611, -33.8611], zoningCode: 'GI2', erfAreaSqm: 5000 },
      baseDeps,
    );
    assert.equal(arcgisCalls, 6);
    assert.equal(recovered.freight.status, 'available');
    assert.deepEqual(recovered.freight.availableContourBandsMinutes, [15, 30, 45]);

    // Rejected in-flight call must not poison subsequent retries
    shouldThrow = true;
    await assert.rejects(
      () =>
        evaluateIndustrialSitingScorecard(
          { parcelId: 'erf-err', coordinates: [18.5711, -33.8711], zoningCode: 'GI2', erfAreaSqm: 5000 },
          baseDeps,
        ),
      /grid exploded/,
    );
    shouldThrow = false;
    const afterRetry = await evaluateIndustrialSitingScorecard(
      { parcelId: 'erf-err', coordinates: [18.5711, -33.8711], zoningCode: 'GI2', erfAreaSqm: 5000 },
      baseDeps,
    );
    assert.equal(afterRetry.freight.status, 'available');
    clearIndustrialScorecardCache();
  });
});
