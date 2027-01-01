import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertValidAssemblyGeometries,
  calculateBlendedAsIsBulk,
  calculateDevelopmentProforma,
  calculateScenarioBulk,
  computeScenarioComparison,
  createDefaultProformaInputs,
  estimateAssemblyDevelopmentCharges,
  generateStatutoryFeasibility,
  getDefaultSalesRatePerSqm,
  mergeParcelGeometries,
} from '../src/services/siteAssemblyService.ts';
import {
  COCT_DMS_ZONING_OPTIONS,
  getZoningDetails,
} from '../src/utils/zoningLookup.ts';
import {
  buildZoningEnvelopeFromCode,
  enrichDealWithStructuredZoning,
} from '../src/components/deals/dealZoningUtils.ts';
import {
  dmsScheduleRepository,
  REQUIRED_DMS_ZONE_CODES,
} from '../src/services/permitwise/DmsScheduleRepository.ts';
import { DevelopmentChargesService } from '../src/services/planning/DevelopmentChargesService.ts';
import type { AssembledParcel } from '../src/types/siteAssembly.ts';

describe('Multi-Parcel Site Assembly Feasibility (PBI-009)', () => {
  const mockParcel1: AssembledParcel = {
    id: 'p1',
    erfNumber: '1001',
    suburb: 'Claremont',
    municipality: 'City of Cape Town',
    areaSqm: 500,
    currentZoning: 'SR1',
    currentValuationZar: 2500000,
    geometry: {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.46, -33.98],
            [18.47, -33.98],
            [18.47, -33.99],
            [18.46, -33.99],
            [18.46, -33.98],
          ],
        ],
      },
      properties: {},
    },
  };

  const mockParcel2: AssembledParcel = {
    id: 'p2',
    erfNumber: '1002',
    suburb: 'Claremont',
    municipality: 'City of Cape Town',
    areaSqm: 500,
    currentZoning: 'GB1',
    currentValuationZar: 4500000,
    geometry: {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.47, -33.98],
            [18.48, -33.98],
            [18.48, -33.99],
            [18.47, -33.99],
            [18.47, -33.98],
          ],
        ],
      },
      properties: {},
    },
  };

  it('calculates weighted blended FAR across parcels with differing zonings using canonical DMS envelopes', () => {
    const result = calculateBlendedAsIsBulk([mockParcel1, mockParcel2]);

    assert.equal(result.zoningCode, 'BLENDED');
    // SR1 (500m² -> CoCT MPBL Item 22 >350-650m² band, FF 1.0 = 500m²) + GB1 (500m² * 1.5 FAR = 750m²) = 1,250m² total GLA
    assert.equal(result.permissibleGlaSqm, 1250);
    // 1250 / 1000 = 1.25 blended FAR
    assert.equal(result.blendedFar, 1.25);
    assert.equal(result.far, 1.25);
    assert.ok(result.permissibleGlaSqm > 0);
    assert.ok(result.monthlyRatesZar > 0);
  });

  it('does not default empty parcel arrays to SR1 in calculateBlendedAsIsBulk', () => {
    const empty = calculateBlendedAsIsBulk([]);
    assert.equal(empty.zoningCode, 'NONE');
    assert.equal(empty.far, 0);
    assert.equal(empty.permissibleGlaSqm, 0);
    assert.equal(empty.estimatedResidentialUnits, 0);
    assert.equal(empty.requiredParkingBays, 0);
  });

  it('resolves canonical MU2 and GB7 bulk envelopes and DMS-derived parking bays without SR1 fallback', () => {
    const mu2 = calculateScenarioBulk(1000, 'MU2');
    assert.equal(mu2.zoningCode, 'MU2');
    assert.equal(mu2.far, 4.0);
    assert.equal(mu2.maxHeightMeters, 25.0);
    assert.equal(mu2.maxCoveragePercent, 100);
    assert.equal(mu2.permissibleGlaSqm, 4000);
    // MU2 DMS parkingRules.standardRatio = 1.0 bay/unit
    assert.equal(mu2.requiredParkingBays, mu2.estimatedResidentialUnits);

    const gb7 = calculateScenarioBulk(1000, 'GB7');
    assert.equal(gb7.zoningCode, 'GB7');
    assert.equal(gb7.far, 12.0);
    assert.equal(gb7.maxHeightMeters, 60.0);
    assert.equal(gb7.maxCoveragePercent, 100);
    assert.equal(gb7.permissibleGlaSqm, 12000);
    // GB7 DMS parkingRules.standardRatio = 0.75 bays per 100m² GLA -> ceil(120 * 0.75) = 90
    assert.equal(gb7.requiredParkingBays, 90);
  });

  it('keeps zoningLookup, COCT_DMS_ZONING_OPTIONS, and dealZoningUtils in parity with coct-dms-2015.json for all 27 zones including GR4, GB3, MU1, MU2, GB7', () => {
    assert.equal(COCT_DMS_ZONING_OPTIONS.length, REQUIRED_DMS_ZONE_CODES.length);

    for (const [code, expectedFar] of [
      ['GR4', '1.5'],
      ['GB3', '2.0'],
      ['MU1', '1.5'],
      ['MU2', '4.0'],
      ['GB7', '12.0'],
    ] as const) {
      const repoRules = dmsScheduleRepository.getZoneRules(code)!;
      const details = getZoningDetails(code);
      assert.equal(details.code, code);
      assert.equal(details.far, expectedFar);
      assert.equal(parseFloat(details.far), repoRules.maxFloorFactor);
      assert.equal(parseFloat(details.maxHeight), repoRules.maxHeightM);
      assert.equal(parseFloat(details.maxCoverage), repoRules.maxCoveragePct);

      const envelope = buildZoningEnvelopeFromCode(code);
      assert.ok(envelope);
      assert.equal(envelope.floorFactor, repoRules.maxFloorFactor);

      const enriched = enrichDealWithStructuredZoning({
        id: `deal-${code}`,
        parcelId: 'Erf 100',
        projectName: `Test ${code}`,
        stage: 'lead',
        value: 5_000_000,
        zoningCode: code,
        ownerUid: 'u1',
        createdAt: '2026-12-30T00:00:00.000Z',
        updatedAt: '2026-12-30T00:00:00.000Z',
      });
      assert.equal(enriched.floorFactor, repoRules.maxFloorFactor);
    }
  });

  it('auto-estimates non-zero FY 2025/26 MPBL Item 139 Development Charges when proposed demand exceeds baseline', () => {
    const asIs = calculateBlendedAsIsBulk([mockParcel1, mockParcel2]);
    const proposedMu2 = calculateScenarioBulk(1000, 'MU2');
    const dcEstimate = estimateAssemblyDevelopmentCharges(asIs, proposedMu2);

    assert.ok(dcEstimate.netPayableZar > 0, 'Net payable DC must be > 0 for MU2 rezoning lift');
    assert.equal(dcEstimate.financialYear, 'FY 2025/26');
    assert.ok(dcEstimate.statutoryReference.includes('Item 139'));

    const defaults = createDefaultProformaInputs([mockParcel1, mockParcel2], 'MU2');
    assert.equal(defaults.developmentChargesZar, Math.round(dcEstimate.netPayableZar));
    assert.ok(defaults.developmentChargesZar > 0);

    // Same-zone zero-lift scenario should floor DC at 0
    const sr1AsIs = calculateScenarioBulk(500, 'SR1');
    const sr1Proposed = calculateScenarioBulk(500, 'SR1');
    const zeroLiftDc = estimateAssemblyDevelopmentCharges(sr1AsIs, sr1Proposed);
    assert.equal(zeroLiftDc.netPayableZar, 0);

    // Direct parity check against DevelopmentChargesService for GB7 commercial rezoning from SR1
    const gb7Proposed = calculateScenarioBulk(500, 'GB7');
    const gb7Dc = estimateAssemblyDevelopmentCharges(sr1AsIs, gb7Proposed);
    const expectedGb7 = DevelopmentChargesService.estimate({
      landUseCategory: 'commercial_retail',
      baselineUnits: 0,
      proposedUnits: 0,
      baselineCommercialFloorAreaM2: 0,
      proposedCommercialFloorAreaM2: gb7Proposed.permissibleGlaSqm,
    });
    assert.equal(gb7Dc.netPayableZar, expectedGb7.netPayableZar);
  });

  it('fails closed offline in generateStatutoryFeasibility on HTTP 500 or network error with zero fabricated scores or approvals', async () => {
    const origFetch = globalThis.fetch;
    const asIs = calculateBlendedAsIsBulk([mockParcel1, mockParcel2]);
    const proposed = calculateScenarioBulk(1000, 'MU2');
    const comparison = computeScenarioComparison(asIs, proposed);

    try {
      globalThis.fetch = (async () =>
        new Response('Internal Server Error', { status: 500 })) as typeof fetch;

      const report500 = await generateStatutoryFeasibility(
        [mockParcel1, mockParcel2],
        asIs,
        proposed,
        comparison,
      );

      assert.equal(report500.isOfflineFallback, true);
      assert.equal(report500.overallFeasibilityScore, null);
      assert.equal(report500.infrastructureImpact.trafficAndAccessScore, null);
      assert.equal(report500.estimatedTimelineMonths, null);
      assert.equal(report500.recommendationRating, 'UNVERIFIED_OFFLINE');
      assert.deepEqual(report500.recommendedMix, []);

      const serialized = JSON.stringify(report500);
      assert.ok(!serialized.includes('450m'), 'Must not fabricate 450m substation claim');
      assert.ok(!serialized.includes('Sufficient local reticulation mains'), 'Must not fabricate water main approval');
      assert.ok(!serialized.includes('MPBL Item 42(a) & DMS Section 141'), 'Must not emit invalid MPBL/DMS citation');
      assert.ok(!serialized.includes('(2020)'), 'Must not emit outdated 2020 DC policy citation');
      assert.ok(serialized.includes('CoCT MPBL Section 42(a)'), 'Must cite CoCT MPBL Section 42(a)');
      assert.ok(serialized.includes('CoCT MPBL Item 139'), 'Must cite CoCT MPBL Item 139');
      assert.ok(
        report500.infrastructureImpact.waterSewerCapacity.toLowerCase().includes('unverified'),
        'Water/sewer capacity must be marked unverified',
      );
      assert.ok(
        report500.infrastructureImpact.electricalGridSupply.toLowerCase().includes('unverified'),
        'Electrical grid supply must be marked unverified',
      );

      // Network timeout / rejection case
      globalThis.fetch = (async () => {
        throw new Error('Request timed out');
      }) as typeof fetch;

      const reportTimeout = await generateStatutoryFeasibility(
        [mockParcel1, mockParcel2],
        asIs,
        proposed,
        comparison,
      );
      assert.equal(reportTimeout.isOfflineFallback, true);
      assert.equal(reportTimeout.overallFeasibilityScore, null);
      assert.equal(reportTimeout.infrastructureImpact.trafficAndAccessScore, null);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('determines topological contiguity correctly for touching parcels', () => {
    const { mergedGeometry } = mergeParcelGeometries([mockParcel1, mockParcel2]);
    assert.ok(mergedGeometry !== null);

    const blended = calculateBlendedAsIsBulk([mockParcel1, mockParcel2]);
    assert.equal(blended.isContiguous, true);
  });

  it('flags non-contiguous parcels with isContiguous === false', () => {
    const distantParcel: AssembledParcel = {
      ...mockParcel2,
      id: 'p-distant',
      erfNumber: '2099',
      geometry: {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [18.52, -33.92],
              [18.53, -33.92],
              [18.53, -33.93],
              [18.52, -33.93],
              [18.52, -33.92],
            ],
          ],
        },
        properties: {},
      },
    };

    const blended = calculateBlendedAsIsBulk([mockParcel1, distantParcel]);
    assert.equal(blended.zoningCode, 'BLENDED');
    assert.equal(blended.isContiguous, false);
  });

  it('defaults proforma land cost to valuation sum and sales rate to zoning benchmark', () => {
    const commercialDefaults = createDefaultProformaInputs([mockParcel1, mockParcel2], 'GB1');
    assert.equal(commercialDefaults.landAcquisitionCostZar, 7_000_000);
    assert.equal(commercialDefaults.salesRatePerSqmZar, 32_000);
    assert.equal(getDefaultSalesRatePerSqm('GB1'), 32_000);

    const mixedUseDefaults = createDefaultProformaInputs([mockParcel1, mockParcel2], 'MU2');
    assert.equal(mixedUseDefaults.landAcquisitionCostZar, 7_000_000);
    assert.equal(mixedUseDefaults.salesRatePerSqmZar, 28_500);
    assert.equal(getDefaultSalesRatePerSqm('MU2'), 28_500);
  });

  it('computes accurate development proforma metrics for standard deal assumptions', () => {
    const summary = calculateDevelopmentProforma(2_000, {
      landAcquisitionCostZar: 7_000_000,
      hardConstructionCostPerSqmZar: 16_500,
      professionalFeesPercent: 12,
      developmentChargesZar: 500_000,
      contingencyPercent: 5,
      salesRatePerSqmZar: 30_000,
    });

    // GDV = 2,000 * 30,000 = 60,000,000
    assert.equal(summary.grossDevelopmentValueZar, 60_000_000);
    // Hard construction = 2,000 * 16,500 = 33,000,000
    assert.equal(summary.hardConstructionCostZar, 33_000_000);
    // Prof fees = 12% of 33,000,000 = 3,960,000
    assert.equal(summary.professionalFeesZar, 3_960_000);
    // Contingency = 5% of 33,000,000 = 1,650,000
    assert.equal(summary.contingencyZar, 1_650_000);
    // Total dev cost = 7,000,000 + 33,000,000 + 3,960,000 + 500,000 + 1,650,000 = 46,110,000
    assert.equal(summary.totalDevelopmentCostZar, 46_110_000);
    // Net profit = 60,000,000 - 46,110,000 = 13,890,000
    assert.equal(summary.netDevelopmentProfitZar, 13_890_000);
    // Profit on cost = 13,890,000 / 46,110,000 * 100 = 30.12%
    assert.equal(summary.profitOnCostPercent, 30.12);
    // Profit on GDV = 13,890,000 / 60,000,000 * 100 = 23.15%
    assert.equal(summary.profitOnGdvPercent, 23.15);
    // Residual land value (20% target margin on GDV = 12M): 60M - 39.11M - 12M = 8,890,000
    assert.equal(summary.residualLandValueZar, 8_890_000);
  });

  it('handles proforma edge cases: zero land cost and zero GLA without NaN or Infinity', () => {
    const zeroLand = calculateDevelopmentProforma(1_000, {
      landAcquisitionCostZar: 0,
      hardConstructionCostPerSqmZar: 15_000,
      professionalFeesPercent: 10,
      developmentChargesZar: 0,
      contingencyPercent: 5,
      salesRatePerSqmZar: 25_000,
    });
    assert.equal(zeroLand.landAcquisitionCostZar, 0);
    assert.equal(zeroLand.grossDevelopmentValueZar, 25_000_000);
    assert.equal(zeroLand.totalDevelopmentCostZar, 17_250_000);
    assert.equal(zeroLand.netDevelopmentProfitZar, 7_750_000);
    assert.ok(Number.isFinite(zeroLand.profitOnCostPercent));
    assert.ok(Number.isFinite(zeroLand.profitOnGdvPercent));

    const zeroGlaWithLand = calculateDevelopmentProforma(0, {
      landAcquisitionCostZar: 5_000_000,
      hardConstructionCostPerSqmZar: 16_500,
      professionalFeesPercent: 12,
      developmentChargesZar: 0,
      contingencyPercent: 5,
      salesRatePerSqmZar: 28_500,
    });
    assert.equal(zeroGlaWithLand.grossDevelopmentValueZar, 0);
    assert.equal(zeroGlaWithLand.hardConstructionCostZar, 0);
    assert.equal(zeroGlaWithLand.totalDevelopmentCostZar, 5_000_000);
    assert.equal(zeroGlaWithLand.netDevelopmentProfitZar, -5_000_000);
    assert.equal(zeroGlaWithLand.profitOnGdvPercent, 0);
    assert.equal(zeroGlaWithLand.profitOnCostPercent, -100);
    assert.equal(zeroGlaWithLand.residualLandValueZar, 0);

    const allZero = calculateDevelopmentProforma(0, {
      landAcquisitionCostZar: 0,
      hardConstructionCostPerSqmZar: 0,
      professionalFeesPercent: 0,
      developmentChargesZar: 0,
      contingencyPercent: 0,
      salesRatePerSqmZar: 0,
    });
    assert.equal(allZero.totalDevelopmentCostZar, 0);
    assert.equal(allZero.profitOnCostPercent, 0);
    assert.equal(allZero.profitOnGdvPercent, 0);
    assert.equal(allZero.residualLandValueZar, 0);
  });

  it('rejects Null-Island [0, 0] parcel coordinates in EPSG:4326 validation', () => {
    assert.doesNotThrow(() => assertValidAssemblyGeometries([mockParcel1, mockParcel2]));

    const nullIslandParcel: AssembledParcel = {
      ...mockParcel1,
      erfNumber: '0000',
      geometry: {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [0, 0],
              [18.47, -33.98],
              [18.47, -33.99],
              [0, 0],
            ],
          ],
        },
      },
    };

    assert.throws(
      () => assertValidAssemblyGeometries([nullIslandParcel]),
      /Null-Island \[0, 0\]/i,
    );
  });
});
