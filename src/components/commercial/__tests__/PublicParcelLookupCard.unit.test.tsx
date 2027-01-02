/**
 * ============================================================
 * FILE: src/components/commercial/__tests__/PublicParcelLookupCard.unit.test.tsx
 * PURPOSE:
 *   Interactive jsdom unit tests for PublicParcelLookupCard: street-address
 *   autocomplete, Erf+suburb lookup (200/409/404/503/missing-zoning), optional
 *   SG26 lookup (200/400 MISSING_PARCEL_FACTS), PublicParcelContext sync, and
 *   Clear parcel reset.
 *
 * RESPONSIBILITIES:
 *   - Verify CoctAddressAutocompleteInput selection resolves parcel & updates context
 *   - Verify 409 suburb disambiguation renders suburb buttons and resolves on click
 *   - Verify 404 and 503 responses render graceful notices with Retry action
 *   - Verify missing zoning (Erf 200 without zoning or SG26 400 MISSING_PARCEL_FACTS)
 *     surfaces warning without fabricating SR1
 *   - Verify Clear parcel resets inputs, context, and sessionStorage
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover` and `npm run gates`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  PUBLIC_PARCEL_STORAGE_KEY,
  PublicParcelProvider,
  usePublicParcel,
  type PublicParcelContextValue,
} from '@/contexts/PublicParcelContext';
import {
  PublicParcelLookupCard,
  type MissingZoningNotice,
  type ResolvedPublicParcel,
} from '@/components/commercial/PublicParcelLookupCard';

function setupJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/second-dwelling',
  });
  const g = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'sessionStorage',
    'HTMLElement',
    'HTMLInputElement',
    'Element',
    'Node',
    'Event',
    'KeyboardEvent',
    'MouseEvent',
    'IS_REACT_ACT_ENVIRONMENT',
    'fetch',
  ] as const;
  const saved = new Map<string, unknown>();
  for (const k of keys) {
    saved.set(k, g[k]);
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.sessionStorage = dom.window.sessionStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const setNativeValue = (el: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(
      dom.window.HTMLInputElement.prototype,
      'value'
    )?.set;
    setter?.call(el, value);
    el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  };

  const restore = () => {
    for (const [k, v] of saved.entries()) {
      g[k] = v;
    }
    dom.window.close();
  };

  return { dom, setNativeValue, restore };
}

describe('PublicParcelLookupCard', () => {
  it('resolves street-address autocomplete selection and syncs PublicParcelContext', async () => {
    const { dom, setNativeValue, restore } = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const resolvedCalls: ResolvedPublicParcel[] = [];
    let ctxRef: PublicParcelContextValue | null = null;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/commercial/lookup/address')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                address: '12 Beach Road, Sea Point',
                erfNumber: '1234',
                suburb: 'SEA POINT',
                sg26Code: 'C01600070000123400000',
                zoning: 'GR2',
                extentM2: 650,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as typeof fetch;

    const ContextProbe: React.FC = () => {
      ctxRef = usePublicParcel();
      return null;
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            PublicParcelProvider,
            null,
            React.createElement(ContextProbe),
            React.createElement(PublicParcelLookupCard, {
              idPrefix: 'test-addr',
              heading: 'Look up Cape Town parcel',
              description: 'Search by street address or Erf number.',
              enableErfLookup: true,
              enableSg26Lookup: false,
              onParcelResolved: (p) => resolvedCalls.push(p),
            })
          )
        );
      });

      const addrInput = container.querySelector(
        '#test-addr-street-address-input'
      ) as HTMLInputElement;
      assert.ok(addrInput, 'Street address autocomplete input must render');

      await act(async () => {
        setNativeValue(addrInput, '12 Beach Road');
      });

      // Wait for 250ms autocomplete debounce + fetch
      await act(async () => {
        await new Promise((r) => setTimeout(r, 350));
      });

      const optionBtn = container.querySelector('[role="option"]') as HTMLElement | null;
      assert.ok(optionBtn, 'Autocomplete dropdown must render matching address option');

      await act(async () => {
        optionBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
        optionBtn.click();
      });

      assert.strictEqual(resolvedCalls.length, 1);
      assert.strictEqual(resolvedCalls[0].erfNumber, '1234');
      assert.strictEqual(resolvedCalls[0].suburb, 'SEA POINT');
      assert.strictEqual(resolvedCalls[0].sg26Code, 'C01600070000123400000');
      assert.strictEqual(resolvedCalls[0].zoning, 'GR2');

      assert.strictEqual(ctxRef?.parcel.erf, '1234');
      assert.strictEqual(ctxRef?.parcel.sg26, 'C01600070000123400000');
      assert.ok(dom.window.sessionStorage.getItem(PUBLIC_PARCEL_STORAGE_KEY));
    } finally {
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });

  it('handles 409 suburb disambiguation, 404/503 notices, missing zoning without fabricating SR1, and Clear parcel', async () => {
    const { dom, setNativeValue, restore } = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const resolvedCalls: ResolvedPublicParcel[] = [];
    const missingCalls: MissingZoningNotice[] = [];
    let clearedCount = 0;
    let ctxRef: PublicParcelContextValue | null = null;
    let mode: '409_then_200' | '404' | '503' | 'missing_zoning' | 'sg26_missing' = '409_then_200';

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/permitwise/parcels/')) {
        return new Response(
          JSON.stringify({
            success: false,
            code: 'MISSING_PARCEL_FACTS',
            error: 'Zoning code for parcel is not available.',
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (mode === '404') {
        return new Response(JSON.stringify({ error: 'Not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (mode === '503') {
        return new Response(JSON.stringify({ error: 'Unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (mode === 'missing_zoning') {
        return new Response(
          JSON.stringify({
            erfNumber: '7777',
            suburb: 'CLAREMONT',
            sg26Code: 'C01600070000777700000',
            zoning: '',
            extentM2: 500,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (!url.includes('suburb=')) {
        return new Response(JSON.stringify({ suburbs: ['SEA POINT', 'CAMPS BAY'] }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          erfNumber: '1234',
          suburb: 'SEA POINT',
          sg26Code: 'C01600070000123400000',
          zoning: 'SR1',
          extentM2: 650,
          address: '12 Beach Road, Sea Point',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const ContextProbe: React.FC = () => {
      ctxRef = usePublicParcel();
      return null;
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            PublicParcelProvider,
            null,
            React.createElement(ContextProbe),
            React.createElement(PublicParcelLookupCard, {
              idPrefix: 'test-erf',
              heading: 'Look up Cape Town parcel',
              description: 'Search by address, Erf, or SG26.',
              enableErfLookup: true,
              enableSg26Lookup: true,
              onParcelResolved: (p) => resolvedCalls.push(p),
              onMissingZoning: (n) => missingCalls.push(n),
              onParcelCleared: () => {
                clearedCount += 1;
              },
            })
          )
        );
      });

      const erfInput = container.querySelector('#test-erf-erf-input') as HTMLInputElement;
      const erfBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => (b.textContent || '').includes('Look up Erf')
      )!;

      // 1. 409 suburb disambiguation -> click SEA POINT -> 200 resolution
      await act(async () => {
        setNativeValue(erfInput, '1234');
      });
      await act(async () => {
        erfBtn.click();
      });

      const seaPointBtn = (
        Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
      ).find((b) => (b.textContent || '').trim() === 'SEA POINT');
      assert.ok(seaPointBtn, '409 must render suburb disambiguation button');

      await act(async () => {
        seaPointBtn.click();
      });

      assert.strictEqual(resolvedCalls.length, 1);
      assert.strictEqual(ctxRef?.parcel.erf, '1234');
      assert.strictEqual(ctxRef?.parcel.zoning, 'SR1');

      // 2. 404 graceful error
      mode = '404';
      await act(async () => {
        erfBtn.click();
      });
      assert.ok((container.textContent || '').includes('No City of Cape Town parcel found'));

      // 3. 503 graceful outage error with Retry button
      mode = '503';
      await act(async () => {
        erfBtn.click();
      });
      assert.ok((container.textContent || '').includes('temporarily unavailable'));
      const retryBtn = (
        Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
      ).find((b) => (b.textContent || '').includes('Retry'));
      assert.ok(retryBtn, '503 notice must render Retry button');

      // 4. Erf 200 with missing zoning must NOT fabricate SR1
      mode = 'missing_zoning';
      await act(async () => {
        setNativeValue(erfInput, '7777');
      });
      await act(async () => {
        erfBtn.click();
      });
      assert.strictEqual(missingCalls.length, 1);
      assert.strictEqual(ctxRef?.parcel.zoning, null);
      assert.ok((container.textContent || '').includes('Parcel zoning code not available'));

      // 5. SG26 400 MISSING_PARCEL_FACTS must NOT fabricate SR1
      mode = 'sg26_missing';
      const sg26Input = container.querySelector('#test-erf-sg26-input') as HTMLInputElement;
      const sg26Btn = (
        Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
      ).find((b) => (b.textContent || '').includes('Look up parcel'))!;
      await act(async () => {
        setNativeValue(sg26Input, 'C01600070000999900000');
      });
      await act(async () => {
        sg26Btn.click();
      });
      assert.strictEqual(missingCalls.length, 2);
      assert.strictEqual(ctxRef?.parcel.zoning, null);

      // 6. Clear parcel resets inputs, context, and sessionStorage
      const clearBtn = (
        Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
      ).find((b) => (b.textContent || '').includes('Clear parcel'));
      assert.ok(clearBtn, 'Clear parcel button must render when parcel state is active');
      await act(async () => {
        clearBtn.click();
      });

      assert.strictEqual(clearedCount, 1);
      assert.strictEqual(erfInput.value, '');
      assert.strictEqual(sg26Input.value, '');
      assert.strictEqual(ctxRef?.hasActiveParcel, false);
      assert.strictEqual(dom.window.sessionStorage.getItem(PUBLIC_PARCEL_STORAGE_KEY), null);
    } finally {
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });

  it('supports requireZoning={false} without fabricating SR1 and passes validated WGS84 coordinates while rejecting [0, 0]', async () => {
    const { dom, setNativeValue, restore } = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const resolvedCalls: ResolvedPublicParcel[] = [];
    const missingCalls: MissingZoningNotice[] = [];
    let ctxRef: PublicParcelContextValue | null = null;
    let lookupMode: 'valid_no_zoning' | 'null_island' = 'valid_no_zoning';

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/commercial/lookup/address')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                address: '5 Grove Ave, Claremont',
                erfNumber: '2201',
                suburb: 'CLAREMONT',
                sg26Code: 'C01600070000220100000',
                zoning: '',
                extentM2: 610,
                coordinates: [18.465, -33.983],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('erfNumber=2201')) {
        return new Response(
          JSON.stringify({
            erfNumber: '2201',
            suburb: 'CLAREMONT',
            sg26Code: 'C01600070000220100000',
            zoning: '',
            extentM2: 610,
            coordinates: [18.465, -33.983],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (lookupMode === 'null_island') {
        return new Response(
          JSON.stringify({
            erfNumber: '8888',
            suburb: 'WOODSTOCK',
            sg26Code: 'C01600070000888800000',
            zoning: '',
            extentM2: 450,
            coordinates: [0, 0],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          erfNumber: '7777',
          suburb: 'RETREAT',
          sg26Code: 'C01600070000777700000',
          zoning: '',
          extentM2: 520,
          coordinates: [18.4735, -34.0583],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const ContextProbe: React.FC = () => {
      ctxRef = usePublicParcel();
      return null;
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            PublicParcelProvider,
            null,
            React.createElement(ContextProbe),
            React.createElement(PublicParcelLookupCard, {
              idPrefix: 'non-zoning',
              heading: 'Look up Cape Town parcel',
              description: 'Search by street address or Erf number.',
              requireZoning: false,
              onParcelResolved: (p) => resolvedCalls.push(p),
              onMissingZoning: (n) => missingCalls.push(n),
            })
          )
        );
      });

      const erfInput = container.querySelector('#non-zoning-erf-input') as HTMLInputElement;
      const erfBtn = (
        Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
      ).find((b) => (b.textContent || '').includes('Look up Erf'))!;

      // 1. Missing zoning resolves cleanly when requireZoning={false}, with valid coordinates and zoning=null in context
      await act(async () => {
        setNativeValue(erfInput, '7777');
      });
      await act(async () => {
        erfBtn.click();
      });

      assert.strictEqual(missingCalls.length, 0);
      assert.strictEqual(resolvedCalls.length, 1);
      assert.strictEqual(resolvedCalls[0].erfNumber, '7777');
      assert.strictEqual(resolvedCalls[0].zoning, '');
      assert.deepStrictEqual(resolvedCalls[0].coordinates, [18.4735, -34.0583]);
      assert.strictEqual(ctxRef?.parcel.zoning, null, 'Must never fabricate SR1');

      // 2. Null Island [0, 0] coordinates are rejected as null
      lookupMode = 'null_island';
      await act(async () => {
        setNativeValue(erfInput, '8888');
      });
      await act(async () => {
        erfBtn.click();
      });

      assert.strictEqual(resolvedCalls.length, 2);
      assert.strictEqual(resolvedCalls[1].coordinates, null);

      // 3. Street-address autocomplete passes validated WGS84 coordinates through
      const addrInput = container.querySelector(
        '#non-zoning-street-address-input'
      ) as HTMLInputElement;
      await act(async () => {
        setNativeValue(addrInput, '5 Grove Ave');
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 350));
      });
      const optionBtn = container.querySelector('[role="option"]') as HTMLElement | null;
      assert.ok(optionBtn, 'Expected address autocomplete option');
      await act(async () => {
        optionBtn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
        optionBtn.click();
      });

      assert.strictEqual(resolvedCalls.length, 3);
      assert.strictEqual(resolvedCalls[2].erfNumber, '2201');
      assert.strictEqual(resolvedCalls[2].zoning, '');
      assert.deepStrictEqual(resolvedCalls[2].coordinates, [18.465, -33.983]);
      assert.strictEqual(ctxRef?.parcel.erf, '2201');
      assert.strictEqual(ctxRef?.parcel.zoning, null);
    } finally {
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });
});
