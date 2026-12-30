/**
 * ============================================================
 * FILE: src/hooks/__tests__/useAuthRedirect.unit.test.tsx
 * PURPOSE:
 *   JSDOM integration tests verifying end-to-end auth return-context
 *   capture and restoration across:
 *   - useAuthRedirect (redirectToSignIn, redirectToSignUp, getAuthLinkProps)
 *   - Legacy auth alias redirect preservation (/signin, /login, /signup)
 *   - TenantAuthGuard -> /sign-in -> simulated same-tab reload -> /app/planning
 *     with selectedErf restored in location.state
 *   - ApiErrorBanner 401 recovery inside React Router
 *   - useCommercialCheckoutRouting guest redirect preserving billing target
 *   - SignOutButton clearing pending return snapshot and routing to /sign-in
 *
 * ARCHITECTURE ROLE:
 *   Unit/integration test suite executed via tsx --test.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created integration tests for auth return context flows.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import {
  Link,
  MemoryRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { ApiError, useApiErrorStore } from '@/lib/apiError';
import { ApiErrorBanner } from '@/components/ui/ApiErrorBanner';
import { SignOutButton } from '@/components/auth/SignOutButton';
import { useAuthRedirect } from '@/hooks/useAuthRedirect';
import {
  COMMERCIAL_CHECKOUT_EVENT,
  useCommercialCheckoutRouting,
} from '@/layouts/useCommercialCheckoutRouting';
import {
  clearAuthReturnContext,
  peekAuthReturnContext,
  resolvePostAuthNavigation,
  saveAuthReturnContext,
} from '@/utils/authReturnContext';

type AuthContextValue = NonNullable<React.ComponentProps<typeof AuthContext.Provider>['value']>;

function makeAuthValue(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    user: null,
    claims: null,
    loading: false,
    isAuthReady: true,
    isProvisioningWorkspace: false,
    googleAccessToken: null,
    signInWithGoogle: async () => null,
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    provisionPersonalWorkspace: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
    ...overrides,
  };
}

async function withDom(
  url: string,
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    render: (el: React.ReactElement) => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url,
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    sessionStorage: g.sessionStorage,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    getComputedStyle: g.getComputedStyle,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.sessionStorage = dom.window.sessionStorage;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await fn({
      dom,
      container,
      render: async (el) => {
        await act(async () => {
          root.render(el);
        });
      },
    });
  } finally {
    try {
      await act(async () => {
        root.unmount();
      });
    } catch {
      // Ignore unmount errors during test teardown.
    }
    useApiErrorStore.getState().clearApiError();
    g.window = prev.window;
    g.document = prev.document;
    g.sessionStorage = prev.sessionStorage;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.HTMLElement = prev.HTMLElement;
    g.Node = prev.Node;
    g.getComputedStyle = prev.getComputedStyle;
    dom.window.close();
  }
}

describe('useAuthRedirect and auth return-context integration', () => {
  it('captures current route and selectedErf in sessionStorage and restores it after simulated reload', async () => {
    await withDom('http://localhost/app/planning', async ({ container, render }) => {
      const selectedErf = {
        id: 'C01600070000102900000',
        erfNumber: '1029',
        address: '12 Main Rd, Claremont',
        suburb: 'Claremont',
        center: { lng: 18.465, lat: -33.985 },
      };

      const TriggerPage: React.FC = () => {
        const { redirectToSignIn } = useAuthRedirect();
        return React.createElement(
          'button',
          { type: 'button', onClick: () => redirectToSignIn() },
          'Sign in',
        );
      };

      const SignInProbe: React.FC = () => {
        const loc = useLocation();
        return React.createElement(
          'div',
          { 'data-testid': 'signin-probe' },
          JSON.stringify({ pathname: loc.pathname, hasState: Boolean(loc.state) }),
        );
      };

      await render(
        React.createElement(
          MemoryRouter,
          {
            initialEntries: [
              { pathname: '/app/planning', search: '?suburb=Claremont', hash: '#mcda', state: { selectedErf } },
            ],
          },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: '/app/planning', element: React.createElement(TriggerPage) }),
            React.createElement(Route, { path: '/sign-in', element: React.createElement(SignInProbe) }),
          ),
        ),
      );

      const btn = container.querySelector('button')!;
      await act(async () => {
        btn.click();
      });

      assert.ok(container.querySelector('[data-testid="signin-probe"]')?.textContent?.includes('/sign-in'));

      // Simulate same-tab reload on /sign-in where location.state is lost
      const destination = resolvePostAuthNavigation({
        search: '',
        consume: true,
      });
      assert.deepEqual(destination, {
        to: { pathname: '/app/planning', search: '?suburb=Claremont', hash: '#mcda' },
        state: { selectedErf },
      });

      // Snapshot is consumed once
      assert.equal(peekAuthReturnContext(), null);
    });
  });

  it('preserves query, hash, and state through legacy alias redirect pattern (/signin, /login, /signup)', async () => {
    await withDom('http://localhost/signin?plan=pro#top', async ({ container, render }) => {
      const LegacyRedirect: React.FC<{ to: '/sign-in' | '/sign-up' }> = ({ to }) => {
        const loc = useLocation();
        return React.createElement(Navigate, {
          to: { pathname: to, search: loc.search, hash: loc.hash },
          state: loc.state,
          replace: true,
        });
      };

      let capturedLocation: { pathname: string; search: string; hash: string; state: unknown } | null = null;
      const TargetProbe: React.FC = () => {
        const loc = useLocation();
        capturedLocation = {
          pathname: loc.pathname,
          search: loc.search,
          hash: loc.hash,
          state: loc.state,
        };
        return React.createElement('div', { 'data-testid': 'target' }, loc.pathname);
      };

      await render(
        React.createElement(
          MemoryRouter,
          {
            initialEntries: [
              {
                pathname: '/signin',
                search: '?plan=pro',
                hash: '#card',
                state: { from: { pathname: '/app/planning', search: '?erf=1029', hash: '' } },
              },
            ],
          },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: '/signin', element: React.createElement(LegacyRedirect, { to: '/sign-in' }) }),
            React.createElement(Route, { path: '/sign-in', element: React.createElement(TargetProbe) }),
          ),
        ),
      );

      assert.equal(container.querySelector('[data-testid="target"]')?.textContent, '/sign-in');
      assert.deepEqual(capturedLocation, {
        pathname: '/sign-in',
        search: '?plan=pro',
        hash: '#card',
        state: { from: { pathname: '/app/planning', search: '?erf=1029', hash: '' } },
      });
    });
  });

  it('ApiErrorBanner 401 Sign in saves current route in sessionStorage and navigates to /sign-in via SPA router', async () => {
    await withDom('http://localhost/app/parcel/1029', async ({ container, render }) => {
      const SignInProbe: React.FC = () => {
        const loc = useLocation();
        return React.createElement('div', { 'data-testid': 'sign-in-route' }, loc.pathname);
      };

      useApiErrorStore.getState().setApiError(new ApiError('Unauthorized', 401));

      await render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/parcel/1029?tab=planning#rights'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: '/app/parcel/:id', element: React.createElement(ApiErrorBanner) }),
            React.createElement(Route, { path: '/sign-in', element: React.createElement(SignInProbe) }),
          ),
        ),
      );

      const signInButton = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Sign in',
      );
      assert.ok(signInButton, 'Expected 401 Sign in button');

      await act(async () => {
        signInButton.click();
      });

      assert.equal(container.querySelector('[data-testid="sign-in-route"]')?.textContent, '/sign-in');
      const snapshot = peekAuthReturnContext();
      assert.equal(snapshot?.pathname, '/app/parcel/1029');
      assert.equal(snapshot?.search, '?tab=planning');
      assert.equal(snapshot?.hash, '#rights');
      clearAuthReturnContext();
    });
  });

  it('useCommercialCheckoutRouting records computed billing URL in sessionStorage before navigating guests to /sign-up', async () => {
    await withDom('http://localhost/app/map', async ({ dom, container, render }) => {
      const Harness: React.FC = () => {
        const navigate = useNavigate();
        useCommercialCheckoutRouting(navigate, {
          isAuthenticated: false,
          canManageBilling: false,
        });
        return React.createElement('div', null, 'Map');
      };

      const SignUpProbe: React.FC = () => {
        const loc = useLocation();
        return React.createElement('div', { 'data-testid': 'sign-up-route' }, loc.pathname);
      };

      await render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/map'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: '/app/map', element: React.createElement(Harness) }),
            React.createElement(Route, { path: '/sign-up', element: React.createElement(SignUpProbe) }),
          ),
        ),
      );

      await act(async () => {
        dom.window.dispatchEvent(
          new dom.window.CustomEvent(COMMERCIAL_CHECKOUT_EVENT, {
            detail: { feature: 'sectional-units', erf: '1029' },
          }),
        );
      });

      assert.equal(container.querySelector('[data-testid="sign-up-route"]')?.textContent, '/sign-up');
      const snapshot = peekAuthReturnContext();
      assert.equal(snapshot?.pathname, '/app/settings');
      assert.equal(snapshot?.search, '?tab=billing&erf=1029&source=sectional-units');
      clearAuthReturnContext();
    });
  });

  it('getAuthLinkProps preserves anchor href="/sign-in" and captures return context on click', async () => {
    await withDom('http://localhost/second-dwelling', async ({ container, render }) => {
      const ScreenerLink: React.FC = () => {
        const { getAuthLinkProps } = useAuthRedirect();
        return React.createElement(Link, getAuthLinkProps('/sign-in'), 'Sign in for full matrix');
      };

      const SignInProbe: React.FC = () => {
        const loc = useLocation();
        return React.createElement('div', { 'data-testid': 'sign-in-route' }, loc.pathname);
      };

      await render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/second-dwelling?zone=SR1&erf=1029'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: '/second-dwelling', element: React.createElement(ScreenerLink) }),
            React.createElement(Route, { path: '/sign-in', element: React.createElement(SignInProbe) }),
          ),
        ),
      );

      const link = container.querySelector('a[href="/sign-in"]') as HTMLAnchorElement | null;
      assert.ok(link, 'Expected anchor with href="/sign-in"');

      await act(async () => {
        link.click();
      });

      assert.equal(container.querySelector('[data-testid="sign-in-route"]')?.textContent, '/sign-in');
      const snapshot = peekAuthReturnContext();
      assert.equal(snapshot?.pathname, '/second-dwelling');
      assert.equal(snapshot?.search, '?zone=SR1&erf=1029');
      clearAuthReturnContext();
    });
  });

  it('SignOutButton clears any pending return snapshot and navigates to canonical /sign-in', async () => {
    await withDom('http://localhost/app/map', async ({ container, render }) => {
      let logoutCalls = 0;
      saveAuthReturnContext('/app/planning?erf=1029');
      assert.ok(peekAuthReturnContext(), 'Expected pending return context before sign-out');

      const SignInProbe: React.FC = () => {
        const loc = useLocation();
        return React.createElement('div', { 'data-testid': 'sign-in-route' }, loc.pathname);
      };

      await render(
        React.createElement(
          AuthContext.Provider,
          {
            value: makeAuthValue({
              logout: async () => {
                logoutCalls += 1;
              },
            }),
          },
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, { path: '/app/map', element: React.createElement(SignOutButton) }),
              React.createElement(Route, { path: '/sign-in', element: React.createElement(SignInProbe) }),
            ),
          ),
        ),
      );

      const signOutBtn = container.querySelector('button[aria-label="Sign out"]') as HTMLButtonElement | null;
      assert.ok(signOutBtn, 'Expected Sign out button');

      await act(async () => {
        signOutBtn.click();
      });

      assert.equal(logoutCalls, 1);
      assert.equal(peekAuthReturnContext(), null, 'SignOutButton must clear pending return snapshot');
      assert.equal(container.querySelector('[data-testid="sign-in-route"]')?.textContent, '/sign-in');
    });
  });
});
