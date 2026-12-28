/**
 * ============================================================
 * FILE: src/pages/app/__tests__/AppRatesPage.unit.test.tsx
 * PURPOSE:
 *   Unit and interactive JSDOM tests for the protected /app/rates workspace
 *   route, anonymous /rates -> /sign-in -> /app/rates URL snapshot handoff,
 *   authenticated /rates -> /app/rates direct handoff, one-time autosave
 *   idempotency, and TenantAuthGuard redirect query preservation.
 *
 * RESPONSIBILITIES:
 *   - Verify anonymous Save Estimate Snapshot on /rates sets /sign-in state.from
 *     to /app/rates with calculator params and autosave=1
 *   - Verify authenticated Save Estimate Snapshot on /rates navigates directly
 *     to /app/rates?...&autosave=1 without an unauthorized prompt
 *   - Verify AppRatesPage prefills val, cat, meter, erf, suburb, saves once to
 *     localStorage, strips autosave=1 via replace, and avoids duplicates on reload
 *   - Verify TenantAuthGuard preserves /app/rates query params across /sign-in
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite run via tsx --test under npm run test:unit and test:discover.
 *
 * KEY ELEMENTS:
 *   - AppRatesPage, RatesCalculatorPage, TenantAuthGuard
 *   - resolveInternalReturnDestination, readRatesSnapshots
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/AppRatesPage, @/pages/RatesCalculatorPage
 *   - @/components/TenantAuthGuard, @/contexts/AuthContext, @/contexts/useProfile
 *
 * DATA FLOW:
 *   Input: Mocked JSDOM window, localStorage, MemoryRouter, AuthContext
 *   Output: TAP assertions verifying end-to-end URL handoff and snapshot storage
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for /app/rates protected workspace route and URL snapshot handoff.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without network or Firebase emulator dependencies.
 *   - Never use { key: undefined } object literals (ESLint no-undefined-firestore-payload).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import type { User } from 'firebase/auth';
import { AppRatesPage } from '@/pages/app/AppRatesPage';
import { RatesCalculatorPage } from '@/pages/RatesCalculatorPage';
import { readRatesSnapshots } from '@/components/rates/RatesCalculatorPanel';
import { TenantAuthGuard } from '@/components/TenantAuthGuard';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import { resolveInternalReturnDestination } from '@/utils/returnPath';

interface DomHarness {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(url = 'http://localhost/rates'): DomHarness {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    sessionStorage: g.sessionStorage,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    FocusEvent: g.FocusEvent,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.sessionStorage = dom.window.sessionStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.FocusEvent = dom.window.FocusEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.localStorage = prev.localStorage;
      g.sessionStorage = prev.sessionStorage;
      g.HTMLElement = prev.HTMLElement;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.FocusEvent = prev.FocusEvent;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

function makeAuthValue(user: User | null = null) {
  return {
    user,
    claims: user ? { tenantId: 'tenant-rates-test', role: 'standard_user' } : null,
    loading: false,
    isProvisioningWorkspace: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({} as User),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    provisionPersonalWorkspace: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: user ? 'standard_user' : null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

function makeProfileValue(): ProfileContextValue {
  return {
    profile: null,
    loading: false,
    error: null,
    isAdmin: false,
    isSuperAdmin: false,
    isTenantAdmin: false,
    browseMode: 'general',
    setBrowseMode: () => {},
    toggleBrowseMode: () => {},
    updateProfile: async () => {},
  };
}

describe('Protected /app/rates workspace route & URL snapshot handoff', () => {
  it('anonymous Save Estimate Snapshot on /rates links to /sign-in with /app/rates?...&autosave=1 return state', async () => {
    const harness = setupDom('http://localhost/rates');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(harness.container);

    let capturedSignInState: unknown = null;
    let capturedPathname = '';
    const SignInProbe: React.FC = () => {
      const loc = useLocation();
      capturedPathname = loc.pathname;
      capturedSignInState = loc.state;
      return React.createElement('div', { 'data-testid': 'sign-in-probe' }, 'Sign In Probe');
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue(null) },
            React.createElement(
              MemoryRouter,
              {
                initialEntries: [
                  '/rates?val=4850000&cat=commercial&meter=40&erf=2045&suburb=SEA+POINT',
                ],
              },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/rates',
                  element: React.createElement(RatesCalculatorPage),
                }),
                React.createElement(Route, {
                  path: '/sign-in',
                  element: React.createElement(SignInProbe),
                })
              )
            )
          )
        );
      });

      const saveBtn = Array.from(harness.container.querySelectorAll('button')).find((btn) =>
        (btn.textContent || '').includes('Save Estimate Snapshot')
      ) as HTMLButtonElement | undefined;
      assert.ok(saveBtn, 'Save Estimate Snapshot button must render on /rates');

      await act(async () => {
        saveBtn.click();
      });

      const signInLink = Array.from(harness.container.querySelectorAll('a')).find(
        (anchor) => anchor.getAttribute('href') === '/sign-in'
      ) as HTMLAnchorElement | undefined;
      assert.ok(signInLink, 'Unauthorized notice must render Sign in link');

      await act(async () => {
        signInLink.click();
      });

      assert.strictEqual(capturedPathname, '/sign-in');
      const stateObj = capturedSignInState as { from?: { pathname?: string; search?: string; hash?: string } } | null;
      assert.ok(stateObj?.from, 'Sign-in navigation must carry state.from');
      assert.strictEqual(stateObj.from.pathname, '/app/rates');

      const returnParams = new URLSearchParams(stateObj.from.search || '');
      assert.strictEqual(returnParams.get('val'), '4850000');
      assert.strictEqual(returnParams.get('cat'), 'commercial');
      assert.strictEqual(returnParams.get('meter'), '40');
      assert.strictEqual(returnParams.get('erf'), '2045');
      assert.strictEqual(returnParams.get('suburb'), 'SEA POINT');
      assert.strictEqual(returnParams.get('autosave'), '1');

      const resolved = resolveInternalReturnDestination(stateObj.from);
      assert.deepStrictEqual(resolved, {
        pathname: '/app/rates',
        search: stateObj.from.search,
        hash: '',
      });
    } finally {
      await act(async () => {
        root.unmount();
      });
      harness.cleanup();
    }
  });

  it('authenticated Save Estimate Snapshot on /rates hands off directly to /app/rates, saves once, strips autosave=1, and does not duplicate on reload', async () => {
    const harness = setupDom('http://localhost/rates');
    const { createRoot } = await import('react-dom/client');
    const mockUser = { uid: 'user-rates-1', email: 'analyst@capewise.test' } as User;

    let latestLocation = { pathname: '', search: '' };
    const LocationTracker: React.FC = () => {
      const loc = useLocation();
      latestLocation = { pathname: loc.pathname, search: loc.search };
      return null;
    };

    const root = createRoot(harness.container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue(mockUser) },
            React.createElement(
              MemoryRouter,
              {
                initialEntries: [
                  '/rates?val=3900000&cat=industrial&meter=25&erf=777&suburb=PAARDEN+EILAND',
                ],
              },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/rates',
                  element: React.createElement(RatesCalculatorPage),
                }),
                React.createElement(Route, {
                  path: '/app/rates',
                  element: React.createElement(AppRatesPage),
                })
              ),
              React.createElement(LocationTracker)
            )
          )
        );
      });

      const saveBtn = Array.from(harness.container.querySelectorAll('button')).find((btn) =>
        (btn.textContent || '').includes('Save Estimate Snapshot')
      ) as HTMLButtonElement | undefined;
      assert.ok(saveBtn, 'Save Estimate Snapshot button must render on /rates');

      await act(async () => {
        saveBtn.click();
      });

      assert.strictEqual(latestLocation.pathname, '/app/rates', 'Authenticated save must navigate directly to /app/rates');

      const strippedParams = new URLSearchParams(latestLocation.search);
      assert.strictEqual(strippedParams.get('val'), '3900000');
      assert.strictEqual(strippedParams.get('cat'), 'industrial');
      assert.strictEqual(strippedParams.get('meter'), '25');
      assert.strictEqual(strippedParams.get('erf'), '777');
      assert.strictEqual(strippedParams.get('suburb'), 'PAARDEN EILAND');
      assert.strictEqual(strippedParams.has('autosave'), false, 'autosave=1 must be stripped from URL after saving');

      // Verify prefilled workspace controls
      const valInput = harness.container.querySelector('#rates-valuation-input') as HTMLInputElement | null;
      const meterSelect = harness.container.querySelector('#rates-meter-select') as HTMLSelectElement | null;
      const industrialRadio = Array.from<Element>(
        harness.container.querySelectorAll('[role="radio"]')
      ).find((el) => (el.textContent || '').includes('Industrial'));

      assert.strictEqual(valInput?.value, '3900000');
      assert.strictEqual(meterSelect?.value, '25');
      assert.strictEqual(industrialRadio?.getAttribute('aria-checked'), 'true');
      assert.ok(
        harness.container.textContent?.includes('Snapshot saved to this browser'),
        'Workspace calculator must confirm snapshot was saved'
      );

      // Verify exactly one snapshot persisted in localStorage
      const snapshotsAfterHandoff = readRatesSnapshots('777');
      assert.strictEqual(snapshotsAfterHandoff.length, 1);
      assert.strictEqual(snapshotsAfterHandoff[0].marketValueZar, 3_900_000);
      assert.strictEqual(snapshotsAfterHandoff[0].category, 'industrial');
      assert.strictEqual(snapshotsAfterHandoff[0].meterSizeMm, 25);

      // Simulate browser refresh on the stripped URL -> must NOT duplicate snapshot
      await act(async () => {
        root.unmount();
      });

      const reloadUrl = `${latestLocation.pathname}${latestLocation.search}`;
      const rootReload = createRoot(harness.container);
      await act(async () => {
        rootReload.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue(mockUser) },
            React.createElement(
              MemoryRouter,
              { initialEntries: [reloadUrl] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/rates',
                  element: React.createElement(AppRatesPage),
                })
              )
            )
          )
        );
      });

      const snapshotsAfterReload = readRatesSnapshots('777');
      assert.strictEqual(
        snapshotsAfterReload.length,
        1,
        'Refreshing /app/rates after autosave must not duplicate the saved snapshot'
      );

      await act(async () => {
        rootReload.unmount();
      });
    } finally {
      harness.cleanup();
    }
  });

  it('unauthenticated navigation to /app/rates redirects to /sign-in via TenantAuthGuard with query parameters intact', async () => {
    const harness = setupDom('http://localhost/app/rates');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(harness.container);

    let capturedPath = '';
    let capturedFrom: unknown = null;
    const SignInCapture: React.FC = () => {
      const loc = useLocation();
      capturedPath = loc.pathname;
      capturedFrom = (loc.state as { from?: unknown } | null)?.from ?? null;
      return React.createElement('div', null, 'Sign In Redirect Target');
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue(null) },
            React.createElement(
              ProfileContext.Provider,
              { value: makeProfileValue() },
              React.createElement(
                MemoryRouter,
                {
                  initialEntries: [
                    '/app/rates?val=5100000&cat=commercial&meter=50&erf=1234&suburb=CAPE+TOWN',
                  ],
                },
                React.createElement(
                  Routes,
                  null,
                  React.createElement(Route, {
                    path: '/app/rates',
                    element: React.createElement(
                      TenantAuthGuard,
                      null,
                      React.createElement(AppRatesPage)
                    ),
                  }),
                  React.createElement(Route, {
                    path: '/sign-in',
                    element: React.createElement(SignInCapture),
                  })
                )
              )
            )
          )
        );
      });

      assert.strictEqual(capturedPath, '/sign-in');
      const resolved = resolveInternalReturnDestination(capturedFrom);
      assert.deepStrictEqual(resolved, {
        pathname: '/app/rates',
        search: '?val=5100000&cat=commercial&meter=50&erf=1234&suburb=CAPE+TOWN',
        hash: '',
      });
    } finally {
      await act(async () => {
        root.unmount();
      });
      harness.cleanup();
    }
  });

  it('AppRatesPage obeys workspace token contract (no surface-950)', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/AppRatesPage.tsx'),
      'utf8'
    );
    assert.ok(!src.includes('surface-950'), 'AppRatesPage must never use surface-950');
    assert.ok(src.includes('variant="workspace"'), 'AppRatesPage must mount RatesCalculatorPanel in workspace variant');
  });
});
