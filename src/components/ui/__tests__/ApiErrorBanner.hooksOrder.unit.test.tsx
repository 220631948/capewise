/**
 * ============================================================
 * FILE: src/components/ui/__tests__/ApiErrorBanner.hooksOrder.unit.test.tsx
 * PURPOSE:
 *   Regression test for React error #310 ("Rendered more hooks than during
 *   the previous render") in ApiErrorBanner. Previously, ApiErrorBanner
 *   returned null when useApiErrorStore.error was null and then called
 *   React.useCallback afterward, crashing AppLayout into the root reload wall
 *   whenever setApiError fired on an upstream API failure.
 *
 * RESPONSIBILITIES:
 *   - Mount ApiErrorBanner with error=null and transition useApiErrorStore
 *     to 500, 401, and 403 ApiError instances without throwing Error #310
 *   - Verify banner headings render for each error state
 *   - Verify Dismiss clears the store error and returns the banner to empty
 *
 * ARCHITECTURE ROLE:
 *   Unit regression gate for src/components/ui/ApiErrorBanner.tsx.
 *
 * KEY ELEMENTS:
 *   - withDom harness (jsdom + createRoot + act)
 *   - Hook-order transition assertions for 500, 401, and 403 ApiError states
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - react, react-dom/client, jsdom
 *   - @/components/ui/ApiErrorBanner
 *   - @/lib/apiError (ApiError, useApiErrorStore)
 *
 * DATA FLOW:
 *   Input: Zustand store transitions (null -> ApiError -> null)
 *   Output: DOM assertions confirming banner render and dismiss without crash
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created following AddressPointLayer.hooksOrder.unit.test.tsx.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { ApiErrorBanner } from '../ApiErrorBanner';
import { ApiError, useApiErrorStore } from '@/lib/apiError';

const HOOKS_ERROR = /more hooks|hook order|#310/i;

interface DomHarness {
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const h: DomHarness = {
    container,
    mount: async (element) => {
      await act(async () => {
        root.render(element);
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };

  try {
    await fn(h);
  } finally {
    await h.unmount().catch(() => {});
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.getComputedStyle = prev.getComputedStyle;
    g.HTMLElement = prev.HTMLElement;
    g.Node = prev.Node;
    dom.window.close();
  }
}

describe('ApiErrorBanner hook order (React #310 regression)', () => {
  beforeEach(() => {
    useApiErrorStore.getState().clearApiError();
  });

  afterEach(() => {
    useApiErrorStore.getState().clearApiError();
  });

  it('transitions from null to 500 ApiError without throwing Error #310 and supports dismiss', async () => {
    await withDom(async ({ container, mount }) => {
      let thrown: unknown = null;
      try {
        await mount(React.createElement(ApiErrorBanner));
        assert.strictEqual(container.innerHTML, '');

        await act(async () => {
          useApiErrorStore.getState().setApiError(new ApiError('Upstream 502 Bad Gateway', 502));
        });
      } catch (err) {
        thrown = err;
      }

      assert.ok(
        !(thrown instanceof Error && HOOKS_ERROR.test(thrown.message)),
        `hooks-order regression: ${thrown instanceof Error ? thrown.message : thrown}`
      );
      assert.strictEqual(thrown, null, `unexpected render error: ${String(thrown)}`);
      assert.ok(
        container.textContent?.includes('Some data unavailable'),
        `expected partial failure banner, got: ${container.textContent}`
      );

      // Click the dismiss (X) button — the second button in the partial-failure banner
      const buttons = Array.from(container.querySelectorAll('button'));
      assert.strictEqual(buttons.length, 2, 'expected Retry and Dismiss buttons');
      await act(async () => {
        buttons[1].click();
      });

      assert.strictEqual(useApiErrorStore.getState().error, null);
      assert.strictEqual(container.innerHTML, '');
    });
  });

  it('transitions from null to 401 Unauthorized and 403 Forbidden without hook errors', async () => {
    await withDom(async ({ container, mount }) => {
      await mount(React.createElement(ApiErrorBanner));
      assert.strictEqual(container.innerHTML, '');

      await act(async () => {
        useApiErrorStore.getState().setApiError(new ApiError('Unauthorized', 401));
      });
      assert.ok(container.textContent?.includes('Session expired'));

      await act(async () => {
        useApiErrorStore.getState().clearApiError();
      });
      assert.strictEqual(container.innerHTML, '');

      await act(async () => {
        useApiErrorStore.getState().setApiError(new ApiError('Forbidden', 403));
      });
      assert.ok(container.textContent?.includes('Not authorized'));
    });
  });
});
