/**
 * ============================================================
 * FILE: src/contexts/__tests__/DestructiveActionGuards.unit.test.tsx
 * PURPOSE:
 *   End-to-end component unit tests verifying all eight non-admin workspace
 *   destructive controls route through DestructiveActionProvider:
 *   - Firestore mutations (SiteAssemblyStudio, ProjectDetailPage) via confirmAction
 *   - localStorage deletions (CompareTray, PropertyComparisonModal, ComparePage,
 *     RatesCalculatorPanel, OmniSearchPalette, RecentActivityPanel) via deferDelete
 *
 * RESPONSIBILITIES:
 *   - Verify confirmation dialog, cancellation, and confirmed execution for Firestore controls
 *   - Verify persistent Undo toast, Undo restoration of UI + localStorage, and commit on dismiss
 *   - Verify keyboard focus handoff on Cancel, Confirm, and optimistic hide
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite protecting WCAG 2.2 SC 3.3.4 (G168 & G99) compliance.
 *
 * KEY ELEMENTS:
 *   - jsdom + React createRoot + act harness mounting DestructiveActionProvider + Toaster
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/contexts/DestructiveActionContext, @/contexts/CompareContext, @/components/ui/Toaster
 *
 * DATA FLOW:
 *   Input: simulated clicks on each of the 8 controls inside DestructiveActionProvider
 *   Output: verified ConfirmDialog, Undo toast, localStorage keys, mocks, and activeElement focus
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created unit test suite covering all 8 guarded destructive controls.
 * ============================================================
 */

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { SiteAssemblyProject } from '@/types/siteAssembly';
import type { SavedProject } from '@/hooks/useProjects';

after(async () => {
  try {
    const [{ terminate }, { db }] = await Promise.all([
      import('firebase/firestore'),
      import('@/lib/firebase'),
    ]);
    if (db) await terminate(db);
  } catch {
    // Firestore was not initialized or already terminated
  }
});

interface TestEnv {
  dom: JSDOM;
  doc: Document;
  container: HTMLElement;
  render: (el: React.ReactElement) => Promise<void>;
  click: (el: Element | null) => Promise<void>;
  findButtonByText: (text: string) => HTMLButtonElement | null;
  findButtonByLabel: (labelSubstr: string) => HTMLButtonElement | null;
  waitFor: (predicate: () => boolean, timeoutMs?: number) => Promise<void>;
  flushRaf: () => Promise<void>;
  clearToasts: () => Promise<void>;
}

async function withTestEnv(
  url: string,
  fn: (env: TestEnv) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM(
    '<!doctype html><html><body><main id="main-content" tabindex="-1"></main><div id="root"></div></body></html>',
    { url },
  );

  const g = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLButtonElement',
    'HTMLFormElement',
    'SVGElement',
    'Element',
    'Node',
    'NodeFilter',
    'Event',
    'EventTarget',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'PointerEvent',
    'MutationObserver',
    'ResizeObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'localStorage',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const prev = new Map<string, unknown>();
  for (const k of keys) {
    prev.set(k, g[k]);
  }
  const prevNavigator = globalThis.navigator;

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.Event = dom.window.Event;
  g.EventTarget = dom.window.EventTarget;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const boundGetComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.getComputedStyle = boundGetComputedStyle;
  (dom.window as unknown as Record<string, unknown>).getComputedStyle = boundGetComputedStyle;
  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });

  const [{ createRoot }, { useToast }] = await Promise.all([
    import('react-dom/client'),
    import('@/components/ui/useToast'),
  ]);

  let dismissAllToasts: (() => void) | null = null;
  function ToastCleaner() {
    const { dismiss } = useToast();
    dismissAllToasts = () => dismiss();
    return null;
  }

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const env: TestEnv = {
    dom,
    doc: dom.window.document,
    container,
    render: async (el) => {
      await act(async () => {
        root.render(
          React.createElement(React.Fragment, null, React.createElement(ToastCleaner), el),
        );
      });
    },
    click: async (el) => {
      assert.ok(el, 'Expected target element to exist before clicking');
      await act(async () => {
        (el as HTMLElement).focus();
        (el as HTMLElement).click();
      });
    },
    findButtonByText: (text) => {
      const buttons = Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[];
      return buttons.find((b) => b.textContent?.trim() === text) ?? null;
    },
    findButtonByLabel: (labelSubstr) => {
      const buttons = Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[];
      return (
        buttons.find((b) => (b.getAttribute('aria-label') || '').includes(labelSubstr)) ?? null
      );
    },
    waitFor: async (predicate, timeoutMs = 1500) => {
      const start = Date.now();
      while (!predicate()) {
        if (Date.now() - start > timeoutMs) {
          throw new Error('Timed out waiting for condition');
        }
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });
      }
    },
    flushRaf: async () => {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });
    },
    clearToasts: async () => {
      if (dismissAllToasts) {
        await act(async () => {
          dismissAllToasts?.();
        });
      }
    },
  };

  try {
    await fn(env);
  } finally {
    await env.clearToasts();
    await act(async () => {
      root.unmount();
    });
    for (const k of keys) {
      g[k] = prev.get(k);
    }
    Object.defineProperty(globalThis, 'navigator', {
      value: prevNavigator,
      configurable: true,
      writable: true,
    });
    dom.window.close();
  }
}

