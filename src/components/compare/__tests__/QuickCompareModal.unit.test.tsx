/**
 * ============================================================
 * FILE: src/components/compare/__tests__/QuickCompareModal.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying that PropertyComparisonModal is strictly user-triggered
 *   from CompareTray ("Quick Peek"), never auto-opens or renders a competing
 *   minimized pill, hydrates metrics from CompareContext.dossierEntries with
 *   loading skeletons and "Not recorded" fallbacks, and navigates to /app/compare
 *   via "Open Full Compare" or "Compare Now".
 *
 * HARNESS: jsdom + React createRoot + act (node:test).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, useLocation } from 'react-router';
import { CompareProvider, useCompareState, type CompareItem } from '@/contexts/CompareContext';

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'NodeFilter',
    'HTMLElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const prev = new Map<string, unknown>();
  for (const key of globals) {
    prev.set(key, (globalThis as Record<string, unknown>)[key]);
  }
  const prevNavigator = globalThis.navigator;
  const prevLocalStorage = globalThis.localStorage;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).EventTarget = dom.window.EventTarget;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
  (globalThis as Record<string, unknown>).KeyboardEvent = dom.window.KeyboardEvent;
  (globalThis as Record<string, unknown>).NodeFilter = dom.window.NodeFilter;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0);
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => clearTimeout(id);
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'localStorage', {
    value: dom.window.localStorage,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ dom, container, mount });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of globals) {
      (globalThis as Record<string, unknown>)[key] = prev.get(key);
    }
    Object.defineProperty(globalThis, 'navigator', {
      value: prevNavigator,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: prevLocalStorage,
      configurable: true,
      writable: true,
    });
    dom.window.close();
  }
}

function makeParcel(id: string, title: string): CompareItem {
  return {
    id,
    type: 'parcel',
    title,
    projectId: null,
  };
}

describe('CompareTray and PropertyComparisonModal user-triggered Quick Peek', () => {
  it('never auto-opens dialog or minimized pill at 1 or 2 parcels, and opens hydrated modal only on Quick Peek click', async () => {
    await withDom(async ({ dom, mount }) => {
      const { CompareTray } = await import('../CompareTray');
      let api: ReturnType<typeof useCompareState> | null = null;
      let currentPath = '/app/map';

      const Probe = () => {
        api = useCompareState();
        currentPath = useLocation().pathname;
        return null;
      };

      const mockFetcher = async (objectId: string) => {
        if (objectId === '101') {
          return {
            id: '101',
            erfNumber: '101',
            suburb: 'Sea Point',
            municipality: 'City of Cape Town',
            zoning: 'General Residential 4 (GR4)',
            areaSqm: 840,
            valuationZar: 6_500_000,
            center: { lng: 18.385, lat: -33.918 },
          };
        }
        return {
          id: '102',
          erfNumber: '102',
          suburb: 'Green Point',
          municipality: 'City of Cape Town',
          zoning: null,
          areaSqm: null,
          valuationZar: null,
          center: null,
        };
      };

      await mount(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/map'] },
          React.createElement(
            CompareProvider,
            { fetcher: mockFetcher, autoHydrate: true },
            React.createElement(Probe),
            React.createElement(CompareTray)
          )
        )
      );

      // 1 parcel: CompareTray renders without Quick Peek and without any dialog or minimized pill
      await act(async () => {
        api!.addToCompare(makeParcel('101', 'ERF 101'));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });

      assert.ok(dom.window.document.body.textContent?.includes('1/4'));
      assert.strictEqual(
        dom.window.document.body.textContent?.includes('Quick Peek'),
        false,
        'Quick Peek must not appear with fewer than 2 items'
      );
      assert.strictEqual(
        dom.window.document.body.textContent?.includes('Select another property to compare'),
        false,
        'legacy competing minimized pill must not render'
      );
      assert.strictEqual(
        dom.window.document.querySelector('[role="dialog"]'),
        null,
        'modal must not auto-open at 1 parcel'
      );

      // 2 parcels: CompareTray shows Quick Peek, still NO auto-opened dialog
      await act(async () => {
        api!.addToCompare(makeParcel('102', 'ERF 102'));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });

      assert.ok(dom.window.document.body.textContent?.includes('2/4'));
      assert.strictEqual(
        dom.window.document.querySelector('[role="dialog"]'),
        null,
        'modal must NOT auto-open when compareItems.length reaches 2'
      );

      const buttons = Array.from(
        dom.window.document.querySelectorAll('button')
      ) as HTMLButtonElement[];
      const quickPeekButton = buttons.find((btn) => btn.textContent?.includes('Quick Peek'));
      assert.ok(quickPeekButton, 'Quick Peek button must render at 2+ items');
      assert.ok(
        quickPeekButton!.className.includes('min-h-[44px]'),
        'Quick Peek button must meet 44px touch target'
      );

      // Click Quick Peek -> opens PropertyComparisonModal with hydrated dossier values
      await act(async () => {
        quickPeekButton!.click();
        await new Promise((r) => setTimeout(r, 80));
      });

      const dialog = dom.window.document.querySelector('[role="dialog"]');
      assert.ok(dialog, 'clicking Quick Peek must open PropertyComparisonModal');
      const dialogText = dialog!.textContent || '';
      assert.ok(dialogText.includes('Property Parity Comparison'));
      assert.ok(dialogText.includes('Sea Point'), 'must display hydrated suburb');
      assert.ok(dialogText.includes('GR4'), 'must display hydrated zoning code');
      assert.ok(dialogText.includes('840 m²'), 'must display hydrated extentM2');
      assert.ok(dialogText.includes('Not recorded'), 'must render Not recorded for absent dossier fields');

      // Click Open Full Compare -> closes modal and navigates to /app/compare
      const dialogButtons = Array.from(
        dialog!.querySelectorAll('button')
      ) as HTMLButtonElement[];
      const fullCompareBtn = dialogButtons.find((btn) =>
        btn.textContent?.includes('Open Full Compare')
      );
      assert.ok(fullCompareBtn, 'modal header must render Open Full Compare button');

      await act(async () => {
        fullCompareBtn!.click();
      });

      assert.strictEqual(currentPath, '/app/compare');
      assert.strictEqual(
        dom.window.document.querySelector('[role="dialog"]'),
        null,
        'modal must close after navigating to /app/compare'
      );
    });
  });

  it('renders a loading skeleton in PropertyComparisonModal while dossier hydration is in flight', async () => {
    await withDom(async ({ dom, mount }) => {
      const { PropertyComparisonModal } = await import('../PropertyComparisonModal');
      let api: ReturnType<typeof useCompareState> | null = null;
      let resolveFetch: ((val: Record<string, unknown> | null) => void) | null = null;

      const Probe = () => {
        api = useCompareState();
        return null;
      };

      const slowFetcher = () =>
        new Promise<Record<string, unknown> | null>((resolve) => {
          resolveFetch = resolve;
        });

      await mount(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/map'] },
          React.createElement(
            CompareProvider,
            { fetcher: slowFetcher, autoHydrate: true },
            React.createElement(Probe),
            React.createElement(PropertyComparisonModal, {
              open: true,
              onOpenChange: () => {},
            })
          )
        )
      );

      await act(async () => {
        api!.addToCompare(makeParcel('201', 'ERF 201'));
      });

      const statusEl = dom.window.document.querySelector('[role="status"]');
      assert.ok(statusEl, 'must render loading skeleton status while hydrationStatus is loading');

      await act(async () => {
        resolveFetch?.({
          id: '201',
          erfNumber: '201',
          suburb: 'Gardens',
          zoning: 'SR1',
          areaSqm: 500,
          valuationZar: 4_200_000,
        });
        await new Promise((r) => setTimeout(r, 40));
      });

      const dialogText = dom.window.document.querySelector('[role="dialog"]')?.textContent || '';
      assert.ok(dialogText.includes('Gardens'), 'must swap loading skeleton for hydrated dossier once resolved');
      assert.ok(dialogText.includes('500 m²'));
    });
  });
});
