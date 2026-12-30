/**
 * ============================================================
 * FILE: src/components/ui/__tests__/ApiErrorBanner.hooksOrder.unit.test.tsx
 * PURPOSE:
 *   Regression gate for React error #310 ("Rendered more hooks than during
 *   the previous render") in ApiErrorBanner (Sentry CAPEWISE-D).
 *   ApiErrorBanner previously called React.useCallback after `if (!error)
 *   return null`, crashing AppLayout on the first API error.
 *
 * RESPONSIBILITIES:
 *   - Render ApiErrorBanner with error = null, then transition useApiErrorStore
 *     to 401 (Unauthorized), 403 (Forbidden), and 5xx (Partial failure) states.
 *   - Assert each banner renders its expected actionable UI without throwing
 *     a React hooks-order error.
 *   - Assert dismissing each banner clears the store and returns to empty
 *     without throwing.
 *
 * ARCHITECTURE ROLE:
 *   Unit regression test registered in package.json under `test:unit`
 *   (executed by `npm run test:all` and `npm run gates`).
 *
 * KEY ELEMENTS:
 *   - withDom: jsdom + createRoot + act test harness
 *   - Null-to-401, null-to-403, and null-to-partial-failure transition tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/client, jsdom
 *   - ../ApiErrorBanner, @/lib/apiError
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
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

describe('ApiErrorBanner hook order (React #310 / CAPEWISE-D regression)', () => {
  beforeEach(() => {
    useApiErrorStore.getState().clearApiError();
  });

  afterEach(() => {
    useApiErrorStore.getState().clearApiError();
  });

  it('transitions cleanly from null to 401, 403, and partial-failure errors without throwing a hooks error', async () => {
    await withDom(async ({ container, mount }) => {
      let thrown: unknown = null;
      try {
        // Initial render with error = null
        await mount(React.createElement(ApiErrorBanner));
        assert.strictEqual(container.innerHTML, '', 'renders nothing when error is null');

        // Transition: null -> 401 Unauthorized
        await act(async () => {
          useApiErrorStore.getState().setApiError(new ApiError('Unauthorized', 401));
        });
        assert.ok(
          container.textContent?.includes('Session expired'),
          '401 error should render Session expired banner'
        );
        assert.ok(
          container.textContent?.includes('Sign in'),
          '401 error should render Sign in action'
        );

        // Dismiss via store back to null
        await act(async () => {
          useApiErrorStore.getState().clearApiError();
        });
        assert.strictEqual(container.innerHTML, '', 'clearing 401 returns banner to null');

        // Transition: null -> 403 Forbidden
        await act(async () => {
          useApiErrorStore.getState().setApiError(new ApiError('Forbidden', 403));
        });
        assert.ok(
          container.textContent?.includes('Not authorized'),
          '403 error should render Not authorized banner'
        );

        // Dismiss via button click
        const dismissBtn403 = container.querySelector('button');
        assert.ok(dismissBtn403, '403 banner should expose dismiss button');
        await act(async () => {
          dismissBtn403.click();
        });
        assert.strictEqual(container.innerHTML, '', 'clicking dismiss clears 403 banner');

        // Transition: null -> 503 Partial failure
        await act(async () => {
          useApiErrorStore.getState().setApiError(new ApiError('Upstream partial failure', 503));
        });
        assert.ok(
          container.textContent?.includes('Some data unavailable'),
          'non-auth error should render Some data unavailable banner'
        );
        assert.ok(
          container.textContent?.includes('Retry'),
          'partial failure banner should render Retry action'
        );

        // Click the dismiss (X) button — the second button in the partial-failure banner
        const buttons = Array.from(container.querySelectorAll('button'));
        assert.strictEqual(buttons.length, 2, 'expected Retry and Dismiss buttons');
        await act(async () => {
          buttons[1].click();
        });
        assert.strictEqual(useApiErrorStore.getState().error, null);
        assert.strictEqual(container.innerHTML, '', 'clicking dismiss clears partial-failure banner');
      } catch (err) {
        thrown = err;
      }

      assert.ok(
        !(thrown instanceof Error && HOOKS_ERROR.test(thrown.message)),
        `hooks-order regression: ${thrown instanceof Error ? thrown.message : thrown}`
      );
      assert.strictEqual(thrown, null, `unexpected error: ${thrown instanceof Error ? thrown.message : thrown}`);
    });
  });

  it('navigates via SPA to /sign-in with ?returnTo= and state.from when Sign in is clicked inside a Router', async () => {
    await withDom(async ({ container, mount }) => {
      let capturedState: unknown = null;
      const SignInProbe = () => {
        const loc = useLocation();
        capturedState = loc.state;
        return React.createElement('div', { 'data-testid': 'signin-probe' }, `${loc.pathname}${loc.search}`);
      };

      useApiErrorStore.getState().setApiError(new ApiError('Session expired', 401));

      await mount(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/planning?erf=123&suburb=Gardens'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/app/planning',
              element: React.createElement(ApiErrorBanner),
            }),
            React.createElement(Route, {
              path: '/sign-in',
              element: React.createElement(SignInProbe),
            })
          )
        )
      );

      const signInBtn = Array.from(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.trim() === 'Sign in'
      );
      assert.ok(signInBtn, 'expected Sign in button in 401 banner');

      await act(async () => {
        signInBtn.click();
      });

      const probe = container.querySelector('[data-testid="signin-probe"]');
      assert.strictEqual(
        probe?.textContent,
        '/sign-in?returnTo=%2Fapp%2Fplanning%3Ferf%3D123%26suburb%3DGardens'
      );
      assert.strictEqual(
        (capturedState as { from?: { pathname?: string; search?: string } } | null)?.from?.pathname,
        '/app/planning'
      );
      assert.strictEqual(
        (capturedState as { from?: { pathname?: string; search?: string } } | null)?.from?.search,
        '?erf=123&suburb=Gardens'
      );
      assert.strictEqual(useApiErrorStore.getState().error, null, 'clicking Sign in should clear the banner');
    });
  });
});
