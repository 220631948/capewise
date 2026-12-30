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
import fs from 'node:fs';
import path from 'node:path';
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
  type DocumentData,
  type Query,
  type QuerySnapshot,
} from 'firebase/firestore';
import { AuthContext } from '@/contexts/AuthContext';
import { auth, db } from '@/lib/firebase';
import { firestoreManager } from '@/utils/FirestoreListenerManager';
import {
  DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE,
  assertValidSiteAssemblyId,
  createSiteAssemblyHydrator,
  deserializeAssemblyFromFirestore,
  serializeAssemblyForFirestore,
  toSiteAssemblySummary,
  useSiteAssemblies,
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
});

function buildSampleProject(id: string, updatedAt: string, title = `Scenario ${id}`): SiteAssemblyProject {
  const { mergedGeometry, combinedAreaSqm, combinedPerimeterMeters } = mergeParcelGeometries(PARCELS);
  const asIsScenario = calculateBlendedAsIsBulk(PARCELS);
  const proposedScenario = calculateScenarioBulk(combinedAreaSqm, 'MU2', { far: 3.5 });
  const comparison = computeScenarioComparison(asIsScenario, proposedScenario);
  const proformaInputs = createDefaultProformaInputs(PARCELS, 'MU2');
  const proformaSummary = calculateDevelopmentProforma(proposedScenario.permissibleGlaSqm, proformaInputs);

  return {
    id,
    tenantId: 'tenant-alpha',
    ownerUid: 'user-1',
    createdByUid: 'user-1',
    projectId: null,
    title,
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
    updatedAt,
  };
}

