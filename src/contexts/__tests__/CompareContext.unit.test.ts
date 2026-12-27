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

  it('recovers aborted loading state and hydrates both parcels when parcel B is added while parcel A is loading', async () => {
    await withDom(async ({ dom, mount }) => {
      dom.window.localStorage.removeItem(COMPARE_STORAGE_KEY);
      let api: ReturnType<typeof useCompareState> | null = null;
      const Consumer = () => {
        api = useCompareState();
        return React.createElement('div', null, String(api.compareItems.length));
      };

      const callsById = new Map<string, number>();
      let resolveFirstA: ((value: Record<string, unknown> | null) => void) | null = null;
      let firstASignal: AbortSignal | undefined;

      const mockFetcher = (id: string, options?: { signal?: AbortSignal }) => {
        const attempt = (callsById.get(id) ?? 0) + 1;
        callsById.set(id, attempt);

        if (id === '101' && attempt === 1) {
          firstASignal = options?.signal;
          return new Promise<Record<string, unknown> | null>((resolve) => {
            resolveFirstA = resolve;
          });
        }

        return Promise.resolve({
          id: `wcgp-${id}`,
          erfNumber: id,
          suburb: id === '101' ? 'Gardens' : 'Sea Point',
          municipality: 'City of Cape Town',
          center: { lng: 18.41, lat: -33.92 },
          zoning: 'SR1',
          zoningCategory: 'Single Residential',
          marketValuation: id === '101' ? 3_500_000 : 4_200_000,
          extentM2: id === '101' ? 600 : 750,
          provenance: {
            sourceId: 'cct-cadastre',
            sourceName: 'City of Cape Town Open Data',
            retrievalTimestamp: '2026-12-26T10:00:00.000Z',
            verificationStatus: 'verified-source-record',
          },
        });
      };

      await mount(
        React.createElement(
          CompareProvider,
          { fetcher: mockFetcher, autoHydrate: true },
          React.createElement(Consumer)
        )
      );

      // Add parcel A; its first fetch stays pending in-flight
      await act(async () => {
        api!.addToCompare(makeParcel('cct-101'));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 15));
      });
      assert.strictEqual(api!.hydrationStatus['cct-101'], 'loading');
      assert.ok(firstASignal && !firstASignal.aborted, 'initial fetch for A should be active');

      // Add parcel B while parcel A is still loading
      await act(async () => {
        api!.addToCompare(makeParcel('cct-202'));
      });
      assert.strictEqual(firstASignal?.aborted, true, 'adding parcel B aborts prior effect controller');

      // Settle the aborted first promise and allow the second effect pass to complete
      await act(async () => {
        resolveFirstA?.(null);
        await new Promise((resolve) => setTimeout(resolve, 25));
      });

      assert.strictEqual(callsById.get('101'), 2, 'parcel A must be re-queued after abort');
      assert.strictEqual(callsById.get('202'), 1, 'parcel B must be hydrated');
      assert.notStrictEqual(api!.hydrationStatus['cct-101'], 'loading');
      assert.notStrictEqual(api!.hydrationStatus['cct-202'], 'loading');
      assert.strictEqual(api!.dossierEntries['cct-101']?.erfNumber, '101');
      assert.strictEqual(api!.dossierEntries['cct-202']?.erfNumber, '202');
      assert.strictEqual(api!.dossierEntries['cct-101']?.valuationZar, 3_500_000);
      assert.strictEqual(api!.dossierEntries['cct-202']?.valuationZar, 4_200_000);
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
