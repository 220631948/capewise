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
 *   - Verify screenMunicipalDisposalParcel computes live bulk rights (allowlisted DMS zones),
 *     UDZ eligibility, FY2026/27 computeCoctRates() strictly from municipalValuationZar,
 *     reserve price per bulk m², public-zone blocking (OS2, TR2, CO1, UT), partial failure
 *     handling, and UNMATCHED_CADASTRE fallback
 *   - Verify buildDealInitialDataFromDisposal pre-fills AddDealDialog fields with ESTIMATED
 *     MATR tier and UNAVAILABLE valuationTier when GV roll valuation is missing
 *   - Verify MunicipalDisposalsPanel.tsx copy reflects FY2026/27 labels with no FY2025 leaks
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
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../HousingSuitabilityService
 *   - ../municipalDisposalService
 *   - ../../municipalRatesService
 *
 * DATA FLOW:
 *   Input: Deterministic disposal rows, mocked parcel/spatial resolvers
 *   Output: Verified screening metrics and deal pre-fill payload assertions
 *
 * CHANGE NOTES:
 *   - Updated 2026-12-29: Switched assertions from coctFY2025()/reserve-price fallback to
 *     computeCoctRates() FY2026/27 on GV roll valuation, added public-zone bulk guard tests,
 *     MATR ESTIMATED and valuationTier provenance tests, and panel label assertions.
 *   - Created 2026-12-29 for municipal disposal screening verification.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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
import { computeCoctRates } from '../../municipalRatesService.ts';
import { DataConfidenceTier } from '../../../types/confidence.ts';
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

test('screenMunicipalDisposalParcel computes live bulk rights, UDZ, FY2026/27 computeCoctRates on GV roll value, and deal pre-fill', async () => {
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
    municipalValuationZar: 10_500_000,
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

  // Rates must strictly match FY2026/27 post-SAPOA computeCoctRates() on GV roll municipalValuationZar (NOT reservePriceZar)
  const expectedRates = computeCoctRates({
    marketValueZar: 10_500_000,
    category: 'commercial',
  });
  assert.equal(result.municipalRates?.monthlyRatesZar, expectedRates.monthlyRatesZar);
  assert.equal(result.municipalRates?.taxYear, '2026_27_POST_SAPOA');
  assert.equal(result.municipalRates?.category, 'commercial');

  // AddDealDialog pre-fill mapping
  const initialData = buildDealInitialDataFromDisposal(disposal, result);
  assert.equal(initialData.parcelId, 'cct-10442');
  assert.equal(initialData.erfNumber, '10442');
  assert.equal(initialData.value, 12_000_000);
  assert.equal(initialData.zoningCode, 'MU2');
  assert.deepEqual(initialData.coordinates, [18.4241, -33.9249]);
  assert.equal(initialData.valuationTier, DataConfidenceTier.VERIFIED);
  const matrFinding = initialData.spatialFindings?.find((f) => f.title === 'Municipal Land Disposal (MATR)');
  assert.ok(matrFinding, 'MATR finding must be present');
  assert.equal(matrFinding.tier, DataConfidenceTier.ESTIMATED);
  assert.match(matrFinding.details, /MFMA Section 14\(2\)/);
  assert.match(matrFinding.details, /MATR 2008/);
  assert.match(initialData.notes ?? '', /Public Auction/);
  assert.match(initialData.notes ?? '', /R 3[,\s\u00A0]000/);
});

