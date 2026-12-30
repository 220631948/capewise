/**
 * ============================================================
 * FILE: scripts/site-assembly-feasibility.test.ts
 * PURPOSE:
 *   Verify deterministic site assembly bulk calculation and
 *   offline statutory feasibility citations against the canonical
 *   CoCT DMS 2015 Schedule 3 and MPBL citation registry.
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertValidAssemblyGeometries,
  calculateBlendedAsIsBulk,
  calculateDevelopmentProforma,
  calculateScenarioBulk,
  computeScenarioComparison,
  createDefaultProformaInputs,
  generateStatutoryFeasibility,
  getDefaultSalesRatePerSqm,
  mergeParcelGeometries,
} from '../src/services/siteAssemblyService.ts';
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

  it('calculates weighted blended FAR across parcels with differing zonings', () => {
    const result = calculateBlendedAsIsBulk([mockParcel1, mockParcel2]);

    assert.equal(result.zoningCode, 'BLENDED');
    // SR1 (500m² * 1.0 FAR = 500m²) + GB1 (500m² * 1.5 FAR = 750m²) = 1,250m² total GLA
    assert.equal(result.permissibleGlaSqm, 1250);
    // 1250 / 1000 = 1.25 blended FAR
    assert.equal(result.blendedFar, 1.25);
    assert.equal(result.far, 1.25);
    assert.ok(result.permissibleGlaSqm > 0);
    assert.ok(result.monthlyRatesZar > 0);
  });

  it('determines topological contiguity correctly for touching parcels', () => {
    const { mergedGeometry } = mergeParcelGeometries([mockParcel1, mockParcel2]);
    assert.ok(mergedGeometry !== null);

    const blended = calculateBlendedAsIsBulk([mockParcel1, mockParcel2]);
    assert.equal(blended.isContiguous, true);
  });

  it('uses canonical area-banded SR1 rules with unbounded coverage', () => {
    const sr1_700 = calculateScenarioBulk(700, 'SR1');
    assert.equal(sr1_700.permissibleGlaSqm, 1500);
    assert.equal(sr1_700.wallplateHeightMeters, 9.0);
    assert.equal(sr1_700.maxHeightMeters, 11.0);
    assert.equal(sr1_700.maxCoveragePercent, null);
    assert.equal(sr1_700.isCoverageUnbounded, true);
    assert.equal(sr1_700.setbacks.street, '3.5m');
    assert.equal(sr1_700.setbacks.side, '3.0m');

    const sr1_2500 = calculateScenarioBulk(2500, 'SR1');
    assert.equal(sr1_2500.permissibleGlaSqm, 1500);
    assert.equal(sr1_2500.setbacks.street, '6.0m');
    assert.equal(sr1_2500.setbacks.side, '6.0m');
  });

  it('offline feasibility fallback cites CoCT MPBL Section 42(a) instead of DMS Section 141', async () => {
    const asIs = calculateScenarioBulk(700, 'SR1');
    const proposed = calculateScenarioBulk(700, 'GR2');
    const comparison = computeScenarioComparison(asIs, proposed);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error('offline test');
    }) as typeof fetch;

    try {
      const report = await generateStatutoryFeasibility([mockParcel1], asIs, proposed, comparison);
      assert.equal(report.isOfflineFallback, true);
      assert.equal(report.statutoryHurdles[0]?.byLawReference, 'CoCT MPBL Section 42(a)');
      assert.ok(!report.statutoryHurdles[0]?.byLawReference.includes('DMS Section 141'));
      assert.ok(report.statutoryHurdles[1]?.byLawReference.includes('SPLUMA Section 49'));
      assert.ok(report.statutoryHurdles[1]?.byLawReference.includes('MPBL Section 66'));
    } finally {
      globalThis.fetch = originalFetch;
    }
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
