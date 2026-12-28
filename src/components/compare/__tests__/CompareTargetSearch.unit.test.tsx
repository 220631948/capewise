/**
 * ============================================================
 * FILE: src/components/compare/__tests__/CompareTargetSearch.unit.test.tsx
 * PURPOSE:
 *   Unit and integration tests for CompareTargetSearch, ComparePage inline
 *   empty-state & Add Item slot search, and CompareTray quick-add popover.
 *   Verifies parcel and suburb selection, duplicate prevention,
 *   MAX_COMPARE_ITEMS enforcement, AbortController request cancellation on
 *   close, WAI-ARIA 1.2 combobox semantics, ConfidenceBadge provenance, and
 *   keyboard navigation (ArrowDown, ArrowUp, Enter, Escape).
 *
 * HARNESS: jsdom + React createRoot + MemoryRouter + CompareProvider (node:test).
 * ============================================================
 */

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import {
  CompareTargetSearch,
  normalizeParcelHitToCompareItem,
  normalizeSuburbHitToCompareItem,
  isTargetAlreadyComparing,
  resolveCompareHitConfidence,
  type CompareTargetSearchTestOverrides,
} from '../CompareTargetSearch';
import { CompareTray } from '../CompareTray';
import { ComparePage } from '@/pages/app/ComparePage';
import { AuthProvider } from '@/contexts/AuthContext';
import {
  CompareProvider,
  COMPARE_STORAGE_KEY,
  MAX_COMPARE_ITEMS,
  useCompareState,
  type CompareItem,
} from '@/contexts/CompareContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import { DataConfidenceTier } from '@/types/confidence';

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

interface DomContext {
  dom: JSDOM;
  container: HTMLElement;
  render: (element: React.ReactElement) => Promise<void>;
}

async function withDom(
  fn: (ctx: DomContext) => Promise<void>,
  initialUrl = 'http://localhost/app/compare',
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: initialUrl,
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'KeyboardEvent',
    'MouseEvent',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLButtonElement',
    'Node',
    'Element',
    'localStorage',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  const g = globalThis as Record<string, unknown>;
  for (const key of globals) {
    saved.set(key, g[key]);
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const render = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ dom, container, render });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const [key, value] of saved.entries()) {
      g[key] = value;
    }
    dom.window.close();
  }
}

async function setInputValue(dom: JSDOM, input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(
    dom.window.HTMLInputElement.prototype,
    'value',
  )?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  });
}

