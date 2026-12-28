/**
 * ============================================================
 * FILE: src/components/__tests__/workspaceOnboardingFlow.unit.test.tsx
 * PURPOSE:
 *   Runtime MemoryRouter + JSDOM tests for the workspace onboarding funnel:
 *   public CTAs, SignUpPage, SignInPage, RegisterTenantPage, and
 *   TenantAuthGuard. Verifies logged-out visitors route to `/sign-up`,
 *   auth pages never loop to `/register-tenant`, `location.state.from` is
 *   preserved across redirects, and `TenantAuthGuard` renders
 *   `WorkspaceOnboardingModal` inline without mounting protected children.
 *
 * RESPONSIBILITIES:
 *   - Render PublicLayout, CTASection, PricingSection, LiveMvpGisCard, and
 *     CustomerSolutionsSection while logged out and assert `/sign-up` CTAs
 *     with zero `/register-tenant` links
 *   - Render SignUpPage and SignInPage while logged out and assert zero
 *     `/register-tenant` loop links
 *   - Render RegisterTenantPage logged out and verify clicking Create Account
 *     and Sign In Instead preserves `location.state.from`
 *   - Render TenantAuthGuard in logged-out, tenantless, and tenant-scoped
 *     states and verify redirect state, inline onboarding modal, and child
 *     gating
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe JSDOM runtime test (`npm run test:discover`).
 *   Replaces the component checks formerly in
 *   `scripts/workspace-onboarding-flow.static.test.ts`.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext } from '@/contexts/useProfile';
import { MotionPreferenceProvider } from '@/contexts/MotionPreferenceContext';
import { PublicLayout } from '@/layouts/PublicLayout';
import { CTASection } from '@/components/landing/CTASection';
import { PricingSection } from '@/components/landing/PricingSection';
import { LiveMvpGisCard } from '@/components/landing/LiveMvpGisCard';
import { CustomerSolutionsSection } from '@/components/landing/CustomerSolutionsSection';
import { SignUpPage } from '@/pages/SignUpPage';
import { SignInPage } from '@/pages/SignInPage';
import { RegisterTenantPage } from '@/pages/RegisterTenantPage';
import { TenantAuthGuard } from '@/components/TenantAuthGuard';

function createMockAuthValue(overrides: Record<string, unknown> = {}) {
  return {
    user: null,
    claims: null,
    loading: false,
    isProvisioningWorkspace: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({ uid: 'mock-google-user' }),
    signUpWithEmail: async () => undefined,
    signInWithEmail: async () => undefined,
    provisionPersonalWorkspace: async () => undefined,
    logout: async () => undefined,
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: null,
    refreshCustomClaims: async () => undefined,
    logPermissionDeniedError: () => undefined,
    ...overrides,
  };
}

function createMockProfileValue(overrides: Record<string, unknown> = {}) {
  return {
    profile: null,
    loading: false,
    error: null,
    updateProfile: async () => undefined,
    isAdmin: false,
    isSuperAdmin: false,
    isTenantAdmin: false,
    browseMode: 'general' as const,
    toggleBrowseMode: () => undefined,
    setBrowseMode: () => undefined,
    ...overrides,
  };
}

async function withOnboardingDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    render: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLFormElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'IntersectionObserver',
    'ResizeObserver',
    'getComputedStyle',
    'matchMedia',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'localStorage',
    'sessionStorage',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
  }

  class MockObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.IntersectionObserver = MockObserver;
  g.ResizeObserver = MockObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.matchMedia = () => ({
    matches: false,
    media: '',
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
  (dom.window as unknown as Record<string, unknown>).matchMedia = g.matchMedia;
  (dom.window as unknown as Record<string, unknown>).IntersectionObserver = MockObserver;
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = MockObserver;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.localStorage = dom.window.localStorage;
  g.sessionStorage = dom.window.sessionStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await fn({
      dom,
      container,
      render: async (element: React.ReactElement) => {
        await act(async () => {
          root.render(element);
        });
      },
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const [key, val] of saved.entries()) {
      g[key] = val;
    }
    dom.window.close();
  }
}

function getAllLinkHrefs(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('a[href]')).map((a) => a.getAttribute('href') || '');
}

test('Public CTA surfaces route logged-out visitors to /sign-up and never to /register-tenant', async () => {
  const authValue = createMockAuthValue({ user: null });

  const surfaces: Array<{ name: string; element: React.ReactElement }> = [
    {
      name: 'PublicLayout',
      element: React.createElement(
        MotionPreferenceProvider,
        null,
        React.createElement(
          AuthContext.Provider,
          { value: authValue as never },
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(
              Routes,
              null,
              React.createElement(
                Route,
                { element: React.createElement(PublicLayout) },
                React.createElement(Route, {
                  path: '/',
                  element: React.createElement('div', null, 'Home'),
                }),
              ),
            ),
          ),
        ),
      ),
    },
    {
      name: 'CTASection',
      element: React.createElement(MemoryRouter, null, React.createElement(CTASection)),
    },
    {
      name: 'PricingSection',
      element: React.createElement(
        AuthContext.Provider,
        { value: authValue as never },
        React.createElement(MemoryRouter, null, React.createElement(PricingSection)),
      ),
    },
    {
      name: 'LiveMvpGisCard',
      element: React.createElement(MemoryRouter, null, React.createElement(LiveMvpGisCard)),
    },
    {
      name: 'CustomerSolutionsSection',
      element: React.createElement(MemoryRouter, null, React.createElement(CustomerSolutionsSection)),
    },
  ];

  await withOnboardingDom(async ({ container, render }) => {
    for (const surface of surfaces) {
      await render(surface.element);
      const hrefs = getAllLinkHrefs(container);
      assert.ok(
        hrefs.some((href) => href === '/sign-up' || href.startsWith('/sign-up?')),
        `${surface.name} must render a /sign-up CTA link while logged out; found: ${hrefs.join(', ')}`,
      );
      assert.ok(
        hrefs.every((href) => !href.startsWith('/register-tenant')),
        `${surface.name} must not link logged-out visitors to /register-tenant; found: ${hrefs.join(', ')}`,
      );
    }
  });
});

test('SignUpPage and SignInPage render no logged-out /register-tenant loop links', async () => {
  const authValue = createMockAuthValue({ user: null });

  await withOnboardingDom(async ({ container, render }) => {
    await render(
      React.createElement(
        AuthContext.Provider,
        { value: authValue as never },
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/sign-up'] },
          React.createElement(SignUpPage),
        ),
      ),
    );
    const signUpHrefs = getAllLinkHrefs(container);
    assert.ok(
      signUpHrefs.every((href) => !href.startsWith('/register-tenant')),
      `SignUpPage must not link logged-out users to /register-tenant; found: ${signUpHrefs.join(', ')}`,
    );

    await render(
      React.createElement(
        AuthContext.Provider,
        { value: authValue as never },
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/sign-in'] },
          React.createElement(SignInPage),
        ),
      ),
    );
    const signInHrefs = getAllLinkHrefs(container);
    assert.ok(
      signInHrefs.every((href) => !href.startsWith('/register-tenant')),
      `SignInPage must not link logged-out users to /register-tenant; found: ${signInHrefs.join(', ')}`,
    );
  });
});

test('RegisterTenantPage preserves location.state.from when navigating to /sign-up and /sign-in', async () => {
  const authValue = createMockAuthValue({ user: null });
  let capturedState: { from?: { pathname?: string; search?: string } } | null = null;
  let capturedPathname = '';

  const LocationCapture = () => {
    const loc = useLocation();
    capturedPathname = loc.pathname;
    capturedState = (loc.state as { from?: { pathname?: string; search?: string } } | null) ?? null;
    return React.createElement('div', { 'data-testid': 'captured-route' }, loc.pathname);
  };

  await withOnboardingDom(async ({ container, render }) => {
    const mountAtRegisterTenant = (routerKey: string) =>
      React.createElement(
        AuthContext.Provider,
        { value: authValue as never },
        React.createElement(
          MemoryRouter,
          { key: routerKey, initialEntries: ['/register-tenant?source=cta'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/register-tenant',
              element: React.createElement(RegisterTenantPage),
            }),
            React.createElement(Route, {
              path: '/sign-up',
              element: React.createElement(LocationCapture),
            }),
            React.createElement(Route, {
              path: '/sign-in',
              element: React.createElement(LocationCapture),
            }),
          ),
        ),
      );

    // 1. Clicking Create Account navigates to /sign-up with state.from preserved
    await render(mountAtRegisterTenant('register-to-signup'));
    const signUpLink = container.querySelector('a[href="/sign-up"]') as HTMLAnchorElement | null;
    assert.ok(signUpLink, 'RegisterTenantPage must render a link to /sign-up when logged out');
    await act(async () => {
      signUpLink.click();
    });
    assert.equal(capturedPathname, '/sign-up');
    assert.equal(capturedState?.from?.pathname, '/register-tenant');
    assert.equal(capturedState?.from?.search, '?source=cta');

    // 2. Clicking Sign In Instead navigates to /sign-in with state.from preserved
    capturedState = null;
    capturedPathname = '';
    await render(mountAtRegisterTenant('register-to-signin'));
    const signInLink = container.querySelector('a[href="/sign-in"]') as HTMLAnchorElement | null;
    assert.ok(signInLink, 'RegisterTenantPage must render a link to /sign-in when logged out');
    await act(async () => {
      signInLink.click();
    });
    assert.equal(capturedPathname, '/sign-in');
    assert.equal(capturedState?.from?.pathname, '/register-tenant');
    assert.equal(capturedState?.from?.search, '?source=cta');
  });
});

test('TenantAuthGuard preserves sign-in redirect state, renders WorkspaceOnboardingModal inline when tenantless, and mounts children when tenantId resolves', async () => {
  let signInCapturedFrom: { pathname?: string; search?: string } | null = null;

  const SignInTarget = () => {
    const loc = useLocation();
    signInCapturedFrom =
      ((loc.state as { from?: { pathname?: string; search?: string } } | null)?.from) ?? null;
    return React.createElement('div', { 'data-testid': 'sign-in-page' }, 'Sign In');
  };

  const ProtectedContent = () =>
    React.createElement('div', { 'data-testid': 'protected-content' }, 'Protected Workspace');

  await withOnboardingDom(async ({ container, render }) => {
    // 1. Logged out -> redirects to /sign-in with state.from preserved
    await render(
      React.createElement(
        AuthContext.Provider,
        { value: createMockAuthValue({ user: null }) as never },
        React.createElement(
          ProfileContext.Provider,
          { value: createMockProfileValue() as never },
          React.createElement(
            MemoryRouter,
            { key: 'guard-logged-out', initialEntries: ['/app/projects?view=board'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/app/projects',
                element: React.createElement(
                  TenantAuthGuard,
                  null,
                  React.createElement(ProtectedContent),
                ),
              }),
              React.createElement(Route, {
                path: '/sign-in',
                element: React.createElement(SignInTarget),
              }),
            ),
          ),
        ),
      ),
    );
    assert.ok(container.querySelector('[data-testid="sign-in-page"]'), 'logged-out user must redirect to /sign-in');
    assert.equal(signInCapturedFrom?.pathname, '/app/projects');
    assert.equal(signInCapturedFrom?.search, '?view=board');

    // 2. Logged in without tenantId -> renders inline onboarding gate (no redirect to /register-tenant, no children)
    await render(
      React.createElement(
        AuthContext.Provider,
        {
          value: createMockAuthValue({
            user: { uid: 'uid-notenant', email: 'solo@capewise.test', displayName: 'Solo User' },
            claims: {},
          }) as never,
        },
        React.createElement(
          ProfileContext.Provider,
          { value: createMockProfileValue({ profile: null }) as never },
          React.createElement(
            MemoryRouter,
            { key: 'guard-tenantless', initialEntries: ['/app/projects'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/app/projects',
                element: React.createElement(
                  TenantAuthGuard,
                  null,
                  React.createElement(ProtectedContent),
                ),
              }),
              React.createElement(Route, {
                path: '/register-tenant',
                element: React.createElement('div', { 'data-testid': 'register-tenant-redirect' }),
              }),
            ),
          ),
        ),
      ),
    );
    assert.ok(
      container.querySelector('[data-testid="tenant-onboarding-gate"]'),
      'tenantless user must see inline TenantAuthGuard onboarding gate',
    );
    assert.equal(
      container.querySelector('[data-testid="protected-content"]'),
      null,
      'protected children must not mount while tenantId is missing',
    );
    assert.equal(
      container.querySelector('[data-testid="register-tenant-redirect"]'),
      null,
      'TenantAuthGuard must not redirect to /register-tenant',
    );

    // 3. Logged in with tenantId -> mounts protected children
    await render(
      React.createElement(
        AuthContext.Provider,
        {
          value: createMockAuthValue({
            user: { uid: 'uid-has-tenant', email: 'member@capewise.test' },
            claims: { tenantId: 'tenant_personal_uid-has-tenant', role: 'tenant_admin' },
          }) as never,
        },
        React.createElement(
          ProfileContext.Provider,
          {
            value: createMockProfileValue({
              profile: { uid: 'uid-has-tenant', tenantId: 'tenant_personal_uid-has-tenant' },
            }) as never,
          },
          React.createElement(
            MemoryRouter,
            { key: 'guard-with-tenant', initialEntries: ['/app/projects'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/app/projects',
                element: React.createElement(
                  TenantAuthGuard,
                  null,
                  React.createElement(ProtectedContent),
                ),
              }),
            ),
          ),
        ),
      ),
    );
    assert.ok(
      container.querySelector('[data-testid="protected-content"]'),
      'user with resolved tenantId must render protected children',
    );
  });
});