function makeAuthValue() {
  return {
    user: { uid: 'user-1', tenantId: 'tenant-alpha' } as unknown as User,
    claims: { tenantId: 'tenant-alpha', role: 'standard_user' },
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({} as User),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => true,
    role: 'standard_user' as const,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

function stubCurrentUser(mockUser: { uid: string } | null): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(auth, 'currentUser');
  Object.defineProperty(auth, 'currentUser', {
    configurable: true,
    get: () => mockUser,
  });
  return () => {
    if (descriptor) {
      Object.defineProperty(auth, 'currentUser', descriptor);
    } else {
      delete (auth as unknown as Record<string, unknown>).currentUser;
    }
  };
}

describe('useSiteAssemblies bounded query & deferred geometry hydration', () => {
  it('projects lightweight summaries without parsing geometry strings and caches hydration by (id, updatedAt)', () => {
    const rawDoc = serializeAssemblyForFirestore(
      buildSampleProject('asm-cache', '2026-12-28T12:00:00.000Z'),
    ) as unknown as RawSiteAssemblyDocument;

    const origJsonParse = JSON.parse;
    let geometryParses = 0;
    JSON.parse = ((text: string, reviver?: Parameters<typeof JSON.parse>[1]) => {
      if (typeof text === 'string' && text.includes('"Polygon"')) {
        geometryParses += 1;
      }
      return origJsonParse(text, reviver);
    }) as typeof JSON.parse;

    try {
      const summary = toSiteAssemblySummary(rawDoc);
      assert.strictEqual(summary.id, 'asm-cache');
      assert.strictEqual(summary.parcelCount, 2);
      assert.strictEqual(summary.asIsScenario.zoningCode, 'BLENDED');
      assert.strictEqual(summary.proposedScenario.zoningCode, 'MU2');
      assert.strictEqual(geometryParses, 0, 'toSiteAssemblySummary must never call JSON.parse');

      const hydrator = createSiteAssemblyHydrator();
      const first = hydrator.hydrate(rawDoc);
      assert.strictEqual(geometryParses, 3, 'First hydrate parses 2 parcels + 1 mergedGeometry');

      // Re-hydrating with a fresh object having the same (id, updatedAt) must hit the cache
      const clonedSameVersion: RawSiteAssemblyDocument = { ...rawDoc };
      const second = hydrator.hydrate(clonedSameVersion);
      assert.strictEqual(second, first, 'Cache hit must return the same hydrated object');
      assert.strictEqual(geometryParses, 3, 'Cache hit must invoke 0 additional JSON.parse calls');

      // Updating updatedAt invalidates the cache entry for that scenario
      const updatedDoc: RawSiteAssemblyDocument = {
        ...rawDoc,
        updatedAt: '2026-12-28T13:00:00.000Z',
      };
      const third = hydrator.hydrate(updatedDoc);
      assert.notStrictEqual(third, first);
      assert.strictEqual(geometryParses, 6, 'Changed updatedAt must re-hydrate geometry');
    } finally {
      JSON.parse = origJsonParse;
    }
  });

  it('bounds the listener query and runs zero geometry JSON.parse calls across snapshot updates and CRUD mutations', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/app/map',
    });
    const g = globalThis as Record<string, unknown>;
    const saved = {
      window: g.window,
      document: g.document,
      HTMLElement: g.HTMLElement,
      Node: g.Node,
      IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    };
    g.window = dom.window;
    g.document = dom.window.document;
    g.HTMLElement = dom.window.HTMLElement;
    g.Node = dom.window.Node;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const restoreAuth = stubCurrentUser({ uid: 'user-1' });
    const origSubscribe = firestoreManager.subscribeQuery.bind(firestoreManager);
    const origJsonParse = JSON.parse;

    const capturedQueries: Query[] = [];
    let capturedOnNext: ((snap: QuerySnapshot<DocumentData>) => void) | null = null;
    firestoreManager.subscribeQuery = ((
      _id: string,
      q: Query,
      onNext: (snap: QuerySnapshot<DocumentData>) => void,
    ) => {
      capturedQueries.push(q);
      capturedOnNext = onNext;
      return () => {};
    }) as typeof firestoreManager.subscribeQuery;

    // Pre-serialize 5 scenarios before attaching JSON.parse spy
    const serializedDocs = Array.from({ length: 5 }, (_, i) =>
      serializeAssemblyForFirestore(
        buildSampleProject(`asm-${i + 1}`, `2026-12-28T10:0${i}:00.000Z`),
      ),
    );
    const newProjectInput = buildSampleProject('asm-new', '2026-12-28T11:00:00.000Z');

    let geometryParseCalls = 0;
    JSON.parse = ((text: string, reviver?: Parameters<typeof JSON.parse>[1]) => {
      if (typeof text === 'string' && text.includes('"Polygon"')) {
        geometryParseCalls += 1;
      }
      return origJsonParse(text, reviver);
    }) as typeof JSON.parse;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    let latestHook: ReturnType<typeof useSiteAssemblies> | null = null;

    function Harness() {
      latestHook = useSiteAssemblies(undefined, {
        pageSize: 3,
        writers: {
          setDoc: async () => {},
          updateDoc: async () => {},
          deleteDoc: async () => {},
        },
      });
      return null;
    }

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue() },
            React.createElement(Harness),
          ),
        );
      });

      assert.strictEqual(capturedQueries.length, 1);
      assert.strictEqual(
        queryEqual(
          capturedQueries[0],
          query(
            collection(db, 'site_assemblies'),
            where('tenantId', '==', 'tenant-alpha'),
            orderBy('updatedAt', 'desc'),
            limit(3),
          ),
        ),
        true,
        'useSiteAssemblies must subscribe with orderBy(updatedAt desc) and limit(pageSize)',
      );

      // Initial snapshot delivery (3 docs = page cap)
      const firstPageSnap = {
        docs: serializedDocs.slice(0, 3).map((d) => ({ id: String(d.id), data: () => d })),
      } as unknown as QuerySnapshot<DocumentData>;

      await act(async () => {
        capturedOnNext?.(firstPageSnap);
      });

      assert.strictEqual(latestHook?.assemblySummaries.length, 3);
      assert.strictEqual(latestHook?.hasMore, true);
      assert.strictEqual(
        geometryParseCalls,
        0,
        'Initial snapshot load must run 0 geometry JSON.parse calls',
      );

      // Optimistic createAssembly, updateAssembly, and deleteAssembly must run 0 geometry parses
      let createdId = '';
      await act(async () => {
        createdId = await latestHook!.createAssembly({
          projectId: null,
          title: 'Optimistic Create',
          parcels: newProjectInput.parcels,
          combinedAreaSqm: newProjectInput.combinedAreaSqm,
          combinedPerimeterMeters: newProjectInput.combinedPerimeterMeters,
          mergedGeometry: newProjectInput.mergedGeometry,
          asIsScenario: newProjectInput.asIsScenario,
          proposedScenario: newProjectInput.proposedScenario,
          proposedOverrides: newProjectInput.proposedOverrides,
          comparison: newProjectInput.comparison,
          proformaInputs: newProjectInput.proformaInputs,
          proformaSummary: newProjectInput.proformaSummary,
        });
      });

      await act(async () => {
        await latestHook!.updateAssembly('asm-1', { title: 'Renamed Scenario 1' });
      });

      await act(async () => {
        await latestHook!.deleteAssembly(createdId);
      });

      // Subsequent snapshot update must also run 0 geometry parses
      await act(async () => {
        capturedOnNext?.(firstPageSnap);
      });

      assert.strictEqual(
        geometryParseCalls,
        0,
        'createAssembly, updateAssembly, deleteAssembly, and snapshot updates must run 0 geometry JSON.parse calls for unopened scenarios',
      );

      // Hydrating a single scenario parses only its geometries and caches the result
      const hydrated = latestHook!.hydrateAssembly('asm-2');
      assert.ok(hydrated);
      assert.strictEqual(hydrated.parcels.length, 2);
      assert.strictEqual(geometryParseCalls, 3);

      const hydratedAgain = latestHook!.hydrateAssembly('asm-2');
      assert.strictEqual(hydratedAgain, hydrated);
      assert.strictEqual(geometryParseCalls, 3);

      // loadMoreAssemblies expands limit from 3 -> 6
      await act(async () => {
        latestHook!.loadMoreAssemblies();
      });
      assert.strictEqual(capturedQueries.length, 2);
      assert.strictEqual(
        queryEqual(
          capturedQueries[1],
          query(
            collection(db, 'site_assemblies'),
            where('tenantId', '==', 'tenant-alpha'),
            orderBy('updatedAt', 'desc'),
            limit(6),
          ),
        ),
        true,
        'loadMoreAssemblies must expand the Firestore query limit',
      );

      // Default page size constant check
      assert.strictEqual(DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE, 25);
    } finally {
      JSON.parse = origJsonParse;
      firestoreManager.subscribeQuery = origSubscribe;
      restoreAuth();
      await act(async () => {
        root.unmount();
      });
      g.window = saved.window;
      g.document = saved.document;
      g.HTMLElement = saved.HTMLElement;
      g.Node = saved.Node;
      g.IS_REACT_ACT_ENVIRONMENT = saved.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    }
  });

  it('defines tenant-scoped and project-scoped site_assemblies composite indexes in firestore.indexes.json', () => {
    const indexesPath = path.resolve('firestore.indexes.json');
    const parsed = JSON.parse(fs.readFileSync(indexesPath, 'utf8')) as {
      indexes: Array<{
        collectionGroup: string;
        queryScope: string;
        fields: Array<{ fieldPath: string; order?: string }>;
      }>;
    };

    const siteAssemblyIndexes = parsed.indexes.filter(
      (idx) => idx.collectionGroup === 'site_assemblies' && idx.queryScope === 'COLLECTION',
    );

    const hasTenantUpdatedAt = siteAssemblyIndexes.some(
      (idx) =>
        idx.fields.length === 2 &&
        idx.fields[0].fieldPath === 'tenantId' &&
        idx.fields[0].order === 'ASCENDING' &&
        idx.fields[1].fieldPath === 'updatedAt' &&
        idx.fields[1].order === 'DESCENDING',
    );
    const hasTenantProjectUpdatedAt = siteAssemblyIndexes.some(
      (idx) =>
        idx.fields.length === 3 &&
        idx.fields[0].fieldPath === 'tenantId' &&
        idx.fields[0].order === 'ASCENDING' &&
        idx.fields[1].fieldPath === 'projectId' &&
        idx.fields[1].order === 'ASCENDING' &&
        idx.fields[2].fieldPath === 'updatedAt' &&
        idx.fields[2].order === 'DESCENDING',
    );

    assert.strictEqual(
      hasTenantUpdatedAt,
      true,
      'firestore.indexes.json must include site_assemblies (tenantId ASC, updatedAt DESC)',
    );
    assert.strictEqual(
      hasTenantProjectUpdatedAt,
      true,
      'firestore.indexes.json must include site_assemblies (tenantId ASC, projectId ASC, updatedAt DESC)',
    );
  });
});
