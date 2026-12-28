/**
 * ============================================================
 * FILE: src/layouts/__tests__/AppLayout.signOut.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying that header sign-out in AppLayout routes through
 *   AuthContext.logout() rather than calling signOutUser() directly, ensuring
 *   every sign-out path runs full browser storage and IndexedDB cleanup.
 *
 * RESPONSIBILITIES:
 *   - Verify clicking "Sign out" in the account dropdown invokes AuthContext.logout()
 *   - Verify a rejected logout() call is caught cleanly without crashing AppLayout
 *   - Verify statically that AppLayout.tsx does not import or call signOutUser()
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/layouts/AppLayout.tsx. Runs under `npm run test:unit`
 *   and `npm run test:discover` using node:test + jsdom + react-dom/client.
 *
 * KEY ELEMENTS:
 *   - renderAuthenticatedLayout harness with spyable AuthContext.logout
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom, react, react-dom/client, react-router
 *   - @/layouts/AppLayout, @/contexts/AuthContext, @/contexts/useProfile
 *
 * DATA FLOW:
 *   Input: authenticated AuthContext with mock logout() + header menu click
 *   Output: assertions on logout invocation and static import hygiene
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to guard header sign-out routing through AuthContext.logout().
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without live Firebase calls.
 * ============================================================
 */

import { describe, it, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes } from 'react-router';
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
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(url = 'http://localhost/app/map'): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    navigator: g.navigator,
    matchMedia: g.matchMedia,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    Event: g.Event,
    EventTarget: g.EventTarget,
    MouseEvent: g.MouseEvent,
    PointerEvent: g.PointerEvent,
    KeyboardEvent: g.KeyboardEvent,
    CustomEvent: g.CustomEvent,
    ResizeObserver: g.ResizeObserver,
    MutationObserver: g.MutationObserver,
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

  // Polyfill PointerEvent and ResizeObserver for Radix UI DropdownMenu in jsdom
  class FakePointerEvent extends dom.window.MouseEvent {
    pointerType: string;
    constructor(type: string, params: MouseEventInit & { pointerType?: string } = {}) {
      super(type, params);
      this.pointerType = params.pointerType ?? 'mouse';
    }
  }
  class FakeResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  Object.defineProperty(dom.window, 'PointerEvent', {
    writable: true,
    configurable: true,
    value: FakePointerEvent,
  });
  Object.defineProperty(dom.window, 'ResizeObserver', {
    writable: true,
    configurable: true,
    value: FakeResizeObserver,
  });

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  Object.defineProperty(g, 'navigator', { value: dom.window.navigator, configurable: true, writable: true });
  g.matchMedia = dom.window.matchMedia;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.EventTarget = dom.window.EventTarget;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = FakePointerEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.CustomEvent = dom.window.CustomEvent;
  g.ResizeObserver = FakeResizeObserver;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.fetch = async () =>
    new Response(JSON.stringify({ status: 'ok' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  return {
    dom,
    container,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.localStorage = prev.localStorage;
      Object.defineProperty(g, 'navigator', { value: prev.navigator, configurable: true, writable: true });
      g.matchMedia = prev.matchMedia;
      g.HTMLElement = prev.HTMLElement;
      g.Element = prev.Element;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.EventTarget = prev.EventTarget;
      g.MouseEvent = prev.MouseEvent;
      g.PointerEvent = prev.PointerEvent;
      g.KeyboardEvent = prev.KeyboardEvent;
      g.CustomEvent = prev.CustomEvent;
      g.ResizeObserver = prev.ResizeObserver;
      g.MutationObserver = prev.MutationObserver;
      g.getComputedStyle = prev.getComputedStyle;
      g.fetch = prev.fetch;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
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

describe('AppLayout header sign-out routing', () => {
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

  async function renderAuthenticatedLayout(logout: () => Promise<void>) {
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

    const fakeUser = {
      uid: 'user-123',
      email: 'planner@capewise.test',
      displayName: 'Test Planner',
    } as User;

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/map']}>
          <AuthContext.Provider
            value={{
              user: fakeUser,
              claims: null,
              loading: false,
              isAuthReady: true,
              googleAccessToken: null,
              signInWithGoogle: async () => fakeUser,
              signUpWithEmail: async () => {},
              signInWithEmail: async () => {},
              logout,
              isSuperAdmin: () => false,
              hasPermission: () => false,
              role: 'standard_user',
              refreshCustomClaims: async () => {},
              logPermissionDeniedError: () => {},
            }}
          >
            <ProfileContext.Provider value={makeProfileValue()}>
              <ThemeProvider>
                <ImpersonationProvider>
                  <ConnectionHealthProvider>
                    <CompareProvider>
                      <Routes>
                        <Route path="/app" element={<AppLayout />}>
                          <Route path="map" element={<div>Map Child</div>} />
                        </Route>
                      </Routes>
                    </CompareProvider>
                  </ConnectionHealthProvider>
                </ImpersonationProvider>
              </ThemeProvider>
            </ProfileContext.Provider>
          </AuthContext.Provider>
        </MemoryRouter>,
      );
    });

    return env;
  }

  async function openAccountMenuAndClickSignOut(domEnv: DomEnv) {
    const trigger = domEnv.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Open account menu"]',
    );
    assert.ok(trigger, 'expected authenticated account menu trigger');

    await act(async () => {
      trigger.dispatchEvent(
        new (globalThis.PointerEvent as typeof MouseEvent)('pointerdown', {
          bubbles: true,
          button: 0,
        }),
      );
    });

    const menuItems = Array.from(
      domEnv.dom.window.document.querySelectorAll('[role="menuitem"]'),
    ) as HTMLElement[];
    const signOutItem = menuItems.find((el) => el.textContent?.includes('Sign out'));
    assert.ok(signOutItem, 'expected Sign out menu item in open account dropdown');

    await act(async () => {
      signOutItem.click();
    });
  }

  it('invokes AuthContext.logout() when clicking Sign out in the header dropdown', async () => {
    let logoutCalls = 0;
    const domEnv = await renderAuthenticatedLayout(async () => {
      logoutCalls += 1;
    });

    await openAccountMenuAndClickSignOut(domEnv);
    assert.equal(logoutCalls, 1, 'expected header Sign out to invoke AuthContext.logout() once');
  });

  it('catches rejected AuthContext.logout() calls cleanly without throwing', async () => {
    let logoutCalls = 0;
    const domEnv = await renderAuthenticatedLayout(async () => {
      logoutCalls += 1;
      throw new Error('simulated logout failure');
    });

    await assert.doesNotReject(() => openAccountMenuAndClickSignOut(domEnv));
    assert.equal(logoutCalls, 1);
  });

  it('does not import or call signOutUser directly in AppLayout.tsx', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/layouts/AppLayout.tsx'),
      'utf8',
    );
    assert.doesNotMatch(src, /\bsignOutUser\b/, 'AppLayout.tsx must delegate sign-out to AuthContext.logout()');
  });
});
