/**
 * ============================================================
 * FILE: src/hooks/__tests__/useSiteAssemblies.unit.test.ts
 * PURPOSE:
 *   Unit tests for useSiteAssemblies Firestore serialization, deserialization,
 *   EPSG:4326 Null-Island [0, 0] rejection, and ID validation guards.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertValidSiteAssemblyId,
  deserializeAssemblyFromFirestore,
  serializeAssemblyForFirestore,
} from '@/hooks/useSiteAssemblies';
import {
  calculateBlendedAsIsBulk,
  calculateDevelopmentProforma,
  calculateScenarioBulk,
  computeScenarioComparison,
  createDefaultProformaInputs,
  mergeParcelGeometries,
} from '@/services/siteAssemblyService';
import type { AssembledParcel, SiteAssemblyProject } from '@/types/siteAssembly';

const PARCELS: AssembledParcel[] = [
  {
    id: 'erf-201',
    erfNumber: '201',
    suburb: 'Claremont',
    municipality: 'City of Cape Town',
    areaSqm: 500,
    currentZoning: 'SR1',
    currentValuationZar: 3_000_000,
    geometry: {
      type: 'Feature',
      properties: {},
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
    },
  },
  {
    id: 'erf-202',
    erfNumber: '202',
    suburb: 'Claremont',
    municipality: 'City of Cape Town',
    areaSqm: 500,
    currentZoning: 'GB1',
    currentValuationZar: 4_500_000,
    geometry: {
      type: 'Feature',
      properties: {},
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
    },
  },
];

describe('useSiteAssemblies serialization & guards', () => {
  it('round-trips SiteAssemblyProject through Firestore JSON-string geometry storage', () => {
    const { mergedGeometry, combinedAreaSqm, combinedPerimeterMeters } = mergeParcelGeometries(PARCELS);
    const asIsScenario = calculateBlendedAsIsBulk(PARCELS);
    const proposedScenario = calculateScenarioBulk(combinedAreaSqm, 'MU2', { far: 3.5 });
    const comparison = computeScenarioComparison(asIsScenario, proposedScenario);
    const proformaInputs = createDefaultProformaInputs(PARCELS, 'MU2');
    const proformaSummary = calculateDevelopmentProforma(proposedScenario.permissibleGlaSqm, proformaInputs);

    const project: SiteAssemblyProject = {
      id: 'asm-1',
      tenantId: 'tenant-alpha',
      ownerUid: 'user-1',
      createdByUid: 'user-1',
      projectId: 'proj-1',
      title: 'Claremont Mixed-Use Consolidation',
      parcels: PARCELS,
      combinedAreaSqm,
      combinedPerimeterMeters,
      mergedGeometry,
      asIsScenario,
      proposedScenario,
      proposedOverrides: { far: 3.5, maxHeightMeters: null, maxCoveragePercent: null },
      comparison,
      proformaInputs,
      proformaSummary,
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
    };

    const serialized = serializeAssemblyForFirestore(project);

    // Nested GeoJSON arrays must be stringified for Firestore compatibility
    const serializedParcels = serialized.parcels as Array<{ geometry: unknown }>;
    assert.strictEqual(typeof serializedParcels[0].geometry, 'string');
    assert.strictEqual(typeof serialized.mergedGeometry, 'string');

    const hydrated = deserializeAssemblyFromFirestore(serialized as any);
    assert.strictEqual(hydrated.id, 'asm-1');
    assert.strictEqual(hydrated.tenantId, 'tenant-alpha');
    assert.strictEqual(hydrated.parcels.length, 2);
    assert.deepStrictEqual(hydrated.parcels[0].geometry, PARCELS[0].geometry);
    assert.deepStrictEqual(hydrated.mergedGeometry, mergedGeometry);
    assert.deepStrictEqual(hydrated.proformaInputs, proformaInputs);
    assert.deepStrictEqual(hydrated.proformaSummary, proformaSummary);
    assert.strictEqual(hydrated.proposedOverrides?.far, 3.5);
  });

  it('rejects Null-Island [0, 0] coordinates before writing to Firestore', () => {
    const badParcel: AssembledParcel = {
      ...PARCELS[0],
      id: 'erf-null',
      erfNumber: '999',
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
      () => serializeAssemblyForFirestore({ parcels: [badParcel], mergedGeometry: null }),
      /Null-Island \[0, 0\]/i,
    );
  });

  it('validates non-empty assembly IDs', () => {
    assert.doesNotThrow(() => assertValidSiteAssemblyId('asm-123'));
    assert.throws(() => assertValidSiteAssemblyId(''), /Invalid site assembly ID/);
    assert.throws(() => assertValidSiteAssemblyId('   '), /Invalid site assembly ID/);
    assert.throws(() => assertValidSiteAssemblyId(null), /Invalid site assembly ID/);
  });
});
