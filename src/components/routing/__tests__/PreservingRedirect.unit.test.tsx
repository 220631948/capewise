/**
 * ============================================================
 * FILE: src/components/routing/__tests__/PreservingRedirect.unit.test.tsx
 * PURPOSE:
 *   Unit tests for PreservingRedirect verifying that auth route aliases
 *   (/signin, /login, /signup) preserve router location.state, query
 *   strings (location.search), and hash fragments (location.hash).
 *
 * RESPONSIBILITIES:
 *   - Verify /signin -> /sign-in preserves state, search, and hash
 *   - Verify /login -> /sign-in preserves state and search
 *   - Verify /signup -> /sign-up preserves state and search
 *
 * ARCHITECTURE ROLE:
 *   Unit test run via tsx --test and test:discover.
 *
 * KEY ELEMENTS:
 *   - PreservingRedirect
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/components/routing/PreservingRedirect
 *
 * DATA FLOW:
 *   Input: MemoryRouter initialEntries with alias routes, query strings, and state
 *   Output: TAP assertions on canonical route pathname, search, hash, and state
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created unit tests for PreservingRedirect auth aliases.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { PreservingRedirect } from '@/components/routing/PreservingRedirect';

function LocationEcho() {
  const location = useLocation();
  return React.createElement(
    'pre',
    { 'data-testid': 'location-echo' },
    JSON.stringify({
      pathname: location.pathname,
      search: location.search,
      hash: location.hash,
      state: location.state,
    }),
  );
}

async function renderAlias(
  initialEntry: { pathname: string; search?: string; hash?: string; state?: unknown },
): Promise<{ pathname: string; search: string; hash: string; state: unknown }> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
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
              element: React.createElement(PreservingRedirect, { to: '/sign-in' }),
            }),
            React.createElement(Route, {
              path: '/login',
              element: React.createElement(PreservingRedirect, { to: '/sign-in' }),
            }),
            React.createElement(Route, {
              path: '/signup',
              element: React.createElement(PreservingRedirect, { to: '/sign-up' }),
            }),
            React.createElement(Route, {
              path: '/sign-in',
              element: React.createElement(LocationEcho),
            }),
            React.createElement(Route, {
              path: '/sign-up',
              element: React.createElement(LocationEcho),
            }),
          ),
        ),
      );
    });

    const echo = container.querySelector('[data-testid="location-echo"]');
    assert.ok(echo, 'canonical route should render');
    return JSON.parse(echo.textContent || '{}');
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

describe('PreservingRedirect auth route aliases', () => {
  it('preserves state, search, and hash when redirecting /signin to /sign-in', async () => {
    const result = await renderAlias({
      pathname: '/signin',
      search: '?tenantId=tenant-42',
      hash: '#mfa',
      state: { from: { pathname: '/app/map', search: '?erf=1029' } },
    });

    assert.deepEqual(result, {
      pathname: '/sign-in',
      search: '?tenantId=tenant-42',
      hash: '#mfa',
      state: { from: { pathname: '/app/map', search: '?erf=1029' } },
    });
  });

  it('preserves state and search when redirecting /login to /sign-in', async () => {
    const result = await renderAlias({
      pathname: '/login',
      search: '?tenantId=cape-firm',
      state: { from: '/app/settings?tab=billing' },
    });

    assert.deepEqual(result, {
      pathname: '/sign-in',
      search: '?tenantId=cape-firm',
      hash: '',
      state: { from: '/app/settings?tab=billing' },
    });
  });

  it('preserves state and search when redirecting /signup to /sign-up', async () => {
    const result = await renderAlias({
      pathname: '/signup',
      search: '?ref=pricing',
      state: { from: '/join?invite=INV-123456' },
    });

    assert.deepEqual(result, {
      pathname: '/sign-up',
      search: '?ref=pricing',
      hash: '',
      state: { from: '/join?invite=INV-123456' },
    });
  });
});
