/**
 * ============================================================
 * FILE: src/components/rates/__tests__/RatesCalculatorPanel.export.unit.test.tsx
 * PURPOSE:
 *   Component regression tests for RatesCalculatorPanel covering CSV/PDF
 *   exports in both workspace and editorial variants, bounded multi-snapshot
 *   localStorage persistence, legacy single-object snapshot migration,
 *   corrupt JSON recovery, and snapshot removal.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';

describe('RatesCalculatorPanel Exports & Multi-Snapshot Comparison', () => {
  it('supports CSV/PDF export in editorial and workspace variants plus multi-snapshot comparison & removal', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/rates',
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const downloads: Array<{ filename: string; type: string; size: number }> = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    let lastBlob: Blob | null = null;
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      if (obj instanceof Blob) lastBlob = obj;
      return 'blob:rates-test-url';
    };
    URL.revokeObjectURL = () => {};

    const origClick = dom.window.HTMLAnchorElement.prototype.click;
    dom.window.HTMLAnchorElement.prototype.click = function clickSpy(this: HTMLAnchorElement) {
      downloads.push({
        filename: this.getAttribute('download') || '',
        type: lastBlob?.type || '',
        size: lastBlob?.size || 0,
      });
    };

    const { createRoot } = await import('react-dom/client');
    const { RatesCalculatorPanel, readRatesSnapshots } = await import(
      '@/components/rates/RatesCalculatorPanel'
    );

    // 1. Corrupt localStorage JSON must not throw
    dom.window.localStorage.setItem('capewise:rates-snapshot:999', '{broken-json');
    assert.deepStrictEqual(readRatesSnapshots('999'), []);

    // 2. Legacy single-object snapshot format migrates cleanly
    dom.window.localStorage.setItem(
      'capewise:rates-snapshot:777',
      JSON.stringify({
        marketValueZar: 3_000_000,
        category: 'residential',
        monthlyRatesZar: 1390,
        savedAt: '2026-12-01T00:00:00.000Z',
      })
    );
    const migrated = readRatesSnapshots('777');
    assert.strictEqual(migrated.length, 1);
    assert.strictEqual(migrated[0].marketValueZar, 3_000_000);

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      // Render workspace variant for erf 777
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(RatesCalculatorPanel, {
              variant: 'workspace',
              erfNumber: '777',
              initialValuationZar: 4_500_000,
            })
          )
        );
      });

      // Migrated snapshot should already be visible in comparison strip
      assert.ok(
        container.textContent?.includes('Saved Snapshots (1/5)'),
        'Migrated legacy snapshot must appear in saved snapshots strip'
      );

      const findBtn = (label: string) =>
        (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          (b.textContent || '').includes(label)
        );

      // Save second snapshot
      const saveBtn = findBtn('Save Estimate Snapshot');
      assert.ok(saveBtn);
      await act(async () => {
        saveBtn.click();
      });

      assert.ok(
        container.textContent?.includes('Saved Snapshots (2/5)'),
        'Saving must append to bounded snapshot list'
      );

      // Export CSV and PDF
      const csvBtn = findBtn('Export CSV');
      const pdfBtn = findBtn('Export PDF');
      assert.ok(csvBtn && pdfBtn, 'Export CSV and Export PDF buttons must render');

      await act(async () => {
        csvBtn.click();
      });
      assert.ok(
        downloads.some((d) => d.filename.endsWith('.csv') && d.size > 100),
        'Export CSV must trigger .csv Blob download'
      );

      await act(async () => {
        pdfBtn.click();
        await new Promise((resolve) => setTimeout(resolve, 150));
      });
      assert.ok(
        downloads.some((d) => d.filename.endsWith('.pdf') && d.type === 'application/pdf' && d.size > 800),
        'Export PDF must trigger .pdf Blob download'
      );

      // Remove one snapshot
      const removeBtn = container.querySelector(
        'button[aria-label^="Remove saved snapshot"]'
      ) as HTMLButtonElement | null;
      assert.ok(removeBtn, 'Snapshot remove button must have accessible aria-label');
      await act(async () => {
        removeBtn.click();
      });
      assert.ok(
        container.textContent?.includes('Saved Snapshots (1/5)'),
        'Removing a snapshot must decrement the comparison list'
      );

      // Render editorial variant and verify Export CSV + Export PDF are present
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(RatesCalculatorPanel, {
              variant: 'editorial',
              initialValuationZar: 2_500_000,
            })
          )
        );
      });
      assert.ok(findBtn('Export CSV'), 'Editorial variant must render Export CSV');
      assert.ok(findBtn('Export PDF'), 'Editorial variant must render Export PDF');
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.window.HTMLAnchorElement.prototype.click = origClick;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });

  it('copies shareable /rates link and renders /sign-in CTA with location state and local-storage copy', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/rates?val=3200000&cat=industrial',
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevNavigator = g.navigator;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

    let copiedText = '';
    const mockNavigator = {
      onLine: true,
      clipboard: {
        writeText: async (text: string) => {
          copiedText = text;
        },
      },
    };

    g.window = dom.window;
    g.document = dom.window.document;
    Object.defineProperty(g, 'navigator', {
      value: mockNavigator,
      configurable: true,
      writable: true,
    });
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const { RatesCalculatorPanel } = await import('@/components/rates/RatesCalculatorPanel');

    let signInFromPathname = '';
    let signInFromSearch = '';
    const SignInProbe: React.FC = () => {
      const loc = useLocation();
      const state = loc.state as { from?: { pathname?: string; search?: string } } | null;
      signInFromPathname = state?.from?.pathname || '';
      signInFromSearch = state?.from?.search || '';
      return React.createElement('div', { 'data-testid': 'sign-in-probe' }, 'Sign In Page');
    };

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/rates?val=3200000&cat=industrial'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/rates',
                element: React.createElement(RatesCalculatorPanel, {
                  variant: 'editorial',
                  initialValuationZar: 3_200_000,
                  initialCategory: 'industrial',
                  initialMeterSizeMm: 25,
                  erfNumber: '1234',
                  initialSuburb: 'SEA POINT',
                  hasExplicitUrlParams: true,
                }),
              }),
              React.createElement(Route, {
                path: '/sign-in',
                element: React.createElement(SignInProbe),
              })
            )
          )
        );
      });

      const findBtn = (label: string) =>
        (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          (b.textContent || '').includes(label)
        );

      // Copy shareable link
      const copyBtn = findBtn('Copy shareable link');
      assert.ok(copyBtn, 'Copy shareable link button must render');
      await act(async () => {
        copyBtn.click();
      });
      assert.ok(
        copiedText.includes('/rates?val=3200000&cat=industrial&meter=25&erf=1234&suburb=SEA+POINT'),
        `Expected shareable /rates URL, received: ${copiedText}`
      );

      // Save snapshot in editorial mode shows unauthorized notice with /sign-in Link and local-storage copy
      const saveBtn = findBtn('Save Estimate Snapshot');
      assert.ok(saveBtn);
      await act(async () => {
        saveBtn.click();
      });

      const statusText = container.textContent || '';
      assert.ok(
        statusText.includes('local storage'),
        'Unauthorized notice must accurately describe local browser storage'
      );
      assert.ok(
        !statusText.includes('across devices'),
        'Unauthorized notice must not promise cross-device sync'
      );

      const signInLink = container.querySelector('a[href="/sign-in"]') as HTMLAnchorElement | null;
      assert.ok(signInLink, 'Unauthorized notice must render a Link to /sign-in');

      await act(async () => {
        signInLink.click();
      });
      assert.strictEqual(signInFromPathname, '/app/rates');
      assert.strictEqual(
        signInFromSearch,
        '?val=3200000&cat=industrial&meter=25&erf=1234&suburb=SEA+POINT&autosave=1'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      g.window = prevWindow;
      g.document = prevDocument;
      Object.defineProperty(g, 'navigator', {
        value: prevNavigator,
        configurable: true,
        writable: true,
      });
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });

  it('handles live Erf lookup 409 disambiguation, 200 parcel + GV2025 suburb median prefill, 404, and 503 states', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/rates',
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevFetch = globalThis.fetch;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    let fetchMode: 'ambiguous_then_ok' | 'not_found' | 'unavailable' = 'ambiguous_then_ok';
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.startsWith('/api/commercial/lookup/erf')) {
        if (fetchMode === 'not_found') {
          return new Response(JSON.stringify({ error: 'ERF_NOT_FOUND', code: 'ERF_NOT_FOUND' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (fetchMode === 'unavailable') {
          return new Response(
            JSON.stringify({
              error: 'City of Cape Town cadastre service is temporarily unavailable.',
              code: 'COCT_CADASTRE_UNAVAILABLE',
            }),
            { status: 503, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (!url.includes('suburb=')) {
          return new Response(
            JSON.stringify({
              error: 'Multiple suburbs match this erf number.',
              code: 'ERF_AMBIGUOUS',
              suburbs: ['PAARDEN EILAND', 'SEA POINT'],
            }),
            { status: 409, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            sg26Code: 'C01600070000123400000',
            erfNumber: '1234',
            suburb: 'PAARDEN EILAND',
            municipality: 'City of Cape Town',
            extentM2: 1450,
            zoning: 'General Industrial 1',
            address: '14 Marine Drive, Paarden Eiland',
            coordinates: [18.468, -33.914],
            source: 'coct-property-featureserver',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.startsWith('/api/suburbs')) {
        return new Response(
          JSON.stringify({
            suburbs: [
              {
                suburb: 'PAARDEN EILAND',
                medianValueZar: 6_400_000,
                zarPerSqm: 12000,
                propertyCount: 310,
                valueChangePct: 14,
                provenanceBadge: 'CoCT GV2025',
              },
            ],
            total: 1,
            page: 1,
            pageSize: 10,
            totalPages: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const { RatesCalculatorPanel } = await import('@/components/rates/RatesCalculatorPanel');

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    const setNativeValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    const findBtn = (label: string) =>
      (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        (b.textContent || '').includes(label)
      );

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/rates'] },
            React.createElement(RatesCalculatorPanel, { variant: 'editorial' })
          )
        );
      });

      const erfInput = container.querySelector('#rates-erf-input') as HTMLInputElement | null;
      assert.ok(erfInput, 'Erf lookup input must render in editorial mode');

      await act(async () => {
        setNativeValue(erfInput, '1234');
      });

      // 1. 409 ERF_AMBIGUOUS renders suburb picker
      const lookupBtn = findBtn('Look up Erf');
      assert.ok(lookupBtn, 'Look up Erf button must render');
      await act(async () => {
        lookupBtn.click();
      });

      const paardenBtn = findBtn('PAARDEN EILAND');
      const seaPointBtn = findBtn('SEA POINT');
      assert.ok(paardenBtn && seaPointBtn, '409 response must render suburb disambiguation options');

      // 2. Selecting suburb retries and succeeds (200) + loads GV2025 median prefill
      await act(async () => {
        paardenBtn.click();
      });

      const textAfter200 = container.textContent || '';
      assert.ok(textAfter200.includes('Erf 1234'));
      assert.ok(textAfter200.includes('PAARDEN EILAND'));
      assert.ok(textAfter200.includes('General Industrial 1'));
      assert.ok(textAfter200.includes('14 Marine Drive, Paarden Eiland'));
      assert.ok(
        textAfter200.includes('without individual parcel GV2025 valuation roll values'),
        'Must show advisory note explaining live cadastre omits individual parcel GV2025 roll values'
      );

      const industrialRadio = Array.from<Element>(
        container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('Industrial'));
      assert.strictEqual(
        industrialRadio?.getAttribute('aria-checked'),
        'true',
        'General Industrial 1 zoning must infer industrial category'
      );

      const medianBtn = findBtn('Use PAARDEN EILAND median');
      assert.ok(medianBtn, 'One-click GV2025 suburb median prefill button must render');
      await act(async () => {
        medianBtn.click();
      });

      const valInput = container.querySelector('#rates-valuation-input') as HTMLInputElement | null;
      assert.strictEqual(valInput?.value, '6400000');

      // 3. 404 ERF_NOT_FOUND renders alert while manual ZAR input remains functional
      fetchMode = 'not_found';
      await act(async () => {
        findBtn('Look up Erf')?.click();
      });
      assert.ok(
        container.querySelector('[role="alert"]')?.textContent?.includes('No City of Cape Town parcel found'),
        '404 must display an accessible alert'
      );

      // 4. 503 unavailable renders alert while manual ZAR input remains functional
      fetchMode = 'unavailable';
      await act(async () => {
        findBtn('Look up Erf')?.click();
      });
      assert.ok(
        container.querySelector('[role="alert"]')?.textContent?.includes('temporarily unavailable'),
        '503 must display an accessible alert'
      );

      // Manual ZAR entry remains functional after lookup errors
      assert.ok(valInput);
      await act(async () => {
        setNativeValue(valInput, '3000000');
      });
      assert.strictEqual(valInput.value, '3000000');
      assert.ok(requestedUrls.some((u) => u.includes('/api/suburbs?search=PAARDEN%20EILAND')));
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });

  it('fills erfInput and suburbInput via street-address autocomplete, triggers handleErfLookup, and preserves manual fallback on 503', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/rates',
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevFetch = globalThis.fetch;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    let addressUnavailable = false;
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.includes('/api/commercial/lookup/address')) {
        if (addressUnavailable) {
          return new Response(
            JSON.stringify({ code: 'COCT_CADASTRE_UNAVAILABLE', error: 'Unavailable' }),
            { status: 503, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            results: [
              {
                sg26Code: 'C01600070000432100000',
                erfNumber: '4321',
                suburb: 'GARDENS',
                address: '12 KLOOF NEK ROAD, GARDENS',
                zoning: 'Single Residential 1',
                extentM2: 520,
                coordinates: [18.409, -33.931],
                source: 'coct-property-featureserver',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/api/commercial/lookup/erf')) {
        return new Response(
          JSON.stringify({
            sg26Code: 'C01600070000432100000',
            erfNumber: '4321',
            suburb: 'GARDENS',
            municipality: 'City of Cape Town',
            extentM2: 520,
            zoning: 'Single Residential 1',
            address: '12 KLOOF NEK ROAD, GARDENS',
            coordinates: [18.409, -33.931],
            source: 'coct-property-featureserver',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.startsWith('/api/suburbs')) {
        return new Response(
          JSON.stringify({
            suburbs: [
              {
                suburb: 'GARDENS',
                medianValueZar: 5_200_000,
                zarPerSqm: 28000,
                propertyCount: 410,
                valueChangePct: 11,
                provenanceBadge: 'CoCT GV2025',
              },
            ],
            total: 1,
            page: 1,
            pageSize: 10,
            totalPages: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const { RatesCalculatorPanel } = await import('@/components/rates/RatesCalculatorPanel');

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    const setNativeValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/rates'] },
            React.createElement(RatesCalculatorPanel, { variant: 'editorial' })
          )
        );
      });

      const addressInput = container.querySelector(
        '#rates-street-address-input'
      ) as HTMLInputElement | null;
      const erfInput = container.querySelector('#rates-erf-input') as HTMLInputElement | null;
      const suburbInput = container.querySelector('#rates-suburb-input') as HTMLInputElement | null;
      assert.ok(addressInput && erfInput && suburbInput, 'address, erf, and suburb inputs must render');

      await act(async () => {
        setNativeValue(addressInput, '12 Kloof Nek');
        await new Promise((r) => setTimeout(r, 360));
      });

      const option = container.querySelector('[role="option"]') as HTMLLIElement | null;
      assert.ok(option, 'autocomplete must render matching address option');

      await act(async () => {
        option.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 50));
      });

      assert.strictEqual(erfInput.value, '4321', 'selecting address must fill erfInput');
      assert.strictEqual(suburbInput.value, 'GARDENS', 'selecting address must fill suburbInput');
      assert.ok(
        requestedUrls.some((u) => u.includes('/api/commercial/lookup/erf?erfNumber=4321&suburb=GARDENS')),
        'selecting address must automatically invoke handleErfLookup'
      );
      assert.ok(
        (container.textContent || '').includes('12 KLOOF NEK ROAD, GARDENS'),
        'resolved parcel card must display selected address'
      );

      // Verify 503 on address lookup renders alert while manual erf input remains editable
      addressUnavailable = true;
      await act(async () => {
        setNativeValue(addressInput, '99 Main Road');
        await new Promise((r) => setTimeout(r, 360));
      });
      const alertEl = container.querySelector('[role="alert"]');
      assert.ok(alertEl, '503 address lookup must show accessible alert');
      assert.match(alertEl.textContent || '', /temporarily unavailable/i);

      await act(async () => {
        setNativeValue(erfInput, '7890');
      });
      assert.strictEqual(erfInput.value, '7890', 'manual erf input must stay editable after 503');
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
