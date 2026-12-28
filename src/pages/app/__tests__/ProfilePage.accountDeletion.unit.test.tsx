/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ProfilePage.accountDeletion.unit.test.tsx
 * PURPOSE:
 *   Unit tests for ProfilePage automated self-service account deletion:
 *   invoking DELETE /api/account with a Bearer token, handling local sign-out
 *   and redirect to /, and displaying the re-authentication dialog on HTTP 403
 *   REAUTH_REQUIRED without signing the user out.
 *
 * RESPONSIBILITIES:
 *   - Verify Delete Account confirmation calls DELETE /api/account (not /api/support/tickets)
 *   - Verify HTTP 200 signs the user out locally and navigates to /
 *   - Verify HTTP 403 REAUTH_REQUIRED opens the identity confirmation prompt
 *
 * ARCHITECTURE ROLE:
 *   Automated UI regression suite for src/pages/app/ProfilePage.tsx.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-router
 *   - @/pages/app/ProfilePage, @/contexts/AuthContext, @/contexts/useProfile,
 *     @/contexts/ThemeContext
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unit tests for automated DELETE /api/account flow
 *     and REAUTH_REQUIRED re-authentication dialog in ProfilePage.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import type { LayerPreferences } from '@/contexts/useLayerPreferences';

interface AccountDeletionHarnessOptions {
  fetchImpl: typeof fetch;
  logoutImpl?: () => Promise<void>;
}

async function withProfileDeletionDom(
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>,
  options: AccountDeletionHarnessOptions,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/profile',
  });

  const savedGlobals: Record<string, unknown> = {
    window: globalThis.window,
    document: globalThis.document,
    localStorage: (globalThis as Record<string, unknown>).localStorage,
    getComputedStyle: (globalThis as Record<string, unknown>).getComputedStyle,
    HTMLElement: (globalThis as Record<string, unknown>).HTMLElement,
    Element: (globalThis as Record<string, unknown>).Element,
    Node: (globalThis as Record<string, unknown>).Node,
    NodeFilter: (globalThis as Record<string, unknown>).NodeFilter,
    MutationObserver: (globalThis as Record<string, unknown>).MutationObserver,
    ResizeObserver: (globalThis as Record<string, unknown>).ResizeObserver,
    Event: (globalThis as Record<string, unknown>).Event,
    EventTarget: (globalThis as Record<string, unknown>).EventTarget,
    CustomEvent: (globalThis as Record<string, unknown>).CustomEvent,
    MouseEvent: (globalThis as Record<string, unknown>).MouseEvent,
    KeyboardEvent: (globalThis as Record<string, unknown>).KeyboardEvent,
    HTMLInputElement: (globalThis as Record<string, unknown>).HTMLInputElement,
    HTMLButtonElement: (globalThis as Record<string, unknown>).HTMLButtonElement,
    HTMLFormElement: (globalThis as Record<string, unknown>).HTMLFormElement,
    SVGElement: (globalThis as Record<string, unknown>).SVGElement,
    requestAnimationFrame: (globalThis as Record<string, unknown>).requestAnimationFrame,
    cancelAnimationFrame: (globalThis as Record<string, unknown>).cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
    fetch: globalThis.fetch,
  };

  dom.window.scrollTo = () => {};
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

  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  const raf = (cb: FrameRequestCallback) => setTimeout(cb, 0);
  const caf = (id: number) => clearTimeout(id);
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = ResizeObserverStub;
  (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = raf;
  (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = caf;

  Object.assign(globalThis as Record<string, unknown>, {
    window: dom.window,
    document: dom.window.document,
    localStorage: dom.window.localStorage,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    NodeFilter: dom.window.NodeFilter,
    MutationObserver: dom.window.MutationObserver,
    ResizeObserver: ResizeObserverStub,
    Event: dom.window.Event,
    EventTarget: dom.window.EventTarget,
    CustomEvent: dom.window.CustomEvent,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLButtonElement: dom.window.HTMLButtonElement,
    HTMLFormElement: dom.window.HTMLFormElement,
    SVGElement: dom.window.SVGElement,
    requestAnimationFrame: raf,
    cancelAnimationFrame: caf,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: options.fetchImpl,
  });

  const { createRoot } = await import('react-dom/client');
  const { ProfilePage } = await import('@/pages/app/ProfilePage');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const profileValue: ProfileContextValue = {
    profile: {
      uid: 'user-delete-1',
      fullName: 'Test Analyst',
      role: 'standard_user',
      tenantId: 'tenant-1',
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 12,
      defaultBasemap: 'streets',
      preferredLayers: ['google_maps_platform'],
      theme: 'light',
    },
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

  const layerPrefs: LayerPreferences = {
    uid: 'user-delete-1',
    defaultViews: ['cct_open_data_portal'],
    viewState: null,
  };

  type AuthProviderValue = React.ComponentProps<typeof AuthContext.Provider>['value'];
  const authValue = {
    user: {
      uid: 'user-delete-1',
      email: 'analyst@capewise.test',
      displayName: 'Test Analyst',
      providerData: [{ providerId: 'password' }],
      getIdToken: async () => 'test-bearer-credential-fresh',
    },
    claims: { role: 'standard_user', tenantId: 'tenant-1' },
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({}),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: options.logoutImpl ?? (async () => {}),
    isSuperAdmin: () => false,
    hasPermission: () => true,
    role: 'standard_user',
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  } as unknown as AuthProviderValue;

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/profile'] },
          React.createElement(
            AuthContext.Provider,
            { value: authValue },
            React.createElement(
              ProfileContext.Provider,
              { value: profileValue },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/profile',
                  element: React.createElement(ProfilePage, {
                    layerPreferencesOverride: {
                      preferences: layerPrefs,
                      updatePreferences: async () => {},
                    },
                  }),
                }),
                React.createElement(Route, {
                  path: '/',
                  element: React.createElement('div', { 'data-testid': 'home-landing' }, 'Home Page'),
                }),
              ),
            ),
          ),
        ),
      );
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    Object.assign(globalThis as Record<string, unknown>, savedGlobals);
    dom.window.close();
  }
}

