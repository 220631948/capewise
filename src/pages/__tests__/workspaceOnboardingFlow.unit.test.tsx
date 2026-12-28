/**
 * ============================================================
 * FILE: src/pages/__tests__/workspaceOnboardingFlow.unit.test.tsx
 * PURPOSE:
 *   Runtime JSDOM + MemoryRouter regression suite replacing the client-side
 *   assertions in `scripts/workspace-onboarding-flow.static.test.ts`. Mounts
 *   the public CTA components, SignUpPage, SignInPage, RegisterTenantPage, and
 *   TenantAuthGuard to verify real DOM links, navigation targets,
 *   `location.state.from` preservation, and inline WorkspaceOnboardingModal
 *   gating.
 *
 * RESPONSIBILITIES:
 *   - Render PublicLayout, CTASection, PricingSection, LiveMvpGisCard, and
 *     CustomerSolutionsSection logged out and assert CTAs link to /sign-up and
 *     never to /register-tenant
 *   - Render SignUpPage and SignInPage logged out and assert zero links to
 *     /register-tenant
 *   - Render RegisterTenantPage logged out at /register-tenant?plan=pro and
 *     verify clicking Create Account / Sign In Instead navigates with
 *     location.state.from preserved
 *   - Render TenantAuthGuard at /app/projects?tab=active and verify logged-out
 *     redirect to /sign-in preserves location.state.from, while authenticated
 *     tenantless users see the inline onboarding gate
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe unit test (`npm run test:discover`). Paired with
 *   Express HTTP middleware tests in
 *   `src/server/routes/workspaceProvisioningRoutes.test.ts`.
 *
 * KEY ELEMENTS:
 *   - setupRouterDom(): JSDOM environment with matchMedia & IntersectionObserver stubs
 *   - MemoryRouter location probe verifying navigation pathname and state.from
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - PublicLayout, CTASection, PricingSection, LiveMvpGisCard,
 *     CustomerSolutionsSection, SignUpPage, SignInPage, RegisterTenantPage,
 *     TenantAuthGuard
 *
 * DATA FLOW:
 *   Input: synthetic AuthContext / ProfileContext states and router clicks
 *   Output: DOM link assertions and live router navigation state assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace scripts/workspace-onboarding-flow.static.test.ts.
 *   - 2026-12-28: Bound and restored JSDOM MutationObserver, EventTarget, and
 *     NodeFilter in setupDom() so Radix Dialog FocusScope and aria-hidden work
 *     under Node JSDOM.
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
import { PublicLayout } from '@/layouts/PublicLayout';
import { CTASection } from '@/components/landing/CTASection';
import { PricingSection } from '@/components/landing/PricingSection';
import { LiveMvpGisCard } from '@/components/landing/LiveMvpGisCard';
import { CustomerSolutionsSection } from '@/components/landing/CustomerSolutionsSection';
import { SignUpPage } from '@/pages/SignUpPage';
import { SignInPage } from '@/pages/SignInPage';
import { RegisterTenantPage } from '@/pages/RegisterTenantPage';
import { TenantAuthGuard } from '@/components/TenantAuthGuard';

interface DomEnv {
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(url = 'http://localhost/'): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    sessionStorage: g.sessionStorage,
    navigator: g.navigator,
    matchMedia: g.matchMedia,
    IntersectionObserver: g.IntersectionObserver,
    ResizeObserver: g.ResizeObserver,
    MutationObserver: g.MutationObserver,
    EventTarget: g.EventTarget,
    NodeFilter: g.NodeFilter,
    HTMLElement: g.HTMLElement,
    SVGElement: g.SVGElement,
    Node: g.Node,
    Element: g.Element,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    CustomEvent: g.CustomEvent,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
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

  class StubObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.sessionStorage = dom.window.sessionStorage;
  Object.defineProperty(g, 'navigator', { value: dom.window.navigator, configurable: true, writable: true });
  g.matchMedia = dom.window.matchMedia;
  g.IntersectionObserver = StubObserver;
  g.ResizeObserver = StubObserver;
  g.MutationObserver = dom.window.MutationObserver;
  g.EventTarget = dom.window.EventTarget;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.CustomEvent = dom.window.CustomEvent;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.fetch = async () =>
    new Response(JSON.stringify({ status: 'ok' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.localStorage = prev.localStorage;
      g.sessionStorage = prev.sessionStorage;
      Object.defineProperty(g, 'navigator', { value: prev.navigator, configurable: true, writable: true });
      g.matchMedia = prev.matchMedia;
      g.IntersectionObserver = prev.IntersectionObserver;
      g.ResizeObserver = prev.ResizeObserver;
      g.MutationObserver = prev.MutationObserver;
      g.EventTarget = prev.EventTarget;
      g.NodeFilter = prev.NodeFilter;
      g.HTMLElement = prev.HTMLElement;
      g.SVGElement = prev.SVGElement;
      g.Node = prev.Node;
      g.Element = prev.Element;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.KeyboardEvent = prev.KeyboardEvent;
      g.CustomEvent = prev.CustomEvent;
      g.getComputedStyle = prev.getComputedStyle;
      g.requestAnimationFrame = prev.requestAnimationFrame;
      g.cancelAnimationFrame = prev.cancelAnimationFrame;
      g.fetch = prev.fetch;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

function makeAuthValue(overrides: {
  user?: User | null;
  claims?: Record<string, unknown> | null;
  loading?: boolean;
  isAuthReady?: boolean;
} = {}) {
  return {
    user: overrides.user ?? null,
    claims: overrides.claims ?? null,
    loading: overrides.loading ?? false,
    isAuthReady: overrides.isAuthReady ?? true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({} as User),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    provisionPersonalWorkspace: async () => {},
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

describe('Workspace onboarding flow runtime router contracts', () => {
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

  async function renderInRouter(element: React.ReactElement, initialEntries: string[] = ['/']) {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={initialEntries}>
          <AuthContext.Provider value={makeAuthValue()}>
            <ProfileContext.Provider value={makeProfileValue()}>
              <ThemeProvider>{element}</ThemeProvider>
            </ProfileContext.Provider>
          </AuthContext.Provider>
        </MemoryRouter>,
      );
    });

    return env.container;
  }

  it('Public CTA components route logged-out visitors to /sign-up and never to /register-tenant', async () => {
    const ctaCases: Array<{ name: string; element: React.ReactElement }> = [
      {
        name: 'PublicLayout',
        element: (
          <Routes>
            <Route path="/" element={<PublicLayout />}>
              <Route index element={<div>Home</div>} />
            </Route>
          </Routes>
        ),
      },
      { name: 'CTASection', element: <CTASection /> },
      { name: 'PricingSection', element: <PricingSection /> },
      { name: 'LiveMvpGisCard', element: <LiveMvpGisCard /> },
      { name: 'CustomerSolutionsSection', element: <CustomerSolutionsSection /> },
    ];

    for (const { name, element } of ctaCases) {
      const container = await renderInRouter(element);
      const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href') || '');

      assert.ok(
        hrefs.some((href) => href === '/sign-up' || href.startsWith('/sign-up?')),
        `${name} must render a public CTA linking to /sign-up; found hrefs: ${hrefs.join(', ')}`,
      );
      assert.ok(
        !hrefs.some((href) => href.includes('/register-tenant')),
        `${name} must not link logged-out CTAs to /register-tenant; found hrefs: ${hrefs.join(', ')}`,
      );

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

  it('SignUpPage and SignInPage render zero logged-out /register-tenant loop links', async () => {
    for (const [name, el, path] of [
      ['SignUpPage', <SignUpPage />, '/sign-up'],
      ['SignInPage', <SignInPage />, '/sign-in'],
    ] as const) {
      const container = await renderInRouter(el, [path]);
      const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href') || '');
      assert.ok(
        !hrefs.some((href) => href.includes('/register-tenant')),
        `${name} must not link logged-out visitors to /register-tenant; found: ${hrefs.join(', ')}`,
      );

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

  it('RegisterTenantPage preserves location.state.from when logged-out visitor clicks Create Account or Sign In Instead', async () => {
    for (const [linkText, expectedPath] of [
      ['Create Account', '/sign-up'],
      ['Sign In Instead', '/sign-in'],
    ] as const) {
      let captured: { pathname: string; state: any } | null = null;
      const Probe = () => {
        const loc = useLocation();
        captured = { pathname: loc.pathname, state: loc.state };
        return <div data-testid="dest">{loc.pathname}</div>;
      };

      const container = await renderInRouter(
        <Routes>
          <Route path="/register-tenant" element={<RegisterTenantPage />} />
          <Route path="/sign-up" element={<Probe />} />
          <Route path="/sign-in" element={<Probe />} />
        </Routes>,
        ['/register-tenant?plan=pro'],
      );

      const link = Array.from(container.querySelectorAll('a')).find(
        (a) => a.textContent?.trim() === linkText,
      ) as HTMLAnchorElement | undefined;
      assert.ok(link, `Expected "${linkText}" link on logged-out RegisterTenantPage`);

      await act(async () => {
        link.click();
      });

      assert.ok(captured, `Expected navigation to ${expectedPath}`);
      assert.equal(captured.pathname, expectedPath);
      assert.equal(captured.state?.from?.pathname, '/register-tenant');
      assert.equal(captured.state?.from?.search, '?plan=pro');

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

  it('TenantAuthGuard redirects logged-out users to /sign-in with location.state.from and renders inline onboarding for tenantless users', async () => {
    // 1. Logged-out redirect preserves state.from
    let captured: { pathname: string; state: any } | null = null;
    const SignInProbe = () => {
      const loc = useLocation();
      captured = { pathname: loc.pathname, state: loc.state };
      return <div data-testid="signin-probe">Sign In</div>;
    };

    await renderInRouter(
      <Routes>
        <Route
          path="/app/projects"
          element={
            <TenantAuthGuard>
              <div>Protected Projects</div>
            </TenantAuthGuard>
          }
        />
        <Route path="/sign-in" element={<SignInProbe />} />
      </Routes>,
      ['/app/projects?tab=active'],
    );

    assert.ok(captured, 'TenantAuthGuard must redirect logged-out user to /sign-in');
    assert.equal(captured.pathname, '/sign-in');
    assert.equal(captured.state?.from?.pathname, '/app/projects');
    assert.equal(captured.state?.from?.search, '?tab=active');

    if (unmountRoot) {
      await unmountRoot();
      unmountRoot = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }

    // 2. Signed-in user without tenantId sees inline onboarding gate instead of /register-tenant redirect
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const mockUser = { uid: 'u-notenant-1', email: 'solo@capewise.test' } as unknown as User;
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/projects']}>
          <AuthContext.Provider value={makeAuthValue({ user: mockUser, claims: {} })}>
            <ProfileContext.Provider value={makeProfileValue({ profile: null })}>
              <Routes>
                <Route
                  path="/app/projects"
                  element={
                    <TenantAuthGuard>
                      <div data-testid="protected-child">Protected Projects</div>
                    </TenantAuthGuard>
                  }
                />
                <Route path="/register-tenant" element={<div data-testid="register-redirect">Redirected</div>} />
              </Routes>
            </ProfileContext.Provider>
          </AuthContext.Provider>
        </MemoryRouter>,
      );
    });

    assert.ok(
      env.container.querySelector('[data-testid="tenant-onboarding-gate"]'),
      'TenantAuthGuard must render inline onboarding gate for tenantless signed-in user',
    );
    assert.equal(
      env.container.querySelector('[data-testid="protected-child"]'),
      null,
      'Protected children must not mount before tenantId resolves',
    );
    assert.equal(
      env.container.querySelector('[data-testid="register-redirect"]'),
      null,
      'TenantAuthGuard must not redirect to /register-tenant',
    );
  });
});
