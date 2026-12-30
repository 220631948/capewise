/**
 * ============================================================
 * FILE: src/services/planning/__tests__/municipalDisposalScreening.unit.test.ts
 * PURPOSE:
 *   Unit tests for municipal disposal parsing, filtering, on-demand single-parcel
 *   screening (matched, partial-failure, UNMATCHED_CADASTRE), live vs unavailable
 *   HousingSuitabilityService evaluation, and AddDealDialog pre-fill mapping.
 *
 * RESPONSIBILITIES:
 *   - Verify HousingSuitabilityService emits explicit unavailable status instead of
 *     hardcoded Retreat scores when live spatial context is absent
 *   - Verify HousingSuitabilityService scores live transit/parking/disposal context
 *   - Verify buildLocalBbox enforces EPSG:4326 and rejects [0,0] Null Island
 *   - Verify screenMunicipalDisposalParcel computes live bulk rights, UDZ eligibility,
 *     coctFY2025() rates, reserve price per bulk m², partial failure handling, and
 *     UNMATCHED_CADASTRE fallback
 *   - Verify buildDealInitialDataFromDisposal pre-fills AddDealDialog fields
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by tsx --test and auto-discovered CI test runner.
 *
 * KEY ELEMENTS:
 *   - HousingSuitabilityService.evaluateParcelSuitability
 *   - parseDisposalRow, filterDisposalRecords, buildLocalBbox
 *   - screenMunicipalDisposalParcel, buildDealInitialDataFromDisposal
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../HousingSuitabilityService
 *   - ../municipalDisposalService
 *   - ../../municipalRatesService
 *
 * DATA FLOW:
 *   Input: Deterministic disposal rows, mocked parcel/spatial resolvers
 *   Output: Verified screening metrics and deal pre-fill payload assertions
 *
 * CHANGE NOTES:
 *   - Created 2026-12-29 for municipal disposal screening verification.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HousingSuitabilityService,
  DEFAULT_HOUSING_WEIGHTS,
} from '../HousingSuitabilityService.ts';
import {
  parseDisposalRow,
  filterDisposalRecords,
  buildLocalBbox,
  screenMunicipalDisposalParcel,
  buildDealInitialDataFromDisposal,
} from '../municipalDisposalService.ts';
import { coctFY2025 } from '../../municipalRatesService.ts';
import type { ResolvedStatutoryParcel } from '../../../source_connectors/cctOpenDataClient.ts';
import type { OpenDatasetFeaturePayload, OpenDatasetItem } from '../../../types/openData.ts';

test('HousingSuitabilityService marks missing spatial criteria as unavailable instead of hardcoded Retreat constants', () => {
  const score = HousingSuitabilityService.evaluateParcelSuitability(
    {
      id: 'erf-5501',
      erfNumber: '5501',
      address: '10 Main Road, Woodstock',
      suburb: 'Woodstock',
      areaSqm: 1500,
      zoning: 'MU2',
      center: { lng: 18.445, lat: -33.927 },
    },
    DEFAULT_HOUSING_WEIGHTS
  );

  assert.equal(score.breakdown.length, 8);
  const byCriterion = new Map(score.breakdown.map((b) => [b.criterion, b]));

  for (const key of [
    'transportProximity',
    'socialInfrastructure',
    'environmentalSlopeSafety',
    'climateRiskBuffer',
    'spatialTransformationIndex',
  ] as const) {
    const item = byCriterion.get(key);
    assert.ok(item, `missing ${key}`);
    assert.equal(item.status, 'unavailable', `${key} must be unavailable without spatial context`);
    assert.equal(item.rawScore, 0, `${key} must not emit hardcoded Retreat score`);
    assert.equal(item.weightedScore, 0);
    assert.match(item.contributionNote, /Unavailable/i);
  }

  // With live spatial context provided, transport & disposal criteria score dynamically
  const liveScore = HousingSuitabilityService.evaluateParcelSuitability(
    {
      id: 'erf-5501',
      erfNumber: '5501',
      address: '10 Main Road, Woodstock',
      suburb: 'Woodstock',
      areaSqm: 1500,
      zoning: 'MU2',
      center: { lng: 18.445, lat: -33.927 },
    },
    DEFAULT_HOUSING_WEIGHTS,
    'disposal-test',
    {
      isMunicipalDisposal: true,
      disposalMethod: 'Public Auction',
      nearestTransitDistanceMeters: 320,
      nearestTransitStationName: 'Woodstock Station',
      transitStopsWithin800m: 3,
      parkingZone: 'PT2',
      inPriorityTransformationZone: true,
    }
  );

  const liveByCriterion = new Map(liveScore.breakdown.map((b) => [b.criterion, b]));
  assert.equal(liveByCriterion.get('publicLandFeasibility')?.rawScore, 95);
  assert.equal(liveByCriterion.get('transportProximity')?.status, 'favourable');
  assert.ok((liveByCriterion.get('transportProximity')?.rawScore ?? 0) >= 95);
  assert.equal(liveByCriterion.get('spatialTransformationIndex')?.status, 'favourable');
  assert.equal(liveByCriterion.get('climateRiskBuffer')?.status, 'unavailable');
});

test('parseDisposalRow and filterDisposalRecords filter by suburb, disposal method, price band, and search', () => {
  const rows = [
    parseDisposalRow(
      {
        OBJECTID: 1,
        ERF_NO: 'Erf 4421',
        SUBURB: 'Woodstock',
        DISPOSAL_METHOD: 'Public Auction',
        RESERVE_PRICE_ZAR: 'R 4,800,000',
      },
      0
    ),
    parseDisposalRow(
      {
        OBJECTID: 2,
        ERF_NO: '9912',
        SUBURB: 'Bellville',
        DISPOSAL_METHOD: 'Leasehold',
        RESERVE_PRICE_ZAR: null,
      },
      1
    ),
  ];

  assert.equal(rows[0].erfNumber, '4421');
  assert.equal(rows[0].reservePriceZar, 4_800_000);
  assert.equal(rows[1].reservePriceZar, null);

  const filtered = filterDisposalRecords(rows, {
    searchQuery: '4421',
    suburb: 'Woodstock',
    disposalMethod: 'Public Auction',
    priceBand: '1m_to_5m',
  });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, 'disposal-1');

  const unavailablePrice = filterDisposalRecords(rows, {
    searchQuery: '',
    suburb: 'all',
    disposalMethod: 'all',
    priceBand: 'unavailable',
  });
  assert.equal(unavailablePrice.length, 1);
  assert.equal(unavailablePrice[0].id, 'disposal-2');
});

test('buildLocalBbox rejects Null Island [0,0] and returns valid EPSG:4326 envelope', () => {
  assert.throws(() => buildLocalBbox([0, 0]), /Null Island/i);
  const [minLng, minLat, maxLng, maxLat] = buildLocalBbox([18.4241, -33.9249], 1000);
  assert.ok(minLng < 18.4241 && maxLng > 18.4241);
  assert.ok(minLat < -33.9249 && maxLat > -33.9249);
});

test('screenMunicipalDisposalParcel computes live bulk rights, UDZ, coctFY2025 rates, and deal pre-fill', async () => {
  const disposal = parseDisposalRow(
    {
      OBJECTID: 77,
      ERF_NO: '10442',
      SUBURB: 'Cape Town CBD',
      DISPOSAL_METHOD: 'Public Auction',
      RESERVE_PRICE_ZAR: 12_000_000,
    },
    0
  );

  const mockParcel: ResolvedStatutoryParcel = {
    parcelId: 'cct-10442',
    erfNumber: '10442',
    sg26Code: 'C01600070001044200000',
    suburb: 'Cape Town CBD',
    municipality: 'City of Cape Town',
    address: '14 Riebeek Street, Cape Town CBD',
    zoningCode: 'MU2',
    zoningDescription: 'Mixed Use 2 (MU2)',
    extentM2: 1000,
    municipalValuationZar: null,
    coordinates: [18.4241, -33.9249],
    center: { lng: 18.4241, lat: -33.9249 },
    provenance: 'live-cadastre',
    isDemoFixture: false,
    sourceLabel: 'City of Cape Town Open Data Portal (Live Cadastre)',
  };

  const mockQueryGeoJson = async (dataset: OpenDatasetItem): Promise<OpenDatasetFeaturePayload> => {
    if (dataset.id === 'cct-myciti-stations') {
      return {
        datasetId: dataset.id,
        datasetTitle: dataset.title,
        featureCollection: {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.425, -33.9235] },
              properties: { STOP_NAME: 'Civic Centre Station' },
            },
          ],
        },
        fetchedAt: new Date().toISOString(),
        recordCount: 1,
        geometryType: 'point',
        color: dataset.color,
      };
    }
    return {
      datasetId: dataset.id,
      datasetTitle: dataset.title,
      featureCollection: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: {
              type: 'Polygon',
              coordinates: [
                [
                  [18.42, -33.93],
                  [18.43, -33.93],
                  [18.43, -33.92],
                  [18.42, -33.92],
                  [18.42, -33.93],
                ],
              ],
            },
            properties: { ZONE_NAME: 'CBD PT2 Core', TARIFF_TIER: 'PT2' },
          },
        ],
      },
      fetchedAt: new Date().toISOString(),
      recordCount: 1,
      geometryType: 'polygon',
      color: dataset.color,
    };
  };

  const result = await screenMunicipalDisposalParcel(disposal, {
    resolveParcelFn: async () => mockParcel,
    queryGeoJsonFn: mockQueryGeoJson,
  });

  assert.equal(result.matchStatus, 'MATCHED');
  assert.equal(result.partialFailures.length, 0);
  assert.equal(result.parking.zone, 'PT2');
  assert.equal(result.transit.status, 'available');
  assert.equal(result.transit.nearestStationName, 'Civic Centre Station');
  assert.ok(result.developmentRights);
  // MU2 floorFactor = 4.0 * 1000 m² = 4000 m² permissible GFA
  assert.equal(result.developmentRights.maxGfaSqm, 4000);
  assert.equal(result.developmentRights.parkingStandard.zone, 'PT2');
  // Reserve price R12,000,000 / 4,000 m² = R3,000 / bulk m²
  assert.equal(result.reservePricePerBulkSqmZar, 3000);
  assert.ok(result.udzEligibility);
  assert.equal(result.udzEligibility.isEligible, true);

  // Rates must strictly match coctFY2025()
  const expectedRates = coctFY2025(12_000_000, 'MU2');
  assert.equal(
    result.municipalRates?.monthlyPropertyRatesZar,
    expectedRates.monthlyPropertyRatesZar
  );

  // AddDealDialog pre-fill mapping
  const initialData = buildDealInitialDataFromDisposal(disposal, result);
  assert.equal(initialData.parcelId, 'cct-10442');
  assert.equal(initialData.erfNumber, '10442');
  assert.equal(initialData.value, 12_000_000);
  assert.equal(initialData.zoningCode, 'MU2');
  assert.deepEqual(initialData.coordinates, [18.4241, -33.9249]);
  assert.match(initialData.notes ?? '', /Public Auction/);
  assert.match(initialData.notes ?? '', /R 3[,\s\u00A0]000/);
});

test('screenMunicipalDisposalParcel handles partial spatial failure and UNMATCHED_CADASTRE cleanly', async () => {
  const disposal = parseDisposalRow(
    {
      OBJECTID: 88,
      ERF_NO: '999999',
      SUBURB: 'Unknown Suburb',
      DISPOSAL_METHOD: 'Closed Tender',
      RESERVE_PRICE_ZAR: 2_500_000,
    },
    0
  );

  const unmatched = await screenMunicipalDisposalParcel(disposal, {
    resolveParcelFn: async () => null,
  });

  assert.equal(unmatched.matchStatus, 'UNMATCHED_CADASTRE');
  assert.equal(unmatched.developmentRights, null);
  assert.equal(unmatched.udzEligibility, null);
  assert.equal(unmatched.municipalRates, null);
  assert.equal(unmatched.reservePricePerBulkSqmZar, null);
  assert.equal(unmatched.suitabilityScore, null);

  // Partial failure when MyCiTi stations query throws
  const partial = await screenMunicipalDisposalParcel(disposal, {
    resolveParcelFn: async () => ({
      parcelId: 'cct-88',
      erfNumber: '999999',
      sg26Code: null,
      suburb: 'Goodwood',
      municipality: 'City of Cape Town',
      address: 'Erf 999999, Goodwood',
      zoningCode: 'GR4',
      zoningDescription: 'General Residential 4',
      extentM2: 800,
      municipalValuationZar: null,
      coordinates: [18.55, -33.9],
      center: { lng: 18.55, lat: -33.9 },
      provenance: 'live-cadastre',
      isDemoFixture: false,
      sourceLabel: 'Live Cadastre',
    }),
    queryGeoJsonFn: async (dataset) => {
      if (dataset.id === 'cct-myciti-stations') {
        throw new Error('Upstream timeout');
      }
      return {
        datasetId: dataset.id,
        datasetTitle: dataset.title,
        featureCollection: { type: 'FeatureCollection', features: [] },
        fetchedAt: new Date().toISOString(),
        recordCount: 0,
        geometryType: 'polygon',
        color: dataset.color,
      };
    },
  });

  assert.equal(partial.matchStatus, 'MATCHED');
  assert.equal(partial.partialFailures.length, 1);
  assert.equal(partial.transit.status, 'unavailable');
  assert.ok(partial.developmentRights, 'bulk rights still computed despite MyCiTi partial failure');
});
