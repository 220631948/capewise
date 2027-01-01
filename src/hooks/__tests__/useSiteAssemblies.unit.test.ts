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
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';
import {
  collection,
  limit,
  orderBy,
  query,
  queryEqual,
  where,
  type Query,
  type QuerySnapshot,
} from 'firebase/firestore';
import { AuthContext } from '@/contexts/AuthContext';
import { auth, db } from '@/lib/firebase';
import { firestoreManager } from '@/utils/FirestoreListenerManager';
import {
  assertValidSiteAssemblyId,
  DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE,
  deserializeAssemblyFromFirestore,
  extractAssemblySummary,
  hydrateAssemblyDetail,
  hydrateAssemblyWithCache,
  serializeAssemblyForFirestore,
  splitAssemblyForFirestore,
  useSiteAssemblies,
  type RawSiteAssemblyDetailDocument,
  type RawSiteAssemblyDocument,
  type SiteAssemblyHydrationCacheEntry,
} from '@/hooks/useSiteAssemblies';
import type { BatchWriteOperation } from '@/lib/safeFirestore';
import {
  calculateBlendedAsIsBulk,
  calculateDevelopmentProforma,
  calculateScenarioBulk,
  computeScenarioComparison,
  createDefaultProformaInputs,
  mergeParcelGeometries,
} from '@/services/siteAssemblyService';
import type {
  AssembledParcel,
  SiteAssemblyProject,
  StatutoryFeasibilityReport,
} from '@/types/siteAssembly';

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

  it('splits summary metadata from heavy geometry/proforma detail payloads', () => {
    const { mergedGeometry, combinedAreaSqm, combinedPerimeterMeters } = mergeParcelGeometries(PARCELS);
    const asIsScenario = calculateBlendedAsIsBulk(PARCELS);
    const proposedScenario = calculateScenarioBulk(combinedAreaSqm, 'MU2', { far: 3.5 });
    const comparison = computeScenarioComparison(asIsScenario, proposedScenario);
    const proformaInputs = createDefaultProformaInputs(PARCELS, 'MU2');
    const proformaSummary = calculateDevelopmentProforma(proposedScenario.permissibleGlaSqm, proformaInputs);

    const { summary, detail } = splitAssemblyForFirestore({
      id: 'asm-split-1',
      tenantId: 'tenant-alpha',
      ownerUid: 'user-1',
      createdByUid: 'user-1',
      projectId: 'proj-1',
      title: 'Claremont Split Scenario',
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
    });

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

    const detailParcels = detail.parcels as Array<{ geometry: unknown }>;
    assert.strictEqual(detailParcels.length, 2);
    assert.strictEqual(typeof detailParcels[0].geometry, 'string');
    assert.strictEqual(typeof detail.mergedGeometry, 'string');
    assert.strictEqual(detail.tenantId, 'tenant-alpha');
    assert.strictEqual(detail.ownerUid, 'user-1');

    // Hydrate back from split summary + detail
    const hydrated = hydrateAssemblyDetail(
      summary as unknown as RawSiteAssemblyDocument,
      detail as unknown as RawSiteAssemblyDetailDocument,
    );
    assert.ok(hydrated);
    assert.strictEqual(hydrated.id, 'asm-split-1');
    assert.strictEqual(hydrated.title, 'Claremont Split Scenario');
    assert.strictEqual(hydrated.parcels.length, 2);
    assert.deepStrictEqual(hydrated.parcels[0].geometry, PARCELS[0].geometry);
    assert.deepStrictEqual(hydrated.mergedGeometry, mergedGeometry);
    assert.deepStrictEqual(hydrated.proformaInputs, proformaInputs);
    assert.deepStrictEqual(hydrated.proformaSummary, proformaSummary);
    assert.strictEqual(hydrated.proposedOverrides?.far, 3.5);
  });

  it('extracts summaries from split and legacy docs with zero JSON.parse calls', () => {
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

    const { summary: splitSummary } = splitAssemblyForFirestore({
      id: 'asm-new-1',
      tenantId: 'tenant-alpha',
      ownerUid: 'user-1',
      createdByUid: 'user-1',
      projectId: 'proj-9',
      title: 'New Split Scenario',
      parcels: PARCELS,
      combinedAreaSqm,
      combinedPerimeterMeters,
      mergedGeometry,
      asIsScenario,
      proposedScenario,
      comparison,
      createdAt: '2026-12-30T10:00:00.000Z',
      updatedAt: '2026-12-30T10:00:00.000Z',
    });

    const originalJsonParse = JSON.parse;
    let parseCount = 0;
    JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
      parseCount += 1;
      return originalJsonParse(...args);
    }) as typeof JSON.parse;

    try {
      const legacySummary = extractAssemblySummary(legacySerialized);
      const newSummary = extractAssemblySummary(splitSummary as unknown as RawSiteAssemblyDocument);

      assert.strictEqual(parseCount, 0, 'extractAssemblySummary must perform zero JSON.parse calls');
      assert.strictEqual(legacySummary.parcelCount, 2);
      assert.strictEqual(legacySummary.asIsZoningCode, asIsScenario.zoningCode);
      assert.strictEqual(legacySummary.proposedZoningCode, 'MU2');
      assert.strictEqual(newSummary.parcelCount, 2);
      assert.strictEqual(newSummary.asIsZoningCode, asIsScenario.zoningCode);
      assert.strictEqual(newSummary.proposedZoningCode, 'MU2');
    } finally {
      JSON.parse = originalJsonParse;
    }

    // Legacy fallback hydration restores full parcels when detail doc is absent
    const hydratedLegacy = hydrateAssemblyDetail(legacySerialized, null);
    assert.ok(hydratedLegacy);
    assert.strictEqual(hydratedLegacy.id, 'asm-legacy-1');
    assert.strictEqual(hydratedLegacy.parcels.length, 2);
    assert.deepStrictEqual(hydratedLegacy.parcels[0].geometry, PARCELS[0].geometry);
    assert.deepStrictEqual(hydratedLegacy.mergedGeometry, mergedGeometry);

    // Missing detail and missing inline parcels returns null
    assert.strictEqual(
      hydrateAssemblyDetail(splitSummary as unknown as RawSiteAssemblyDocument, null),
      null,
    );
  });

  it('reduces list transfer payload bytes significantly compared to monolithic documents', () => {
    const { mergedGeometry, combinedAreaSqm, combinedPerimeterMeters } = mergeParcelGeometries(PARCELS);
    const asIsScenario = calculateBlendedAsIsBulk(PARCELS);
    const proposedScenario = calculateScenarioBulk(combinedAreaSqm, 'MU2', { far: 3.5 });
    const comparison = computeScenarioComparison(asIsScenario, proposedScenario);
    const proformaInputs = createDefaultProformaInputs(PARCELS, 'MU2');
    const proformaSummary = calculateDevelopmentProforma(proposedScenario.permissibleGlaSqm, proformaInputs);

    const monolithicPayload = serializeAssemblyForFirestore({
      id: 'asm-bench-1',
      tenantId: 'tenant-alpha',
      ownerUid: 'user-1',
      createdByUid: 'user-1',
      projectId: 'proj-1',
      title: 'Benchmark Scenario',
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
    });

    const { summary } = splitAssemblyForFirestore({
      id: 'asm-bench-1',
      tenantId: 'tenant-alpha',
      ownerUid: 'user-1',
      createdByUid: 'user-1',
      projectId: 'proj-1',
      title: 'Benchmark Scenario',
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
    });

    const monolithicBytes = Buffer.byteLength(JSON.stringify(monolithicPayload), 'utf8');
    const summaryBytes = Buffer.byteLength(JSON.stringify(summary), 'utf8');
    const reductionRatio = 1 - summaryBytes / monolithicBytes;

    assert.ok(
      reductionRatio > 0.85,
      `Expected >85% payload reduction on list transfer (monolithic=${monolithicBytes}B, summary=${summaryBytes}B)`,
    );
  });

  it('commits atomic writeBatch mutations and loads detail on demand with zero list JSON.parse calls', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/app/map',
    });
    const g = globalThis as Record<string, unknown>;
    const savedGlobals: Record<string, unknown> = {
      window: g.window,
      document: g.document,
      HTMLElement: g.HTMLElement,
      IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    };
    g.window = dom.window;
    g.document = dom.window.document;
    g.HTMLElement = dom.window.HTMLElement;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const { AuthContext } = await import('@/contexts/AuthContext');
    const { useSiteAssemblies } = await import('@/hooks/useSiteAssemblies');

    const { mergedGeometry, combinedAreaSqm, combinedPerimeterMeters } = mergeParcelGeometries(PARCELS);
    const asIsScenario = calculateBlendedAsIsBulk(PARCELS);
    const proposedScenario = calculateScenarioBulk(combinedAreaSqm, 'MU2', { far: 3.5 });
    const comparison = computeScenarioComparison(asIsScenario, proposedScenario);
    const proformaInputs = createDefaultProformaInputs(PARCELS, 'MU2');
    const proformaSummary = calculateDevelopmentProforma(proposedScenario.permissibleGlaSqm, proformaInputs);

    const committedBatches: Array<ReadonlyArray<BatchWriteOperation>> = [];
    const storedDocs = new Map<string, Record<string, unknown>>();

    const fakeCommitBatch = async (
      _firestoreDb: unknown,
      operations: ReadonlyArray<BatchWriteOperation>,
    ) => {
      committedBatches.push(operations);
      for (const op of operations) {
        if (op.type === 'set') {
          const existing = op.options ? storedDocs.get(op.reference.path) ?? {} : {};
          storedDocs.set(op.reference.path, {
            ...existing,
            ...(op.data as Record<string, unknown>),
          });
        } else if (op.type === 'update') {
          const existing = storedDocs.get(op.reference.path) ?? {};
          storedDocs.set(op.reference.path, {
            ...existing,
            ...(op.data as Record<string, unknown>),
          });
        } else if (op.type === 'delete') {
          storedDocs.delete(op.reference.path);
        }
      }
      return 1;
    };

    const fakeGetDoc = async (reference: { path: string; id: string }) => {
      const data = storedDocs.get(reference.path);
      return {
        id: reference.id,
        exists: () => data !== undefined,
        data: () => data,
      };
    };

    const authValue = {
      user: { uid: 'user-1', tenantId: 'tenant-alpha', email: 'dev@capewise.test' },
      loading: false,
      isAuthReady: true,
    } as unknown as React.ContextType<typeof AuthContext>;

    let latestHook: ReturnType<typeof useSiteAssemblies> | null = null;
    function Harness() {
      latestHook = useSiteAssemblies(undefined, {
        enabled: false,
        deps: {
          commitBatchOperations: fakeCommitBatch as unknown as typeof import('@/lib/safeFirestore').commitBatchOperations,
          getDoc: fakeGetDoc as unknown as typeof import('firebase/firestore').getDoc,
        },
      });
      return null;
    }

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: authValue },
            React.createElement(Harness),
          ),
        );
      });

      assert.ok(latestHook);

      const createdId = await act(async () => {
        return await latestHook!.createAssembly({
          projectId: 'proj-1',
          title: 'Atomic Split Scenario',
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
        });
      });

      // createAssembly committed 1 atomic batch with summary + detail
      assert.strictEqual(committedBatches.length, 1);
      assert.strictEqual(committedBatches[0].length, 2);
      assert.strictEqual(committedBatches[0][0].type, 'set');
      assert.strictEqual(committedBatches[0][0].reference.path, `site_assemblies/${createdId}`);
      assert.strictEqual(committedBatches[0][1].type, 'set');
      assert.strictEqual(
        committedBatches[0][1].reference.path,
        `site_assemblies/${createdId}/payload/detail`,
      );
      assert.strictEqual(latestHook!.assemblies.length, 1);
      assert.strictEqual(latestHook!.assemblies[0].parcelCount, 2);

      // loadAssemblyDetail fetches /payload/detail and restores full scenario
      const loaded = await latestHook!.loadAssemblyDetail(createdId);
      assert.strictEqual(loaded.id, createdId);
      assert.strictEqual(loaded.title, 'Atomic Split Scenario');
      assert.strictEqual(loaded.parcels.length, 2);
      assert.deepStrictEqual(loaded.parcels[0].geometry, PARCELS[0].geometry);
      assert.deepStrictEqual(loaded.mergedGeometry, mergedGeometry);

      // updateAssembly commits 1 atomic batch updating summary + merging detail
      await act(async () => {
        await latestHook!.updateAssembly(createdId, {
          title: 'Atomic Split Scenario v2',
          parcels: PARCELS,
          combinedAreaSqm,
          asIsScenario,
          proposedScenario,
        });
      });
      assert.strictEqual(committedBatches.length, 2);
      assert.strictEqual(committedBatches[1].length, 2);
      assert.strictEqual(committedBatches[1][0].type, 'update');
      assert.strictEqual(committedBatches[1][0].reference.path, `site_assemblies/${createdId}`);
      assert.strictEqual(committedBatches[1][1].type, 'set');
      assert.strictEqual(
        committedBatches[1][1].reference.path,
        `site_assemblies/${createdId}/payload/detail`,
      );
      assert.strictEqual(latestHook!.assemblies[0].title, 'Atomic Split Scenario v2');

      // deleteAssembly commits 1 atomic batch deleting both detail and summary
      await act(async () => {
        await latestHook!.deleteAssembly(createdId);
      });
      assert.strictEqual(committedBatches.length, 3);
      assert.strictEqual(committedBatches[2].length, 2);
      assert.strictEqual(committedBatches[2][0].type, 'delete');
      assert.strictEqual(
        committedBatches[2][0].reference.path,
        `site_assemblies/${createdId}/payload/detail`,
      );
      assert.strictEqual(committedBatches[2][1].type, 'delete');
      assert.strictEqual(committedBatches[2][1].reference.path, `site_assemblies/${createdId}`);
      assert.strictEqual(latestHook!.assemblies.length, 0);
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.window.close();
      g.window = savedGlobals.window;
      g.document = savedGlobals.document;
      g.HTMLElement = savedGlobals.HTMLElement;
      g.IS_REACT_ACT_ENVIRONMENT = savedGlobals.IS_REACT_ACT_ENVIRONMENT;
    }
  });
});

