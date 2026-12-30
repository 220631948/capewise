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
  hydrateAssemblyDetail,
  normalizeAssemblySummary,
  serializeAssemblyForFirestore,
  serializeAssemblySplitForFirestore,
  type RawSiteAssemblyDetailDocument,
  type RawSiteAssemblyDocument,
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

  it('splits summary metadata and heavy geometry detail payloads for atomic batch writes', () => {
    const { mergedGeometry, combinedAreaSqm, combinedPerimeterMeters } = mergeParcelGeometries(PARCELS);
    const asIsScenario = calculateBlendedAsIsBulk(PARCELS);
    const proposedScenario = calculateScenarioBulk(combinedAreaSqm, 'MU2', { far: 3.5 });
    const comparison = computeScenarioComparison(asIsScenario, proposedScenario);
    const proformaInputs = createDefaultProformaInputs(PARCELS, 'MU2');
    const proformaSummary = calculateDevelopmentProforma(proposedScenario.permissibleGlaSqm, proformaInputs);

    const project: SiteAssemblyProject = {
      id: 'asm-split-1',
      tenantId: 'tenant-alpha',
      ownerUid: 'user-1',
      createdByUid: 'user-1',
      projectId: 'proj-1',
      title: 'Split Summary Scenario',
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
      createdAt: '2026-12-30T10:00:00.000Z',
      updatedAt: '2026-12-30T10:00:00.000Z',
    };

    const { summary, detail } = serializeAssemblySplitForFirestore(project);

    // Summary contains only lightweight metadata fields
    assert.deepStrictEqual(Object.keys(summary).sort(), [
      'asIsZoningCode',
      'combinedAreaSqm',
      'createdAt',
      'createdByUid',
      'id',
      'ownerUid',
      'parcelCount',
      'projectId',
      'proposedZoningCode',
      'tenantId',
      'title',
      'updatedAt',
    ]);
    assert.strictEqual(summary.parcelCount, 2);
    assert.strictEqual(summary.asIsZoningCode, asIsScenario.zoningCode);
    assert.strictEqual(summary.proposedZoningCode, proposedScenario.zoningCode);
    assert.strictEqual('parcels' in summary, false);
    assert.strictEqual('mergedGeometry' in summary, false);
    assert.strictEqual('proformaInputs' in summary, false);
    assert.strictEqual('feasibilityReport' in summary, false);

    // Detail contains stringified geometries and heavy payload fields
    const detailParcels = detail.parcels as Array<{ geometry: unknown }>;
    assert.strictEqual(detailParcels.length, 2);
    assert.strictEqual(typeof detailParcels[0].geometry, 'string');
    assert.strictEqual(typeof detail.mergedGeometry, 'string');
    assert.strictEqual(detail.tenantId, 'tenant-alpha');
    assert.strictEqual(detail.ownerUid, 'user-1');

    // Hydrating summary + detail restores the full scenario
    const hydrated = hydrateAssemblyDetail(
      summary as unknown as RawSiteAssemblyDocument,
      detail as unknown as RawSiteAssemblyDetailDocument,
    );
    assert.strictEqual(hydrated.id, 'asm-split-1');
    assert.strictEqual(hydrated.title, 'Split Summary Scenario');
    assert.strictEqual(hydrated.parcels.length, 2);
    assert.deepStrictEqual(hydrated.parcels[0].geometry, PARCELS[0].geometry);
    assert.deepStrictEqual(hydrated.mergedGeometry, mergedGeometry);
    assert.deepStrictEqual(hydrated.proformaInputs, proformaInputs);
    assert.deepStrictEqual(hydrated.proformaSummary, proformaSummary);
    assert.strictEqual(hydrated.proposedOverrides?.far, 3.5);

    // Summary payload bytes must be significantly smaller than monolithic payload bytes
    const monolithicBytes = Buffer.byteLength(JSON.stringify(serializeAssemblyForFirestore(project)), 'utf8');
    const summaryBytes = Buffer.byteLength(JSON.stringify(summary), 'utf8');
    assert.ok(
      summaryBytes < monolithicBytes / 3,
      `Expected summary (${summaryBytes} B) to be < 1/3 of monolithic (${monolithicBytes} B)`,
    );
  });

  it('falls back to inline parcels on legacy monolithic parent documents when detail doc is absent', () => {
    const { mergedGeometry, combinedAreaSqm, combinedPerimeterMeters } = mergeParcelGeometries(PARCELS);
    const asIsScenario = calculateBlendedAsIsBulk(PARCELS);
    const proposedScenario = calculateScenarioBulk(combinedAreaSqm, 'MU2');
    const comparison = computeScenarioComparison(asIsScenario, proposedScenario);

    const legacySerialized = serializeAssemblyForFirestore({
      id: 'asm-legacy-1',
      tenantId: 'tenant-alpha',
      ownerUid: 'user-1',
      createdByUid: 'user-1',
      projectId: null,
      title: 'Legacy Monolithic Scenario',
      parcels: PARCELS,
      combinedAreaSqm,
      combinedPerimeterMeters,
      mergedGeometry,
      asIsScenario,
      proposedScenario,
      comparison,
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
    }) as unknown as RawSiteAssemblyDocument;

    const hydrated = hydrateAssemblyDetail(legacySerialized, null);
    assert.strictEqual(hydrated.id, 'asm-legacy-1');
    assert.strictEqual(hydrated.title, 'Legacy Monolithic Scenario');
    assert.strictEqual(hydrated.parcels.length, 2);
    assert.deepStrictEqual(hydrated.parcels[0].geometry, PARCELS[0].geometry);
    assert.deepStrictEqual(hydrated.mergedGeometry, mergedGeometry);
  });

  it('runs zero JSON.parse calls when normalizing list snapshots (split and legacy docs)', () => {
    const { mergedGeometry, combinedAreaSqm, combinedPerimeterMeters } = mergeParcelGeometries(PARCELS);
    const asIsScenario = calculateBlendedAsIsBulk(PARCELS);
    const proposedScenario = calculateScenarioBulk(combinedAreaSqm, 'MU2');
    const comparison = computeScenarioComparison(asIsScenario, proposedScenario);

    const splitSummaryDoc: RawSiteAssemblyDocument = {
      id: 'asm-new',
      tenantId: 'tenant-alpha',
      ownerUid: 'user-1',
      createdByUid: 'user-1',
      projectId: null,
      title: 'New Summary Doc',
      parcelCount: 2,
      combinedAreaSqm,
      asIsZoningCode: asIsScenario.zoningCode,
      proposedZoningCode: proposedScenario.zoningCode,
      createdAt: '2026-12-30T10:00:00.000Z',
      updatedAt: '2026-12-30T10:00:00.000Z',
    };

    const legacyDoc = serializeAssemblyForFirestore({
      id: 'asm-legacy',
      tenantId: 'tenant-alpha',
      ownerUid: 'user-1',
      createdByUid: 'user-1',
      projectId: null,
      title: 'Legacy Doc',
      parcels: PARCELS,
      combinedAreaSqm,
      combinedPerimeterMeters,
      mergedGeometry,
      asIsScenario,
      proposedScenario,
      comparison,
      createdAt: '2026-12-28T10:00:00.000Z',
      updatedAt: '2026-12-28T10:00:00.000Z',
    }) as unknown as RawSiteAssemblyDocument;

    const origParse = JSON.parse;
    let parseCallCount = 0;
    JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
      parseCallCount += 1;
      return origParse(...args);
    }) as typeof JSON.parse;

    try {
      const normalized = [splitSummaryDoc, legacyDoc].map(normalizeAssemblySummary);
      assert.strictEqual(parseCallCount, 0, 'list snapshot normalization must run 0 JSON.parse calls');
      assert.strictEqual(normalized[0].parcelCount, 2);
      assert.strictEqual(normalized[0].asIsZoningCode, asIsScenario.zoningCode);
      assert.strictEqual(normalized[0].proposedZoningCode, 'MU2');
      assert.strictEqual(normalized[1].parcelCount, 2);
      assert.strictEqual(normalized[1].asIsZoningCode, asIsScenario.zoningCode);
      assert.strictEqual(normalized[1].proposedZoningCode, 'MU2');
    } finally {
      JSON.parse = origParse;
    }
  });
});
