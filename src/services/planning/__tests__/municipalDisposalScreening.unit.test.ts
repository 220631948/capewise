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
 *     FY2026/27 post-SAPOA computeCoctRates() rates strictly on GV roll values,
 *     fail-closed missing GV roll handling, public-zone suppression (OS2/TR2/CO1/UT),
 *     statutory gate tracking, partial failure handling, and UNMATCHED_CADASTRE fallback
 *   - Verify buildDealInitialDataFromDisposal pre-fills AddDealDialog fields with accurate
 *     confidence tiers and verify Deal Memo PDF rendering via buildDealMemoPdfBytes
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
 *   - 2026-12-29: Updated for fail-closed municipal disposal underwriting (FY2026/27
 *     post-SAPOA tariffs, GV roll separation, public-zone bulk suppression, MFMA s14 /
 *     MATR statutory gates, and Deal Memo PDF verification).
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
import { DevelopmentRightsService } from '../DevelopmentRightsService.ts';
import { computeCoctRates } from '../../municipalRatesService.ts';
import { buildDealMemoPdfBytes } from '../../pdf/dealMemoPdfBuilder.ts';
import { DataConfidenceTier } from '../../../types/confidence.ts';
import type { DealRecord } from '../../../types/domain.ts';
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
  assert.equal(rows[0].statutoryGates.mfmaSection14CouncilDetermination, 'unverified');
  assert.equal(rows[0].statutoryGates.councilResolutionRef, null);
  assert.equal(rows[0].statutoryGates.matrPublicParticipation, 'unverified');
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

