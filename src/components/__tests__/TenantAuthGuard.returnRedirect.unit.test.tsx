/**
 * ============================================================
 * FILE: src/components/__tests__/TenantAuthGuard.returnRedirect.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying TenantAuthGuard redirects unauthenticated users
 *   to /sign-in with both a validated returnTo query parameter and
 *   state.from carrying router state (e.g. selectedErf), and that
 *   resolvePostAuthNavigation restores both destination and selectedErf.
 *
 * RESPONSIBILITIES:
 *   - Verify TenantAuthGuard redirects guests from /app/planning with
 *     location.state.selectedErf to /sign-in?returnTo=%2Fapp%2Fplanning
 *   - Verify location.state.from preserves selectedErf through the redirect
 *   - Verify resolvePostAuthNavigation restores /app/planning and selectedErf
 *
 * ARCHITECTURE ROLE:
 *   Regression suite for guarded route return-path and router-state preservation.
 *
 * KEY ELEMENTS:
 *   - TenantAuthGuard rendered inside MemoryRouter + AuthContext + ProfileContext
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/components/TenantAuthGuard, @/contexts/AuthContext, @/contexts/ProfileContext
 *   - @/utils/returnPath
 *
 * DATA FLOW:
 *   Input: Unauthenticated navigation to /app/planning with state.selectedErf
 *   Output: Redirect location assertions and post-auth navigation assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created unit tests for TenantAuthGuard returnTo + state.from preservation.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without network or Firebase emulator requirements.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import type { User } from 'firebase/auth';
import { TenantAuthGuard } from '../TenantAuthGuard';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import { resolvePostAuthNavigation } from '@/utils/returnPath';

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/planning',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [k, v] of Object.entries(prev)) {
        g[k] = v;
      }
      dom.window.close();
    },
  };
}

function makeAuthValue(user: User | null = null) {
  return {
    user,
    claims: null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({} as User),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

function makeProfileValue(): ProfileContextValue {
  return {
    profile: null,
    loading: false,
    error: null,
    updateProfile: async () => {},
    isAdmin: false,
    isSuperAdmin: false,
    isTenantAdmin: false,
    browseMode: 'general',
    toggleBrowseMode: () => {},
    setBrowseMode: () => {},
  };
}

describe('TenantAuthGuard returnTo and router state preservation', () => {
  let env: DomEnv | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (unmountRoot) {
      await unmountRoot();
      unmountRoot = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }
  });

  it('redirects guests to /sign-in with returnTo query and state.from carrying selectedErf', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const selectedErf = {
      id: 'erf-1029',
      erfNumber: '1029',
      address: '10 Main Rd, Retreat',
      suburb: 'Retreat',
      center: { lng: 18.46, lat: -34.06 },
    };

    let signInLocation: ReturnType<typeof useLocation> | null = null;
    const SignInProbe: React.FC = () => {
      signInLocation = useLocation();
      return <div>Sign In Probe</div>;
    };

    await act(async () => {
      root.render(
        <MemoryRouter
          initialEntries={[
            {
              pathname: '/app/planning',
              search: '?tab=observatory',
              state: { selectedErf },
            },
          ]}
        >
          <AuthContext.Provider value={makeAuthValue(null)}>
            <ProfileContext.Provider value={makeProfileValue()}>
              <Routes>
                <Route
                  path="/app/planning"
                  element={
                    <TenantAuthGuard>
                      <div>Protected Planning Workspace</div>
                    </TenantAuthGuard>
                  }
                />
                <Route path="/sign-in" element={<SignInProbe />} />
              </Routes>
            </ProfileContext.Provider>
          </AuthContext.Provider>
        </MemoryRouter>,
      );
    });

    assert.ok(signInLocation, 'expected redirect to /sign-in');
    assert.equal(signInLocation.pathname, '/sign-in');
    assert.equal(
      signInLocation.search,
      '?returnTo=%2Fapp%2Fplanning%3Ftab%3Dobservatory',
    );

    const postAuthNav = resolvePostAuthNavigation(
      (signInLocation.state as { from?: unknown } | null)?.from,
      signInLocation.search,
    );
    assert.deepEqual(postAuthNav, {
      to: {
        pathname: '/app/planning',
        search: '?tab=observatory',
        hash: '',
      },
      state: { selectedErf },
    });

    // Simulate a page reload on /sign-in (location.state lost): returnTo query still restores route without state
    const reloadedNav = resolvePostAuthNavigation(undefined, signInLocation.search);
    assert.deepEqual(reloadedNav, {
      to: '/app/planning?tab=observatory',
    });
  });
});
