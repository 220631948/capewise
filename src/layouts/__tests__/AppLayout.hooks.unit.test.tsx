/**
 * ============================================================
 * FILE: src/layouts/__tests__/AppLayout.hooks.unit.test.tsx
 * PURPOSE:
 *   Runtime JSDOM regression suite replacing `scripts/app-layout-hooks.static.test.ts`.
 *   Mounts a single AppLayout instance across loading (!isAuthReady), guest,
 *   signed-in, and sign-out state transitions and route changes so React itself
 *   enforces the Rules of Hooks (including custom hooks and conditional hooks
 *   after early returns).
 *
 * RESPONSIBILITIES:
 *   - Transition a single mounted AppLayout instance from !isAuthReady -> guest
 *     -> signed-in -> guest without triggering React hook-order or invalid-hook errors
 *   - Verify AppLayout renders its polite atomic live region and updates
 *     document.title across /app/* route transitions
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe unit test (`npm run test:discover`). Modeled on
 *   `src/layouts/__tests__/AppLayout.guest.unit.test.tsx` with zero live
 *   Firebase credentials or network calls.
 *
 * KEY ELEMENTS:
 *   - Stateful harness driving AuthContext + MemoryRouter transitions on one
 *     mounted AppLayout tree
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/layouts/AppLayout, @/contexts/AuthContext, @/contexts/useProfile
 *
 * DATA FLOW:
 *   Input: sequential auth-state and route transitions on a live AppLayout mount
 *   Output: assertions that React renders cleanly with valid hook order and live titles
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace scripts/app-layout-hooks.static.test.ts.
 * ============================================================
 */

import { describe, it, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act, useState } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import type { User } from 'firebase/auth';
import { terminate } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { ImpersonationProvider } from '@/contexts/ImpersonationContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import { CompareProvider } from '@/contexts/CompareContext';

interface DomEnv {
  container: HTMLElement;
  document: Document;
  cleanup: () => void;
}

function setupDom(url = 'http://localhost/app/map'): DomEnv {
  const dom = new JSDOM('<!doctype html><html><head><title>Initial</title></head><body><div id="root"></div></body></html>', { url });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    navigator: g.navigator,
    matchMedia: g.matchMedia,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    CustomEvent: g.CustomEvent,
    getComputedStyle: g.getComputedStyle,
    fetch: g.fetch,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  Object.defineProperty(dom.window, 'matchMedia', {
    writable: true,
    value: () => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  Object.defineProperty(g, 'navigator', { value: dom.window.navigator, configurable: true, writable: true });
  g.matchMedia = dom.window.matchMedia;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.CustomEvent = dom.window.CustomEvent;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.fetch = async () =>
    new Response(JSON.stringify({ status: 'ok' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    document: dom.window.document,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.localStorage = prev.localStorage;
      Object.defineProperty(g, 'navigator', { value: prev.navigator, configurable: true, writable: true });
      g.matchMedia = prev.matchMedia;
      g.HTMLElement = prev.HTMLElement;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.KeyboardEvent = prev.KeyboardEvent;
      g.CustomEvent = prev.CustomEvent;
      g.getComputedStyle = prev.getComputedStyle;
      g.fetch = prev.fetch;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

function makeAuthValue(state: { user: User | null; isAuthReady: boolean }) {
  return {
    user: state.user,
    claims: state.user ? { role: 'tenant_admin', tenantId: 'tenant-1' } : null,
    loading: !state.isAuthReady,
    isAuthReady: state.isAuthReady,
    googleAccessToken: null,
    signInWithGoogle: async () => ({} as User),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: state.user ? 'tenant_admin' : null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

function makeProfileValue(overrides: Partial<ProfileContextValue> = {}): ProfileContextValue {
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
    ...overrides,
  };
}

describe('AppLayout runtime hook-order stability across auth transitions', () => {
  after(async () => {
    await terminate(db);
  });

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

  it('transitions a single mounted AppLayout instance across loading -> guest -> signed-in -> guest without hook errors', async () => {
    env = setupDom();
    const [{ createRoot }, { AppLayout }] = await Promise.all([
      import('react-dom/client'),
      import('../AppLayout'),
    ]);
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let setAuthState!: React.Dispatch<React.SetStateAction<{ user: User | null; isAuthReady: boolean }>>;
    let navigateFn!: ReturnType<typeof useNavigate>;

    const NavCapture = () => {
      navigateFn = useNavigate();
      return React.createElement('div', { 'data-testid': 'outlet-child' }, 'Child');
    };

    const Harness = () => {
      const [authState, _setAuthState] = useState<{ user: User | null; isAuthReady: boolean }>({
        user: null,
        isAuthReady: false,
      });
      setAuthState = _setAuthState;

      return (
        <MemoryRouter initialEntries={['/app/map']}>
          <AuthContext.Provider value={makeAuthValue(authState)}>
            <ProfileContext.Provider value={makeProfileValue()}>
              <ThemeProvider>
                <ImpersonationProvider>
                  <ConnectionHealthProvider>
                    <CompareProvider>
                      <Routes>
                        <Route path="/app" element={<AppLayout />}>
                          <Route path="map" element={<NavCapture />} />
                          <Route path="map3d" element={<NavCapture />} />
                        </Route>
                      </Routes>
                    </CompareProvider>
                  </ConnectionHealthProvider>
                </ImpersonationProvider>
              </ThemeProvider>
            </ProfileContext.Provider>
          </AuthContext.Provider>
        </MemoryRouter>
      );
    };

    // 1. Initial loading render (!isAuthReady early return)
    await act(async () => {
      root.render(<Harness />);
    });
    assert.equal(env.container.querySelector('header'), null, 'loading state must hit early return');
    assert.equal(env.document.title, 'Map — CapeWise GIS');

    // 2. Transition to guest state (isAuthReady: true, user: null)
    await act(async () => {
      setAuthState({ user: null, isAuthReady: true });
    });
    assert.ok(env.container.querySelector('header'), 'guest state must mount full AppLayout shell');
    const liveRegion = env.container.querySelector('[aria-live="polite"][aria-atomic="true"]');
    assert.ok(liveRegion, 'AppLayout must render a polite atomic live region');

    // 3. Transition to signed-in state
    const mockUser = {
      uid: 'u-hooks-1',
      displayName: 'Thabo Mokoena',
      email: 'thabo@capewise.test',
      photoURL: null,
    } as unknown as User;
    await act(async () => {
      setAuthState({ user: mockUser, isAuthReady: true });
    });
    assert.ok(
      env.container.querySelector('button[aria-label="Open account menu"]'),
      'signed-in transition must render account menu without hook error',
    );

    // 4. Navigate across /app/* routes while mounted
    await act(async () => {
      navigateFn('/app/map3d');
    });
    assert.equal(env.document.title, '3D Map — CapeWise GIS');

    // 5. Transition back to guest (sign-out)
    await act(async () => {
      setAuthState({ user: null, isAuthReady: true });
    });
    assert.equal(env.container.querySelector('button[aria-label="Open account menu"]'), null);
  });
});
