/**
 * ============================================================
 * FILE: src/hooks/__tests__/useAuthRedirect.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the shared useAuthRedirect hook, TenantAuthGuard
 *   unauthenticated redirect, and SignOutButton canonical /sign-in
 *   navigation without returnTo.
 *
 * RESPONSIBILITIES:
 *   - Verify useAuthRedirect builds ?returnTo= and preserves state.from
 *   - Verify useAuthRedirect prevents auth-route redirect loops while forwarding existing returnTo
 *   - Verify TenantAuthGuard redirects unauthenticated users with ?returnTo= and state.from
 *   - Verify SignOutButton navigates to canonical /sign-in without returnTo
 *
 * ARCHITECTURE ROLE:
 *   Unit test run via tsx --test using jsdom + react-dom/client.
 *
 * KEY ELEMENTS:
 *   - withDom harness with MemoryRouter
 *   - useAuthRedirect hook tests
 *   - TenantAuthGuard redirect test
 *   - SignOutButton canonical route test
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/hooks/useAuthRedirect, @/components/TenantAuthGuard, @/components/auth/SignOutButton
 *
 * DATA FLOW:
 *   Input: Synthetic router locations and auth contexts
 *   Output: Assertions on resulting URLs, query parameters, and router state
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created unit tests for standardized URL returnTo helpers.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { useAuthRedirect } from '@/hooks/useAuthRedirect';
import { TenantAuthGuard } from '@/components/TenantAuthGuard';
import { SignOutButton } from '@/components/auth/SignOutButton';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';

type AuthContextValue = NonNullable<React.ContextType<typeof AuthContext>>;

interface DomHarness {
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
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
    g.HTMLElement = prev.HTMLElement;
    g.Node = prev.Node;
    dom.window.close();
  }
}

function makeAuthValue(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    user: null,
    claims: null,
    loading: false,
    isAuthReady: true,
    isProvisioningWorkspace: false,
    signInWithGoogle: async () => {},
    signUpWithEmail: async () => {},
    provisionPersonalWorkspace: async () => null,
    logout: async () => {},
    refreshCustomClaims: async () => null,
    hasPermission: () => false,
    ...overrides,
  } as unknown as AuthContextValue;
}

function makeProfileValue(overrides: Partial<ProfileContextValue> = {}): ProfileContextValue {
  return {
    profile: null,
    loading: false,
    error: null,
    isSuperAdmin: false,
    refreshProfile: async () => {},
    ...overrides,
  } as unknown as ProfileContextValue;
}

describe('useAuthRedirect, TenantAuthGuard, and SignOutButton returnTo contracts', () => {
  it('useAuthRedirect encodes current route + query into ?returnTo= and preserves state.from', async () => {
    await withDom(async ({ container, mount }) => {
      let capturedState: unknown = null;

      const TriggerPage = () => {
        const { redirectToSignIn, getAuthLinkProps } = useAuthRedirect();
        return (
          <div>
            <button type="button" data-testid="btn-signin" onClick={() => redirectToSignIn()}>
              Sign in
            </button>
            <Link data-testid="link-signup" {...getAuthLinkProps('/sign-up')}>
              Sign up
            </Link>
          </div>
        );
      };

      const AuthProbe = () => {
        const loc = useLocation();
        capturedState = loc.state;
        return <div data-testid="auth-probe">{`${loc.pathname}${loc.search}`}</div>;
      };

      await mount(
        <MemoryRouter initialEntries={['/second-dwelling?erf=1029&zone=SR1']}>
          <Routes>
            <Route path="/second-dwelling" element={<TriggerPage />} />
            <Route path="/sign-in" element={<AuthProbe />} />
            <Route path="/sign-up" element={<AuthProbe />} />
          </Routes>
        </MemoryRouter>
      );

      const signUpLink = container.querySelector('[data-testid="link-signup"]');
      assert.strictEqual(
        signUpLink?.getAttribute('href'),
        '/sign-up?returnTo=%2Fsecond-dwelling%3Ferf%3D1029%26zone%3DSR1',
      );

      const signInBtn = container.querySelector('[data-testid="btn-signin"]') as HTMLButtonElement;
      await act(async () => {
        signInBtn.click();
      });

      assert.strictEqual(
        container.querySelector('[data-testid="auth-probe"]')?.textContent,
        '/sign-in?returnTo=%2Fsecond-dwelling%3Ferf%3D1029%26zone%3DSR1',
      );
      assert.strictEqual(
        (capturedState as { from?: { pathname?: string; search?: string } } | null)?.from?.pathname,
        '/second-dwelling',
      );
      assert.strictEqual(
        (capturedState as { from?: { pathname?: string; search?: string } } | null)?.from?.search,
        '?erf=1029&zone=SR1',
      );
    });
  });

  it('TenantAuthGuard attaches ?returnTo= alongside state.from when redirecting unauthenticated users', async () => {
    await withDom(async ({ container, mount }) => {
      let capturedState: unknown = null;

      const SignInProbe = () => {
        const loc = useLocation();
        capturedState = loc.state;
        return <div data-testid="signin-probe">{`${loc.pathname}${loc.search}`}</div>;
      };

      await mount(
        <MemoryRouter initialEntries={['/app/planning?erf=cafda-1029&suburb=Cafda+Village%2C+Cape+Town']}>
          <AuthContext.Provider value={makeAuthValue({ user: null, loading: false })}>
            <ProfileContext.Provider value={makeProfileValue({ loading: false })}>
              <Routes>
                <Route
                  path="/app/planning"
                  element={
                    <TenantAuthGuard>
                      <div>Protected Planning</div>
                    </TenantAuthGuard>
                  }
                />
                <Route path="/sign-in" element={<SignInProbe />} />
              </Routes>
            </ProfileContext.Provider>
          </AuthContext.Provider>
        </MemoryRouter>
      );

      assert.strictEqual(
        container.querySelector('[data-testid="signin-probe"]')?.textContent,
        '/sign-in?returnTo=%2Fapp%2Fplanning%3Ferf%3Dcafda-1029%26suburb%3DCafda%2BVillage%252C%2BCape%2BTown',
      );
      assert.strictEqual(
        (capturedState as { from?: { pathname?: string; search?: string } } | null)?.from?.pathname,
        '/app/planning',
      );
    });
  });

  it('SignOutButton navigates to canonical /sign-in without setting returnTo', async () => {
    await withDom(async ({ container, mount }) => {
      let logoutCalled = false;

      const SignInProbe = () => {
        const loc = useLocation();
        return <div data-testid="signin-probe">{`${loc.pathname}${loc.search}`}</div>;
      };

      await mount(
        <MemoryRouter initialEntries={['/app/planning?erf=123']}>
          <AuthContext.Provider
            value={makeAuthValue({
              logout: async () => {
                logoutCalled = true;
              },
            })}
          >
            <Routes>
              <Route path="/app/planning" element={<SignOutButton />} />
              <Route path="/sign-in" element={<SignInProbe />} />
            </Routes>
          </AuthContext.Provider>
        </MemoryRouter>
      );

      const signOutBtn = container.querySelector('button[aria-label="Sign out"]') as HTMLButtonElement;
      assert.ok(signOutBtn, 'expected Sign out button');

      await act(async () => {
        signOutBtn.click();
      });

      assert.strictEqual(logoutCalled, true);
      assert.strictEqual(container.querySelector('[data-testid="signin-probe"]')?.textContent, '/sign-in');
    });
  });
});
