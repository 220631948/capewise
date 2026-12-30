/**
 * ============================================================
 * FILE: src/layouts/__tests__/AppLayout.guest.unit.test.tsx
 * PURPOSE:
 *   Component unit tests for AppLayout guest vs authenticated header chrome.
 *   Verifies that unauthenticated visitors see Sign in and Create account
 *   CTAs with return-path state, do not see the watchlist bell or signed-in
 *   avatar dropdown, and that authenticated users keep their full account menu.
 *
 * RESPONSIBILITIES:
 *   - Verify guest header renders Sign in (/sign-in) and Create account (/sign-up)
 *   - Verify guest header hides watchlist bell and account menu trigger
 *   - Verify clicking Sign in / Create account navigates with state.from
 *   - Verify authenticated header preserves watchlist bell and account dropdown
 *   - Verify auth loading state (!isAuthReady) does not flash guest CTAs
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/layouts/AppLayout.tsx. Runs under `npm run test:unit`
 *   using node:test + jsdom + react-dom/client without live Firebase calls.
 *
 * KEY ELEMENTS:
 *   - renderAppLayout harness with MemoryRouter + mock Auth/Profile/Theme/Toast providers
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/layouts/AppLayout, @/contexts/AuthContext, @/contexts/useProfile
 *
 * DATA FLOW:
 *   Input: synthetic AuthContext / ProfileContext states
 *   Output: DOM assertions on rendered header links, buttons, and router state
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Expose MutationObserver, Element, SVGElement, EventTarget, and
 *     NodeFilter on globalThis in setupDom() for Radix UI primitive compatibility.
 *   - 2026-12-21: Created to cover guest header CTA replacement and auth gating.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without network or Firebase emulator requirements.
 * ============================================================
 */

