/**
 * ============================================================
 * FILE: src/components/routing/__tests__/PreserveRouteRedirect.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying PreserveRouteRedirect forwards query parameters
 *   (location.search), router state (location.state), and target hashes
 *   across /signin, /login, /signup, and /pricing route aliases.
 *
 * RESPONSIBILITIES:
 *   - Verify /signin and /login redirect to /sign-in preserving search and state
 *   - Verify /signup redirects to /sign-up preserving search and state
 *   - Verify /pricing redirects to /#pricing preserving search and state
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/components/routing/PreserveRouteRedirect.tsx.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { PreserveRouteRedirect } from '@/components/routing/PreserveRouteRedirect';

function DestinationProbe() {
  const location = useLocation();
  return React.createElement(
    'div',
    { 'data-testid': 'destination-probe' },
    JSON.stringify({
      pathname: location.pathname,
      search: location.search,
      hash: location.hash,
      state: location.state,
    })
  );
}

async function resolveAliasRedirect(initialEntry: {
  pathname: string;
  search?: string;
  hash?: string;
  state?: unknown;
}): Promise<{ pathname: string; search: string; hash: string; state: unknown }> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${initialEntry.pathname}${initialEntry.search ?? ''}`,
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [initialEntry] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/signin',
              element: React.createElement(PreserveRouteRedirect, { to: '/sign-in' }),
            }),
            React.createElement(Route, {
              path: '/login',
              element: React.createElement(PreserveRouteRedirect, { to: '/sign-in' }),
            }),
            React.createElement(Route, {
              path: '/signup',
              element: React.createElement(PreserveRouteRedirect, { to: '/sign-up' }),
            }),
            React.createElement(Route, {
              path: '/pricing',
              element: React.createElement(PreserveRouteRedirect, { to: '/', hash: '#pricing' }),
            }),
            React.createElement(Route, {
              path: '/sign-in',
              element: React.createElement(DestinationProbe),
            }),
            React.createElement(Route, {
              path: '/sign-up',
              element: React.createElement(DestinationProbe),
            }),
            React.createElement(Route, {
              path: '/',
              element: React.createElement(DestinationProbe),
            })
          )
        )
      );
    });

    const probe = container.querySelector('[data-testid="destination-probe"]');
    assert.ok(probe?.textContent, 'Destination probe must render after redirect');
    return JSON.parse(probe.textContent) as {
      pathname: string;
      search: string;
      hash: string;
      state: unknown;
    };
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('PreserveRouteRedirect', () => {
  it('forwards query strings and router state from /signin and /login to /sign-in', async () => {
    const state = { from: { pathname: '/app/map', search: '?erf=1029', hash: '#planning' } };

    const fromSignIn = await resolveAliasRedirect({
      pathname: '/signin',
      search: '?returnTo=%2Fapp%2Fmap%3Ferf%3D1029&plan=pro',
      state,
    });
    assert.deepStrictEqual(fromSignIn, {
      pathname: '/sign-in',
      search: '?returnTo=%2Fapp%2Fmap%3Ferf%3D1029&plan=pro',
      hash: '',
      state,
    });

    const fromLogin = await resolveAliasRedirect({
      pathname: '/login',
      search: '?tenantId=acme&returnTo=%2Fapp%2Fmap%3Ferf%3D404',
      state,
    });
    assert.deepStrictEqual(fromLogin, {
      pathname: '/sign-in',
      search: '?tenantId=acme&returnTo=%2Fapp%2Fmap%3Ferf%3D404',
      hash: '',
      state,
    });
  });

  it('forwards query strings and router state from /signup to /sign-up', async () => {
    const state = { from: { pathname: '/app/settings', search: '?tab=billing' } };
    const result = await resolveAliasRedirect({
      pathname: '/signup',
      search: '?plan=team&erf=1029&source=sectional-units',
      state,
    });

    assert.deepStrictEqual(result, {
      pathname: '/sign-up',
      search: '?plan=team&erf=1029&source=sectional-units',
      hash: '',
      state,
    });
  });

  it('forwards query strings and router state from /pricing to /#pricing', async () => {
    const state = { referrer: 'in-app-banner' };
    const result = await resolveAliasRedirect({
      pathname: '/pricing',
      search: '?plan=pro&source=sectional-units',
      state,
    });

    assert.deepStrictEqual(result, {
      pathname: '/',
      search: '?plan=pro&source=sectional-units',
      hash: '#pricing',
      state,
    });
  });
});
