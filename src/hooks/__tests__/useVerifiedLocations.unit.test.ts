/*
 * FILE: src/hooks/__tests__/useVerifiedLocations.unit.test.ts
 * PURPOSE: Strictly offline unit tests for useVerifiedLocations (initial fetch,
 *   singleton cache reuse, concurrent deduplication, and Firestore error fallback).
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type { VerifiedLocation, VerifiedLocationsDeps } from '../useVerifiedLocations';

interface MountedHook {
  container: HTMLDivElement;
  root: Root;
  dom: JSDOM;
}

const mounted: MountedHook[] = [];

function setupDom(): JSDOM {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });
  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  return dom;
}

function cleanupDom(): void {
  while (mounted.length > 0) {
    const entry = mounted.pop();
    if (!entry) continue;
    act(() => {
      entry.root.unmount();
    });
    entry.container.remove();
    entry.dom.window.close();
  }
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('useVerifiedLocations', () => {
  afterEach(async () => {
    cleanupDom();
    const { resetVerifiedLocationsCache } = await import('../useVerifiedLocations');
    resetVerifiedLocationsCache();
  });

  it('fetches verified locations on initial mount and reuses singleton cache across subsequent mounts', async () => {
    const dom = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { useVerifiedLocations } = await import('../useVerifiedLocations');

    let getDocsCalls = 0;
    const fakeDeps: Partial<VerifiedLocationsDeps> = {
      db: { _fakeDb: true } as unknown as VerifiedLocationsDeps['db'],
      collection: ((_db: unknown, name: string) => ({ name })) as unknown as VerifiedLocationsDeps['collection'],
      query: ((colRef: unknown) => colRef) as unknown as VerifiedLocationsDeps['query'],
      getDocs: (async () => {
        getDocsCalls += 1;
        return {
          docs: [
            {
              id: 'cct_parcels_101',
              data: () => ({
                erfNumber: '101',
                layerId: 'cct_parcels',
                originalCoords: [18.42, -33.92],
                newCoords: [18.421, -33.921],
                reason: 'Surveyed boundary',
                verifiedBy: 'analyst-1',
                verifiedAt: '2026-10-31T00:00:00Z',
              }),
            },
          ],
        };
      }) as unknown as VerifiedLocationsDeps['getDocs'],
    };

    let state1: { verifiedLocations: VerifiedLocation[]; loading: boolean } = {
      verifiedLocations: [],
      loading: true,
    };
    function FirstConsumer() {
      state1 = useVerifiedLocations(fakeDeps);
      return null;
    }

    const container1 = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container1);
    const root1 = createRoot(container1);
    mounted.push({ container: container1, root: root1, dom });

    await act(async () => {
      root1.render(React.createElement(FirstConsumer));
    });
    await flushMicrotasks();

    assert.equal(getDocsCalls, 1);
    assert.equal(state1.loading, false);
    assert.equal(state1.verifiedLocations.length, 1);
    assert.equal(state1.verifiedLocations[0].id, 'cct_parcels_101');
    assert.equal(state1.verifiedLocations[0].reason, 'Surveyed boundary');

    // Second mount should read immediately from singleton cache without another Firestore call.
    let state2: { verifiedLocations: VerifiedLocation[]; loading: boolean } = {
      verifiedLocations: [],
      loading: true,
    };
    function SecondConsumer() {
      state2 = useVerifiedLocations(fakeDeps);
      return null;
    }

    const container2 = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container2);
    const root2 = createRoot(container2);
    mounted.push({ container: container2, root: root2, dom });

    await act(async () => {
      root2.render(React.createElement(SecondConsumer));
    });

    assert.equal(getDocsCalls, 1, 'second consumer must reuse cached locations');
    assert.equal(state2.loading, false);
    assert.equal(state2.verifiedLocations.length, 1);
    assert.equal(state2.verifiedLocations[0].id, 'cct_parcels_101');
  });

  it('deduplicates concurrent in-flight Firestore fetches across multiple mounted consumers', async () => {
    const dom = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { useVerifiedLocations } = await import('../useVerifiedLocations');

    let getDocsCalls = 0;
    let resolveSnap: ((value: unknown) => void) | null = null;
    const fakeDeps: Partial<VerifiedLocationsDeps> = {
      db: { _fakeDb: true } as unknown as VerifiedLocationsDeps['db'],
      collection: ((_db: unknown, name: string) => ({ name })) as unknown as VerifiedLocationsDeps['collection'],
      query: ((colRef: unknown) => colRef) as unknown as VerifiedLocationsDeps['query'],
      getDocs: (() => {
        getDocsCalls += 1;
        return new Promise((resolve) => {
          resolveSnap = resolve;
        });
      }) as unknown as VerifiedLocationsDeps['getDocs'],
    };

    const observed: Array<{ count: number; loading: boolean }> = [
      { count: 0, loading: true },
      { count: 0, loading: true },
    ];

    function Consumer({ index }: { index: number }) {
      const res = useVerifiedLocations(fakeDeps);
      observed[index] = { count: res.verifiedLocations.length, loading: res.loading };
      return null;
    }

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    mounted.push({ container, root, dom });

    await act(async () => {
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(Consumer, { index: 0 }),
          React.createElement(Consumer, { index: 1 })
        )
      );
    });

    assert.equal(getDocsCalls, 1, 'concurrent mounts must share one in-flight query');
    assert.ok(resolveSnap, 'expected deferred getDocs resolver');

    await act(async () => {
      resolveSnap?.({
        docs: [
          {
            id: 'cct_zoning_55',
            data: () => ({
              erfNumber: '55',
              layerId: 'cct_zoning',
              originalCoords: [18.4, -33.9],
              newCoords: [18.401, -33.901],
              reason: 'Dedup test',
              verifiedBy: 'analyst-2',
              verifiedAt: null,
            }),
          },
        ],
      });
    });
    await flushMicrotasks();

    assert.deepEqual(observed, [
      { count: 1, loading: false },
      { count: 1, loading: false },
    ]);
  });

  it('falls back to an empty array and clears loading when Firestore getDocs rejects', async () => {
    const dom = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { useVerifiedLocations } = await import('../useVerifiedLocations');

    const fakeDeps: Partial<VerifiedLocationsDeps> = {
      db: { _fakeDb: true } as unknown as VerifiedLocationsDeps['db'],
      collection: ((_db: unknown, name: string) => ({ name })) as unknown as VerifiedLocationsDeps['collection'],
      query: ((colRef: unknown) => colRef) as unknown as VerifiedLocationsDeps['query'],
      getDocs: (async () => {
        throw new Error('Firestore unavailable offline');
      }) as unknown as VerifiedLocationsDeps['getDocs'],
    };

    let state: { verifiedLocations: VerifiedLocation[]; loading: boolean } = {
      verifiedLocations: [],
      loading: true,
    };
    function Consumer() {
      state = useVerifiedLocations(fakeDeps);
      return null;
    }

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    mounted.push({ container, root, dom });

    await act(async () => {
      root.render(React.createElement(Consumer));
    });
    await flushMicrotasks();

    assert.equal(state.loading, false);
    assert.deepEqual(state.verifiedLocations, []);
  });
});