test('screenMunicipalDisposalParcel uses FY2026/27 computeCoctRates() strictly on GV roll valuation and fails closed when GV roll is missing', async () => {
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

  const baseParcel: ResolvedStatutoryParcel = {
    parcelId: 'cct-10442',
    erfNumber: '10442',
    sg26Code: 'C01600070001044200000',
    suburb: 'Cape Town CBD',
    municipality: 'City of Cape Town',
    address: '14 Riebeek Street, Cape Town CBD',
    zoningCode: 'MU2',
    zoningDescription: 'Mixed Use 2 (MU2)',
    extentM2: 1000,
    municipalValuationZar: 12_000_000,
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

  // Case A: Verified GV roll valuation R12,000,000 on MU2 -> FY2026/27 post-SAPOA R16,910/mo
  const resultWithGv = await screenMunicipalDisposalParcel(disposal, {
    resolveParcelFn: async () => baseParcel,
    queryGeoJsonFn: mockQueryGeoJson,
  });

  assert.equal(resultWithGv.matchStatus, 'MATCHED');
  assert.equal(resultWithGv.partialFailures.length, 0);
  assert.equal(resultWithGv.parking.zone, 'PT2');
  assert.equal(resultWithGv.transit.status, 'available');
  assert.equal(resultWithGv.transit.nearestStationName, 'Civic Centre Station');
  assert.ok(resultWithGv.developmentRights);
  assert.equal(resultWithGv.developmentRights.rightsSource, 'statutory_dms');
  assert.equal(resultWithGv.developmentRights.requiresRezoning, false);
  // MU2 floorFactor = 4.0 * 1000 m² = 4000 m² permissible GFA
  assert.equal(resultWithGv.developmentRights.maxGfaSqm, 4000);
  assert.equal(resultWithGv.developmentRights.parkingStandard.zone, 'PT2');
  // Reserve price R12,000,000 / 4,000 m² = R3,000 / bulk m²
  assert.equal(resultWithGv.reservePricePerBulkSqmZar, 3000);
  assert.ok(resultWithGv.udzEligibility);
  assert.equal(resultWithGv.udzEligibility.isEligible, true);

  // Rates must strictly match FY2026/27 post-SAPOA computeCoctRates() (R16,910/mo)
  const expectedRates = computeCoctRates({
    marketValueZar: 12_000_000,
    category: 'commercial',
    includeFixedUtilities: false,
  });
  assert.equal(expectedRates.monthlyRatesZar, 16_910);
  assert.equal(resultWithGv.municipalRates?.monthlyRatesZar, 16_910);
  assert.equal(resultWithGv.municipalRates?.taxYear, '2026_27_POST_SAPOA');
  assert.equal(resultWithGv.municipalValuationZar, 12_000_000);

  const initialDataWithGv = buildDealInitialDataFromDisposal(disposal, resultWithGv);
  assert.equal(initialDataWithGv.parcelId, 'cct-10442');
  assert.equal(initialDataWithGv.erfNumber, '10442');
  assert.equal(initialDataWithGv.value, 12_000_000);
  assert.equal(initialDataWithGv.zoningCode, 'MU2');
  assert.equal(initialDataWithGv.valuationTier, DataConfidenceTier.VERIFIED);
  assert.equal(initialDataWithGv.isMunicipalDisposal, true);
  assert.equal(initialDataWithGv.requiresPublicZoneRezoning, false);
  assert.deepEqual(initialDataWithGv.coordinates, [18.4241, -33.9249]);
  assert.match(initialDataWithGv.notes ?? '', /Public Auction/);
  assert.match(initialDataWithGv.notes ?? '', /R 3[,\s\u00A0]000/);

  // MATR finding must be ESTIMATED (not VERIFIED) when MFMA s14 / MATR gates are unverified
  const matrFinding = initialDataWithGv.spatialFindings?.find((f) =>
    f.id.startsWith('matr-disposal-')
  );
  assert.ok(matrFinding);
  assert.equal(matrFinding.tier, DataConfidenceTier.ESTIMATED);

  // Case B: Missing GV roll valuation (null) with R12M reserve price -> fail closed
  const resultWithoutGv = await screenMunicipalDisposalParcel(disposal, {
    resolveParcelFn: async () => ({
      ...baseParcel,
      municipalValuationZar: null,
    }),
    queryGeoJsonFn: mockQueryGeoJson,
  });

  assert.equal(resultWithoutGv.municipalValuationZar, null);
  assert.equal(
    resultWithoutGv.municipalRates,
    null,
    'Must not substitute auction reservePriceZar into municipal rates when GV roll is null'
  );

  const initialDataWithoutGv = buildDealInitialDataFromDisposal(disposal, resultWithoutGv);
  assert.equal(
    initialDataWithoutGv.valuationTier,
    DataConfidenceTier.UNAVAILABLE,
    'valuationTier must be UNAVAILABLE when GV roll valuation is missing'
  );
  assert.equal(initialDataWithoutGv.isMunicipalDisposal, true);
});

test('screenMunicipalDisposalParcel blocks public-zone fallback bulk for OS2, TR2, CO1, and UT and renders clean Deal Memo PDF', async () => {
  const emptyGeoJson = async (dataset: OpenDatasetItem): Promise<OpenDatasetFeaturePayload> => ({
    datasetId: dataset.id,
    datasetTitle: dataset.title,
    featureCollection: { type: 'FeatureCollection', features: [] },
    fetchedAt: new Date().toISOString(),
    recordCount: 0,
    geometryType: 'polygon',
    color: dataset.color,
  });

  for (const publicZone of ['OS2', 'TR2', 'CO1', 'UT'] as const) {
    const disposal = parseDisposalRow(
      {
        OBJECTID: 200,
        ERF_NO: `500-${publicZone}`,
        SUBURB: 'Rondebosch',
        DISPOSAL_METHOD: 'Public Auction',
        RESERVE_PRICE_ZAR: 5_000_000,
        ZONING_CODE: publicZone,
      },
      0
    );

    const result = await screenMunicipalDisposalParcel(disposal, {
      resolveParcelFn: async () => ({
        parcelId: `cct-500-${publicZone}`,
        erfNumber: `500-${publicZone}`,
        sg26Code: null,
        suburb: 'Rondebosch',
        municipality: 'City of Cape Town',
        address: `Erf 500-${publicZone}, Rondebosch`,
        zoningCode: publicZone,
        zoningDescription: publicZone,
        extentM2: 1000,
        municipalValuationZar: null,
        coordinates: [18.47, -33.96],
        center: { lng: 18.47, lat: -33.96 },
        provenance: 'live-cadastre',
        isDemoFixture: false,
        sourceLabel: 'Live Cadastre',
      }),
      queryGeoJsonFn: emptyGeoJson,
    });

    assert.ok(result.developmentRights, `${publicZone} should return structured DevelopmentRightsResult`);
    assert.equal(result.developmentRights.requiresRezoning, true, `${publicZone} must require rezoning`);
    assert.equal(result.developmentRights.maxGfaSqm, 0, `${publicZone} must have zero developable GFA`);
    assert.equal(result.reservePricePerBulkSqmZar, null, `${publicZone} must omit reserve/bulk m²`);
    assert.equal(result.statutoryGates.publicPlaceClosureStatus, 'unverified');

    const initialData = buildDealInitialDataFromDisposal(disposal, result);
    assert.equal(initialData.requiresPublicZoneRezoning, true);
    assert.equal(initialData.valuationTier, DataConfidenceTier.UNAVAILABLE);

    const bulkFindings = (initialData.spatialFindings ?? []).filter((f) =>
      f.title.includes('DMS Bulk Rights')
    );
    assert.equal(bulkFindings.length, 0, `${publicZone} must emit zero DMS Bulk Rights findings`);

    const rezoningFinding = (initialData.spatialFindings ?? []).find(
      (f) => f.title === 'Rezoning Required (Public Zone)'
    );
    assert.ok(rezoningFinding, `${publicZone} must emit Rezoning Required (Public Zone) finding`);
    assert.equal(rezoningFinding.tier, DataConfidenceTier.UNAVAILABLE);

    if (publicZone === 'OS2') {
      // Verify Deal Memo PDF builder renders downgraded pills, statutory gates, and checklists cleanly
      const dealForPdf: DealRecord = {
        id: 'deal-os2-pdf-test',
        ownerUid: 'test-user',
        parcelId: initialData.parcelId || 'cct-500-OS2',
        erfNumber: initialData.erfNumber,
        projectName: initialData.projectName,
        address: initialData.address,
        zoningCode: initialData.zoningCode,
        stage: 'lead',
        priority: 'Medium',
        value: initialData.value,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        evidenceDossier: {
          snapshotVersion: '1.0',
          capturedAt: new Date().toISOString(),
          capturedByUid: 'analyst',
          parcelId: initialData.parcelId || 'cct-500-OS2',
          erfNumber: initialData.erfNumber,
          address: initialData.address,
          areaSqm: initialData.areaSqm,
          areaTier: initialData.areaTier,
          statutoryUnderwriting: {
            valuationZar: 0,
            valuationTier: DataConfidenceTier.UNAVAILABLE,
            rateFactor: 0,
            taxableValuationZar: 0,
            rebateDeductionZar: 0,
            monthlyRatesZar: 0,
            fixedWaterTariffZar: 0,
            fixedElectricityServiceZar: 0,
            fixedRefuseChargeZar: 0,
            totalMonthlyMunicipalCostZar: 0,
            formulaReference: 'FY2026/27 post-SAPOA (GV roll required)',
            fiscalYear: 'FY2026/27',
          },
          spatialFindings: initialData.spatialFindings ?? [],
          dueDiligenceChecklist: [
            {
              id: 'dd-1',
              title: 'Municipal Valuation Roll Verification',
              category: 'statutory',
              status: 'pending',
              notes: 'GV roll valuation missing.',
              requiredForStage: 'site_analysis',
            },
            {
              id: 'dd-2',
              title: 'MFMA Section 14(2) & MATR Approval Verification',
              category: 'statutory',
              status: 'pending',
              notes: 'Confirm MFMA s14(2) Council determination and MATR 2008 public participation.',
              requiredForStage: 'due_diligence',
            },
            {
              id: 'dd-3',
              title: 'Public Place Closure & Rezoning Audit',
              category: 'legal',
              status: 'pending',
              notes: 'Verify public-place closure and rezoning pathway for OS2.',
              requiredForStage: 'site_analysis',
            },
          ],
        },
      };

      const pdfBytes = await buildDealMemoPdfBytes({ deal: dealForPdf });
      assert.ok(pdfBytes instanceof Uint8Array && pdfBytes.byteLength > 1000);
      assert.equal(Buffer.from(pdfBytes.slice(0, 5)).toString('ascii'), '%PDF-');
    }
  }

  // Backward compatibility check for standard DMS zones (SR1, GR4, GB1, MU2)
  for (const stdZone of ['SR1', 'GR4', 'GB1', 'MU2'] as const) {
    const rights = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: stdZone,
      erfAreaSqm: 1000,
    });
    assert.equal(rights.rightsSource, 'statutory_dms', `${stdZone} must remain statutory_dms`);
    assert.equal(rights.requiresRezoning, false, `${stdZone} must not require rezoning`);
    assert.ok(rights.maxGfaSqm > 0, `${stdZone} must preserve positive maxGfaSqm`);
  }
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
