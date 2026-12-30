/**
 * ============================================================
 * FILE: src/components/planning/__tests__/MunicipalDisposalsPanel.checkout.unit.test.tsx
 * PURPOSE:
 *   Interactive JSDOM unit tests verifying the lazy-loaded R450
 *   `TIER_2_FEASIBILITY` `CommercialSnapshotCheckoutModal` integration inside
 *   `MunicipalDisposalsPanel` (Studio 12), including disabled state and helper
 *   text when a selected disposal row lacks a valid `erfNumber`.
 *
 * RESPONSIBILITIES:
 *   - Verify `Order R450 Feasibility Dossier` renders alongside `Add to Pipeline`
 *     for any selected lot with a valid `erfNumber`
 *   - Verify clicking the button opens `CommercialSnapshotCheckoutModal` pre-filled
 *     with the lot's `erfNumber`, `suburb`, and `TIER_2_FEASIBILITY` profile
 *   - Verify rows without a valid `erfNumber` disable the dossier button and
 *     display clear helper text explaining why direct checkout is unavailable
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import { AuthContext } from '@/contexts/AuthContext';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/planning',
  });

  const g = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'DocumentFragment',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'HTMLFormElement',
    'SVGElement',
    'MutationObserver',
    'ResizeObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
    'fetch',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of keys) {
    saved.set(key, g[key]);
  }

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = MockResizeObserver;
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = MockResizeObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 16);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const prevNavigatorOnLineDesc = Object.getOwnPropertyDescriptor(globalThis.navigator, 'onLine');
  Object.defineProperty(globalThis.navigator, 'onLine', {
    configurable: true,
    value: true,
  });

  const teardown = () => {
    if (prevNavigatorOnLineDesc) {
      Object.defineProperty(globalThis.navigator, 'onLine', prevNavigatorOnLineDesc);
    } else {
      delete (globalThis.navigator as unknown as Record<string, unknown>).onLine;
    }
    for (const [key, val] of saved.entries()) {
      g[key] = val;
    }
    dom.window.close();
  };

  return { dom, container: dom.window.document.getElementById('app')!, teardown };
}

describe('MunicipalDisposalsPanel R450 TIER_2_FEASIBILITY checkout integration', () => {
  it('enables Order R450 Feasibility Dossier for a lot with erfNumber, opens prefilled modal, and disables with helper text when erfNumber is absent', async () => {
    const { dom, container, teardown } = setupDom();

    (globalThis as Record<string, unknown>).fetch = async (input: string | URL) => {
      const url = String(input);
      if (url.includes('Property_Disposals') || url.includes('/api/proxy')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  OBJECTID: 1,
                  ERF_NO: '4201',
                  SUBURB: 'WOODSTOCK',
                  DISPOSAL_METHOD: 'Public Auction',
                  RESERVE_PRICE_ZAR: 2_800_000,
                  AUCTION_DATE: '2026-08-20',
                },
              },
              {
                attributes: {
                  OBJECTID: 2,
                  ERF_NO: null,
                  SUBURB: 'OBSERVATORY',
                  DISPOSAL_METHOD: 'Leasehold',
                  RESERVE_PRICE_ZAR: 1_100_000,
                  AUCTION_DATE: '2026-09-01',
                },
              },
            ],
            exceededTransferLimit: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ features: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const { createRoot } = await import('react-dom/client');
    const { MunicipalDisposalsPanel } = await import(
      '@/components/planning/MunicipalDisposalsPanel'
    );
    const root = createRoot(container);

    const expectedCtaLabel = `Order R${DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar} Feasibility Dossier`;

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { user: { uid: 'analyst-1', email: 'analyst@capewise.co.za' } } as never },
            React.createElement(
              WorkspaceContext.Provider,
              { value: { activeProject: null } as never },
              React.createElement(
                MemoryRouter,
                { initialEntries: ['/app/planning'] },
                React.createElement(MunicipalDisposalsPanel)
              )
            )
          )
        );
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 60));
      });

      // 1. Select the Woodstock row (Erf 4201) via its Screen Parcel button
      const woodstockRow = Array.from<Element>(container.querySelectorAll('tr')).find((tr) =>
        (tr.textContent ?? '').includes('WOODSTOCK')
      );
      const woodstockBtn = woodstockRow?.querySelector('button') as HTMLButtonElement | null;
      assert.ok(woodstockBtn, 'Woodstock disposal row Screen Parcel button must render');

      await act(async () => {
        woodstockBtn.click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 60));
      });

      const orderBtn = Array.from<Element>(container.querySelectorAll('button')).find((b) =>
        (b.textContent ?? '').includes(expectedCtaLabel)
      ) as HTMLButtonElement | undefined;
      assert.ok(orderBtn, `Must render ${expectedCtaLabel} alongside Add to Pipeline`);
      assert.equal(orderBtn.disabled, false, 'Order button must be enabled when erfNumber exists');

      // Open lazy CommercialSnapshotCheckoutModal
      await act(async () => {
        orderBtn.click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 140));
      });

      const modalText = dom.window.document.body.textContent ?? '';
      assert.ok(modalText.includes('4201'), 'Checkout modal must pre-fill erfNumber 4201');
      assert.ok(modalText.includes('WOODSTOCK'), 'Checkout modal must pre-fill suburb WOODSTOCK');
      assert.ok(
        modalText.includes(`R${DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar}`),
        'Checkout modal must pre-select TIER_2_FEASIBILITY'
      );
      const emailInput = dom.window.document.querySelector(
        'input[type="email"]'
      ) as HTMLInputElement | null;
      assert.equal(
        emailInput?.value,
        'analyst@capewise.co.za',
        'Checkout modal must pre-fill signed-in user email'
      );

      // Close modal
      const closeBtn = Array.from<Element>(dom.window.document.querySelectorAll('button')).find(
        (b) =>
          b.getAttribute('aria-label') === 'Close checkout modal' ||
          (b.textContent ?? '').trim() === 'Cancel'
      ) as HTMLButtonElement | undefined;
      if (closeBtn) {
        await act(async () => {
          closeBtn.click();
        });
      }

      // 2. Select the Observatory row (missing erfNumber) via its Screen Parcel button
      const obsRow = Array.from<Element>(container.querySelectorAll('tr')).find((tr) =>
        (tr.textContent ?? '').includes('OBSERVATORY')
      );
      const obsBtn = obsRow?.querySelector('button') as HTMLButtonElement | null;
      assert.ok(obsBtn, 'Observatory disposal row Screen Parcel button must render');

      await act(async () => {
        obsBtn.click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 60));
      });

      const disabledOrderBtn = Array.from<Element>(container.querySelectorAll('button')).find((b) =>
        (b.textContent ?? '').includes(expectedCtaLabel)
      ) as HTMLButtonElement | undefined;
      assert.ok(disabledOrderBtn, 'Order button must still render for rows without erfNumber');
      assert.equal(
        disabledOrderBtn.disabled,
        true,
        'Order button must be disabled when selected row lacks erfNumber'
      );
      assert.match(
        container.textContent ?? '',
        /no valid Erf number is listed/i,
        'Must display clear helper text explaining why direct dossier checkout is unavailable'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      teardown();
    }
  });
});
