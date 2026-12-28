import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBlendedAsIsBulk,
  calculateDevelopmentProforma,
  calculateScenarioBulk,
  computeScenarioComparison,
  createDefaultProformaInputs,
  getPrimaryClusterParcels,
  mergeParcelGeometries,
} from '../src/services/siteAssemblyService.ts';
import {
  serializeAssemblyForFirestore,
  hydrateAssemblyFromFirestore,
} from '../src/hooks/useSiteAssemblies.ts';
import type {
  AssembledParcel,
  AssemblyEvaluationResult,
  SiteAssemblyProject,
} from '../src/types/siteAssembly.ts';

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

  it('computes development proforma costs, profit margins, and consistent Residual Land Value', () => {
    const asIs = calculateBlendedAsIsBulk([mockParcel1, mockParcel2]);
    const proposed = calculateScenarioBulk(1000, 'MU2');
    const defaults = createDefaultProformaInputs([mockParcel1, mockParcel2], proposed, asIs);

    assert.equal(defaults.landAcquisitionCostZar, 7_000_000);
    assert.ok(defaults.constructionCostPerSqmZar > 0);
    assert.ok(defaults.salesRatePerSqmZar > 0);

    const summary = calculateDevelopmentProforma(2000, {
      landAcquisitionCostZar: 7_000_000,
      constructionCostPerSqmZar: 18_000,
      professionalFeesPercent: 12,
      coctDevelopmentChargesZar: 400_000,
      contingencyPercent: 5,
      financeCarryPercent: 8,
      salesRatePerSqmZar: 32_000,
      targetProfitOnCostPercent: 20,
    });

    assert.equal(summary.grossDevelopmentValueZar, 64_000_000);
    assert.equal(summary.constructionCostZar, 36_000_000);
    assert.equal(summary.professionalFeesZar, 4_320_000);
    assert.equal(summary.coctDevelopmentChargesZar, 400_000);
    assert.equal(summary.contingencyZar, 2_016_000);
    // Subtotal before finance = 7M + 36M + 4.32M + 0.4M + 2.016M = 49,736,000
    assert.equal(summary.financeCarryZar, Math.round(49_736_000 * 0.08));
    assert.equal(summary.totalDevelopmentCostZar, 49_736_000 + summary.financeCarryZar);
    assert.equal(summary.netProfitZar, summary.grossDevelopmentValueZar - summary.totalDevelopmentCostZar);
    assert.ok(summary.profitOnCostPercent > 15 && summary.profitOnCostPercent < 25);
    assert.ok(summary.profitOnGdvPercent > 10 && summary.profitOnGdvPercent < 20);

    // Substituting residualLandValueZar back as land acquisition cost must achieve ~20% target PoC
    const atRlv = calculateDevelopmentProforma(2000, {
      ...summary.inputs,
      landAcquisitionCostZar: Math.max(0, summary.residualLandValueZar),
    });
    assert.ok(
      Math.abs(atRlv.profitOnCostPercent - 20) < 0.1,
      `Expected ~20% PoC at RLV, got ${atRlv.profitOnCostPercent}%`,
    );
  });

  it('scopes bulk parcels to primary connected cluster when non-contiguous parcels are detected', () => {
    const sg1 = 'C016000700001001000000';
    const sg2 = 'C016000700001002000000';
    const sg3 = 'C016000700001003000000';
    const p1: AssembledParcel = { ...mockParcel1, sg26: sg1 };
    const p2: AssembledParcel = { ...mockParcel2, sg26: sg2 };
    const p3: AssembledParcel = { ...mockParcel2, id: 'p3', erfNumber: '1003', sg26: sg3 };

    const nonContiguousEval: AssemblyEvaluationResult = {
      isContiguous: false,
      totalParcelsSubmitted: 3,
      clusterCount: 2,
      clusters: [],
      primaryCluster: {
        clusterId: 'cluster-1',
        isPrimary: true,
        parcelSg26s: [sg1, sg2],
        totalAreaSqm: 1000,
        perimeterMeters: 140,
        geometry: p1.geometry,
        hasSplitZoning: true,
        sliverGapHealed: false,
        zoningBreakdown: [],
      },
      disconnectedParcels: [sg3],
      totalAssembledAreaSqm: 1500,
      internalCommonBoundaryLengthMeters: 50,
      advisories: [],
      evaluatedAt: '2026-12-28T10:00:00.000Z',
      versionPinned: { engineVersion: 'pbi030-1.0.0', dmsVersion: 'DMS 2015' },
    };

    const scoped = getPrimaryClusterParcels([p1, p2, p3], nonContiguousEval);
    assert.equal(scoped.length, 2);
    assert.deepEqual(
      scoped.map((p) => p.id),
      ['p1', 'p2'],
    );
  });

  it('serializes and hydrates SiteAssemblyProject GeoJSON geometries cleanly for Firestore', () => {
    const asIs = calculateBlendedAsIsBulk([mockParcel1, mockParcel2]);
    const proposed = calculateScenarioBulk(1000, 'MU2');
    const comparison = computeScenarioComparison(asIs, proposed);
    const project: SiteAssemblyProject = {
      id: 'proj-1',
      tenantId: 'tenant-1',
      ownerUid: 'user-1',
      createdByUid: 'user-1',
      projectId: null,
      title: 'MU2 Scheme',
      parcels: [mockParcel1, mockParcel2],
      combinedAreaSqm: 1000,
      combinedPerimeterMeters: 140,
      mergedGeometry: mockParcel1.geometry,
      asIsScenario: asIs,
      proposedScenario: proposed,
      comparison,
      contiguitySource: 'local_estimate',
      contiguityEvaluation: null,
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
    };

    const serialized = serializeAssemblyForFirestore(project);
    assert.equal(typeof serialized.mergedGeometry, 'string', 'mergedGeometry must be JSON-serialized for Firestore');
    const serializedParcels = serialized.parcels as Array<{ geometry: unknown }>;
    assert.equal(typeof serializedParcels[0].geometry, 'string', 'parcel geometry must be JSON-serialized');

    const hydrated = hydrateAssemblyFromFirestore(serialized as unknown as SiteAssemblyProject);
    assert.equal(hydrated.mergedGeometry?.type, 'Feature');
    assert.equal(hydrated.parcels[0].geometry.type, 'Feature');
    assert.equal(hydrated.parcels[0].geometry.geometry.type, 'Polygon');
  });
});
