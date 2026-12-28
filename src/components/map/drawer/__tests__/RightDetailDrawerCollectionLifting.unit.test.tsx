/**
 * ============================================================
 * FILE: src/components/map/drawer/__tests__/RightDetailDrawerCollectionLifting.unit.test.tsx
 * PURPOSE:
 *   Regression tests verifying that collection hooks (useAnnotations, useDeals)
 *   are lifted above <RightDetailDrawerContent key={singleParcelKey}> into an
 *   unkeyed open-drawer shell, that WorkspaceContext.projects is reused instead
 *   of calling useProjects(), and that ParcelNotesPanel uses injected callbacks
 *   without triggering duplicate queries or listener ID collisions.
 *
 * RESPONSIBILITIES:
 *   - Verify closed RightDetailDrawer incurs 0 deals/annotations collection reads
 *   - Verify switching across 25 distinct parcels while open executes 0
 *     additional deals/annotations/projects fetches after initial drawer open
 *   - Verify ParcelNotesPanel saves to linked deals or creates parcel
 *     annotations via injected props with zero hook-level reads
 *   - Enforce static contract preventing hooks from moving back under
 *     key={singleParcelKey}
 *
 * ARCHITECTURE ROLE:
 *   Unit regression suite protecting drawer parcel-switch Firestore read budget.
 *
 * KEY ELEMENTS:
 *   - JSDOM React 19 behavioral tests for RightDetailDrawer and ParcelNotesPanel
 *   - Static source contract assertions for RightDetailDrawer and WorkspaceContext
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, react-router, jsdom, node:test, node:assert/strict, node:fs
 *   - ../../RightDetailDrawer, @/components/property/ParcelNotesPanel
 *   - @/contexts/AuthContext, @/contexts/WorkspaceContext, @/contexts/CompareContext, @/contexts/DestructiveActionContext
 *   - @/utils/FirestoreListenerManager
 *
 * DATA FLOW:
 *   Input: 25 synthetic ParcelRecord fixtures, mocked WorkspaceContext projects,
 *          injected deals/updateDeal/createAnnotation callbacks
 *   Output: Assertions on sessionStorage fetch count, listener subscriptions,
 *           DOM state, and callback invocations
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation for drawer collection lifting regression guard.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import { CompareProvider } from '@/contexts/CompareContext';
import { DestructiveActionProvider } from '@/contexts/DestructiveActionContext';
import { RightDetailDrawer } from '@/components/map/RightDetailDrawer';
import { ParcelNotesPanel } from '@/components/property/ParcelNotesPanel';
import { firestoreManager } from '@/utils/FirestoreListenerManager';
import type { DealRecord, ParcelRecord } from '@/types/domain';
import type { SavedProject } from '@/hooks/useProjects';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as unknown as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'HTMLButtonElement',
    'SVGElement',
    'Node',
    'DocumentFragment',
    'MutationObserver',
    'ResizeObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'sessionStorage',
    'localStorage',
    'IS_REACT_ACT_ENVIRONMENT',
  ];
  const saved: Record<string, unknown> = {};
  for (const key of keys) {
    saved[key] = g[key];
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.sessionStorage = dom.window.sessionStorage;
  g.localStorage = dom.window.localStorage;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const key of keys) {
        g[key] = saved[key];
      }
      dom.window.close();
    },
  };
}

function makeParcel(index: number): ParcelRecord {
  return {
    id: `parcel-${index}`,
    erfNumber: String(1000 + index),
    allotmentArea: 'Sea Point',
    address: `${index} Beach Road, Sea Point`,
    zoning: 'GR4',
    zoningCategory: 'General Residential',
    lastValuation: 3_500_000 + index * 10_000,
    areaSqm: 500 + index,
  } as unknown as ParcelRecord;
}

function makeTestProject(): SavedProject {
  return {
    id: 'proj-sea-point',
    ownerUid: 'user-1',
    tenantId: 'tenant-1',
    title: 'Sea Point Redevelopment',
    description: 'Workspace project',
    privacy: 'private',
    status: 'active',
    tags: [],
    linkedSavedMapIds: [],
    bookmarkIds: [],
    sourceRefs: [],
    createdAt: null,
    updatedAt: null,
  };
}

function setTextareaValue(textarea: HTMLTextAreaElement, value: string, win: JSDOM['window']) {
  const setter = Object.getOwnPropertyDescriptor(
    win.HTMLTextAreaElement.prototype,
    'value',
  )?.set;
  setter?.call(textarea, value);
  textarea.dispatchEvent(new win.Event('input', { bubbles: true }));
}

function createSpyStorage(onGetItem: (key: string) => void): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      onGetItem(key);
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

test('RightDetailDrawer incurs 0 reads while closed and 0 additional deals fetches across 25 parcel switches', async () => {
  const { container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({}), { status: 200 })) as typeof fetch;

  let dealsFetchCount = 0;
  const g = globalThis as unknown as Record<string, unknown>;
  g.sessionStorage = createSpyStorage((key) => {
    if (key === 'capewise_session_deals') {
      dealsFetchCount += 1;
    }
  });

  const subscribeCalls: string[] = [];
  const originalSubscribe = firestoreManager.subscribeQuery.bind(firestoreManager);
  firestoreManager.subscribeQuery = ((id: string) => {
    subscribeCalls.push(id);
    return () => {};
  }) as typeof firestoreManager.subscribeQuery;

  const workspaceValue = {
    projects: [makeTestProject()],
    activeProject: makeTestProject(),
    setActiveProjectId: () => {},
    isLoading: false,
    exportProjectGeoJSON: () => {},
    activeTenantId: 'tenant-1',
    setActiveTenantId: () => {},
    updateProject: async () => {},
  };

  const renderDrawer = (isOpen: boolean, feature: ParcelRecord | null, activeTab: 'overview' | 'deals' = 'overview') =>
    React.createElement(
      MemoryRouter,
      { initialEntries: ['/app/map'] },
      React.createElement(
        AuthContext.Provider,
        { value: { user: null, claims: null, role: 'standard_user', loading: false } as never },
        React.createElement(
          WorkspaceContext.Provider,
          { value: workspaceValue },
          React.createElement(
            CompareProvider,
            null,
            React.createElement(
              DestructiveActionProvider,
              null,
              React.createElement(RightDetailDrawer, {
                isOpen,
                setIsOpen: () => {},
                feature,
                activeTab,
                onTabChange: () => {},
              }),
            ),
          ),
        ),
      ),
    );

  try {
    // 1. Closed drawer must not mount collection hooks
    await act(async () => {
      root.render(renderDrawer(false, makeParcel(1)));
    });
    assert.equal(dealsFetchCount, 0, 'Closed drawer must trigger 0 useDeals fetches');
    assert.equal(subscribeCalls.length, 0, 'Closed drawer must trigger 0 Firestore listener subscriptions');

    // 2. Open drawer on parcel 1 (overview tab, which renders PropertyTab + ParcelNotesPanel + ParcelNextActionPanel)
    await act(async () => {
      root.render(renderDrawer(true, makeParcel(1), 'overview'));
    });
    for (let i = 0; i < 15; i += 1) {
      if (container.querySelector('#parcel-notes-textarea')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    assert.ok(
      container.querySelector('#parcel-notes-textarea'),
      'PropertyTab and ParcelNotesPanel must be mounted on initial drawer open',
    );
    assert.equal(
      dealsFetchCount,
      1,
      'Opening the drawer must trigger exactly 1 useDeals fetch (not duplicate fetches in PropertyTab children)',
    );

    // 3. Switch across 24 more distinct parcels (25 total) across overview and deals tabs
    for (let idx = 2; idx <= 25; idx += 1) {
      const tab = idx % 2 === 0 ? 'deals' : 'overview';
      await act(async () => {
        root.render(renderDrawer(true, makeParcel(idx), tab));
      });
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });

    assert.equal(
      dealsFetchCount,
      1,
      'Switching across 25 distinct parcels while RightDetailDrawer stays open must trigger 0 additional useDeals fetches',
    );
    assert.equal(
      subscribeCalls.length,
      0,
      'Unauthenticated parcel switches must not collide on FirestoreListenerManager subscriptions',
    );
  } finally {
    firestoreManager.subscribeQuery = originalSubscribe;
    globalThis.fetch = prevFetch;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('ParcelNotesPanel uses injected deals/updateDeal/createAnnotation without invoking hooks and preserves save/error semantics', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  let sessionDealsReads = 0;
  const g = globalThis as unknown as Record<string, unknown>;
  g.sessionStorage = createSpyStorage((key) => {
    if (key === 'capewise_session_deals') {
      sessionDealsReads += 1;
    }
  });

  // Track timers created by ParcelNotesPanel (e.g. 1800ms saved indicator reset) so none fire after unmount
  const activeTimers: ReturnType<typeof setTimeout>[] = [];
  const origSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    const id = origSetTimeout(fn, ms, ...args);
    activeTimers.push(id);
    return id;
  }) as typeof setTimeout;

  const updatedDeals: Array<{ id: string; updates: Record<string, unknown> }> = [];
  const createdAnnotations: Array<Record<string, unknown>> = [];

  const linkedDeal: DealRecord = {
    id: 'deal-101',
    parcelId: 'parcel-101',
    erfNumber: '1101',
    projectName: 'Atlantic Seaboard Acquisition',
    stage: 'lead',
    priority: 'Medium',
    value: 4_500_000,
    notes: 'Existing analyst note',
    activityCount: 2,
    ownerUid: 'user-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };

  try {
    // Case A: Linked deal exists -> persists via injected updateDeal
    await act(async () => {
      root.render(
        React.createElement(ParcelNotesPanel, {
          key: 'case-a',
          parcel: { id: 'parcel-101', erfNumber: '1101', address: '101 Main Rd' },
          deals: [linkedDeal],
          updateDeal: async (id, updates) => {
            updatedDeals.push({ id, updates: updates as Record<string, unknown> });
          },
          createAnnotation: async (payload) => {
            createdAnnotations.push(payload as unknown as Record<string, unknown>);
            return '00000000-0000-4000-8000-000000000001';
          },
        }),
      );
    });

    const textareaA = container.querySelector('#parcel-notes-textarea') as HTMLTextAreaElement;
    assert.ok(textareaA, 'Textarea must render');
    await act(async () => {
      setTextareaValue(textareaA, 'Confirm heritage overlay status', dom.window);
    });

    const buttonsA = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
    const saveBtnA = buttonsA.find((b) => b.textContent?.includes('Save note'));
    assert.ok(saveBtnA && !saveBtnA.disabled, 'Save note button must be enabled');
    await act(async () => {
      saveBtnA.click();
    });

    assert.equal(updatedDeals.length, 1, 'Linked deal note must invoke injected updateDeal');
    assert.equal(updatedDeals[0].id, 'deal-101');
    assert.equal(
      updatedDeals[0].updates.notes,
      'Existing analyst note\n\n---\nConfirm heritage overlay status',
    );
    assert.equal(updatedDeals[0].updates.activityCount, 3);
    assert.equal(createdAnnotations.length, 0, 'Must not create annotation when linked deal exists');
    assert.equal(textareaA.value, '', 'Draft must reset after saving');

    // Case B: No linked deal -> persists via injected createAnnotation
    await act(async () => {
      root.render(
        React.createElement(ParcelNotesPanel, {
          key: 'case-b',
          parcel: { id: 'parcel-202', erfNumber: '1202', address: '202 Main Rd' },
          deals: [],
          updateDeal: async (id, updates) => {
            updatedDeals.push({ id, updates: updates as Record<string, unknown> });
          },
          createAnnotation: async (payload) => {
            createdAnnotations.push(payload as unknown as Record<string, unknown>);
            return '00000000-0000-4000-8000-000000000002';
          },
        }),
      );
    });

    const textareaB = container.querySelector('#parcel-notes-textarea') as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(textareaB, 'Site visit scheduled', dom.window);
    });
    const buttonsB = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
    const saveBtnB = buttonsB.find((b) => b.textContent?.includes('Save note'));
    assert.ok(saveBtnB && !saveBtnB.disabled, 'Save note button must be enabled in Case B');
    await act(async () => {
      saveBtnB.click();
    });

    assert.equal(createdAnnotations.length, 1, 'Unlinked parcel note must invoke injected createAnnotation');
    assert.equal(createdAnnotations[0].targetType, 'parcel');
    assert.equal(createdAnnotations[0].targetId, 'parcel-202');
    assert.equal(createdAnnotations[0].body, 'Site visit scheduled');
    assert.equal(textareaB.value, '', 'Draft must reset after creating annotation');

    // Case C: Error handling preserves draft and shows inline error alert
    await act(async () => {
      root.render(
        React.createElement(ParcelNotesPanel, {
          key: 'case-c',
          parcel: { id: 'parcel-303', erfNumber: '1303' },
          deals: [],
          updateDeal: async () => {},
          createAnnotation: async () => {
            throw new Error('Permission denied');
          },
        }),
      );
    });
    const textareaC = container.querySelector('#parcel-notes-textarea') as HTMLTextAreaElement;
    await act(async () => {
      setTextareaValue(textareaC, 'Keep this draft on error', dom.window);
    });
    const buttonsC = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
    const saveBtnC = buttonsC.find((b) => b.textContent?.includes('Save note'));
    assert.ok(saveBtnC && !saveBtnC.disabled, 'Save note button must be enabled in Case C');
    await act(async () => {
      saveBtnC.click();
    });

    assert.ok(
      container.textContent?.includes('Permission denied'),
      'Save failure must render inline error alert',
    );
    assert.equal(textareaC.value, 'Keep this draft on error', 'Save failure must preserve draft');
    assert.equal(
      sessionDealsReads,
      0,
      'Injected ParcelNotesPanel must never invoke useDeals() internally',
    );
  } finally {
    for (const id of activeTimers) {
      clearTimeout(id);
    }
    globalThis.setTimeout = origSetTimeout;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('Static contract: collection hooks stay lifted above key={singleParcelKey} and WorkspaceContext exposes projects', () => {
  const drawerSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/map/RightDetailDrawer.tsx'),
    'utf8',
  );
  const drawerCode = drawerSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const workspaceSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/contexts/WorkspaceContext.tsx'),
    'utf8',
  );
  const propertyTabSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/map/drawer/PropertyTab.tsx'),
    'utf8',
  );
  const dealsTabSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/map/drawer/DealsTab.tsx'),
    'utf8',
  );

  // RightDetailDrawerContent must not contain collection hook calls
  const contentStart = drawerCode.indexOf('const RightDetailDrawerContent');
  const openShellStart = drawerCode.indexOf('interface RightDetailDrawerOpenShellProps');
  assert.ok(contentStart !== -1 && openShellStart > contentStart, 'Expected RightDetailDrawerContent before OpenShell');
  const keyedBody = drawerCode.slice(contentStart, openShellStart);

  assert.ok(
    !keyedBody.includes('useAnnotations('),
    'RightDetailDrawerContent must NOT call useAnnotations() inside the parcel-keyed subtree',
  );
  assert.ok(
    !keyedBody.includes('useDeals('),
    'RightDetailDrawerContent must NOT call useDeals() inside the parcel-keyed subtree',
  );
  assert.ok(
    !keyedBody.includes('useProjects('),
    'RightDetailDrawerContent must NOT call useProjects() inside the parcel-keyed subtree',
  );
  assert.ok(
    !drawerCode.includes('useProjects('),
    'RightDetailDrawer.tsx must reuse WorkspaceContext.projects instead of calling useProjects()',
  );
  assert.ok(
    drawerCode.includes('<RightDetailDrawerContent key={singleParcelKey}'),
    'RightDetailDrawer must retain key={singleParcelKey} for atomic local UI state resets',
  );

  // OpenShell owns lifted hooks and is only rendered when drawer is open
  const drawerStart = drawerCode.indexOf('export const RightDetailDrawer =');
  const openShellBody = drawerCode.slice(openShellStart, drawerStart);
  assert.ok(openShellBody.includes('useAnnotations()'), 'RightDetailDrawerOpenShell must own useAnnotations()');
  assert.ok(openShellBody.includes('useDeals()'), 'RightDetailDrawerOpenShell must own useDeals()');

  // WorkspaceContext exposes projects
  assert.ok(workspaceSource.includes('projects?: SavedProject[];'), 'WorkspaceContextType must expose projects');
  assert.ok(workspaceSource.includes('const value = useMemo(() => ({\n    projects,'), 'WorkspaceProvider must provide projects in context value');

  // PropertyTab and DealsTab forward lifted collection props to ParcelNotesPanel and ParcelNextActionPanel
  assert.ok(propertyTabSource.includes('createAnnotation={createAnnotation}'), 'PropertyTab must pass createAnnotation to ParcelNotesPanel');
  assert.ok(propertyTabSource.includes('updateDeal={updateDeal}'), 'PropertyTab must pass updateDeal to ParcelNotesPanel');
  assert.ok(dealsTabSource.includes('createAnnotation={createAnnotation}'), 'DealsTab must pass createAnnotation to ParcelNotesPanel');
  assert.ok(dealsTabSource.includes('updateDeal={updateDeal}'), 'DealsTab must pass updateDeal to ParcelNotesPanel');
});