async function waitMs(ms: number): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function makeMockOverrides(
  overrides: Partial<CompareTargetSearchTestOverrides> = {},
): CompareTargetSearchTestOverrides {
  return {
    suburbDebounceMs: 5,
    omniSearch: {
      algoliaDebounceMs: 5,
      erfDebounceMs: 5,
      searchClient: {
        search: async () => ({
          results: [
            {
              hits: [
                {
                  objectID: 'cct-101',
                  id: 'cct-101',
                  erfNumber: '101',
                  address: '10 Main Road, Sea Point',
                  suburb: 'Sea Point',
                  municipality: 'City of Cape Town',
                  zoning: 'SR1',
                  valuationZar: 4_500_000,
                  extentM2: 650,
                  status: 'live',
                  center: { lng: 18.385, lat: -33.918 },
                  geometry: {
                    type: 'Polygon',
                    coordinates: [[[18.384, -33.918], [18.386, -33.918], [18.386, -33.919], [18.384, -33.918]]],
                  },
                },
                {
                  objectID: 'cct-202',
                  id: 'cct-202',
                  erfNumber: '202',
                  address: '22 Kloof Street, Gardens',
                  suburb: 'Gardens',
                  municipality: 'City of Cape Town',
                  zoning: 'MU2',
                  valuationZar: 6_200_000,
                  extentM2: 810,
                  status: 'cached_offline',
                  _isInstantCadastre: true,
                  center: { lng: 18.412, lat: -33.931 },
                },
              ],
            },
          ],
        }),
      },
      erfSearch: {
        results: [],
        authNotice: null,
        searchSuggestions: async () => {},
        clearResults: () => {},
      },
    },
    fetchSuburbs: async () =>
      new Response(
        JSON.stringify({
          suburbs: [
            {
              suburb: 'Sea Point',
              medianValueZar: 5_200_000,
              zarPerSqm: 42_000,
              propertyCount: 3420,
              valueChangePct: 12.4,
              provenanceBadge: 'CoCT GV2025 Roll',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ...overrides,
  };
}

describe('CompareTargetSearch normalization and deduplication helpers', () => {
  it('normalizes parcel hits to slim CompareItem without bulky GeoJSON geometry', () => {
    const item = normalizeParcelHitToCompareItem({
      objectID: 'cct-999',
      erfNumber: '999',
      address: '45 Beach Rd, Sea Point',
      suburb: 'Sea Point',
      zoning: 'GR4',
      valuationZar: 7_500_000,
      extentM2: 920,
      center: { lng: 18.385, lat: -33.918 },
      geometry: { type: 'Polygon', coordinates: [[[18.38, -33.91], [18.39, -33.91], [18.39, -33.92], [18.38, -33.91]]] },
    });

    assert.ok(item);
    assert.equal(item.id, 'cct-999');
    assert.equal(item.type, 'parcel');
    assert.equal(item.title, 'Erf 999 (Sea Point)');
    assert.equal(item.projectId, null);
    assert.equal('geometry' in (item.data ?? {}), false);
    assert.equal(item.data?.valuationZar, 7_500_000);
  });

  it('normalizes suburb hits to type: area keyed by canonical slug', () => {
    const item = normalizeSuburbHitToCompareItem({
      suburb: 'Sea Point',
      medianValueZar: 5_200_000,
      zarPerSqm: 42_000,
      propertyCount: 3420,
      valueChangePct: 12.4,
      provenanceBadge: 'CoCT GV2025 Roll',
    });

    assert.ok(item);
    assert.equal(item.id, 'sea-point');
    assert.equal(item.type, 'area');
    assert.equal(item.title, 'Sea Point');
    assert.equal(item.data?.medianValueZar, 5_200_000);
  });

  it('detects duplicates across cct- parcel prefixes and area slugs', () => {
    const existing: CompareItem[] = [
      { id: 'cct-101', type: 'parcel', title: 'Erf 101', projectId: null },
      { id: 'sea-point', type: 'area', title: 'Sea Point', projectId: null },
    ];
    const isComparing = (id: string) => existing.some((i) => i.id === id);

    assert.equal(
      isTargetAlreadyComparing(
        { id: '101', type: 'parcel', title: 'Erf 101', projectId: null },
        existing,
        isComparing,
      ),
      true,
    );
    assert.equal(
      isTargetAlreadyComparing(
        { id: 'Sea%20Point', type: 'area', title: 'Sea Point', projectId: null },
        existing,
        isComparing,
      ),
      true,
    );
    assert.equal(
      isTargetAlreadyComparing(
        { id: 'cct-303', type: 'parcel', title: 'Erf 303', projectId: null },
        existing,
        isComparing,
      ),
      false,
    );
  });

  it('resolves VERIFIED, ESTIMATED, and UNAVAILABLE confidence tiers', () => {
    assert.equal(
      resolveCompareHitConfidence({ status: 'live' }).tier,
      DataConfidenceTier.VERIFIED,
    );
    assert.equal(
      resolveCompareHitConfidence({ status: 'cached_offline', _isInstantCadastre: true }).tier,
      DataConfidenceTier.ESTIMATED,
    );
    assert.equal(
      resolveCompareHitConfidence({ status: 'demo' }).tier,
      DataConfidenceTier.UNAVAILABLE,
    );
  });
});

describe('ComparePage inline search, hydration, URL sync, and capacity enforcement', () => {
  it('adds a parcel from the empty state, hydrates it, and syncs ?erfs= without navigating to /app/map, then adds a suburb from the Add Item slot and syncs ?areas=', async () => {
    await withDom(async ({ dom, container, render }) => {
      dom.window.localStorage.removeItem(COMPARE_STORAGE_KEY);

      let latestSearch = '';
      const LocationSpy = () => {
        const loc = useLocation();
        latestSearch = loc.search;
        return null;
      };

      const hydratedParcels: string[] = [];
      const hydratedAreas: string[] = [];

      const mockParcelFetcher = async (id: string) => {
        hydratedParcels.push(id);
        return {
          id: `wcgp-${id}`,
          erfNumber: id,
          suburb: 'Sea Point',
          municipality: 'City of Cape Town',
          zoning: 'SR1',
          marketValuation: 4_500_000,
          extentM2: 650,
          center: { lng: 18.385, lat: -33.918 },
        };
      };

      const mockSuburbFetcher = async (areaId: string) => {
        hydratedAreas.push(areaId);
        return {
          suburb: {
            suburb: 'Sea Point',
            medianValueZar: 5_200_000,
            zarPerSqm: 42_000,
            propertyCount: 3420,
            valueChangePct: 12.4,
            provenanceBadge: 'CoCT GV2025 Roll',
          },
          source: 'CoCT GV2025',
        };
      };

      const searchOverrides = makeMockOverrides();

      await render(
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            ConnectionHealthProvider,
            null,
            React.createElement(
              CompareProvider,
              {
                fetcher: mockParcelFetcher,
                suburbFetcher: mockSuburbFetcher,
                autoHydrate: true,
              },
              React.createElement(
                MemoryRouter,
                { initialEntries: ['/app/compare'] },
                React.createElement(LocationSpy),
                React.createElement(
                  Routes,
                  null,
                  React.createElement(Route, {
                    path: '/app/compare',
                    element: React.createElement(ComparePage, {
                      _searchTestOverrides: searchOverrides,
                    }),
                  }),
                ),
              ),
            ),
          ),
        ),
      );

      // Empty state should show combobox AND secondary Explore Map action
      const emptyInput = container.querySelector('input[role="combobox"]') as HTMLInputElement | null;
      assert.ok(emptyInput, 'empty state must render a role="combobox" search input');
      assert.ok(
        container.textContent?.includes('Explore Map'),
        'empty state must retain Explore Map as secondary action',
      );

      // Search and select parcel Erf 101
      await setInputValue(dom, emptyInput, 'Sea Point');
      await waitMs(40);

      const options = Array.from(container.querySelectorAll('[role="option"]'));
      assert.ok(options.length >= 2, 'must render parcel and suburb options');
      assert.ok(
        container.textContent?.includes('VERIFIED'),
        'must render ConfidenceBadge tier next to search hits',
      );

      await act(async () => {
        (options[0] as HTMLElement).click();
      });
      await waitMs(40);

      assert.ok(hydratedParcels.includes('101'), 'selecting parcel must trigger auto-hydration');
      assert.ok(
        latestSearch.includes('erfs=cct-101'),
        `URL must sync ?erfs=cct-101, got "${latestSearch}"`,
      );

      // Now Add Item slot should be rendered with inline combobox + Pick from Map link
      const slotInput = container.querySelector('input[role="combobox"]') as HTMLInputElement | null;
      assert.ok(slotInput, 'Add Item slot must render inline search combobox');
      assert.ok(
        container.textContent?.includes('Pick from Map'),
        'Add Item slot must include secondary Pick from Map link',
      );

      // Search again: Erf 101 should be marked Added & aria-disabled="true", Sea Point suburb selectable
      await setInputValue(dom, slotInput, 'Sea Point');
      await waitMs(40);

      const slotOptions = Array.from(container.querySelectorAll('[role="option"]'));
      const firstOption = slotOptions[0] as HTMLElement;
      assert.equal(
        firstOption.getAttribute('aria-disabled'),
        'true',
        'already-added parcel must have aria-disabled="true"',
      );
      assert.ok(
        firstOption.textContent?.includes('Added'),
        'already-added parcel must display Added label',
      );

      // Clicking disabled option must not duplicate
      await act(async () => {
        firstOption.click();
      });
      await waitMs(20);
      assert.ok(
        container.textContent?.includes(`Comparing 1 of ${MAX_COMPARE_ITEMS}`),
        'clicking already-added option must not duplicate item',
      );

      // Select the Sea Point suburb option
      const suburbOption = slotOptions.find((el) =>
        el.textContent?.includes('Cape Town Suburb'),
      ) as HTMLElement | undefined;
      assert.ok(suburbOption, 'must render Cape Town suburb option');

      await act(async () => {
        suburbOption.click();
      });
      await waitMs(40);

      assert.ok(
        hydratedAreas.includes('sea-point'),
        'selecting suburb must trigger CompareContext area auto-hydration',
      );
      assert.ok(
        latestSearch.includes('areas=sea-point'),
        `URL must sync ?areas=sea-point, got "${latestSearch}"`,
      );
      assert.ok(
        container.textContent?.includes(`Comparing 2 of ${MAX_COMPARE_ITEMS}`),
        'compare count must increment to 2',
      );
    });
  });

  it('hides the Add Item slot when MAX_COMPARE_ITEMS items are active', async () => {
    await withDom(async ({ dom, container, render }) => {
      const fullItems: CompareItem[] = Array.from({ length: MAX_COMPARE_ITEMS }, (_, i) => ({
        id: `cct-${i + 1}`,
        type: 'parcel',
        title: `Erf ${i + 1}`,
        projectId: null,
      }));
      dom.window.localStorage.setItem(
        COMPARE_STORAGE_KEY,
        JSON.stringify({ schemaVersion: 1, items: fullItems }),
      );

      await render(
        React.createElement(
          AuthProvider,
          null,
          React.createElement(
            ConnectionHealthProvider,
            null,
            React.createElement(
              CompareProvider,
              { autoHydrate: false },
              React.createElement(
                MemoryRouter,
                { initialEntries: ['/app/compare'] },
                React.createElement(
                  Routes,
                  null,
                  React.createElement(Route, {
                    path: '/app/compare',
                    element: React.createElement(ComparePage),
                  }),
                ),
              ),
            ),
          ),
        ),
      );

      assert.equal(
        container.querySelector('section[aria-label="Add comparison item"]'),
        null,
        'Add Item slot must be hidden when MAX_COMPARE_ITEMS is reached',
      );
    });
  });
});

describe('CompareTray quick-add popover, keyboard navigation, and request cancellation', () => {
  it('opens quick-add popover on /app/map, supports ArrowDown/ArrowUp/Enter/Escape, appends items, and hides trigger at MAX_COMPARE_ITEMS', async () => {
    await withDom(
      async ({ dom, container, render }) => {
        const seedItems: CompareItem[] = [
          { id: 'cct-101', type: 'parcel', title: 'Erf 101', projectId: null },
        ];
        dom.window.localStorage.setItem(
          COMPARE_STORAGE_KEY,
          JSON.stringify({ schemaVersion: 1, items: seedItems }),
        );

        let capturedCount = 0;
        const CountSpy = () => {
          const { compareItems } = useCompareState();
          capturedCount = compareItems.length;
          return null;
        };

        await render(
          React.createElement(
            AuthProvider,
            null,
            React.createElement(
              ConnectionHealthProvider,
              null,
              React.createElement(
                CompareProvider,
                { autoHydrate: false },
                React.createElement(
                  MemoryRouter,
                  { initialEntries: ['/app/map'] },
                  React.createElement(CountSpy),
                  React.createElement(CompareTray, {
                    _searchTestOverrides: makeMockOverrides(),
                  }),
                ),
              ),
            ),
          ),
        );

        const trigger = container.querySelector(
          `button[aria-label="Add comparison target (slot 2 of ${MAX_COMPARE_ITEMS})"]`,
        ) as HTMLButtonElement | null;
        assert.ok(trigger, 'CompareTray must render an interactive quick-add open-slot button');
        assert.ok(
          trigger.className.includes('min-h-[44px]') && trigger.className.includes('min-w-[44px]'),
          'CompareTray trigger must enforce 44x44px minimum touch target',
        );

        // Open popover
        await act(async () => {
          trigger.click();
        });

        const dialog = container.querySelector('[role="dialog"][aria-label="Quick-add comparison target"]');
        assert.ok(dialog, 'clicking quick-add trigger must open search popover');

        const input = dialog.querySelector('input[role="combobox"]') as HTMLInputElement | null;
        assert.ok(input, 'popover must contain combobox input');

        await setInputValue(dom, input, 'Sea Point');
        await waitMs(40);

        assert.equal(input.getAttribute('aria-expanded'), 'true');
        const initialActiveId = input.getAttribute('aria-activedescendant');
        assert.ok(initialActiveId, 'aria-activedescendant must point to active option');

        // ArrowDown moves to second option (cct-202)
        await act(async () => {
          input.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
          );
        });
        const secondActiveId = input.getAttribute('aria-activedescendant');
        assert.notEqual(secondActiveId, initialActiveId, 'ArrowDown must advance active option');

        // ArrowUp moves back to first option, then ArrowDown back to second
        await act(async () => {
          input.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }),
          );
        });
        assert.equal(
          input.getAttribute('aria-activedescendant'),
          initialActiveId,
          'ArrowUp must move back to previous option',
        );

        await act(async () => {
          input.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
          );
        });

        // Enter selects cct-202
        await act(async () => {
          input.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
          );
        });
        await waitMs(20);

        assert.equal(capturedCount, 2, 'Enter must add the highlighted parcel to CompareContext');

        // Escape closes the popover
        await act(async () => {
          input.dispatchEvent(
            new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
          );
        });
        assert.equal(
          container.querySelector('[role="dialog"][aria-label="Quick-add comparison target"]'),
          null,
          'Escape must close the quick-add popover',
        );
      },
      'http://localhost/app/map',
    );
  });

  it('hides CompareTray quick-add trigger when MAX_COMPARE_ITEMS is reached', async () => {
    await withDom(
      async ({ dom, container, render }) => {
        const fullItems: CompareItem[] = Array.from({ length: MAX_COMPARE_ITEMS }, (_, i) => ({
          id: `cct-${i + 1}`,
          type: 'parcel',
          title: `Erf ${i + 1}`,
          projectId: null,
        }));
        dom.window.localStorage.setItem(
          COMPARE_STORAGE_KEY,
          JSON.stringify({ schemaVersion: 1, items: fullItems }),
        );

        await render(
          React.createElement(
            AuthProvider,
            null,
            React.createElement(
              ConnectionHealthProvider,
              null,
              React.createElement(
                CompareProvider,
                { autoHydrate: false },
                React.createElement(
                  MemoryRouter,
                  { initialEntries: ['/app/map'] },
                  React.createElement(CompareTray),
                ),
              ),
            ),
          ),
        );

        assert.equal(
          container.querySelector('button[aria-haspopup="dialog"]'),
          null,
          'CompareTray quick-add trigger must hide at MAX_COMPARE_ITEMS',
        );
      },
      'http://localhost/app/map',
    );
  });

  it('aborts in-flight parcel and suburb search requests when popover closes', async () => {
    await withDom(
      async ({ dom, container, render }) => {
        dom.window.localStorage.removeItem(COMPARE_STORAGE_KEY);

        let erfSignal: AbortSignal | undefined;
        let suburbSignal: AbortSignal | undefined;

        const hangingOverrides: CompareTargetSearchTestOverrides = {
          suburbDebounceMs: 5,
          omniSearch: {
            algoliaDebounceMs: 5,
            erfDebounceMs: 5,
            searchClient: {
              search: async () => ({ results: [{ hits: [] }] }),
            },
            erfSearch: {
              results: [],
              authNotice: null,
              searchSuggestions: async (_term, _center, signal) => {
                erfSignal = signal;
                return new Promise(() => {});
              },
              clearResults: () => {},
            },
          },
          fetchSuburbs: async (_url, init) => {
            suburbSignal = init?.signal ?? undefined;
            return new Promise(() => {});
          },
        };

        const renderWrapper = (isOpen: boolean) =>
          React.createElement(
            AuthProvider,
            null,
            React.createElement(
              ConnectionHealthProvider,
              null,
              React.createElement(
                CompareProvider,
                { autoHydrate: false },
                React.createElement(CompareTargetSearch, {
                  variant: 'popover',
                  isOpen,
                  _testOverrides: hangingOverrides,
                }),
              ),
            ),
          );

        await render(renderWrapper(true));

        const input = container.querySelector('input[role="combobox"]') as HTMLInputElement;
        await setInputValue(dom, input, 'Sea Point');
        await waitMs(40);

        assert.ok(erfSignal, 'ERF search must receive an AbortSignal');
        assert.ok(suburbSignal, 'Suburb fetch must receive an AbortSignal');
        assert.equal(erfSignal.aborted, false);
        assert.equal(suburbSignal.aborted, false);

        // Close popover -> both signals must abort immediately
        await render(renderWrapper(false));

        assert.equal(erfSignal.aborted, true, 'closing popover must abort in-flight ERF search');
        assert.equal(suburbSignal.aborted, true, 'closing popover must abort in-flight suburb fetch');
      },
      'http://localhost/app/map',
    );
  });
});
