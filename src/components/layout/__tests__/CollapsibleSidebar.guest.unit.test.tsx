/**
 * ============================================================
 * FILE: src/components/layout/__tests__/CollapsibleSidebar.guest.unit.test.tsx
 * PURPOSE:
 *   Component unit tests for CollapsibleSidebar guest sign-in prompt behavior.
 *   Verifies that locked workspace items and /app/profile in bottomNavItems
 *   are clickable (not disabled), route guests to /sign-in with return-path
 *   state, invoke onNavigate, and that the footer Sign In button preserves
 *   return location state.
 *
 * RESPONSIBILITIES:
 *   - Verify locked nav items do not carry disabled or aria-disabled="true"
 *   - Verify clicking a locked nav item routes to /sign-in with state.from.pathname
 *   - Verify clicking /app/profile while signed out routes to /sign-in with /app/profile
 *   - Verify onNavigate callback is invoked on locked item and footer Sign In clicks
 *   - Verify footer Sign In button passes state.from = current location
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/components/layout/CollapsibleSidebar.tsx. Runs under
 *   `npm run test:unit` via node:test + jsdom + react-dom/client.
 *
 * KEY ELEMENTS:
 *   - renderSidebar helper with MemoryRouter + mock AuthContext + ProfileContext
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/components/layout/CollapsibleSidebar
 *
 * DATA FLOW:
 *   Input: guest AuthContext, initial route, onNavigate spy
 *   Output: DOM + navigation state assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created for clickable locked sidebar prompts and return state.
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
import { CollapsibleSidebar } from '../CollapsibleSidebar';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';

interface DomEnv {
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    SVGElement: g.SVGElement,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    getComputedStyle: g.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.SVGElement = dom.window.SVGElement;
  g.requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.localStorage = prev.localStorage;
      g.HTMLElement = prev.HTMLElement;
      g.Element = prev.Element;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.SVGElement = prev.SVGElement;
      g.requestAnimationFrame = prev.requestAnimationFrame;
      g.cancelAnimationFrame = prev.cancelAnimationFrame;
      g.getComputedStyle = prev.getComputedStyle;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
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

describe('CollapsibleSidebar guest sign-in prompts', () => {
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

  async function renderSidebar(options: {
    initialPath?: string;
    onNavigate?: () => void;
    onSignInRoute?: (loc: { pathname: string; state: unknown }) => void;
  } = {}) {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const SignInProbe = () => {
      const loc = useLocation();
      options.onSignInRoute?.({ pathname: loc.pathname, state: loc.state });
      return <div data-testid="sign-in-probe">Sign In Page</div>;
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[options.initialPath ?? '/app/map']}>
          <AuthContext.Provider value={makeAuthValue(null)}>
            <ProfileContext.Provider value={makeProfileValue()}>
              <WorkspaceProvider>
                <Routes>
                  <Route
                    path="/app/*"
                    element={
                      <CollapsibleSidebar
                        isCollapsed={false}
                        onToggle={() => {}}
                        onNavigate={options.onNavigate}
                      />
                    }
                  />
                  <Route path="/sign-in" element={<SignInProbe />} />
                </Routes>
              </WorkspaceProvider>
            </ProfileContext.Provider>
          </AuthContext.Provider>
        </MemoryRouter>
      );
    });

    return env.container;
  }

  it('renders locked sidebar items as enabled buttons and navigates to /sign-in with return state', async () => {
    let navCalls = 0;
    let signInTarget: { pathname: string; state: unknown } | null = null;

    const container = await renderSidebar({
      onNavigate: () => {
        navCalls += 1;
      },
      onSignInRoute: (loc) => {
        signInTarget = loc;
      },
    });

    const planningBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Planning Observatory')
    );
    assert.ok(planningBtn, 'expected Planning Observatory locked button');
    assert.equal(planningBtn.disabled, false, 'locked sidebar button must not be disabled');
    assert.equal(planningBtn.getAttribute('aria-disabled'), null, 'locked sidebar button must not set aria-disabled');

    await act(async () => {
      planningBtn.click();
    });

    assert.equal(navCalls, 1, 'onNavigate should be called on locked item click');
    assert.ok(signInTarget, 'should navigate to /sign-in');
    assert.equal((signInTarget as { pathname: string }).pathname, '/sign-in');
    assert.deepEqual(
      ((signInTarget as { state: { from?: unknown } }).state)?.from,
      { pathname: '/app/planning', search: '', hash: '' }
    );
  });

  it('redirects /app/profile in bottomNavItems to /sign-in with return state for guests', async () => {
    let navCalls = 0;
    let signInTarget: { pathname: string; state: unknown } | null = null;

    const container = await renderSidebar({
      onNavigate: () => {
        navCalls += 1;
      },
      onSignInRoute: (loc) => {
        signInTarget = loc;
      },
    });

    const profileBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Profile Settings')
    );
    assert.ok(profileBtn, 'expected Profile Settings button for guest');
    assert.equal(profileBtn.disabled, false);

    await act(async () => {
      profileBtn.click();
    });

    assert.equal(navCalls, 1);
    assert.ok(signInTarget);
    assert.deepEqual(
      ((signInTarget as { state: { from?: unknown } }).state)?.from,
      { pathname: '/app/profile', search: '', hash: '' }
    );
  });

  it('passes current location state from the footer Sign In button', async () => {
    let navCalls = 0;
    let signInTarget: { pathname: string; state: unknown } | null = null;

    const container = await renderSidebar({
      initialPath: '/app/map?layer=zoning',
      onNavigate: () => {
        navCalls += 1;
      },
      onSignInRoute: (loc) => {
        signInTarget = loc;
      },
    });

    const footerSignIn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === 'Sign In'
    );
    assert.ok(footerSignIn, 'expected footer Sign In button');

    await act(async () => {
      footerSignIn.click();
    });

    assert.equal(navCalls, 1);
    assert.ok(signInTarget);
    const from = ((signInTarget as { state: { from?: { pathname: string; search: string } } }).state)?.from;
    assert.equal(from?.pathname, '/app/map');
    assert.equal(from?.search, '?layer=zoning');
  });

  it('renders split Municipal Services and Public Tools groups alongside a focused Spatial & Planning group', async () => {
    const container = await renderSidebar();

    // Spatial & Planning is expanded by default with <= 6 items (including public + locked)
    const servicesToggle = container.querySelector('button[aria-label="Toggle Municipal Services section"]') as HTMLButtonElement | null;
    const publicToolsToggle = container.querySelector('button[aria-label="Toggle Public Tools section"]') as HTMLButtonElement | null;
    assert.ok(servicesToggle, 'expected Municipal Services section toggle');
    assert.ok(publicToolsToggle, 'expected Public Tools section toggle');

    await act(async () => {
      servicesToggle.click();
      publicToolsToggle.click();
    });

    const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    for (const expected of [
      '/app/services/billing',
      '/app/services/valuations',
      '/rates',
      '/second-dwelling',
      '/str-screener',
      '/verify',
    ]) {
      assert.ok(
        hrefs.includes(expected),
        `expected CollapsibleSidebar to render link to ${expected}`,
      );
    }
    assert.ok(
      !hrefs.includes('/app/services/arrears'),
      'expected CollapsibleSidebar to hide /app/services/arrears while datasets are unverified/unconfigured',
    );
  });
});