function buildSerializedScenarioDoc(
  index: number,
  updatedAt: string,
  withReport = false,
): RawSiteAssemblyDocument {
  const { mergedGeometry, combinedAreaSqm, combinedPerimeterMeters } =
    mergeParcelGeometries(PARCELS);
  const asIsScenario = calculateBlendedAsIsBulk(PARCELS);
  const proposedScenario = calculateScenarioBulk(combinedAreaSqm, 'MU2', { far: 3.5 });
  const comparison = computeScenarioComparison(asIsScenario, proposedScenario);
  const proformaInputs = {
    ...createDefaultProformaInputs(PARCELS, 'MU2'),
    landAcquisitionCostZar: 9_250_000 + index * 10_000,
    salesRatePerSqmZar: 42_000,
  };
  const proformaSummary = calculateDevelopmentProforma(
    proposedScenario.permissibleGlaSqm,
    proformaInputs,
  );
  const feasibilityReport: StatutoryFeasibilityReport | undefined = withReport
    ? {
        overallFeasibilityScore: 84,
        recommendationRating: 'HIGHLY_FEASIBLE',
        summaryCommentary: 'Strong bulk consolidation uplift along Claremont corridor.',
        recommendedMix: [{ category: 'Residential', percentage: 70, allocatedGlaSqm: 2450 }],
        statutoryHurdles: [],
        infrastructureImpact: {
          waterSewerCapacity: 'Adequate',
          electricalGridSupply: 'Adequate',
          trafficAndAccessScore: 82,
        },
        projectedGdvZar: proformaSummary.grossDevelopmentValueZar,
        estimatedTimelineMonths: 14,
        generatedAt: updatedAt,
      }
    : undefined;

  const project: SiteAssemblyProject = {
    id: `asm-${index}`,
    tenantId: 'tenant-alpha',
    ownerUid: 'user-1',
    createdByUid: 'user-1',
    projectId: null,
    title: `Claremont Scenario #${index}`,
    parcels: PARCELS,
    combinedAreaSqm,
    combinedPerimeterMeters,
    mergedGeometry,
    asIsScenario,
    proposedScenario,
    proposedOverrides: { far: 3.5, maxHeightMeters: 28, maxCoveragePercent: 75 },
    comparison,
    proformaInputs,
    proformaSummary,
    ...(feasibilityReport ? { feasibilityReport } : {}),
    createdAt: '2026-12-28T10:00:00.000Z',
    updatedAt,
  };

  return serializeAssemblyForFirestore(project) as unknown as RawSiteAssemblyDocument;
}

