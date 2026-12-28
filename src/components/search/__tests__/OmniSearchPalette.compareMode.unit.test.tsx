/**
 * ============================================================
 * FILE: src/components/search/__tests__/OmniSearchPalette.compareMode.unit.test.tsx
 * PURPOSE:
 *   Unit and accessibility tests verifying compare-selection mode in
 *   OmniSearchPalette as well as CompareTray and ComparePage trigger wiring.
 *
 * RESPONSIBILITIES:
 *   - Verify openCompareSearchPalette opens OmniSearchPalette in compare mode
 *     with the slot capacity badge, hides Pages/AI/Layers chips, and suppresses
 *     page and layer results
 *   - Verify selecting parcel and suburb hits appends stubs to CompareContext
 *     without navigating to /app/map or dispatching map:center-on-feature
 *   - Verify hits already in CompareContext display an Added badge and cannot
 *     be duplicated
 *   - Verify the modal stays open while slots remain, auto-closes with a toast
 *     at MAX_COMPARE_ITEMS, and restores focus to the triggering button on close
 *   - Verify Cmd+K / header trigger preserves default map navigation behavior
 *   - Verify CompareTray open slot and ComparePage triggers open compare mode
 *     and update tray count / URL parameters
 *   - Verify zero axe-core ARIA violations in compare-selection mode
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for OmniSearchPalette compare-selection mode,
 *   CompareTray quick-add slot, and ComparePage empty state / Add Item slot.
 *
 * KEY ELEMENTS:
 *   - JSDOM + MemoryRouter + CompareProvider + AuthContext + ProfileContext harness
 *   - axe-core accessibility verification in compare-selection mode
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router, axe-core
 *   - ../OmniSearchPalette, @/components/compare/CompareTray, @/contexts/CompareContext,
 *     @/utils/compareSearchTrigger, @/components/ui/useToast
 *
 * DATA FLOW:
 *   Input: simulated trigger clicks, typing, result selections, and Escape/Cmd+K keys
 *   Output: assertions on CompareContext items, DOM badges, route path, focus, and toasts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created compare-selection mode unit test suite.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/search/__tests__/OmniSearchPalette.compareMode.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import axe from 'axe-core';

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

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/compare',
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'KeyboardEvent',
    'MouseEvent',
    'NodeFilter',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLButtonElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'ResizeObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'localStorage',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
  }

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, val] of saved.entries()) {
        (globalThis as Record<string, unknown>)[key] = val;
      }
      dom.window.close();
    },
  };
}

function setNativeInputValue(input: HTMLInputElement, value: string) {
  const proto = (input.ownerDocument.defaultView as Window & typeof globalThis).HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new input.ownerDocument.defaultView!.Event('input', { bubbles: true }));
}

async function flush(ms = 30) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function makeParcelHit(id: string, erfNumber: string, suburb = 'Sea Point') {
  return {
    objectID: id,
    id,
    name: `${erfNumber} Main Road`,
    formattedAddress: `${erfNumber} Main Road, ${suburb}`,
    erfNumber,
    suburb,
    zoning: 'GR4',
    extentSqm: 620,
    lastValuation: 8500000,
    lng: 18.389,
    lat: -33.917,
  };
}

test('OmniSearchPalette compare mode filters chips/results, appends parcels & suburbs without map navigation, marks duplicates, and auto-closes at MAX_COMPARE_ITEMS', async () => {
  const { dom, container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;

  const { searchClient } = await import('@/lib/algolia');
  const originalSearch = searchClient.search;

  const parcels = [
    makeParcelHit('cct-1001', '1001', 'Sea Point'),
    makeParcelHit('cct-1002', '1002', 'Sea Point'),
    makeParcelHit('cct-1003', '1003', 'Sea Point'),
    makeParcelHit('cct-1004', '1004', 'Sea Point'),
  ];

  (searchClient as unknown as { search: typeof searchClient.search }).search = (async () => ({
    results: [{ hits: parcels }],
  })) as typeof searchClient.search;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/suburbs')) {
      return new Response(
        JSON.stringify({
          suburbs: [
            {
              suburb: 'Sea Point',
              medianValueZar: 6200000,
              zarPerSqm: 48000,
              propertyCount: 310,
              valueChangePct: 12.4,
              provenanceBadge: 'GV2025',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ hits: parcels, suburbs: [], suggestions: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const mapCenterEvents: CustomEvent[] = [];
  const handleMapCenter = (e: Event) => mapCenterEvents.push(e as CustomEvent);
  dom.window.addEventListener('map:center-on-feature', handleMapCenter);

  const [
    { createRoot },
    { OmniSearchPalette },
    { CompareProvider, useCompareState, MAX_COMPARE_ITEMS },
    { openCompareSearchPalette },
    { AuthContext },
    { ProfileContext },
    { useToast },
  ] = await Promise.all([
    import('react-dom/client'),
    import('../OmniSearchPalette'),
    import('@/contexts/CompareContext'),
    import('@/utils/compareSearchTrigger'),
    import('@/contexts/AuthContext'),
    import('@/contexts/useProfile'),
    import('@/components/ui/useToast'),
  ]);

  let latestPath = '/app/compare';
  let latestItems: Array<{ id: string; type: string; title: string }> = [];
  let latestToasts: Array<{ title?: React.ReactNode; description?: React.ReactNode }> = [];

  const Harness: React.FC = () => {
    const location = useLocation();
    const { compareItems } = useCompareState();
    const { toasts } = useToast();
    latestPath = location.pathname;
    latestItems = compareItems.map((i) => ({ id: i.id, type: i.type, title: i.title }));
    latestToasts = toasts;
    return React.createElement(
      'div',
      null,
      React.createElement(
        'button',
        {
          type: 'button',
          id: 'compare-trigger-btn',
          onClick: (e: React.MouseEvent<HTMLButtonElement>) => openCompareSearchPalette(e.currentTarget),
        },
        'Open Compare Search',
      ),
      React.createElement(OmniSearchPalette, { activeLayers: [] }),
    );
  };

  const root: Root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          {
            value: {
              user: { uid: 'analyst-1', email: 'analyst@capewise.test' },
              claims: { role: 'standard_user', tenantId: 'tenant-1' },
              loading: false,
            } as never,
          },
          React.createElement(
            ProfileContext.Provider,
            {
              value: {
                profile: { tenantId: 'tenant-1', role: 'standard_user' },
                loading: false,
                isSuperAdmin: false,
                isTenantAdmin: false,
              } as never,
            },
            React.createElement(
              CompareProvider,
              { autoHydrate: false },
              React.createElement(
                MemoryRouter,
                { initialEntries: ['/app/compare'] },
                React.createElement(Harness),
              ),
            ),
          ),
        ),
      );
    });

    const triggerBtn = dom.window.document.getElementById('compare-trigger-btn') as HTMLButtonElement;
    assert.ok(triggerBtn, 'expected compare trigger button');

    // Open in compare-selection mode
    await act(async () => {
      triggerBtn.click();
    });
    await flush(60);

    const dialog = dom.window.document.querySelector<HTMLElement>('[role="dialog"]');
    assert.ok(dialog, 'expected OmniSearchPalette dialog to open in compare mode');
    assert.equal(dialog.getAttribute('data-overlay-id'), 'omni-search');
    assert.equal(dialog.getAttribute('data-overlay-modal-lock'), 'true');

    // Verify compare banner and slot badge (0 of 4)
    const slotBadge = dialog.querySelector('[data-testid="omni-compare-slot-badge"]');
    assert.ok(slotBadge, 'expected compare slot badge');
    assert.match(slotBadge.textContent || '', new RegExp(`0 of ${MAX_COMPARE_ITEMS}`));

    // Verify unrelated filter chips are hidden
    const chipTexts = Array.from(
      dialog.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Search mode"] button'),
    ).map((b: HTMLButtonElement) => b.textContent?.trim() || '');
    assert.ok(!chipTexts.some((t) => t.includes('Pages')), 'Pages chip should be hidden in compare mode');
    assert.ok(!chipTexts.some((t) => t.includes('AI spatial query')), 'AI chip should be hidden in compare mode');
    assert.ok(!chipTexts.some((t) => t.includes('Layer & Styler Filter')), 'Layers chip should be hidden in compare mode');
    assert.ok(chipTexts.some((t) => t.includes('Address / Erf Number')), 'Address / Erf chip should remain visible');

    // Search for Sea Point (returns 1 suburb + 4 parcels; no workspace pages or layers)
    const input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    assert.ok(input, 'expected combobox input');
    await act(async () => {
      setNativeInputValue(input, 'Sea Point');
    });
    await flush(420);

    // Ensure no Workspace Pages or Map Layers sections render
    assert.ok(!dialog.textContent?.includes('Workspace Pages'), 'Workspace Pages must not render in compare mode');
    assert.ok(!dialog.textContent?.includes('Map Layers & Stylers'), 'Map Layers must not render in compare mode');

    // Run axe-core in compare-selection mode with suburbs and parcels rendered
    const axeResults = await axe.run(dialog, {
      rules: {
        'color-contrast': { enabled: false },
        region: { enabled: false },
      },
    });
    assert.equal(
      axeResults.violations.length,
      0,
      `Expected 0 axe violations in compare mode, got: ${JSON.stringify(axeResults.violations.map((v) => v.id))}`,
    );

    // Select suburb hit -> adds 'area' stub, keeps modal open, stays on /app/compare
    const suburbOption = dialog.querySelector<HTMLButtonElement>('button[role="option"][id*="-option-suburb-0"]');
    assert.ok(suburbOption, 'expected suburb option');
    assert.match(suburbOption.textContent || '', /Add to Compare/);
    await act(async () => {
      suburbOption.click();
    });
    await flush(30);

    assert.equal(latestPath, '/app/compare', 'must not navigate away from /app/compare');
    assert.equal(mapCenterEvents.length, 0, 'must not dispatch map:center-on-feature');
    assert.equal(latestItems.length, 1);
    assert.equal(latestItems[0].type, 'area');
    assert.equal(latestItems[0].id, 'sea-point');
    assert.ok(dom.window.document.querySelector('[role="dialog"]'), 'modal should remain open while slots remain');
    assert.match(slotBadge.textContent || '', new RegExp(`1 of ${MAX_COMPARE_ITEMS}`));

    // Suburb hit now displays Added badge and prevents duplicate addition
    assert.match(suburbOption.textContent || '', /Added/);
    assert.equal(suburbOption.getAttribute('aria-disabled'), 'true');
    await act(async () => {
      suburbOption.click();
    });
    await flush(20);
    assert.equal(latestItems.length, 1, 'duplicate suburb click must not add a second item');

    // Add 2 parcels while modal stays open
    const parcel0 = dialog.querySelector<HTMLButtonElement>('button[role="option"][id*="-option-parcel-0"]');
    const parcel1 = dialog.querySelector<HTMLButtonElement>('button[role="option"][id*="-option-parcel-1"]');
    const parcel2 = dialog.querySelector<HTMLButtonElement>('button[role="option"][id*="-option-parcel-2"]');
    assert.ok(parcel0 && parcel1 && parcel2, 'expected parcel options');

    await act(async () => {
      parcel0.click();
    });
    await flush(25);
    assert.equal(latestItems.length, 2);
    assert.match(parcel0.textContent || '', /Added/);
    assert.ok(dom.window.document.querySelector('[role="dialog"]'), 'modal stays open at 2/4');

    // Clicking parcel0 again must not duplicate
    await act(async () => {
      parcel0.click();
    });
    await flush(20);
    assert.equal(latestItems.length, 2, 'duplicate parcel click must not add a duplicate');

    await act(async () => {
      parcel1.click();
    });
    await flush(25);
    assert.equal(latestItems.length, 3);
    assert.ok(dom.window.document.querySelector('[role="dialog"]'), 'modal stays open at 3/4');

    // Adding the 4th item reaches MAX_COMPARE_ITEMS -> auto-closes modal, emits toast, restores focus
    await act(async () => {
      parcel2.click();
    });
    await flush(40);

    assert.equal(latestItems.length, MAX_COMPARE_ITEMS);
    assert.equal(dom.window.document.querySelector('[role="dialog"]'), null, 'modal should auto-close at MAX_COMPARE_ITEMS');
    assert.equal(latestPath, '/app/compare', 'must still stay on /app/compare');
    assert.equal(mapCenterEvents.length, 0, 'must never dispatch map:center-on-feature in compare mode');
    assert.ok(
      latestToasts.some((t) => String(t.title || '').toLowerCase().includes('full')),
      'expected capacity-reached confirmation toast',
    );
    assert.equal(
      dom.window.document.activeElement,
      triggerBtn,
      'focus should return to triggering button after auto-close',
    );
  } finally {
    dom.window.removeEventListener('map:center-on-feature', handleMapCenter);
    act(() => {
      root.unmount();
    });
    (searchClient as unknown as { search: typeof searchClient.search }).search = originalSearch;
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('CompareTray open slot opens compare mode, updates tray count on selection, and Escape restores focus; Cmd+K preserves default map navigation', async () => {
  const { dom, container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;

  const { searchClient } = await import('@/lib/algolia');
  const originalSearch = searchClient.search;

  const parcelA = makeParcelHit('cct-2001', '2001', 'Gardens');
  const parcelB = makeParcelHit('cct-2002', '2002', 'Gardens');

  (searchClient as unknown as { search: typeof searchClient.search }).search = (async () => ({
    results: [{ hits: [parcelA, parcelB] }],
  })) as typeof searchClient.search;

  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ hits: [parcelA, parcelB], suburbs: [], suggestions: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  const mapCenterEvents: CustomEvent[] = [];
  const handleMapCenter = (e: Event) => mapCenterEvents.push(e as CustomEvent);
  dom.window.addEventListener('map:center-on-feature', handleMapCenter);

  const [
    { createRoot },
    { OmniSearchPalette },
    { CompareTray },
    { CompareProvider, useCompareState },
    { AuthContext },
    { ProfileContext },
  ] = await Promise.all([
    import('react-dom/client'),
    import('../OmniSearchPalette'),
    import('@/components/compare/CompareTray'),
    import('@/contexts/CompareContext'),
    import('@/contexts/AuthContext'),
    import('@/contexts/useProfile'),
  ]);

  let latestPath = '/app/dashboard';

  const SeedAndHarness: React.FC = () => {
    const location = useLocation();
    const { addToCompare, compareItems } = useCompareState();
    latestPath = location.pathname;
    React.useEffect(() => {
      if (compareItems.length === 0) {
        addToCompare({
          id: 'cct-2001',
          type: 'parcel',
          title: 'Erf 2001',
          projectId: null,
        });
      }
    }, [addToCompare, compareItems.length]);

    return React.createElement(
      'div',
      null,
      React.createElement(OmniSearchPalette, { activeLayers: [] }),
      React.createElement(CompareTray),
    );
  };

  const root: Root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          {
            value: {
              user: { uid: 'analyst-2', email: 'analyst2@capewise.test' },
              claims: { role: 'standard_user', tenantId: 'tenant-1' },
              loading: false,
            } as never,
          },
          React.createElement(
            ProfileContext.Provider,
            {
              value: {
                profile: { tenantId: 'tenant-1', role: 'standard_user' },
                loading: false,
                isSuperAdmin: false,
                isTenantAdmin: false,
              } as never,
            },
            React.createElement(
              CompareProvider,
              { autoHydrate: false },
              React.createElement(
                MemoryRouter,
                { initialEntries: ['/app/dashboard'] },
                React.createElement(SeedAndHarness),
              ),
            ),
          ),
        ),
      );
    });
    await flush(30);

    // CompareTray shows 1/4 and the open slot button
    const addSlotBtn = dom.window.document.querySelector<HTMLButtonElement>(
      'button[aria-label="Add parcel or suburb to compare"]',
    );
    assert.ok(addSlotBtn, 'expected CompareTray open slot button');
    assert.ok(dom.window.document.body.textContent?.includes('1/4'), 'expected 1/4 in CompareTray');

    // Click open slot in CompareTray -> opens compare mode
    await act(async () => {
      addSlotBtn.click();
    });
    await flush(60);

    const dialog = dom.window.document.querySelector<HTMLElement>('[role="dialog"]');
    assert.ok(dialog, 'expected compare-mode dialog from CompareTray');
    assert.ok(dialog.querySelector('[data-testid="omni-compare-banner"]'), 'expected compare banner');

    const input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    await act(async () => {
      setNativeInputValue(input, 'Gardens');
    });
    await flush(350);

    // First parcel (cct-2001) is already Added; second parcel (cct-2002) is addable
    const options = Array.from(
      dialog.querySelectorAll<HTMLButtonElement>('button[role="option"][id*="-option-parcel-"]'),
    ) as HTMLButtonElement[];
    const existingOpt = options.find((el) => (el.textContent || '').includes('2001'));
    const newOpt = options.find((el) => (el.textContent || '').includes('2002'));
    assert.ok(existingOpt && newOpt, 'expected both parcel options');
    assert.match(existingOpt.textContent || '', /Added/);
    assert.match(newOpt.textContent || '', /Add to Compare/);

    await act(async () => {
      newOpt.click();
    });
    await flush(30);

    // Tray count updates immediately to 2/4 without leaving /app/dashboard
    assert.ok(dom.window.document.body.textContent?.includes('2/4'), 'expected CompareTray count to update to 2/4');
    assert.equal(latestPath, '/app/dashboard');

    // Press Escape -> closes modal and restores focus to CompareTray open slot button
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await flush(40);
    assert.equal(dom.window.document.querySelector('[role="dialog"]'), null, 'Escape should close compare dialog');
    assert.equal(dom.window.document.activeElement, addSlotBtn, 'Escape should return focus to CompareTray open slot');

    // Opening via Cmd+K opens default mode (no compare banner, navigates to /app/map on hit selection)
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }));
    });
    await flush(60);

    const defaultDialog = dom.window.document.querySelector<HTMLElement>('[role="dialog"]');
    assert.ok(defaultDialog, 'Cmd+K should open default dialog');
    assert.equal(defaultDialog.querySelector('[data-testid="omni-compare-banner"]'), null, 'Cmd+K must not show compare banner');

    const defaultInput = defaultDialog.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    await act(async () => {
      setNativeInputValue(defaultInput, 'Gardens');
    });
    await flush(350);

    const defaultParcelOpt = defaultDialog.querySelector<HTMLButtonElement>('button[role="option"][id*="-option-parcel-0"]');
    assert.ok(defaultParcelOpt, 'expected parcel option in default mode');
    await act(async () => {
      defaultParcelOpt.click();
    });
    await flush(40);

    assert.equal(latestPath, '/app/map', 'default Cmd+K selection must still navigate to /app/map');
    assert.equal(mapCenterEvents.length, 1, 'default Cmd+K selection must still dispatch map:center-on-feature');
  } finally {
    dom.window.removeEventListener('map:center-on-feature', handleMapCenter);
    act(() => {
      root.unmount();
    });
    (searchClient as unknown as { search: typeof searchClient.search }).search = originalSearch;
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('ComparePage empty state and Add Item slot open compare-selection mode, preserve /app/map links, and sync URL params', async () => {
  const { dom, container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;

  const { searchClient } = await import('@/lib/algolia');
  const originalSearch = searchClient.search;

  const parcelHit = makeParcelHit('cct-3001', '3001', 'Claremont');
  (searchClient as unknown as { search: typeof searchClient.search }).search = (async () => ({
    results: [{ hits: [parcelHit] }],
  })) as typeof searchClient.search;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/suburbs')) {
      return new Response(
        JSON.stringify({
          suburbs: [
            {
              suburb: 'Claremont',
              medianValueZar: 5400000,
              zarPerSqm: 39000,
              propertyCount: 420,
              valueChangePct: 9.2,
              provenanceBadge: 'GV2025',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ hits: [parcelHit], suburbs: [], suggestions: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const [
    { createRoot },
    { OmniSearchPalette },
    { ComparePage },
    { CompareProvider },
    { ConnectionHealthProvider },
    { AuthContext },
    { ProfileContext },
  ] = await Promise.all([
    import('react-dom/client'),
    import('../OmniSearchPalette'),
    import('@/pages/app/ComparePage'),
    import('@/contexts/CompareContext'),
    import('@/contexts/ConnectionHealthContext'),
    import('@/contexts/AuthContext'),
    import('@/contexts/useProfile'),
  ]);

  let latestLocation = { pathname: '/app/compare', search: '' };
  const LocationSpy: React.FC = () => {
    const loc = useLocation();
    latestLocation = { pathname: loc.pathname, search: loc.search };
    return null;
  };

  const root: Root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          {
            value: {
              user: { uid: 'analyst-3', email: 'analyst3@capewise.test' },
              claims: { role: 'standard_user', tenantId: 'tenant-1' },
              loading: false,
            } as never,
          },
          React.createElement(
            ProfileContext.Provider,
            {
              value: {
                profile: { tenantId: 'tenant-1', role: 'standard_user' },
                loading: false,
                isSuperAdmin: false,
                isTenantAdmin: false,
              } as never,
            },
            React.createElement(
              ConnectionHealthProvider,
              null,
              React.createElement(
                CompareProvider,
                { autoHydrate: false },
                React.createElement(
                  MemoryRouter,
                  { initialEntries: ['/app/compare'] },
                  React.createElement(LocationSpy),
                  React.createElement(OmniSearchPalette, { activeLayers: [] }),
                  React.createElement(ComparePage),
                ),
              ),
            ),
          ),
        ),
      );
    });
    await flush(30);

    // Empty state has both primary compare-search button and secondary /app/map link
    const emptyMapLink = dom.window.document.querySelector<HTMLAnchorElement>('a[href="/app/map"]');
    assert.ok(emptyMapLink, 'expected secondary Explore Map link in ComparePage empty state');

    const emptySearchBtn = (
      Array.from(dom.window.document.querySelectorAll<HTMLButtonElement>('button')) as HTMLButtonElement[]
    ).find((btn) => (btn.textContent || '').includes('Search Parcels & Suburbs'));
    assert.ok(emptySearchBtn, 'expected Search Parcels & Suburbs button in ComparePage empty state');

    await act(async () => {
      emptySearchBtn.click();
    });
    await flush(60);

    let dialog = dom.window.document.querySelector<HTMLElement>('[role="dialog"]');
    assert.ok(dialog, 'expected compare-mode dialog from empty state');
    assert.equal(latestLocation.pathname, '/app/compare');

    const input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    await act(async () => {
      setNativeInputValue(input, 'Claremont');
    });
    await flush(420);

    const parcelOption = (
      Array.from(
        dialog.querySelectorAll<HTMLButtonElement>('button[role="option"][id*="-option-parcel-"]'),
      ) as HTMLButtonElement[]
    ).find((el) => (el.textContent || '').includes('3001'));
    assert.ok(parcelOption, 'expected parcel hit for Erf 3001 in Claremont');
    await act(async () => {
      parcelOption.click();
    });
    await flush(40);

    // URL updates with ?erfs=cct-3001 while staying on /app/compare
    assert.equal(latestLocation.pathname, '/app/compare');
    assert.match(latestLocation.search, /erfs=cct-3001/);

    // Close modal via Escape
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await flush(40);
    assert.equal(dom.window.document.querySelector('[role="dialog"]'), null);

    // Now ComparePage renders the Add Item slot button AND a secondary /app/map link
    const addItemBtn = (
      Array.from(dom.window.document.querySelectorAll<HTMLButtonElement>('button')) as HTMLButtonElement[]
    ).find((btn) => (btn.textContent || '').includes('Add Item'));
    assert.ok(addItemBtn, 'expected Add Item button in ComparePage matrix');
    assert.ok(
      dom.window.document.querySelector<HTMLAnchorElement>('a[href="/app/map"]'),
      'expected secondary Explore Map link in Add Item slot',
    );

    await act(async () => {
      addItemBtn.click();
    });
    await flush(60);

    dialog = dom.window.document.querySelector<HTMLElement>('[role="dialog"]');
    assert.ok(dialog, 'expected compare-mode dialog from Add Item slot');
    const slotBadge = dialog.querySelector('[data-testid="omni-compare-slot-badge"]');
    assert.match(slotBadge?.textContent || '', /1 of 4/);

    const input2 = dialog.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    await act(async () => {
      setNativeInputValue(input2, 'Claremont');
    });
    await flush(420);

    const suburbOption = dialog.querySelector<HTMLButtonElement>('button[role="option"][id*="-option-suburb-0"]');
    assert.ok(suburbOption, 'expected suburb hit for Claremont');
    await act(async () => {
      suburbOption.click();
    });
    await flush(40);

    assert.equal(latestLocation.pathname, '/app/compare');
    assert.match(latestLocation.search, /erfs=cct-3001/);
    assert.match(latestLocation.search, /areas=claremont/);
  } finally {
    act(() => {
      root.unmount();
    });
    (searchClient as unknown as { search: typeof searchClient.search }).search = originalSearch;
    globalThis.fetch = originalFetch;
    cleanup();
  }
});
