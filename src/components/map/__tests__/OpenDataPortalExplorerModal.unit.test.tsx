/**
 * ============================================================
 * FILE: src/components/map/__tests__/OpenDataPortalExplorerModal.unit.test.tsx
 * PURPOSE:
 *   Component tests verifying that OpenDataPortalExplorerModal disables map
 *   injection for tabular datasets and surfaces destructive error or warning
 *   toasts (never green success or info toasts) when upstream queries fail
 *   or return 0 features.
 *
 * RESPONSIBILITIES:
 *   - Verify "Map" button is disabled for table datasets in CuratedTab and inspector
 *   - Verify upstream query failure emits destructive toast and shows error in preview pane
 *   - Verify 0-feature query result emits warning toast and does not invoke map/spreadsheet callbacks
 *
 * ARCHITECTURE ROLE:
 *   Component unit test suite discovered by scripts/qa/run-discovered-tests.mjs.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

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
    'DocumentFragment',
    'HTMLElement',
    'HTMLButtonElement',
    'HTMLInputElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'ResizeObserver',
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

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).EventTarget = dom.window.EventTarget;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
  (globalThis as Record<string, unknown>).KeyboardEvent = dom.window.KeyboardEvent;
  (globalThis as Record<string, unknown>).NodeFilter = dom.window.NodeFilter;
  (globalThis as Record<string, unknown>).DocumentFragment = dom.window.DocumentFragment;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).HTMLButtonElement = dom.window.HTMLButtonElement;
  (globalThis as Record<string, unknown>).HTMLInputElement = dom.window.HTMLInputElement;
  (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).ResizeObserver = MockResizeObserver;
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

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
}

describe('OpenDataPortalExplorerModal tabular & error UX', () => {
  it('disables Map injection for table datasets in CuratedTab and the inspector pane', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new globalThis.Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            { type: 'Feature', id: 1, geometry: null, properties: { SUBURB: 'SEA POINT', BILLING_ZAR: 15000 } }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    try {
      await withDom(async ({ dom, mount }) => {
        const { OpenDataPortalExplorerModal } = await import('../OpenDataPortalExplorerModal');
        let addToMapCalls = 0;

        await mount(
          React.createElement(OpenDataPortalExplorerModal, {
            isOpen: true,
            onClose: () => {},
            onAddDatasetToMap: () => {
              addToMapCalls += 1;
            },
          })
        );

        const articles = Array.from<HTMLElement>(dom.window.document.querySelectorAll('article'));
        const waterCard = articles.find((a) => a.textContent?.includes('Suburb-Level Water Billing'));
        assert.ok(waterCard, 'Expected Suburb-Level Water Billing card in CuratedTab');
        assert.ok(waterCard.textContent?.includes('TABLE'), 'Expected TABLE badge on tabular dataset');

        const mapBtn = Array.from<HTMLButtonElement>(waterCard.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Map'
        );
        assert.ok(mapBtn, 'Expected Map button on card');
        assert.equal(mapBtn.disabled, true, 'Map button must be disabled for table datasets');

        // Inspect the table dataset and check the inspector's "Add to Map" button
        const titleBtn = waterCard.querySelector('h3 button') as HTMLButtonElement | null;
        assert.ok(titleBtn);
        await act(async () => {
          titleBtn.click();
        });
        await flushMicrotasks();

        const aside = dom.window.document.querySelector('aside');
        assert.ok(aside, 'Expected inspector aside pane');
        const inspectorAddBtn = Array.from<HTMLButtonElement>(aside.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Add to Map')
        );
        assert.ok(inspectorAddBtn, 'Expected Add to Map button in inspector');
        assert.equal(inspectorAddBtn.disabled, true, 'Inspector Add to Map button must be disabled for table datasets');
        assert.equal(addToMapCalls, 0);
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('displays destructive error toast and preview error message when upstream query fails', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new globalThis.Response('Service Unavailable', { status: 503, statusText: 'Service Unavailable' })) as typeof fetch;

    try {
      await withDom(async ({ dom, mount }) => {
        const { OpenDataPortalExplorerModal } = await import('../OpenDataPortalExplorerModal');
        const { useToast } = await import('@/components/ui/useToast');

        let latestToasts: Array<{ variant?: string | null; title?: React.ReactNode }> = [];
        let dismissAll: () => void = () => {};
        const ToastObserver: React.FC = () => {
          const { toasts, dismiss } = useToast();
          latestToasts = toasts;
          dismissAll = () => dismiss();
          return null;
        };

        let addToMapCalls = 0;
        await mount(
          React.createElement(
            React.Fragment,
            null,
            React.createElement(ToastObserver),
            React.createElement(OpenDataPortalExplorerModal, {
              isOpen: true,
              onClose: () => {},
              onAddDatasetToMap: () => {
                addToMapCalls += 1;
              },
            })
          )
        );

        const articles = Array.from<HTMLElement>(dom.window.document.querySelectorAll('article'));
        const mycitiCard = articles.find((a) => a.textContent?.includes('MyCiTi Bus Stations'));
        assert.ok(mycitiCard);

        // Trigger inspect -> should fail with HTTP 503 and show alert in preview pane + destructive toast
        const titleBtn = mycitiCard.querySelector('h3 button') as HTMLButtonElement;
        await act(async () => {
          titleBtn.click();
        });
        await flushMicrotasks();

        const alertEl = dom.window.document.querySelector('aside [role="alert"]');
        assert.ok(alertEl, 'Expected role="alert" error banner in preview pane');
        assert.match(alertEl.textContent ?? '', /Upstream request failed/i);
        assert.ok(
          latestToasts.some((t) => t.variant === 'destructive'),
          'Expected destructive toast on preview failure'
        );
        assert.equal(
          latestToasts.some((t) => t.variant === 'success'),
          false,
          'Must not emit green success toast on upstream error'
        );

        // Trigger Map button -> should emit destructive toast, never success
        const mapBtn = Array.from<HTMLButtonElement>(mycitiCard.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Map'
        );
        assert.ok(mapBtn);
        assert.equal(mapBtn.disabled, false);
        await act(async () => {
          mapBtn.click();
        });
        await flushMicrotasks();

        assert.equal(addToMapCalls, 0);
        assert.equal(latestToasts[0]?.variant, 'destructive');
        assert.equal(
          latestToasts.some((t) => t.variant === 'success'),
          false,
          'Must not emit success toast when Map query fails'
        );
        await act(async () => {
          dismissAll();
        });
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('displays warning toast instead of success/info toast when query returns 0 features', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new globalThis.Response(
        JSON.stringify({ type: 'FeatureCollection', features: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    try {
      await withDom(async ({ dom, mount }) => {
        const { OpenDataPortalExplorerModal } = await import('../OpenDataPortalExplorerModal');
        const { useToast } = await import('@/components/ui/useToast');

        let latestToasts: Array<{ variant?: string | null; title?: React.ReactNode }> = [];
        let dismissAll: () => void = () => {};
        const ToastObserver: React.FC = () => {
          const { toasts, dismiss } = useToast();
          latestToasts = toasts;
          dismissAll = () => dismiss();
          return null;
        };

        let addToMapCalls = 0;
        let spreadsheetCalls = 0;
        await mount(
          React.createElement(
            React.Fragment,
            null,
            React.createElement(ToastObserver),
            React.createElement(OpenDataPortalExplorerModal, {
              isOpen: true,
              onClose: () => {},
              onAddDatasetToMap: () => {
                addToMapCalls += 1;
              },
              onOpenInSpreadsheet: () => {
                spreadsheetCalls += 1;
              },
            })
          )
        );

        const articles = Array.from<HTMLElement>(dom.window.document.querySelectorAll('article'));
        const mycitiCard = articles.find((a) => a.textContent?.includes('MyCiTi Bus Stations'));
        assert.ok(mycitiCard);

        const mapBtn = Array.from<HTMLButtonElement>(mycitiCard.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Map'
        );
        assert.ok(mapBtn);
        await act(async () => {
          mapBtn.click();
        });
        await flushMicrotasks();

        assert.equal(addToMapCalls, 0);
        assert.equal(latestToasts[0]?.variant, 'warning');
        assert.equal(
          latestToasts.some((t) => t.variant === 'success'),
          false,
          'Must not emit success toast when 0 features are returned'
        );

        const tableBtn = Array.from<HTMLButtonElement>(mycitiCard.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Table'
        );
        assert.ok(tableBtn);
        await act(async () => {
          tableBtn.click();
        });
        await flushMicrotasks();

        assert.equal(spreadsheetCalls, 0);
        assert.equal(latestToasts[0]?.variant, 'warning');
        assert.equal(
          latestToasts.some((t) => t.variant === 'info'),
          false,
          'Must not emit info toast when 0 rows are returned for spreadsheet'
        );
        await act(async () => {
          dismissAll();
        });
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