function makeAuthValue(user: (Partial<User> & { uid: string; tenantId?: string }) | null) {
  return {
    user: user as unknown as User | null,
    claims: user ? { tenantId: user.tenantId ?? user.uid, role: 'standard_user' } : null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({}) as User,
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => true,
    role: user ? ('standard_user' as const) : null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

describe('useSiteAssemblies deferred hydration & bounded pagination', () => {
  it('extractAssemblySummary projects legacy list metadata with zero JSON.parse calls', () => {
    const rawDoc = buildSerializedScenarioDoc(1, '2026-12-29T12:00:00.000Z');
    const originalParse = JSON.parse;
    let parseCount = 0;
    JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
      parseCount += 1;
      return originalParse(...args);
    }) as typeof JSON.parse;

    try {
      const summary = extractAssemblySummary(rawDoc);
      assert.strictEqual(parseCount, 0);
      assert.strictEqual(summary.id, 'asm-1');
      assert.strictEqual(summary.title, 'Claremont Scenario #1');
      assert.strictEqual(summary.parcelCount, 2);
      assert.strictEqual(summary.combinedAreaSqm, rawDoc.combinedAreaSqm);
      assert.strictEqual(summary.asIsZoningCode, rawDoc.asIsScenario?.zoningCode);
      assert.strictEqual(summary.proposedZoningCode, 'MU2');
    } finally {
      JSON.parse = originalParse;
    }
  });

  it('hydrateAssemblyWithCache parses once per (id, updatedAt) and invalidates when updatedAt changes', () => {
    const rawV1 = buildSerializedScenarioDoc(1, '2026-12-29T12:00:00.000Z');
    const rawV2 = buildSerializedScenarioDoc(1, '2026-12-29T13:00:00.000Z');
    const cache = new Map<string, SiteAssemblyHydrationCacheEntry>();

    const originalParse = JSON.parse;
    let parseCount = 0;
    JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
      parseCount += 1;
      return originalParse(...args);
    }) as typeof JSON.parse;

    try {
      const first = hydrateAssemblyWithCache(rawV1, cache);
      assert.strictEqual(parseCount, 3, 'First open parses 2 parcel geometries + 1 mergedGeometry');
      assert.strictEqual(first.parcels.length, 2);
      assert.ok(first.mergedGeometry);

      const second = hydrateAssemblyWithCache(rawV1, cache);
      assert.strictEqual(parseCount, 3, 'Repeat open with identical updatedAt must hit cache');
      assert.strictEqual(second, first);

      const third = hydrateAssemblyWithCache(rawV2, cache);
      assert.strictEqual(parseCount, 6, 'Updated timestamp must invalidate cache and reparse');
      assert.notStrictEqual(third, first);
    } finally {
      JSON.parse = originalParse;
    }
  });

  it('defers geometry parsing on snapshot updates, bounds listener query, supports load-more, and restores full state on Open', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/app/map',
    });
    const g = globalThis as Record<string, unknown>;
    const savedGlobals: Record<string, unknown> = {
      window: g.window,
      document: g.document,
      Node: g.Node,
      Element: g.Element,
      HTMLElement: g.HTMLElement,
      SVGElement: g.SVGElement,
      Event: g.Event,
      CustomEvent: g.CustomEvent,
      EventTarget: g.EventTarget,
      NodeFilter: g.NodeFilter,
      MutationObserver: g.MutationObserver,
      getComputedStyle: g.getComputedStyle,
      requestAnimationFrame: g.requestAnimationFrame,
      cancelAnimationFrame: g.cancelAnimationFrame,
      IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    };

    g.window = dom.window;
    g.document = dom.window.document;
    g.Node = dom.window.Node;
    g.Element = dom.window.Element;
    g.HTMLElement = dom.window.HTMLElement;
    g.SVGElement = dom.window.SVGElement;
    g.Event = dom.window.Event;
    g.CustomEvent = dom.window.CustomEvent;
    g.EventTarget = dom.window.EventTarget;
    g.NodeFilter = dom.window.NodeFilter;
    g.MutationObserver = dom.window.MutationObserver;
    g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
    g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
    g.cancelAnimationFrame = (id: number) => clearTimeout(id);
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const subscribedQueries: Query[] = [];
    let activeOnNext: ((snap: QuerySnapshot) => void) | null = null;
    const origSubscribe = firestoreManager.subscribeQuery.bind(firestoreManager);
    const origAuthDescriptor = Object.getOwnPropertyDescriptor(auth, 'currentUser');

    Object.defineProperty(auth, 'currentUser', {
      configurable: true,
      get: () => ({ uid: 'user-1', email: 'planner@capewise.test' }),
    });

    firestoreManager.subscribeQuery = ((
      _id: string,
      q: Query,
      onNext: (snap: QuerySnapshot) => void,
    ) => {
      subscribedQueries.push(q);
      activeOnNext = onNext;
      return () => {};
    }) as typeof firestoreManager.subscribeQuery;

    const docs = Array.from({ length: DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE }, (_, idx) =>
      buildSerializedScenarioDoc(
        idx + 1,
        new Date(Date.UTC(2026, 11, 29, 12, 0, DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE - idx)).toISOString(),
        idx === 0,
      ),
    );

    const makeSnapshot = (records: RawSiteAssemblyDocument[]): QuerySnapshot =>
      ({
        docs: records.map((record) => ({
          id: record.id,
          data: () => {
            const { id: _ignored, ...rest } = record;
            return rest;
          },
        })),
      }) as unknown as QuerySnapshot;

    const loadedParcelsCalls: AssembledParcel[][] = [];
    const { createRoot } = await import('react-dom/client');
    const { SiteAssemblyStudio } = await import('@/components/map/SiteAssemblyStudio');
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    const originalParse = JSON.parse;
    let geometryParseCount = 0;

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ uid: 'user-1', tenantId: 'tenant-alpha' }) },
            React.createElement(SiteAssemblyStudio, {
              parcels: [],
              onRemoveParcel: () => {},
              onClearAssembly: () => {},
              onLoadParcels: (loaded) => {
                loadedParcelsCalls.push(loaded);
              },
            }),
          ),
        );
      });

      assert.strictEqual(subscribedQueries.length, 1, 'Expected 1 bounded listener on mount');
      const expectedInitialQuery = query(
        collection(db, 'site_assemblies'),
        where('tenantId', '==', 'tenant-alpha'),
        orderBy('updatedAt', 'desc'),
        limit(DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE),
      );
      assert.strictEqual(
        queryEqual(subscribedQueries[0], expectedInitialQuery),
        true,
        'Initial listener query must be ordered by updatedAt desc with default page limit',
      );

      // Spy on JSON.parse BEFORE snapshot delivery and updates
      JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
        geometryParseCount += 1;
        return originalParse(...args);
      }) as typeof JSON.parse;

      await act(async () => {
        activeOnNext?.(makeSnapshot(docs));
      });

      assert.strictEqual(
        geometryParseCount,
        0,
        'Initial snapshot delivery must run 0 JSON.parse calls on parcel geometries',
      );
      assert.ok(
        (container.textContent || '').includes('Claremont Scenario #1'),
        'Rendered list should display saved scenario summary title',
      );

      // Simulate a follow-up snapshot update (e.g., after an edit)
      const updatedDocs = [
        { ...docs[0], title: 'Claremont Scenario #1 (Updated)' },
        ...docs.slice(1),
      ];
      await act(async () => {
        activeOnNext?.(makeSnapshot(updatedDocs));
      });

      assert.strictEqual(
        geometryParseCount,
        0,
        'Subsequent snapshot updates must run 0 JSON.parse calls on unopened scenario geometries',
      );

      // Verify Load older scenarios button expands query limit to 50
      const loadMoreBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (btn) => (btn.textContent || '').includes('Load older scenarios'),
      );
      assert.ok(loadMoreBtn, 'Load older scenarios button must appear when page is full');

      await act(async () => {
        loadMoreBtn.click();
      });

      assert.strictEqual(subscribedQueries.length, 2, 'Clicking Load older scenarios must resubscribe');
      const expectedExpandedQuery = query(
        collection(db, 'site_assemblies'),
        where('tenantId', '==', 'tenant-alpha'),
        orderBy('updatedAt', 'desc'),
        limit(DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE * 2),
      );
      assert.strictEqual(
        queryEqual(subscribedQueries[1], expectedExpandedQuery),
        true,
        'Expanded query must double the page limit',
      );
      assert.strictEqual(
        geometryParseCount,
        0,
        'Expanding pagination must still run 0 JSON.parse calls on geometries',
      );

      // Click Open on the first saved scenario
      const openBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (btn) => (btn.textContent || '').trim() === 'Open',
      );
      assert.ok(openBtn, 'Open button must be rendered for saved scenarios');

      await act(async () => {
        openBtn.click();
      });

      assert.strictEqual(
        geometryParseCount,
        3,
        'Opening 1 scenario must parse only that scenario (2 parcels + 1 mergedGeometry)',
      );
      assert.strictEqual(loadedParcelsCalls.length, 1);
      assert.deepStrictEqual(loadedParcelsCalls[0][0].geometry, PARCELS[0].geometry);

      // Clicking Open again on the same unchanged scenario must hit the hydration cache
      await act(async () => {
        openBtn.click();
      });
      assert.strictEqual(
        geometryParseCount,
        3,
        'Re-opening an unchanged scenario must hit cache with 0 additional JSON.parse calls',
      );

      // Verify restored state renders proforma & AI feasibility report when parcels are passed back
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ uid: 'user-1', tenantId: 'tenant-alpha' }) },
            React.createElement(SiteAssemblyStudio, {
              parcels: loadedParcelsCalls[0],
              onRemoveParcel: () => {},
              onClearAssembly: () => {},
              onLoadParcels: (loaded) => {
                loadedParcelsCalls.push(loaded);
              },
            }),
          ),
        );
      });

      const titleInput = container.querySelector('#assembly-scenario-title') as HTMLInputElement | null;
      assert.strictEqual(titleInput?.value, 'Claremont Scenario #1 (Updated)');
      const landCostInput = container.querySelector('#proforma-land-cost') as HTMLInputElement | null;
      assert.strictEqual(landCostInput?.value, String(9_260_000));
    } finally {
      JSON.parse = originalParse;
      await act(async () => {
        root.unmount();
      });
      firestoreManager.subscribeQuery = origSubscribe;
      if (origAuthDescriptor) {
        Object.defineProperty(auth, 'currentUser', origAuthDescriptor);
      } else {
        delete (auth as unknown as Record<string, unknown>).currentUser;
      }
      for (const [key, val] of Object.entries(savedGlobals)) {
        g[key] = val;
      }
      dom.window.close();
    }
  });

  it('createAssembly, updateAssembly, and deleteAssembly invoke zero JSON.parse calls on unopened scenarios', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/app/map',
    });
    const g = globalThis as Record<string, unknown>;
    const savedGlobals: Record<string, unknown> = {
      window: g.window,
      document: g.document,
      Node: g.Node,
      Element: g.Element,
      HTMLElement: g.HTMLElement,
      IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    };

    g.window = dom.window;
    g.document = dom.window.document;
    g.Node = dom.window.Node;
    g.Element = dom.window.Element;
    g.HTMLElement = dom.window.HTMLElement;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    let activeOnNext: ((snap: QuerySnapshot) => void) | null = null;
    const origSubscribe = firestoreManager.subscribeQuery.bind(firestoreManager);
    const origAuthDescriptor = Object.getOwnPropertyDescriptor(auth, 'currentUser');

    Object.defineProperty(auth, 'currentUser', {
      configurable: true,
      get: () => ({ uid: 'user-1', email: 'planner@capewise.test' }),
    });

    firestoreManager.subscribeQuery = ((
      _id: string,
      _q: Query,
      onNext: (snap: QuerySnapshot) => void,
    ) => {
      activeOnNext = onNext;
      return () => {};
    }) as typeof firestoreManager.subscribeQuery;

    let latestHook: ReturnType<typeof useSiteAssemblies> | null = null;
    const writes = { save: 0, patch: 0, remove: 0 };

    function Harness() {
      latestHook = useSiteAssemblies(undefined, {
        deps: {
          commitBatchOperations: (async (_db, operations: BatchWriteOperation[]) => {
            if (operations.some((op) => op.type === 'delete')) {
              writes.remove += 1;
            } else if (operations.some((op) => op.type === 'update')) {
              writes.patch += 1;
            } else {
              writes.save += 1;
            }
            return 1;
          }) as typeof import('@/lib/safeFirestore').commitBatchOperations,
        },
      });
      return React.createElement('div', null, String(latestHook.assemblies.length));
    }

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    const existingDocs = [1, 2, 3, 4, 5].map((i) =>
      buildSerializedScenarioDoc(i, `2026-12-29T12:0${i}:00.000Z`),
    );

    const makeSnapshot = (records: RawSiteAssemblyDocument[]): QuerySnapshot =>
      ({
        docs: records.map((record) => ({
          id: record.id,
          data: () => {
            const { id: _ignored, ...rest } = record;
            return rest;
          },
        })),
      }) as unknown as QuerySnapshot;

    const originalParse = JSON.parse;
    let parseCount = 0;

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ uid: 'user-1', tenantId: 'tenant-alpha' }) },
            React.createElement(Harness),
          ),
        );
      });

      JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
        parseCount += 1;
        return originalParse(...args);
      }) as typeof JSON.parse;

      await act(async () => {
        activeOnNext?.(makeSnapshot(existingDocs));
      });
      assert.strictEqual(latestHook?.assemblies.length, 5);
      assert.strictEqual(parseCount, 0);

      const { mergedGeometry, combinedAreaSqm, combinedPerimeterMeters } =
        mergeParcelGeometries(PARCELS);
      const asIsScenario = calculateBlendedAsIsBulk(PARCELS);
      const proposedScenario = calculateScenarioBulk(combinedAreaSqm, 'MU2');
      const comparison = computeScenarioComparison(asIsScenario, proposedScenario);

      let createdId = '';
      await act(async () => {
        createdId = await latestHook!.createAssembly({
          projectId: null,
          title: 'Optimistic New Scenario',
          parcels: PARCELS,
          combinedAreaSqm,
          combinedPerimeterMeters,
          mergedGeometry,
          asIsScenario,
          proposedScenario,
          comparison,
        });
      });

      assert.ok(createdId);
      assert.strictEqual(writes.save, 1);
      assert.strictEqual(latestHook?.assemblies.length, 6);
      assert.strictEqual(
        parseCount,
        0,
        'createAssembly must not reparse unopened scenario geometries',
      );

      await act(async () => {
        await latestHook!.updateAssembly('asm-1', { title: 'Renamed Scenario 1' });
      });
      assert.strictEqual(writes.patch, 1);
      assert.strictEqual(
        parseCount,
        0,
        'updateAssembly must not reparse unopened scenario geometries',
      );

      await act(async () => {
        await latestHook!.deleteAssembly('asm-2');
      });
      assert.strictEqual(writes.remove, 1);
      assert.strictEqual(latestHook?.assemblies.length, 5);
      assert.strictEqual(
        parseCount,
        0,
        'deleteAssembly must not reparse unopened scenario geometries',
      );
    } finally {
      JSON.parse = originalParse;
      await act(async () => {
        root.unmount();
      });
      firestoreManager.subscribeQuery = origSubscribe;
      if (origAuthDescriptor) {
        Object.defineProperty(auth, 'currentUser', origAuthDescriptor);
      } else {
        delete (auth as unknown as Record<string, unknown>).currentUser;
      }
      for (const [key, val] of Object.entries(savedGlobals)) {
        g[key] = val;
      }
      dom.window.close();
    }
  });
});