describe('ProfilePage automated account deletion', () => {
  it('calls DELETE /api/account on confirm, signs out locally, and redirects to /', async () => {
    const calls: Array<{ url: string; method?: string; auth?: string }> = [];
    let logoutCalled = false;

    await withProfileDeletionDom(
      async ({ dom, container }) => {
        const deleteBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Delete Account'),
        );
        assert.ok(deleteBtn, 'Expected Delete Account button on ProfilePage');

        await act(async () => {
          deleteBtn.click();
        });

        const confirmBtn = Array.from(
          dom.window.document.querySelectorAll('button'),
        ).find((b) => (b as HTMLButtonElement).textContent?.trim() === 'Delete account') as
          | HTMLButtonElement
          | undefined;
        assert.ok(confirmBtn, 'Expected confirm button in Delete Account dialog');

        await act(async () => {
          confirmBtn.click();
        });

        assert.strictEqual(calls.length, 1);
        assert.strictEqual(calls[0].url, '/api/account');
        assert.strictEqual(calls[0].method, 'DELETE');
        assert.strictEqual(calls[0].auth, 'Bearer test-bearer-credential-fresh');
        assert.strictEqual(logoutCalled, true);
        assert.ok(
          container.querySelector('[data-testid="home-landing"]'),
          'Expected redirect to / after successful account deletion',
        );
      },
      {
        fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
          const headers = (init?.headers ?? {}) as Record<string, string>;
          calls.push({
            url: String(url),
            method: init?.method,
            auth: headers.Authorization,
          });
          return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }) as typeof fetch,
        logoutImpl: async () => {
          logoutCalled = true;
        },
      },
    );
  });

  it('opens re-authentication dialog on HTTP 403 REAUTH_REQUIRED without signing out', async () => {
    let logoutCalled = false;

    await withProfileDeletionDom(
      async ({ dom, container }) => {
        const deleteBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Delete Account'),
        );
        assert.ok(deleteBtn);

        await act(async () => {
          deleteBtn.click();
        });

        const confirmBtn = Array.from(
          dom.window.document.querySelectorAll('button'),
        ).find((b) => (b as HTMLButtonElement).textContent?.trim() === 'Delete account') as
          | HTMLButtonElement
          | undefined;
        assert.ok(confirmBtn);

        await act(async () => {
          confirmBtn.click();
        });

        assert.strictEqual(logoutCalled, false);
        const bodyText = dom.window.document.body.textContent ?? '';
        assert.ok(
          bodyText.includes('Confirm your identity'),
          'Expected re-authentication dialog to open on REAUTH_REQUIRED',
        );
        assert.ok(
          dom.window.document.getElementById('reauth-password'),
          'Expected password input inside re-authentication dialog',
        );
      },
      {
        fetchImpl: (async () => {
          return new Response(
            JSON.stringify({
              success: false,
              code: 'REAUTH_REQUIRED',
              error: 'Recent sign-in required.',
            }),
            {
              status: 403,
              headers: { 'Content-Type': 'application/json' },
            },
          );
        }) as typeof fetch,
        logoutImpl: async () => {
          logoutCalled = true;
        },
      },
    );
  });
});
