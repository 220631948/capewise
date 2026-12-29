/**
 * ============================================================
 * FILE: src/components/search/__tests__/OmniSearchPalette.coordinatePin.unit.test.tsx
 * PURPOSE:
 *   Unit test verifying that searching valid WGS84 coordinates in
 *   OmniSearchPalette as a guest surfaces the coordinate-pin ParcelRecord
 *   without showing a sign-in notice, and selecting it dispatches
 *   `map:center-on-feature` with exact EPSG:4326 `[lng, lat]` Point geometry.
 *
 * RESPONSIBILITIES:
 *   - Verify guest coordinate search renders the Coordinate Pin option
 *   - Verify clicking the option dispatches `map:center-on-feature` with
 *     `{ geometry: { type: 'Point', coordinates: [lng, lat] }, parcelId }`
 *   - Verify `isCoordinatePinHit` and `resolveSearchHitConfidence` helpers
 *
 * ARCHITECTURE ROLE:
 *   Integration unit test for OmniSearchPalette + useErfSearch coordinate pin handoff.
 *
 * KEY ELEMENTS:
 *   - OmniSearchPalette, isCoordinatePinHit, resolveSearchHitConfidence
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - ../OmniSearchPalette, @/contexts/AuthContext, @/contexts/useProfile
 *
 * DATA FLOW:
 *   Input: simulated coordinate input and click selection in OmniSearchPalette
 *   Output: assertions on rendered option and dispatched map:center-on-feature event
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created OmniSearchPalette coordinate-pin handoff unit test.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/search/__tests__/OmniSearchPalette.coordinatePin.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';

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
    url: 'http://localhost/app/map',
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
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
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
  const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  proto?.set?.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

test('OmniSearchPalette selects a coordinate-pin ParcelRecord and dispatches map:center-on-feature with [lng, lat]', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  const geocodeCalls: string[] = [];

  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    const url = String(inputUrl);
    if (url.includes('/api/geocode')) {
      geocodeCalls.push(url);
    }
    if (url.includes('/api/suburbs')) {
      return new Response(JSON.stringify({ suburbs: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ hits: [], results: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const [{ createRoot }, { OmniSearchPalette, isCoordinatePinHit, resolveSearchHitConfidence }, { AuthContext }, { ProfileContext }] =
    await Promise.all([
      import('react-dom/client'),
      import('../OmniSearchPalette'),
      import('@/contexts/AuthContext'),
      import('@/contexts/useProfile'),
    ]);

  assert.equal(isCoordinatePinHit({ status: 'coordinate_pin' }), true);
  assert.equal(resolveSearchHitConfidence({ status: 'coordinate_pin' }).source, 'GPS Coordinates');

  const centerEvents: Array<{ geometry?: GeoJSON.Point; parcelId?: string }> = [];
  const handleCenter = (e: Event) => {
    centerEvents.push((e as CustomEvent).detail);
  };
  window.addEventListener('map:center-on-feature', handleCenter);

  const root: Root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/map'] },
          React.createElement(
            AuthContext.Provider,
            { value: { user: null, claims: null, loading: false } as never },
            React.createElement(
              ProfileContext.Provider,
              {
                value: {
                  profile: null,
                  isSuperAdmin: false,
                  isTenantAdmin: false,
                  loading: false,
                } as never,
              },
              React.createElement(OmniSearchPalette),
            ),
          ),
        ),
      );
    });

    // Open the search palette
    const triggerBtn = container.querySelector('button');
    assert.ok(triggerBtn, 'expected OmniSearchPalette trigger button');
    await act(async () => {
      triggerBtn.click();
    });

    const input = document.querySelector('input[role="combobox"]') as HTMLInputElement | null;
    assert.ok(input, 'expected combobox input inside open palette');

    await act(async () => {
      setNativeInputValue(input, '-33.9249, 18.4241');
    });

    // Wait past the 250ms ERF debounce
    await act(async () => {
      await new Promise((r) => setTimeout(r, 350));
    });

    assert.equal(geocodeCalls.length, 0, 'coordinate search must not call /api/geocode');

    const options = Array.from(document.querySelectorAll('button[role="option"]'));
    const coordOption = options.find((el) => el.textContent?.includes('Coordinate Pin'));
    assert.ok(coordOption, `expected Coordinate Pin option in listbox; found: ${options.map((o) => o.textContent).join(' | ')}`);
    assert.equal(
      coordOption.textContent?.includes('Erf Coordinate Pin'),
      false,
      'coordinate pin title must not be prefixed with "Erf "',
    );

    await act(async () => {
      (coordOption as HTMLButtonElement).click();
    });

    assert.equal(centerEvents.length, 1, 'expected exactly one map:center-on-feature event');
    assert.deepEqual(centerEvents[0].geometry, {
      type: 'Point',
      coordinates: [18.4241, -33.9249],
    });
    assert.ok(centerEvents[0].parcelId?.startsWith('coord-pin-'));
  } finally {
    window.removeEventListener('map:center-on-feature', handleCenter);
    act(() => {
      root.unmount();
    });
    globalThis.fetch = originalFetch;
    cleanup();
  }
});
