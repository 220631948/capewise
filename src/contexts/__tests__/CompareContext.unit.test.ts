/**
 * ============================================================
 * FILE: src/contexts/__tests__/CompareContext.unit.test.ts
 * PURPOSE:
 *   Unit tests for CompareContext localStorage persistence, schema
 *   validation, deduplication, MAX_COMPARE_ITEMS cap, quota resilience,
 *   and logout cleanup via clearPersistedCompareItems.
 *
 * HARNESS: jsdom + React createRoot + act (node:test).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  CompareProvider,
  useCompareState,
  COMPARE_STORAGE_KEY,
  MAX_COMPARE_ITEMS,
  loadPersistedCompareItems,
  persistCompareItems,
  clearPersistedCompareItems,
  type CompareItem,
} from '../CompareContext';

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    mount: (element: React.ReactElement) => Promise<void>;
    unmount: () => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/compare',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevEvent = (globalThis as Record<string, unknown>).Event;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  let root = createRoot(container);

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  const unmount = async () => {
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
  };

  try {
    await fn({ dom, mount, unmount });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

function makeParcel(id: string, extra?: Partial<CompareItem>): CompareItem {
  return {
    id,
    type: 'parcel',
    title: `Erf ${id}`,
    projectId: null,
    ...extra,
  };
}

describe('CompareContext persistence & logout cleanup', () => {
  it('persists added items across provider remount (simulated reload)', async () => {
    await withDom(async ({ dom, mount, unmount }) => {
      let api: ReturnType<typeof useCompareState> | null = null;
      const Consumer = () => {
        api = useCompareState();
        return React.createElement('div', null, api.compareItems.map((i) => i.id).join(','));
      };

      await mount(React.createElement(CompareProvider, null, React.createElement(Consumer)));
      assert.strictEqual(api!.compareItems.length, 0);

      await act(async () => {
        api!.addToCompare(makeParcel('1001'));
        api!.addToCompare(makeParcel('1002'));
      });

      const raw = dom.window.localStorage.getItem(COMPARE_STORAGE_KEY);
      assert.ok(raw, 'must write to versioned localStorage key');
      assert.strictEqual(api!.compareItems.length, 2);

      // Simulate reload by unmounting and mounting a fresh CompareProvider
      await unmount();
      api = null;
      await mount(React.createElement(CompareProvider, null, React.createElement(Consumer)));

      assert.deepStrictEqual(
        api!.compareItems.map((i) => i.id),
        ['1001', '1002']
      );
    });
  });

  it('validates schema, deduplicates IDs, and enforces MAX_COMPARE_ITEMS on load', async () => {
    await withDom(async ({ dom }) => {
      // Corrupt JSON
      dom.window.localStorage.setItem(COMPARE_STORAGE_KEY, '{not-json');
      assert.deepStrictEqual(loadPersistedCompareItems(), []);

      // Wrong schema version
      dom.window.localStorage.setItem(
        COMPARE_STORAGE_KEY,
        JSON.stringify({ schemaVersion: 99, items: [makeParcel('1')] })
      );
      assert.deepStrictEqual(loadPersistedCompareItems(), []);

      // Mixed invalid, duplicate, and > MAX_COMPARE_ITEMS entries
      dom.window.localStorage.setItem(
        COMPARE_STORAGE_KEY,
        JSON.stringify({
          schemaVersion: 1,
          items: [
            null,
            { id: '', type: 'parcel', title: 'Blank ID', projectId: null },
            { id: 'bad-type', type: 'unknown', title: 'Bad', projectId: null },
            makeParcel('101'),
            makeParcel('101'), // duplicate
            makeParcel('102'),
            makeParcel('103'),
            makeParcel('104'),
            makeParcel('105'), // exceeds MAX_COMPARE_ITEMS
          ],
        })
      );

      const loaded = loadPersistedCompareItems();
      assert.strictEqual(loaded.length, MAX_COMPARE_ITEMS);
      assert.deepStrictEqual(
        loaded.map((i) => i.id),
        ['101', '102', '103', '104']
      );
    });
  });

  it('falls back to slim metadata when localStorage throws a quota error', async () => {
    await withDom(async ({ dom }) => {
      const store = new Map<string, string>();
      let calls = 0;
      const stubStorage = {
        get length() {
          return store.size;
        },
        clear: () => store.clear(),
        getItem: (key: string) => store.get(key) ?? null,
        key: (index: number) => Array.from(store.keys())[index] ?? null,
        removeItem: (key: string) => {
          store.delete(key);
        },
        setItem: (key: string, value: string) => {
          calls += 1;
          if (calls === 1) {
            throw new Error('QuotaExceededError');
          }
          store.set(key, value);
        },
      } as Storage;

      Object.defineProperty(dom.window, 'localStorage', {
        value: stubStorage,
        configurable: true,
      });

      assert.doesNotThrow(() => {
        persistCompareItems([makeParcel('501', { data: { huge: 'x'.repeat(1000) } })]);
      });

      assert.strictEqual(calls, 2, 'must retry with slim metadata after initial quota error');
      const loaded = loadPersistedCompareItems();
      assert.strictEqual(loaded.length, 1);
      assert.strictEqual(loaded[0].id, '501');
      assert.strictEqual(loaded[0].data, undefined, 'slim fallback strips bulky data payload');
    });
  });

  it('clears both localStorage and mounted CompareProvider state on logout cleanup', async () => {
    await withDom(async ({ dom, mount }) => {
      let api: ReturnType<typeof useCompareState> | null = null;
      const Consumer = () => {
        api = useCompareState();
        return React.createElement('div', null, String(api.compareItems.length));
      };

      persistCompareItems([makeParcel('701'), makeParcel('702')]);
      await mount(React.createElement(CompareProvider, null, React.createElement(Consumer)));
      assert.strictEqual(api!.compareItems.length, 2);

      await act(async () => {
        clearPersistedCompareItems();
      });

      assert.strictEqual(dom.window.localStorage.getItem(COMPARE_STORAGE_KEY), null);
      assert.strictEqual(api!.compareItems.length, 0);
    });
  });

  it('hydrates stub items via updateCompareItemData and strips large polygon geometry before persistence', async () => {
    await withDom(async ({ dom, mount }) => {
      let api: ReturnType<typeof useCompareState> | null = null;
      const Consumer = () => {
        api = useCompareState();
        return React.createElement('div', null, api.compareItems.map((i) => i.title).join('|'));
      };

      await mount(
        React.createElement(
          CompareProvider,
          { autoHydrate: false },
          React.createElement(Consumer)
        )
      );
      const initialUpdateRef = api!.updateCompareItemData;

      await act(async () => {
        api!.addToCompare(makeParcel('cct-901'));
      });
      assert.strictEqual(api!.compareItems[0].data, undefined);

      await act(async () => {
        api!.updateCompareItemData(
          'cct-901',
          {
            erfNumber: '901',
            areaSqm: 620,
            valuationZar: 3400000,
            zoning: 'SR1',
            geometry: { type: 'Polygon', coordinates: [[[18.4, -33.9], [18.41, -33.9], [18.4, -33.9]]] },
            parcelFeature: { type: 'Feature', geometry: { type: 'Polygon', coordinates: [] } },
            zoningFeature: { type: 'Feature', geometry: { type: 'Polygon', coordinates: [] } },
          },
          { title: 'ERF 901', subtitle: 'Gardens' }
        );
      });

      assert.strictEqual(api!.updateCompareItemData, initialUpdateRef, 'callback identity stays stable');
      assert.strictEqual(api!.compareItems[0].title, 'ERF 901');
      assert.strictEqual(api!.compareItems[0].subtitle, 'Gardens');
      assert.strictEqual(api!.compareItems[0].data.areaSqm, 620);
      assert.strictEqual(api!.compareItems[0].data.valuationZar, 3400000);
      assert.strictEqual(api!.compareItems[0].data.geometry, undefined, 'must strip geometry');
      assert.strictEqual(api!.compareItems[0].data.parcelFeature, undefined, 'must strip parcelFeature');
      assert.strictEqual(api!.compareItems[0].data.zoningFeature, undefined, 'must strip zoningFeature');

      const raw = dom.window.localStorage.getItem(COMPARE_STORAGE_KEY);
      assert.ok(raw, 'persisted payload must exist');
      assert.ok(!raw.includes('"geometry"'), 'localStorage must not persist bulky polygon geometry');

      // Updating a non-existent ID is a safe no-op
      const beforeNoop = api!.compareItems;
      await act(async () => {
        api!.updateCompareItemData('missing-id', { areaSqm: 100 });
      });
      assert.strictEqual(api!.compareItems, beforeNoop);
    });
  });

  it('strips raw GeoJSON geometries on persistCompareItems and hydrates stubs into dossierEntries', async () => {
    await withDom(async ({ dom, mount }) => {
      const samplePolygon = {
        type: 'Polygon',
        coordinates: [
          [
            [18.42, -33.92],
            [18.421, -33.92],
            [18.421, -33.921],
            [18.42, -33.921],
            [18.42, -33.92],
          ],
        ],
      };

      // Direct persistCompareItems must strip geometry payloads
      persistCompareItems([
        makeParcel('801', {
          data: {
            erfNumber: '801',
            extentM2: 500,
            geometry: samplePolygon,
            parcelFeature: { type: 'Feature', geometry: samplePolygon },
          },
        }),
      ]);
      const rawStored = dom.window.localStorage.getItem(COMPARE_STORAGE_KEY);
      assert.ok(rawStored);
      assert.strictEqual(rawStored!.includes('Polygon'), false, 'localStorage must not persist raw GeoJSON geometry');

      // Clear and verify CompareProvider hydrates parcel stubs via ComparisonDossier pipeline
      dom.window.localStorage.removeItem(COMPARE_STORAGE_KEY);
      let api: ReturnType<typeof useCompareState> | null = null;
      const Consumer = () => {
        api = useCompareState();
        return React.createElement('div', null, String(api.compareItems.length));
      };

      const mockFetcher = async (id: string) => ({
        id: `wcgp-${id}`,
        erfNumber: id,
        suburb: 'Sea Point',
        municipality: 'City of Cape Town',
        center: { lng: 18.385, lat: -33.918 },
        zoning: 'General Residential 4 (GR4)',
        zoningCategory: 'Residential',
        marketValuation: 6_200_000,
        extentM2: 710,
        geometry: samplePolygon,
        provenance: {
          sourceId: 'cct-cadastre',
          sourceName: 'City of Cape Town Open Data',
          retrievalTimestamp: '2026-12-26T10:00:00.000Z',
          verificationStatus: 'verified-source-record',
        },
      });

      await mount(
        React.createElement(
          CompareProvider,
          { fetcher: mockFetcher, autoHydrate: true },
          React.createElement(Consumer)
        )
      );

      await act(async () => {
        api!.addToCompare(makeParcel('cct-901'));
      });
      // Wait a microtask tick for async hydration effect to settle
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });

      const hydrated = api!.dossierEntries['cct-901'];
      assert.ok(hydrated, 'CompareProvider must hydrate stub into dossierEntries');
      assert.strictEqual(hydrated.erfNumber, '901');
      assert.strictEqual(hydrated.extentM2, 710);
      assert.strictEqual(hydrated.valuationZar, 6_200_000);
      assert.ok(hydrated.monthlyRatesZar !== null && hydrated.monthlyRatesZar > 0);
      assert.strictEqual(hydrated.zoningCode, 'GR4');
      assert.ok(hydrated.geometry?.type === 'Polygon', 'in-memory dossierEntry preserves polygon geometry');

      const storedAfterHydration = dom.window.localStorage.getItem(COMPARE_STORAGE_KEY) ?? '';
      assert.strictEqual(
        storedAfterHydration.includes('Polygon'),
        false,
        'hydrated localStorage payload must exclude raw polygon geometry'
      );
    });
  });

  it('cleans up temporary loading state when hydrateItem is aborted directly and supports forced retry after error', async () => {
    await withDom(async ({ dom, mount }) => {
      dom.window.localStorage.removeItem(COMPARE_STORAGE_KEY);
      let api: ReturnType<typeof useCompareState> | null = null;
      const Consumer = () => {
        api = useCompareState();
        return React.createElement('div', null, String(api.compareItems.length));
      };

      let mode: 'hang' | 'fail' | 'succeed' = 'hang';
      let resolveHang: ((val: Record<string, unknown> | null) => void) | null = null;

      const mockFetcher = async (id: string) => {
        if (mode === 'hang') {
          return new Promise<Record<string, unknown> | null>((resolve) => {
            resolveHang = resolve;
          });
        }
        if (mode === 'fail') {
          throw new Error('Municipal upstream 503');
        }
        return {
          id: `wcgp-${id}`,
          erfNumber: id,
          suburb: 'Claremont',
          municipality: 'City of Cape Town',
          zoning: 'SR1',
          marketValuation: 4_800_000,
          extentM2: 640,
        };
      };

      await mount(
        React.createElement(
          CompareProvider,
          { fetcher: mockFetcher, autoHydrate: false },
          React.createElement(Consumer)
        )
      );

      await act(async () => {
        api!.addToCompare(makeParcel('cct-303'));
      });

      // 1) Direct abort must reset hydrationStatus and remove placeholder loading entry
      const controller = new AbortController();
      let pendingPromise: Promise<unknown> | null = null;
      await act(async () => {
        pendingPromise = api!.hydrateItem('cct-303', { signal: controller.signal });
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
      assert.strictEqual(api!.hydrationStatus['cct-303'], 'loading');
      assert.strictEqual(api!.dossierEntries['cct-303']?.hydrationStatus, 'loading');

      await act(async () => {
        controller.abort();
        resolveHang?.(null);
        await pendingPromise;
      });
      assert.strictEqual(api!.hydrationStatus['cct-303'], undefined, 'aborted loading status must be cleared');
      assert.strictEqual(api!.dossierEntries['cct-303'], undefined, 'placeholder loading entry must be removed');

      // 2) Failed hydration transitions to error, and forced retry recovers to hydrated/partial
      mode = 'fail';
      await act(async () => {
        await api!.hydrateItem('cct-303');
      });
      assert.strictEqual(api!.hydrationStatus['cct-303'], 'error');
      assert.strictEqual(api!.dossierEntries['cct-303']?.hydrationError, 'Municipal upstream 503');

      mode = 'succeed';
      await act(async () => {
        await api!.hydrateItem('cct-303', { force: true });
      });
      assert.notStrictEqual(api!.hydrationStatus['cct-303'], 'error');
      assert.notStrictEqual(api!.hydrationStatus['cct-303'], 'loading');
      assert.strictEqual(api!.dossierEntries['cct-303']?.hydrationError, null);
      assert.strictEqual(api!.dossierEntries['cct-303']?.valuationZar, 4_800_000);
    });
  });
});

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeLiveRecord(id: string, valuation = 4_000_000) {
  return {
    id: `wcgp-${id}`,
    erfNumber: id,
    suburb: 'Gardens',
    municipality: 'City of Cape Town',
    center: { lng: 18.41, lat: -33.93 },
    geometry: { type: 'Point', coordinates: [18.41, -33.93] },
    zoning: 'SR1',
    zoningCategory: 'Single Residential',
    marketValuation: valuation,
    extentM2: 650,
    provenance: {
      sourceId: 'cct-cadastre',
      sourceName: 'City of Cape Town Open Data',
      retrievalTimestamp: '2026-12-26T10:00:00.000Z',
      verificationStatus: 'verified-source-record',
    },
  };
}

describe('CompareContext per-item AbortController & hydration lifecycle', () => {
  it('allows parcel A to finish hydrating without aborting when parcel B is added mid-flight', async () => {
    await withDom(async ({ mount }) => {
      let api: ReturnType<typeof useCompareState> | null = null;
      const Consumer = () => {
        api = useCompareState();
        return React.createElement('div', null, String(api.compareItems.length));
      };

      const deferreds = new Map<string, ReturnType<typeof createDeferred<Record<string, unknown> | null>>>();
      const signals = new Map<string, AbortSignal | undefined>();

      const mockFetcher = (id: string, options?: { signal?: AbortSignal }) => {
        const d = createDeferred<Record<string, unknown> | null>();
        deferreds.set(id, d);
        signals.set(id, options?.signal);
        return d.promise;
      };

      await mount(
        React.createElement(
          CompareProvider,
          { fetcher: mockFetcher, autoHydrate: true },
          React.createElement(Consumer)
        )
      );

      // Add parcel A
      await act(async () => {
        api!.addToCompare(makeParcel('cct-101'));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });
      assert.ok(deferreds.has('101'), 'parcel A fetch should be in flight');
      assert.strictEqual(signals.get('101')?.aborted, false);

      // Add parcel B while parcel A is still loading
      await act(async () => {
        api!.addToCompare(makeParcel('cct-202'));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });

      assert.strictEqual(
        signals.get('101')?.aborted,
        false,
        'adding parcel B must NOT abort parcel A'
      );
      assert.ok(deferreds.has('202'), 'parcel B fetch should be in flight');
      assert.strictEqual(signals.get('202')?.aborted, false);

      // Resolve both parcels
      await act(async () => {
        deferreds.get('101')!.resolve(makeLiveRecord('101', 3_500_000));
        deferreds.get('202')!.resolve(makeLiveRecord('202', 5_000_000));
        await new Promise((r) => setTimeout(r, 20));
      });

      assert.strictEqual(api!.hydrationStatus['cct-101'], 'hydrated');
      assert.strictEqual(api!.hydrationStatus['cct-202'], 'hydrated');
      assert.strictEqual(api!.dossierEntries['cct-101']?.valuationZar, 3_500_000);
      assert.strictEqual(api!.dossierEntries['cct-202']?.valuationZar, 5_000_000);
    });
  });

  it('aborts only the removed parcel controller on removeFromCompare and leaves remaining parcels unaffected', async () => {
    await withDom(async ({ mount }) => {
      let api: ReturnType<typeof useCompareState> | null = null;
      const Consumer = () => {
        api = useCompareState();
        return React.createElement('div', null, String(api.compareItems.length));
      };

      const deferreds = new Map<string, ReturnType<typeof createDeferred<Record<string, unknown> | null>>>();
      const signals = new Map<string, AbortSignal | undefined>();

      const mockFetcher = (id: string, options?: { signal?: AbortSignal }) => {
        const d = createDeferred<Record<string, unknown> | null>();
        deferreds.set(id, d);
        signals.set(id, options?.signal);
        return d.promise;
      };

      await mount(
        React.createElement(
          CompareProvider,
          { fetcher: mockFetcher, autoHydrate: true },
          React.createElement(Consumer)
        )
      );

      await act(async () => {
        api!.addToCompare(makeParcel('cct-301'));
        api!.addToCompare(makeParcel('cct-302'));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });

      assert.strictEqual(signals.get('301')?.aborted, false);
      assert.strictEqual(signals.get('302')?.aborted, false);

      // Remove parcel 301 while both are in flight
      await act(async () => {
        api!.removeFromCompare('cct-301');
      });

      assert.strictEqual(signals.get('301')?.aborted, true, 'removed parcel signal must be aborted');
      assert.strictEqual(signals.get('302')?.aborted, false, 'remaining parcel signal must stay active');

      // Resolve parcel 302
      await act(async () => {
        deferreds.get('301')!.resolve(makeLiveRecord('301'));
        deferreds.get('302')!.resolve(makeLiveRecord('302', 4_800_000));
        await new Promise((r) => setTimeout(r, 20));
      });

      assert.strictEqual(api!.dossierEntries['cct-301'], undefined);
      assert.strictEqual(api!.hydrationStatus['cct-302'], 'hydrated');
      assert.strictEqual(api!.dossierEntries['cct-302']?.valuationZar, 4_800_000);
    });
  });

  it('aborts all active controllers on clearCompare, logout clear event, and provider unmount', async () => {
    await withDom(async ({ mount, unmount }) => {
      let api: ReturnType<typeof useCompareState> | null = null;
      const Consumer = () => {
        api = useCompareState();
        return React.createElement('div', null, String(api.compareItems.length));
      };

      const signals: AbortSignal[] = [];
      const mockFetcher = (_id: string, options?: { signal?: AbortSignal }) => {
        if (options?.signal) signals.push(options.signal);
        return new Promise<Record<string, unknown> | null>(() => {});
      };

      await mount(
        React.createElement(
          CompareProvider,
          { fetcher: mockFetcher, autoHydrate: true },
          React.createElement(Consumer)
        )
      );

      // 1. clearCompare
      await act(async () => {
        api!.addToCompare(makeParcel('cct-401'));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });
      assert.strictEqual(signals.length, 1);
      assert.strictEqual(signals[0].aborted, false);
      await act(async () => {
        api!.clearCompare();
      });
      assert.strictEqual(signals[0].aborted, true, 'clearCompare must abort active controllers');

      // 2. logout clear event
      await act(async () => {
        api!.addToCompare(makeParcel('cct-402'));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });
      assert.strictEqual(signals.length, 2);
      assert.strictEqual(signals[1].aborted, false);
      await act(async () => {
        clearPersistedCompareItems();
      });
      assert.strictEqual(signals[1].aborted, true, 'logout clear event must abort active controllers');

      // 3. provider unmount
      await act(async () => {
        api!.addToCompare(makeParcel('cct-403'));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });
      assert.strictEqual(signals.length, 3);
      assert.strictEqual(signals[2].aborted, false);
      await unmount();
      assert.strictEqual(signals[2].aborted, true, 'provider unmount must abort active controllers');
    });
  });

  it('aborts the previous controller on force: true and resets loading state on external abort', async () => {
    await withDom(async ({ mount }) => {
      let api: ReturnType<typeof useCompareState> | null = null;
      const Consumer = () => {
        api = useCompareState();
        return React.createElement('div', null, String(api.compareItems.length));
      };

      const calls: Array<{
        deferred: ReturnType<typeof createDeferred<Record<string, unknown> | null>>;
        signal?: AbortSignal;
      }> = [];

      const mockFetcher = (_id: string, options?: { signal?: AbortSignal }) => {
        const deferred = createDeferred<Record<string, unknown> | null>();
        calls.push({ deferred, signal: options?.signal });
        return deferred.promise;
      };

      await mount(
        React.createElement(
          CompareProvider,
          { fetcher: mockFetcher, autoHydrate: false },
          React.createElement(Consumer)
        )
      );

      await act(async () => {
        api!.addToCompare(makeParcel('cct-501'));
      });

      // External abort should reset hydrationStatus and clear loading placeholder
      const extController = new AbortController();
      let abortedPromise!: Promise<unknown>;
      await act(async () => {
        abortedPromise = api!.hydrateItem('cct-501', { signal: extController.signal });
        await new Promise((r) => setTimeout(r, 15));
      });
      assert.strictEqual(api!.hydrationStatus['cct-501'], 'loading');
      assert.strictEqual(calls.length, 1);

      await act(async () => {
        extController.abort();
        calls[0].deferred.resolve(makeLiveRecord('501', 1_000_000));
        await abortedPromise;
      });

      assert.notStrictEqual(
        api!.hydrationStatus['cct-501'],
        'loading',
        'external abort must clear loading hydrationStatus'
      );
      assert.strictEqual(
        api!.dossierEntries['cct-501'],
        undefined,
        'external abort must remove loading placeholder from dossierEntries'
      );

      // Force re-hydration aborts previous in-flight controller and keeps latest response
      let firstRun!: Promise<unknown>;
      let secondRun!: Promise<unknown>;
      await act(async () => {
        firstRun = api!.hydrateItem('cct-501');
        await new Promise((r) => setTimeout(r, 15));
      });
      assert.strictEqual(calls.length, 2);
      assert.strictEqual(calls[1].signal?.aborted, false);

      await act(async () => {
        secondRun = api!.hydrateItem('cct-501', { force: true });
        await new Promise((r) => setTimeout(r, 15));
      });
      assert.strictEqual(calls.length, 3);
      assert.strictEqual(calls[1].signal?.aborted, true, 'force: true must abort previous controller');
      assert.strictEqual(calls[2].signal?.aborted, false);

      await act(async () => {
        calls[1].deferred.resolve(makeLiveRecord('501', 1_111_111));
        calls[2].deferred.resolve(makeLiveRecord('501', 2_222_222));
        await Promise.all([firstRun, secondRun]);
      });

      assert.strictEqual(api!.hydrationStatus['cct-501'], 'hydrated');
      assert.strictEqual(api!.dossierEntries['cct-501']?.valuationZar, 2_222_222);
    });
  });

  it('auto-hydrates type: area items via suburbFetcher, strips polygon geometry in localStorage, and supports per-item abort and retry', async () => {
    await withDom(async ({ dom, mount }) => {
      let api: ReturnType<typeof useCompareState> | null = null;
      const Consumer = () => {
        api = useCompareState();
        return React.createElement('div', null, api.compareItems.map((i) => i.title).join('|'));
      };

      let shouldFailBoKaap = true;
      const signals = new Map<string, AbortSignal | undefined>();

      const mockSuburbFetcher = async (areaId: string, options?: { signal?: AbortSignal }) => {
        signals.set(areaId, options?.signal);
        if (areaId === 'bo-kaap' && shouldFailBoKaap) {
          throw new Error('The City of Cape Town valuation roll timed out before responding.');
        }
        return {
          suburb: {
            suburb: areaId === 'camps-bay-ext-2' ? 'CAMPS BAY EXT 2' : 'BO-KAAP',
            medianValueZar: areaId === 'camps-bay-ext-2' ? 14_500_000 : 4_100_000,
            zarPerSqm: areaId === 'camps-bay-ext-2' ? 52_000 : 35_000,
            propertyCount: areaId === 'camps-bay-ext-2' ? 420 : 680,
            valueChangePct: areaId === 'camps-bay-ext-2' ? 11.4 : 9.8,
            provenanceBadge: 'GV2025',
            geometry: {
              type: 'Polygon' as const,
              coordinates: [
                [
                  [18.37, -33.96],
                  [18.39, -33.96],
                  [18.39, -33.94],
                  [18.37, -33.94],
                  [18.37, -33.96],
                ],
              ],
            },
          },
          source: 'City of Cape Town Open Data Portal — GV2025',
        };
      };

      await mount(
        React.createElement(
          CompareProvider,
          { suburbFetcher: mockSuburbFetcher, autoHydrate: true },
          React.createElement(Consumer)
        )
      );

      await act(async () => {
        api!.addToCompare({
          id: 'camps-bay-ext-2',
          type: 'area',
          title: 'Camps Bay Ext 2',
          projectId: null,
        });
        api!.addToCompare({
          id: 'bo-kaap',
          type: 'area',
          title: 'Bo Kaap',
          projectId: null,
        });
      });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });

      assert.strictEqual(api!.hydrationStatus['camps-bay-ext-2'], 'hydrated');
      assert.strictEqual(api!.dossierEntries['camps-bay-ext-2']?.title, 'CAMPS BAY EXT 2');
      assert.strictEqual(api!.dossierEntries['camps-bay-ext-2']?.valuationZar, 14_500_000);
      assert.strictEqual(api!.dossierEntries['camps-bay-ext-2']?.zarPerSqm, 52_000);
      assert.strictEqual(api!.dossierEntries['camps-bay-ext-2']?.propertyCount, 420);
      assert.strictEqual(
        api!.dossierEntries['camps-bay-ext-2']?.provenance.verificationStatus,
        'verified-source-record'
      );

      // Persisted localStorage payload must strip polygon geometry while keeping slim metrics
      const rawStored = dom.window.localStorage.getItem(COMPARE_STORAGE_KEY);
      assert.ok(rawStored, 'must persist hydrated area items');
      const parsedStored = JSON.parse(rawStored!) as { items: CompareItem[] };
      const storedCampsBay = parsedStored.items.find((i) => i.id === 'camps-bay-ext-2');
      assert.ok(storedCampsBay, 'must persist camps-bay-ext-2');
      assert.strictEqual(storedCampsBay!.data?.geometry, undefined, 'must strip polygon geometry from localStorage');
      assert.strictEqual(storedCampsBay!.data?.medianValueZar, 14_500_000);
      assert.strictEqual(storedCampsBay!.data?.propertyCount, 420);

      // Failed area shows error state and recovers on forced retry
      assert.strictEqual(api!.hydrationStatus['bo-kaap'], 'error');
      assert.ok(
        api!.dossierEntries['bo-kaap']?.hydrationError?.includes('timed out'),
        'must capture area hydration error'
      );

      shouldFailBoKaap = false;
      await act(async () => {
        await api!.hydrateItem('bo-kaap', { force: true });
      });

      assert.strictEqual(api!.hydrationStatus['bo-kaap'], 'hydrated');
      assert.strictEqual(api!.dossierEntries['bo-kaap']?.title, 'BO-KAAP');
      assert.strictEqual(api!.dossierEntries['bo-kaap']?.valuationZar, 4_100_000);
      assert.ok(signals.get('camps-bay-ext-2'), 'must pass AbortSignal to suburbFetcher');
    });
  });

  it('returns added, duplicate, and full from addToCompare while preserving callback identity', async () => {
    await withDom(async ({ mount }) => {
      let api: ReturnType<typeof useCompareState> | null = null;
      const Consumer = () => {
        api = useCompareState();
        return React.createElement('div', null, String(api.compareItems.length));
      };

      await mount(
        React.createElement(
          CompareProvider,
          { autoHydrate: false },
          React.createElement(Consumer)
        )
      );

      const initialAddRef = api!.addToCompare;
      const results: Array<ReturnType<typeof initialAddRef>> = [];

      // Synchronous back-to-back calls within the same tick must see updated capacity and duplicates
      await act(async () => {
        results.push(api!.addToCompare(makeParcel('p-1')));
        results.push(api!.addToCompare(makeParcel('p-1'))); // duplicate in same tick
        results.push(api!.addToCompare(makeParcel('p-2')));
        results.push(api!.addToCompare(makeParcel('p-3')));
        results.push(api!.addToCompare(makeParcel('p-4')));
        results.push(api!.addToCompare(makeParcel('p-5'))); // exceeds MAX_COMPARE_ITEMS
      });

      assert.deepStrictEqual(results, ['added', 'duplicate', 'added', 'added', 'added', 'full']);
      assert.strictEqual(api!.compareItems.length, MAX_COMPARE_ITEMS);
      assert.strictEqual(api!.addToCompare, initialAddRef, 'addToCompare callback identity must remain stable');

      // Duplicate check still returns 'duplicate' even when tray is at capacity
      let dupAtCap: ReturnType<typeof initialAddRef> | null = null;
      let fullAfterRender: ReturnType<typeof initialAddRef> | null = null;
      await act(async () => {
        dupAtCap = api!.addToCompare(makeParcel('p-2'));
        fullAfterRender = api!.addToCompare(makeParcel('p-6'));
      });
      assert.strictEqual(dupAtCap, 'duplicate');
      assert.strictEqual(fullAfterRender, 'full');

      // Removing one frees a slot synchronously so the next addition returns 'added'
      let afterRemoveResult: ReturnType<typeof initialAddRef> | null = null;
      await act(async () => {
        api!.removeFromCompare('p-1');
        afterRemoveResult = api!.addToCompare(makeParcel('p-5'));
      });
      assert.strictEqual(afterRemoveResult, 'added');
      assert.strictEqual(api!.compareItems.length, MAX_COMPARE_ITEMS);
      assert.strictEqual(api!.isComparing('p-5'), true);
      assert.strictEqual(api!.addToCompare, initialAddRef);

      // Clearing resets capacity synchronously
      let afterClearResult: ReturnType<typeof initialAddRef> | null = null;
      await act(async () => {
        api!.clearCompare();
        afterClearResult = api!.addToCompare(makeParcel('p-7'));
      });
      assert.strictEqual(afterClearResult, 'added');
      assert.deepStrictEqual(
        api!.compareItems.map((i) => i.id),
        ['p-7']
      );
    });
  });
});