import { describe, it, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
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
    SVGElement: g.SVGElement,
    EventTarget: g.EventTarget,
    NodeFilter: g.NodeFilter,
    MutationObserver: g.MutationObserver,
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
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.SVGElement = dom.window.SVGElement;
  g.EventTarget = dom.window.EventTarget;
  g.NodeFilter = dom.window.NodeFilter;
  g.MutationObserver = dom.window.MutationObserver;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.CustomEvent = dom.window.CustomEvent;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.fetch = async () => new Response(JSON.stringify({ status: 'ok' }), { status: 200, headers: { 'content-type': 'application/json' } });
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  return {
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
      g.SVGElement = prev.SVGElement;
      g.EventTarget = prev.EventTarget;
      g.NodeFilter = prev.NodeFilter;
      g.MutationObserver = prev.MutationObserver;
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

function makeAuthValue(overrides: { user?: User | null; isAuthReady?: boolean } = {}) {
  return {
    user: overrides.user ?? null,
    claims: null,
    loading: false,
    isAuthReady: overrides.isAuthReady ?? true,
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

describe('AppLayout guest and authenticated header CTAs', () => {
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

  async function renderLayout(options: {
    user?: User | null;
    isAuthReady?: boolean;
    initialPath?: string;
    onRouteChange?: (loc: { pathname: string; state: unknown }) => void;
  } = {}) {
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

    const LocationProbe = () => {
      const loc = useLocation();
      options.onRouteChange?.({ pathname: loc.pathname, state: loc.state });
      return <div data-testid="route-probe">{loc.pathname}</div>;
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[options.initialPath ?? '/app/map']}>
          <AuthContext.Provider value={makeAuthValue({ user: options.user, isAuthReady: options.isAuthReady })}>
            <ProfileContext.Provider value={makeProfileValue()}>
              <ThemeProvider>
                <ImpersonationProvider>
                  <ConnectionHealthProvider>
                    <CompareProvider>
                      <Routes>
                        <Route path="/app" element={<AppLayout />}>
                          <Route path="map" element={<div>Map Child</div>} />
                        </Route>
                        <Route path="/sign-in" element={<LocationProbe />} />
                        <Route path="/sign-up" element={<LocationProbe />} />
                      </Routes>
                    </CompareProvider>
                  </ConnectionHealthProvider>
                </ImpersonationProvider>
              </ThemeProvider>
            </ProfileContext.Provider>
          </AuthContext.Provider>
        </MemoryRouter>
      );
    });

    return env.container;
  }

  it('renders Sign in and Create account CTAs for guests and hides watchlist bell and account menu', async () => {
    const container = await renderLayout({ user: null, isAuthReady: true });

    const links = Array.from(container.querySelectorAll('header a'));
    const signInLink = links.find((a) => a.textContent?.trim() === 'Sign in');
    const createAccountLink = links.find((a) => a.textContent?.trim() === 'Create account');

    assert.ok(signInLink, 'expected Sign in link in guest header');
    assert.ok(createAccountLink, 'expected Create account link in guest header');
    assert.equal(signInLink.getAttribute('href'), '/sign-in');
    assert.equal(createAccountLink.getAttribute('href'), '/sign-up');

    assert.equal(
      container.querySelector('button[aria-label="Open account menu"]'),
      null,
      'guest header should not render signed-in account menu trigger'
    );
    assert.equal(
      container.querySelector('button[title="Watchlist alerts"]'),
      null,
      'guest header should hide watchlist bell'
    );
  });

  it('passes return location state when guest clicks Sign in or Create account', async () => {
    let captured: { pathname: string; state: unknown } | null = null;
    const container = await renderLayout({
      user: null,
      isAuthReady: true,
      initialPath: '/app/map?erf=123',
      onRouteChange: (loc) => {
        captured = loc;
      },
    });

    const signInLink = Array.from(container.querySelectorAll('header a')).find(
      (a) => a.textContent?.trim() === 'Sign in'
    ) as HTMLAnchorElement | undefined;
    assert.ok(signInLink);

    await act(async () => {
      signInLink.click();
    });

    assert.ok(captured, 'expected navigation to /sign-in');
    assert.equal((captured as { pathname: string }).pathname, '/sign-in');
    const from = ((captured as { state: { from?: { pathname: string; search: string } } }).state)?.from;
    assert.equal(from?.pathname, '/app/map');
    assert.equal(from?.search, '?erf=123');
  });

  it('preserves watchlist bell and account dropdown for authenticated users', async () => {
    const mockUser = {
      uid: 'u-1',
      displayName: 'Naledi Khumalo',
      email: 'naledi@capewise.test',
      photoURL: null,
    } as unknown as User;

    const container = await renderLayout({ user: mockUser, isAuthReady: true });

    const accountBtn = container.querySelector('button[aria-label="Open account menu"]');
    const bellBtn = container.querySelector('button[title="Watchlist alerts"]');
    assert.ok(accountBtn, 'authenticated header should render account menu button');
    assert.ok(bellBtn, 'authenticated header should render watchlist bell');

    const headerLinks = Array.from(container.querySelectorAll('header a'));
    assert.equal(
      headerLinks.find((a) => a.textContent?.trim() === 'Sign in'),
      undefined,
      'authenticated header should not show guest Sign in CTA'
    );
  });

  it('does not flash guest CTAs while auth is still initializing', async () => {
    const container = await renderLayout({ user: null, isAuthReady: false });
    assert.equal(container.querySelector('header'), null, 'header should not render before isAuthReady');
    assert.ok(container.textContent?.includes('CAPEWISE'));
  });

  it('enforces 44px mobile search trigger and width-budgeted header classes in guest and authenticated modes', async () => {
    const mockUser = {
      uid: 'u-mobile-1',
      displayName: 'Naledi Khumalo',
      email: 'naledi@capewise.test',
      photoURL: null,
    } as unknown as User;

    for (const user of [null, mockUser]) {
      const container = await renderLayout({ user, isAuthReady: true });
      const header = container.querySelector('header');
      assert.ok(header, 'expected header element');
      assert.ok(header.className.includes('px-2'), 'header should tighten mobile horizontal padding to px-2');
      assert.ok(header.className.includes('gap-1.5'), 'header should tighten mobile gap to gap-1.5');

      const brandLink = container.querySelector('header a[aria-label="CapeWise GIS — go to map"]');
      assert.ok(brandLink, 'expected brand link');
      assert.ok(brandLink.className.includes('min-w-[44px]'), 'brand link must enforce min-w-[44px]');
      assert.ok(brandLink.className.includes('min-h-[44px]'), 'brand link must enforce min-h-[44px]');
      const brandLabel = brandLink.querySelector('span');
      assert.ok(brandLabel?.className.includes('hidden sm:inline'), 'brand text should hide below sm:');

      const menuBtn = container.querySelector('header button[aria-label="Open workspace navigation"]');
      assert.ok(menuBtn, 'expected mobile menu button');
      assert.ok(menuBtn.className.includes('shrink-0'), 'mobile menu button must be shrink-0');

      const searchBtn = container.querySelector(
        'header button[aria-label="Search pages, address, erf, AI spatial query, layers"]'
      );
      assert.ok(searchBtn, 'expected OmniSearchPalette trigger button');
      assert.ok(searchBtn.className.includes('min-w-[44px]'), 'search trigger must enforce min-w-[44px]');
      assert.ok(searchBtn.className.includes('min-h-[44px]'), 'search trigger must enforce min-h-[44px]');
      assert.ok(searchBtn.className.includes('shrink-0'), 'search trigger must be shrink-0');

      const searchWrapper = searchBtn.parentElement;
      assert.ok(searchWrapper?.className.includes('w-auto sm:w-full'), 'search wrapper should use w-auto sm:w-full');
      assert.ok(searchWrapper?.className.includes('p-0 sm:px-3'), 'search wrapper should remove mobile padding');

      const placeholder = searchBtn.querySelector('span');
      assert.ok(placeholder?.className.includes('hidden sm:inline'), 'search placeholder should hide below sm:');

      const kbdWrapper = searchWrapper?.querySelector('kbd')?.parentElement;
      assert.ok(kbdWrapper?.className.includes('hidden sm:flex'), 'kbd wrapper should hide below sm:');

      if (unmountRoot) {
        await unmountRoot();
        unmountRoot = null;
      }
      if (env) {
        env.cleanup();
        env = null;
      }
    }
  });

  it('omits select-none on the workspace scroll container so route content remains selectable', async () => {
    const container = await renderLayout({ user: null, isAuthReady: true });

    const scrollContainer = container.querySelector('[data-scroll-padding-container="true"]');
    assert.ok(scrollContainer, 'expected workspace scroll container with data-scroll-padding-container="true"');
    const scrollClasses = scrollContainer.className.split(/\s+/);
    assert.equal(
      scrollClasses.includes('select-none'),
      false,
      'workspace scroll container must not apply select-none'
    );

    const connectivityPill = container.querySelector('header button[title="Click to re-check geospatial gateways"]');
    assert.ok(connectivityPill, 'expected interactive connectivity pill in header');
    assert.ok(
      connectivityPill.className.split(/\s+/).includes('select-none'),
      'interactive header connectivity pill should retain select-none'
    );
  });
});