test('screenMunicipalDisposalParcel returns null rates and UNAVAILABLE valuationTier when GV roll valuation is missing or zero', async () => {
  const disposal = parseDisposalRow(
    {
      OBJECTID: 78,
      ERF_NO: '10443',
      SUBURB: 'Cape Town CBD',
      DISPOSAL_METHOD: 'Public Auction',
      RESERVE_PRICE_ZAR: 12_000_000,
    },
    0
  );

  const emptyGeoJson = async (dataset: OpenDatasetItem): Promise<OpenDatasetFeaturePayload> => ({
    datasetId: dataset.id,
    datasetTitle: dataset.title,
    featureCollection: { type: 'FeatureCollection', features: [] },
    fetchedAt: new Date().toISOString(),
    recordCount: 0,
    geometryType: 'point',
    color: dataset.color,
  });

  for (const valuation of [null, 0] as const) {
    const result = await screenMunicipalDisposalParcel(disposal, {
      resolveParcelFn: async () => ({
        parcelId: 'cct-10443',
        erfNumber: '10443',
        sg26Code: null,
        suburb: 'Cape Town CBD',
        municipality: 'City of Cape Town',
        address: '16 Riebeek Street, Cape Town CBD',
        zoningCode: 'GB1',
        zoningDescription: 'General Business 1',
        extentM2: 1000,
        municipalValuationZar: valuation,
        coordinates: [18.4241, -33.9249],
        center: { lng: 18.4241, lat: -33.9249 },
        provenance: 'live-cadastre',
        isDemoFixture: false,
        sourceLabel: 'Live Cadastre',
      }),
      queryGeoJsonFn: emptyGeoJson,
    });

    assert.equal(
      result.municipalRates,
      null,
      `municipalRates must be null when municipalValuationZar is ${String(valuation)} even with reservePriceZar set`
    );

    const initialData = buildDealInitialDataFromDisposal(disposal, result);
    assert.equal(
      initialData.valuationTier,
      DataConfidenceTier.UNAVAILABLE,
      `valuationTier must be UNAVAILABLE when municipalValuationZar is ${String(valuation)}`
    );
    const matrFinding = initialData.spatialFindings?.find((f) => f.title === 'Municipal Land Disposal (MATR)');
    assert.equal(matrFinding?.tier, DataConfidenceTier.ESTIMATED);
  }
});

test('screenMunicipalDisposalParcel blocks public and unlisted zones (OS2, TR2, CO1, UT, AG) from fallback bulk rights and rates', async () => {
  const disposal = parseDisposalRow(
    {
      OBJECTID: 79,
      ERF_NO: '20500',
      SUBURB: 'Woodstock',
      DISPOSAL_METHOD: 'Closed Tender',
      RESERVE_PRICE_ZAR: 5_000_000,
    },
    0
  );

  const emptyGeoJson = async (dataset: OpenDatasetItem): Promise<OpenDatasetFeaturePayload> => ({
    datasetId: dataset.id,
    datasetTitle: dataset.title,
    featureCollection: { type: 'FeatureCollection', features: [] },
    fetchedAt: new Date().toISOString(),
    recordCount: 0,
    geometryType: 'point',
    color: dataset.color,
  });

  for (const blockedZone of ['OS2', 'TR2', 'CO1', 'UT', 'AG'] as const) {
    const result = await screenMunicipalDisposalParcel(disposal, {
      resolveParcelFn: async () => ({
        parcelId: `cct-${blockedZone}`,
        erfNumber: '20500',
        sg26Code: null,
        suburb: 'Woodstock',
        municipality: 'City of Cape Town',
        address: 'Erf 20500, Woodstock',
        zoningCode: blockedZone,
        zoningDescription: blockedZone,
        extentM2: 1000,
        municipalValuationZar: 4_000_000,
        coordinates: [18.445, -33.927],
        center: { lng: 18.445, lat: -33.927 },
        provenance: 'live-cadastre',
        isDemoFixture: false,
        sourceLabel: 'Live Cadastre',
      }),
      queryGeoJsonFn: emptyGeoJson,
    });

    assert.equal(result.matchStatus, 'MATCHED');
    assert.equal(result.developmentRights, null, `${blockedZone} must not fabricate fallback developmentRights`);
    assert.equal(
      result.reservePricePerBulkSqmZar,
      null,
      `${blockedZone} must not compute reservePricePerBulkSqmZar`
    );
    assert.equal(
      result.municipalRates,
      null,
      `${blockedZone} lacks a mappable rating category and must return municipalRates: null`
    );

    const initialData = buildDealInitialDataFromDisposal(disposal, result);
    const bulkFinding = initialData.spatialFindings?.find((f) => f.title.startsWith('DMS Bulk Rights'));
    assert.equal(bulkFinding, undefined, `${blockedZone} must not export DMS Bulk Rights finding`);
  }
});

test('MunicipalDisposalsPanel displays FY2026/27 labels and Requires GV roll valuation & zoning without legacy FY2025 copy', () => {
  const panelPath = path.resolve(
    process.cwd(),
    'src/components/planning/MunicipalDisposalsPanel.tsx'
  );
  const source = fs.readFileSync(panelPath, 'utf8');

  assert.match(source, /Est\. Monthly Rates \(FY2026\/27\)/);
  assert.match(source, /Requires GV roll valuation & zoning/);
  assert.match(source, /FY2026\/27 post-SAPOA/);
  assert.doesNotMatch(source, /FY2025/);
  assert.doesNotMatch(source, /Requires reserve price & zoning/);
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