describe('DestructiveActionProvider guards across all eight audited controls', () => {
  it('1. SiteAssemblyStudio routes Delete Scenario through ConfirmDialog (Cancel aborts, Confirm deletes)', async () => {
    await withTestEnv('http://localhost/app/map', async (env) => {
      const [
        { DestructiveActionProvider },
        { Toaster },
        { AuthContext },
        { SiteAssemblyStudio },
      ] = await Promise.all([
        import('@/contexts/DestructiveActionContext'),
        import('@/components/ui/Toaster'),
        import('@/contexts/AuthContext'),
        import('@/components/map/SiteAssemblyStudio'),
      ]);

      const deletedIds: string[] = [];
      const scenarios: SiteAssemblyProject[] = [
        {
          id: 'scen-1',
          tenantId: 'tenant-1',
          ownerUid: 'user-1',
          projectId: null,
          title: 'Sea Point Consolidation',
          parcels: [],
          combinedAreaSqm: 1400,
          combinedPerimeterMeters: 160,
          mergedGeometry: null,
          asIsScenario: {
            id: 'as-is',
            name: 'As-Is',
            zoningCode: 'GR2',
            zoningName: 'General Residential 2',
            far: 1,
            maxCoveragePercent: 60,
            maxHeightMeters: 15,
            permissibleGlaSqm: 1400,
            groundFloorFootprintSqm: 840,
            estimatedStoreys: 2,
            estimatedResidentialUnits: 14,
            requiredParkingBays: 14,
            estimatedGdvZar: 20_000_000,
            monthlyRatesZar: 8_000,
            primaryUses: ['Residential'],
            setbacks: { street: '4.5m', side: '3m', rear: '3m' },
          },
          proposedScenario: {
            id: 'proposed',
            name: 'Proposed MU2',
            zoningCode: 'MU2',
            zoningName: 'Mixed Use 2',
            far: 4,
            maxCoveragePercent: 100,
            maxHeightMeters: 25,
            permissibleGlaSqm: 5600,
            groundFloorFootprintSqm: 1400,
            estimatedStoreys: 4,
            estimatedResidentialUnits: 56,
            requiredParkingBays: 42,
            estimatedGdvZar: 80_000_000,
            monthlyRatesZar: 24_000,
            primaryUses: ['Mixed Use'],
            setbacks: { street: '0m', side: '0m', rear: '0m' },
          },
          comparison: {
            glaDeltaSqm: 4200,
            glaPercentageLift: 300,
            unitsDelta: 42,
            gdvDeltaZar: 60_000_000,
            ratesDeltaZar: 16_000,
            parkingDeltaBays: 28,
          },
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
          createdByUid: 'user-1',
        },
      ];

      const mockUseSiteAssemblies = () => ({
        assemblies: scenarios.map((scenario) => ({
          id: scenario.id,
          tenantId: scenario.tenantId,
          projectId: scenario.projectId,
          title: scenario.title,
          parcelCount: scenario.parcels.length,
          combinedAreaSqm: scenario.combinedAreaSqm,
          asIsScenario: { zoningCode: scenario.asIsScenario.zoningCode },
          proposedScenario: { zoningCode: scenario.proposedScenario.zoningCode },
          createdAt: scenario.createdAt,
          updatedAt: scenario.updatedAt,
        })),
        hydrateAssembly: (id: string) => scenarios.find((scenario) => scenario.id === id) ?? null,
        hasMore: false,
        isLoadingMore: false,
        loadMoreAssemblies: () => {},
        pageLimit: 25,
        isLoading: false,
        error: null,
        createAssembly: async () => 'new-id',
        updateAssembly: async () => {},
        deleteAssembly: async (id: string) => {
          deletedIds.push(id);
        },
      });

      const authVal = {
        user: { uid: 'user-1', email: 'planner@capewise.test' },
        claims: null,
        loading: false,
        isDemoMode: false,
      } as unknown as React.ContextType<typeof AuthContext>;

      await env.render(
        React.createElement(
          AuthContext.Provider,
          { value: authVal },
          React.createElement(
            DestructiveActionProvider,
            null,
            React.createElement(SiteAssemblyStudio, {
              parcels: [],
              onRemoveParcel: () => {},
              onClearAssembly: () => {},
              useSiteAssembliesHook: mockUseSiteAssemblies as never,
            }),
            React.createElement(Toaster),
          ),
        ),
      );

      const deleteBtn = env.findButtonByLabel('Delete scenario Sea Point Consolidation');
      assert.ok(deleteBtn, 'Delete scenario button must render');

      // Activate Delete Scenario -> ConfirmDialog opens, Firestore delete has NOT run
      await env.click(deleteBtn);
      assert.strictEqual(deletedIds.length, 0, 'deleteAssembly must not run before confirmation');
      const dialog = env.doc.querySelector('[role="alertdialog"]');
      assert.ok(dialog, 'ConfirmDialog alertdialog must open');
      assert.ok(
        dialog.textContent?.includes('Sea Point Consolidation'),
        'Dialog description must display the scenario title',
      );

      // Cancel aborts deletion and restores focus
      const cancelBtn = env.findButtonByText('Cancel');
      await env.click(cancelBtn);
      await env.flushRaf();
      assert.strictEqual(deletedIds.length, 0, 'Cancel must not delete scenario');
      assert.strictEqual(env.doc.querySelector('[role="alertdialog"]'), null, 'Dialog must close on Cancel');

      // Re-open and Confirm -> calls deleteAssembly(scenario.id)
      await env.click(deleteBtn);
      const confirmBtn = env.findButtonByText('Delete Scenario');
      await env.click(confirmBtn);
      await env.waitFor(() => deletedIds.length === 1);
      assert.deepStrictEqual(deletedIds, ['scen-1']);
    });
  });

  it('2. ProjectDetailPage routes Unlink Map through ConfirmDialog (Cancel aborts, Confirm unlinks)', async () => {
    await withTestEnv('http://localhost/app/projects/proj-1', async (env) => {
      const [
        { DestructiveActionProvider },
        { ConnectionHealthProvider },
        { Toaster },
        { ProjectDetailPage },
      ] = await Promise.all([
        import('@/contexts/DestructiveActionContext'),
        import('@/contexts/ConnectionHealthContext'),
        import('@/components/ui/Toaster'),
        import('@/pages/app/ProjectDetailPage'),
      ]);

      const unlinked: Array<{ projectId: string; mapId: string }> = [];
      const mockProject: SavedProject = {
        id: 'proj-1',
        tenantId: 'tenant-1',
        ownerUid: 'user-1',
        privacy: 'private',
        title: 'Waterfront Feasibility',
        description: 'Test project',
        status: 'active',
        tags: [],
        bookmarkIds: [],
        sourceRefs: [],
        linkedSavedMapIds: ['map-alpha-01'],
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      };

      const projectsList = [mockProject];
      const useProjectsHook = () => ({
        projects: projectsList,
        isLoading: false,
        error: null,
        fetchProjects: async () => {},
        createProject: async () => 'proj-1',
        updateProject: async () => {},
        deleteProject: async () => {},
        linkSavedMap: async () => {},
        unlinkSavedMap: async (projectId: string, mapId: string) => {
          unlinked.push({ projectId, mapId });
        },
        linkProjectParcel: async () => ({} as never),
        unlinkProjectParcel: async () => {},
      });

      const emptyArr: never[] = [];
      const emptyHook = () => ({
        bookmarks: emptyArr,
        drawings: emptyArr,
        annotations: emptyArr,
        evidence: emptyArr,
        isLoading: false,
        error: null,
        fetchBookmarks: async () => {},
        fetchDrawings: async () => {},
        fetchAnnotations: async () => {},
        fetchEvidence: async () => {},
        addEvidence: async () => '',
        deleteEvidence: async () => {},
        uploadImage: async () => null,
        isUploading: false,
        uploadError: null,
      });

      await env.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/projects/proj-1'] },
          React.createElement(
            ConnectionHealthProvider,
            null,
            React.createElement(
              DestructiveActionProvider,
              null,
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/projects/:projectId',
                  element: React.createElement(ProjectDetailPage, {
                    useProjectsHook: useProjectsHook as never,
                    useBookmarksHook: emptyHook as never,
                    useDrawingsHook: emptyHook as never,
                    useAnnotationsHook: emptyHook as never,
                    useProjectEvidenceHook: emptyHook as never,
                    useStorageHook: emptyHook as never,
                    listDossiersFn: async () => [],
                  }),
                }),
              ),
              React.createElement(Toaster),
            ),
          ),
        ),
      );

      const findUnlinkBtn = () =>
        (Array.from(env.doc.querySelectorAll('button')) as HTMLButtonElement[]).find(
          (b) => b.textContent?.trim().startsWith('Unlink') && !b.textContent?.includes('Unlink Map'),
        ) ?? null;

      await env.waitFor(() => findUnlinkBtn() !== null);
      const unlinkBtn = findUnlinkBtn();
      assert.ok(unlinkBtn, 'Unlink button must render');

      // Click Unlink -> ConfirmDialog opens with mapId, no Firestore write yet
      await env.click(unlinkBtn);
      assert.strictEqual(unlinked.length, 0, 'unlinkSavedMap must not run before confirmation');
      const dialog = env.doc.querySelector('[role="alertdialog"]');
      assert.ok(dialog, 'ConfirmDialog must open for Unlink Map');
      assert.ok(
        dialog.textContent?.includes('map-alpha-01'),
        'Dialog description must show the map identifier',
      );

      // Cancel aborts unlink
      await env.click(env.findButtonByText('Cancel'));
      await env.flushRaf();
      assert.strictEqual(unlinked.length, 0, 'Cancel must not unlink map');

      // Confirm executes unlinkSavedMap and moves focus to Open in Map fallback
      await env.click(findUnlinkBtn());
      await env.click(env.findButtonByText('Unlink Map'));
      await env.waitFor(() => unlinked.length === 1);
      assert.deepStrictEqual(unlinked, [{ projectId: 'proj-1', mapId: 'map-alpha-01' }]);
      await env.flushRaf();
      assert.ok(
        env.doc.activeElement?.textContent?.includes('Open in Map'),
        'Focus should hand off to Open in Map fallback when last linked map is unlinked',
      );
    });
  });

  it('3, 4, 5. CompareTray, PropertyComparisonModal, and ComparePage route Clear/Clear All through deferDelete with Undo restoration', async () => {
    await withTestEnv('http://localhost/app/map', async (env) => {
      const [
        { CompareProvider, COMPARE_STORAGE_KEY, persistCompareItems },
        { DestructiveActionProvider },
        { Toaster },
        { CompareTray },
        { PropertyComparisonModal },
        { ComparePage },
      ] = await Promise.all([
        import('@/contexts/CompareContext'),
        import('@/contexts/DestructiveActionContext'),
        import('@/components/ui/Toaster'),
        import('@/components/compare/CompareTray'),
        import('@/components/compare/PropertyComparisonModal'),
        import('@/pages/app/ComparePage'),
      ]);

      const seedItems = [
        { id: 'erf-101', type: 'parcel' as const, title: 'Erf 101', subtitle: 'Sea Point', projectId: null },
        { id: 'erf-102', type: 'parcel' as const, title: 'Erf 102', subtitle: 'Green Point', projectId: null },
      ];
      persistCompareItems(seedItems);

      // 3. CompareTray Clear -> Undo restores items and localStorage, focus moves to #main-content
      await env.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/map'] },
          React.createElement(
            CompareProvider,
            { autoHydrate: false },
            React.createElement(
              DestructiveActionProvider,
              null,
              React.createElement(CompareTray),
              React.createElement(Toaster),
            ),
          ),
        ),
      );

      const trayClearBtn = env.findButtonByLabel('Clear compare tray');
      assert.ok(trayClearBtn, 'CompareTray Clear button must render');
      await env.click(trayClearBtn);

      assert.strictEqual(env.findButtonByLabel('Clear compare tray'), null, 'CompareTray must hide immediately');
      assert.strictEqual(env.doc.activeElement?.id, 'main-content', 'Focus must move to #main-content when CompareTray unmounts');
      assert.strictEqual(env.dom.window.localStorage.getItem(COMPARE_STORAGE_KEY), null);

      const trayUndoBtn = env.findButtonByText('Undo');
      assert.ok(trayUndoBtn, 'Persistent Undo toast must appear for CompareTray Clear');
      await env.click(trayUndoBtn);

      await env.waitFor(() => env.findButtonByLabel('Clear compare tray') !== null);
      const restoredTrayRaw = env.dom.window.localStorage.getItem(COMPARE_STORAGE_KEY);
      assert.ok(restoredTrayRaw?.includes('erf-101') && restoredTrayRaw?.includes('erf-102'), 'Undo must restore capewise_compare_items_v1');

      await env.clearToasts();

      // 4. PropertyComparisonModal Clear All -> closes modal, Undo restores items & localStorage
      let modalOpen = true;
      await env.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/map'] },
          React.createElement(
            CompareProvider,
            { autoHydrate: false },
            React.createElement(
              DestructiveActionProvider,
              null,
              React.createElement(PropertyComparisonModal, {
                open: modalOpen,
                onOpenChange: (next) => {
                  modalOpen = next;
                },
              }),
              React.createElement(Toaster),
            ),
          ),
        ),
      );

      const modalClearAll = env.findButtonByText('Clear All');
      assert.ok(modalClearAll, 'PropertyComparisonModal Clear All must render');
      await env.click(modalClearAll);
      assert.strictEqual(modalOpen, false, 'Modal must close on Clear All');
      assert.strictEqual(env.dom.window.localStorage.getItem(COMPARE_STORAGE_KEY), null);

      const modalUndoBtn = env.findButtonByText('Undo');
      assert.ok(modalUndoBtn, 'Persistent Undo toast must appear for PropertyComparisonModal Clear All');
      await env.click(modalUndoBtn);
      const restoredModalRaw = env.dom.window.localStorage.getItem(COMPARE_STORAGE_KEY);
      assert.ok(restoredModalRaw?.includes('erf-101') && restoredModalRaw?.includes('erf-102'), 'Undo must restore compare items from modal');

      await env.clearToasts();

      // 5. ComparePage Clear All -> moves focus to Compare Targets heading, Undo restores items
      const [{ AuthContext }, { ConnectionHealthProvider }] = await Promise.all([
        import('@/contexts/AuthContext'),
        import('@/contexts/ConnectionHealthContext'),
      ]);
      const authVal = {
        user: null,
        claims: null,
        loading: false,
        isDemoMode: false,
      } as unknown as React.ContextType<typeof AuthContext>;

      await env.render(
        React.createElement(
          AuthContext.Provider,
          { value: authVal },
          React.createElement(
            ConnectionHealthProvider,
            null,
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/compare'] },
              React.createElement(
                CompareProvider,
                { autoHydrate: false },
                React.createElement(
                  DestructiveActionProvider,
                  null,
                  React.createElement(ComparePage),
                  React.createElement(Toaster),
                ),
              ),
            ),
          ),
        ),
      );

      const pageClearAll = env.findButtonByText('Clear All');
      assert.ok(pageClearAll, 'ComparePage Clear All must render');
      await env.click(pageClearAll);

      assert.strictEqual(env.doc.activeElement?.tagName, 'H1', 'Focus must move to Compare Targets H1 heading');
      assert.strictEqual(env.dom.window.localStorage.getItem(COMPARE_STORAGE_KEY), null);

      const pageUndoBtn = env.findButtonByText('Undo');
      assert.ok(pageUndoBtn, 'Persistent Undo toast must appear for ComparePage Clear All');
      await env.click(pageUndoBtn);
      const restoredPageRaw = env.dom.window.localStorage.getItem(COMPARE_STORAGE_KEY);
      assert.ok(restoredPageRaw?.includes('erf-101') && restoredPageRaw?.includes('erf-102'), 'Undo must restore compare items on ComparePage');
    });
  });

  it('6. RatesCalculatorPanel routes snapshot removal through deferDelete with focus handoff, Undo, and commit on dismiss', async () => {
    await withTestEnv('http://localhost/app/rates', async (env) => {
      const [
        { DestructiveActionProvider },
        { Toaster },
        { RatesCalculatorPanel },
      ] = await Promise.all([
        import('@/contexts/DestructiveActionContext'),
        import('@/components/ui/Toaster'),
        import('@/components/rates/RatesCalculatorPanel'),
      ]);

      const storageKey = 'capewise:rates-snapshot:777';
      const seededSnapshots = [
        {
          id: 'snap-1',
          erfNumber: '777',
          marketValueZar: 3_000_000,
          category: 'residential',
          meterSizeMm: 15,
          monthlyRatesZar: 1390,
          annualRatesZar: 16680,
          rateFactor: 0.0067,
          savedAt: '2026-12-01T00:00:00.000Z',
        },
        {
          id: 'snap-2',
          erfNumber: '777',
          marketValueZar: 5_000_000,
          category: 'commercial',
          meterSizeMm: 20,
          monthlyRatesZar: 5200,
          annualRatesZar: 62400,
          rateFactor: 0.013,
          savedAt: '2026-12-02T00:00:00.000Z',
        },
      ];
      env.dom.window.localStorage.setItem(storageKey, JSON.stringify(seededSnapshots));

      await env.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/rates'] },
          React.createElement(
            DestructiveActionProvider,
            null,
            React.createElement(RatesCalculatorPanel, {
              variant: 'workspace',
              erfNumber: '777',
              initialValuationZar: 3_000_000,
            }),
            React.createElement(Toaster),
          ),
        ),
      );

      assert.ok(env.container.textContent?.includes('Saved Snapshots (2/5)'));

      const removeFirstBtn = env.findButtonByLabel('Remove saved snapshot');
      assert.ok(removeFirstBtn, 'Remove snapshot button must render');
      await env.click(removeFirstBtn);
      await env.flushRaf();

      assert.ok(env.container.textContent?.includes('Saved Snapshots (1/5)'), 'Snapshot must hide optimistically');
      assert.ok(
        (env.doc.activeElement?.getAttribute('aria-label') || '').includes('Remove saved snapshot'),
        'useListDeletionFocus must move focus to remaining sibling snapshot remove button',
      );

      // Undo restores snapshot at original index & localStorage
      const undoBtn = env.findButtonByText('Undo');
      assert.ok(undoBtn, 'Persistent Undo toast must appear for snapshot removal');
      await env.click(undoBtn);

      assert.ok(env.container.textContent?.includes('Saved Snapshots (2/5)'), 'Undo must restore snapshot to UI');
      const restored = JSON.parse(env.dom.window.localStorage.getItem(storageKey) || '[]');
      assert.strictEqual(restored.length, 2);
      assert.strictEqual(restored[0].id, 'snap-1', 'Undo must restore snapshot at its original index');

      // Remove again and dismiss toast -> commits removal to localStorage
      await env.click(env.findButtonByLabel('Remove saved snapshot'));
      const closeToastBtn = env.findButtonByLabel('Close notification');
      assert.ok(closeToastBtn, 'Toast close button must render');
      await env.click(closeToastBtn);
      await env.flushRaf();

      const committed = JSON.parse(env.dom.window.localStorage.getItem(storageKey) || '[]');
      assert.strictEqual(committed.length, 1);
      assert.strictEqual(committed[0].id, 'snap-2', 'Dismissing toast must commit snapshot removal to localStorage');
    });
  });

  it('7. OmniSearchPalette routes Clear All recent searches through deferDelete without stacked modal and restores on Undo', async () => {
    await withTestEnv('http://localhost/app/map', async (env) => {
      const [
        { DestructiveActionProvider },
        { Toaster },
        { AuthContext },
        { ProfileContext },
        { OmniSearchPalette },
      ] = await Promise.all([
        import('@/contexts/DestructiveActionContext'),
        import('@/components/ui/Toaster'),
        import('@/contexts/AuthContext'),
        import('@/contexts/useProfile'),
        import('@/components/search/OmniSearchPalette'),
      ]);

      env.dom.window.localStorage.setItem(
        'recentPropertySearches',
        JSON.stringify(['Camps Bay', 'Erf 1234']),
      );

      const authVal = {
        user: { uid: 'user-1', email: 'planner@capewise.test' },
        claims: { tenantId: 'tenant-1' },
        loading: false,
        isDemoMode: false,
      } as unknown as React.ContextType<typeof AuthContext>;

      const profileVal = {
        profile: { tenantId: 'tenant-1', role: 'standard_user' },
        isSuperAdmin: false,
        isTenantAdmin: false,
        loading: false,
      } as unknown as React.ContextType<typeof ProfileContext>;

      await env.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/map'] },
          React.createElement(
            AuthContext.Provider,
            { value: authVal },
            React.createElement(
              ProfileContext.Provider,
              { value: profileVal },
              React.createElement(
                DestructiveActionProvider,
                null,
                React.createElement(OmniSearchPalette, {
                  onSelectResult: () => {},
                }),
                React.createElement(Toaster),
              ),
            ),
          ),
        ),
      );

      // Open OmniSearchPalette
      const openBtn = env.findButtonByLabel('Search pages, address, erf');
      await env.click(openBtn);
      await env.waitFor(() => env.findButtonByText('Clear All') !== null);

      await env.click(env.findButtonByText('Clear All'));

      assert.strictEqual(env.doc.querySelector('[role="alertdialog"]'), null, 'Must not open a stacked confirmation dialog');
      assert.strictEqual(env.dom.window.localStorage.getItem('recentPropertySearches'), null);
      assert.strictEqual(env.doc.activeElement?.getAttribute('role'), 'combobox', 'Focus must move to search input');

      const undoBtn = env.findButtonByText('Undo');
      assert.ok(undoBtn, 'Persistent Undo toast must appear for OmniSearchPalette Clear All');
      await env.click(undoBtn);

      assert.deepStrictEqual(
        JSON.parse(env.dom.window.localStorage.getItem('recentPropertySearches') || '[]'),
        ['Camps Bay', 'Erf 1234'],
        'Undo must restore recentPropertySearches in localStorage',
      );
    });
  });

  it('8. RecentActivityPanel routes clearHistory through deferDelete with Undo and commit on dismiss', async () => {
    await withTestEnv('http://localhost/app/map', async (env) => {
      const [
        { DestructiveActionProvider },
        { Toaster },
        { RecentActivityPanel },
      ] = await Promise.all([
        import('@/contexts/DestructiveActionContext'),
        import('@/components/ui/Toaster'),
        import('@/components/map/RecentActivityPanel'),
      ]);

      const seededActivities = [
        {
          id: 'act-1',
          type: 'parcel',
          title: 'Erf 442 Sea Point',
          timestamp: '2026-12-30T10:00:00.000Z',
          metadata: { suburb: 'Sea Point', zoning: 'GR4' },
        },
      ];
      env.dom.window.localStorage.setItem(
        'capewise_recent_activities',
        JSON.stringify(seededActivities),
      );

      await env.render(
        React.createElement(
          DestructiveActionProvider,
          null,
          React.createElement(RecentActivityPanel, { onRestoreActivity: () => {} }),
          React.createElement(Toaster),
        ),
      );

      // Open panel
      const openBtn = env.doc.getElementById('open-recent-activities-btn');
      await env.click(openBtn);
      assert.ok(env.container.textContent?.includes('Erf 442 Sea Point'));

      // Clear interaction history -> optimistic hide, localStorage preserved until commit, focus moves to Close
      const clearBtn = env.findButtonByLabel('Clear interaction history');
      await env.click(clearBtn);

      assert.ok(!env.container.textContent?.includes('Erf 442 Sea Point'), 'Activities must clear optimistically');
      assert.ok(
        env.dom.window.localStorage.getItem('capewise_recent_activities')?.includes('Erf 442 Sea Point'),
        'localStorage must not be removed until onCommit',
      );
      assert.strictEqual(
        env.doc.activeElement?.getAttribute('aria-label'),
        'Close recent activity',
        'Focus must move to Close button when Clear button unmounts',
      );

      // Undo restores both UI and localStorage
      const undoBtn = env.findButtonByText('Undo');
      assert.ok(undoBtn, 'Persistent Undo toast must appear for RecentActivityPanel clear');
      await env.click(undoBtn);
      assert.ok(env.container.textContent?.includes('Erf 442 Sea Point'), 'Undo must restore activities in UI');

      // Clear again and dismiss toast -> commits localStorage.removeItem
      await env.click(env.findButtonByLabel('Clear interaction history'));
      const closeToastBtn = env.findButtonByLabel('Close notification');
      await env.click(closeToastBtn);
      await env.flushRaf();

      assert.strictEqual(
        env.dom.window.localStorage.getItem('capewise_recent_activities'),
        null,
        'Dismissing toast must commit localStorage.removeItem',
      );
    });
  });
});
