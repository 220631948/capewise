/**
 * ============================================================
 * FILE: src/components/map/__tests__/SiteAssemblyStudio.savedScenarios.unit.test.tsx
 * PURPOSE:
 *   Component regression tests for SiteAssemblyStudio verifying that rendering
 *   saved scenarios invokes zero JSON.parse geometry passes, clicking Open
 *   lazily hydrates and restores parcels/overrides/proforma/AI report without
 *   regression, and clicking "Load older scenarios" expands the bounded query.
 *
 * RESPONSIBILITIES:
 *   - Verify rendering a page of saved scenarios runs zero geometry JSON.parse calls
 *   - Verify clicking Open hydrates only the chosen scenario and restores all state
 *   - Verify "Load older scenarios" appears at page cap and requests the next page
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot + act harness
 *   - JSON.parse geometry counter spy
 *   - firestoreManager.subscribeQuery spy
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - firebase/firestore, @/lib/firebase, @/contexts/AuthContext
 *   - @/utils/FirestoreListenerManager, @/hooks/useSiteAssemblies
 *   - @/components/map/SiteAssemblyStudio, @/services/siteAssemblyService
 *
 * DATA FLOW:
 *   Input: Mock AuthContext, stubbed Firestore snapshots with serialized GeoJSON
 *   Output: Assertions on JSON.parse call counts, restored studio state, and pagination
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to verify deferred geometry parsing and bounded pagination
 *     in SiteAssemblyStudio.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/map/__tests__/SiteAssemblyStudio.savedScenarios.unit.test.tsx`.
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
  type DocumentData,
  type Query,
  type QuerySnapshot,
} from 'firebase/firestore';
import { AuthContext } from '@/contexts/AuthContext';
import { auth, db } from '@/lib/firebase';
import { firestoreManager } from '@/utils/FirestoreListenerManager';
import {
  DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE,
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
import type {
  AssembledParcel,
  SiteAssemblyProject,
  StatutoryFeasibilityReport,
} from '@/types/siteAssembly';

const SAMPLE_PARCELS: AssembledParcel[] = [
  {
    id: 'erf-801',
    erfNumber: '801',
    suburb: 'Claremont',
    municipality: 'City of Cape Town',
    areaSqm: 600,
    currentZoning: 'SR1',
    currentValuationZar: 3_500_000,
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
    id: 'erf-802',
    erfNumber: '802',
    suburb: 'Claremont',
    municipality: 'City of Cape Town',
    areaSqm: 550,
    currentZoning: 'GB1',
    currentValuationZar: 4_200_000,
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

function makeSerializedScenarioDoc(index: number) {
  const { mergedGeometry, combinedAreaSqm, combinedPerimeterMeters } =
    mergeParcelGeometries(SAMPLE_PARCELS);
  const asIsScenario = calculateBlendedAsIsBulk(SAMPLE_PARCELS);
  const proposedScenario = calculateScenarioBulk(combinedAreaSqm, 'GB7', {
    far: 4.2,
    maxHeightMeters: 36,
    maxCoveragePercent: 80,
  });
  const comparison = computeScenarioComparison(asIsScenario, proposedScenario);
  const proformaInputs = {
    ...createDefaultProformaInputs(SAMPLE_PARCELS, 'GB7'),
    landAcquisitionCostZar: 9_900_000,
    salesRatePerSqmZar: 52_000,
  };
  const proformaSummary = calculateDevelopmentProforma(
    proposedScenario.permissibleGlaSqm,
    proformaInputs,
  );
  const feasibilityReport: StatutoryFeasibilityReport = {
    overallFeasibilityScore: 84,
    recommendationRating: 'HIGHLY_FEASIBLE',
    summaryCommentary: `Feasibility commentary for scenario ${index}`,
    recommendedMix: [{ category: 'Residential', percentage: 100, allocatedGlaSqm: 4000 }],
    statutoryHurdles: [],
    infrastructureImpact: {
      waterSewerCapacity: 'Sufficient',
      electricalGridSupply: 'Adequate',
      trafficAndAccessScore: 78,
    },
    projectedGdvZar: proformaSummary.grossDevelopmentValueZar,
    estimatedTimelineMonths: 18,
    generatedAt: '2026-12-28T12:00:00.000Z',
  };

  const project: SiteAssemblyProject = {
    id: `scenario-${index}`,
    tenantId: 'tenant-1',
    ownerUid: 'user-1',
    createdByUid: 'user-1',
    projectId: null,
    title: `Saved Scenario #${index}`,
    parcels: SAMPLE_PARCELS,
    combinedAreaSqm,
    combinedPerimeterMeters,
    mergedGeometry,
    asIsScenario,
    proposedScenario,
    proposedOverrides: { far: 4.2, maxHeightMeters: 36, maxCoveragePercent: 80 },
    comparison,
    proformaInputs,
    proformaSummary,
    feasibilityReport,
    createdAt: `2026-12-28T10:${String(index % 60).padStart(2, '0')}:00.000Z`,
    updatedAt: `2026-12-28T11:${String(index % 60).padStart(2, '0')}:00.000Z`,
  };

  return serializeAssemblyForFirestore(project);
}

function makeAuthValue() {
  return {
    user: { uid: 'user-1', tenantId: 'tenant-1' } as unknown as User,
    claims: { tenantId: 'tenant-1', role: 'standard_user' },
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

describe('SiteAssemblyStudio saved scenarios deferred hydration & pagination', () => {
  it('renders saved scenarios with zero geometry JSON.parse calls, hydrates only on Open, and supports loading older scenarios', async () => {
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

    // Pre-build 25 serialized docs before attaching JSON.parse spy
    const serializedDocs = Array.from({ length: DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE }, (_, i) =>
      makeSerializedScenarioDoc(i + 1),
    );

    let geometryParseCalls = 0;
    JSON.parse = ((text: string, reviver?: Parameters<typeof JSON.parse>[1]) => {
      if (typeof text === 'string' && text.includes('"Polygon"')) {
        geometryParseCalls += 1;
      }
      return origJsonParse(text, reviver);
    }) as typeof JSON.parse;

    const { createRoot } = await import('react-dom/client');
    const { SiteAssemblyStudio } = await import('@/components/map/SiteAssemblyStudio');
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    let loadedParcels: AssembledParcel[] = [];

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue() },
            React.createElement(SiteAssemblyStudio, {
              parcels: SAMPLE_PARCELS,
              onRemoveParcel: () => {},
              onClearAssembly: () => {},
              onLoadParcels: (nextParcels) => {
                loadedParcels = nextParcels;
              },
            }),
          ),
        );
      });

      assert.strictEqual(capturedQueries.length, 1);
      assert.strictEqual(
        queryEqual(
          capturedQueries[0],
          query(
            collection(db, 'site_assemblies'),
            where('tenantId', '==', 'tenant-1'),
            orderBy('updatedAt', 'desc'),
            limit(DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE),
          ),
        ),
        true,
        'Initial site_assemblies listener must be bounded to 25 ordered by updatedAt desc',
      );

      // Deliver 25 saved scenarios from Firestore
      const fakeSnap = {
        docs: serializedDocs.map((docData) => ({
          id: String(docData.id),
          data: () => docData,
        })),
      } as unknown as QuerySnapshot<DocumentData>;

      await act(async () => {
        capturedOnNext?.(fakeSnap);
      });

      assert.strictEqual(
        geometryParseCalls,
        0,
        'Rendering 25 saved scenarios must invoke zero JSON.parse calls on parcel geometries',
      );

      const text = container.textContent || '';
      assert.ok(text.includes('Saved Scenario #1'), 'Saved scenario title must render');
      assert.ok(text.includes('2 erven'), 'Saved scenario parcelCount summary must render');

      // Verify "Load older scenarios" control is rendered when page cap is reached
      const loadMoreBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (btn) => (btn.textContent || '').includes('Load older scenarios'),
      );
      assert.ok(loadMoreBtn, 'Load older scenarios button must render when page limit is reached');

      await act(async () => {
        loadMoreBtn.click();
      });

      assert.strictEqual(
        capturedQueries.length,
        2,
        'Clicking Load older scenarios must re-subscribe with an expanded limit',
      );
      assert.strictEqual(
        queryEqual(
          capturedQueries[1],
          query(
            collection(db, 'site_assemblies'),
            where('tenantId', '==', 'tenant-1'),
            orderBy('updatedAt', 'desc'),
            limit(DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE * 2),
          ),
        ),
        true,
        'Expanded subscription must double the page limit',
      );

      // Click Open on the first scenario and verify only that scenario's geometries are parsed
      const openBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (btn) => (btn.textContent || '').trim() === 'Open',
      );
      assert.ok(openBtn, 'Open button must render for saved scenarios');

      await act(async () => {
        openBtn.click();
      });

      // 2 parcels + 1 mergedGeometry = 3 JSON.parse calls for the single opened scenario
      assert.strictEqual(
        geometryParseCalls,
        3,
        'Opening 1 scenario must parse only its 2 parcels and 1 mergedGeometry (not all 25)',
      );
      assert.strictEqual(loadedParcels.length, 2, 'onLoadParcels must receive hydrated parcels');
      assert.deepStrictEqual(
        loadedParcels[0].geometry,
        SAMPLE_PARCELS[0].geometry,
        'Restored parcel geometry must match original EPSG:4326 polygon',
      );

      // Verify proforma inputs and zoning were restored
      const landInput = container.querySelector('#proforma-land-cost') as HTMLInputElement | null;
      assert.strictEqual(
        landInput?.value,
        '9900000',
        'Opening scenario must restore saved proformaInputs',
      );

      // Clicking Open again on the same scenario should hit cache (0 additional parses)
      await act(async () => {
        openBtn.click();
      });
      assert.strictEqual(
        geometryParseCalls,
        3,
        'Reopening an unchanged scenario must hit the (id, updatedAt) cache with 0 new parses',
      );
    } finally {
      JSON.parse = origJsonParse;
      firestoreManager.subscribeQuery = origSubscribe;
      restoreAuth();
      await act(async () => {
        root.unmount();
      });
      for (const [key, val] of Object.entries(savedGlobals)) {
        g[key] = val;
      }
      dom.window.close();
    }
  });
});
