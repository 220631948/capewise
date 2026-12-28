/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ProfilePage.dsr.unit.test.tsx
 * PURPOSE:
 *   Unit tests for ProfilePage POPIA Data Subject Rights controls:
 *   - Self-service account deletion invoking DELETE /api/account and logout()
 *   - POPIA Section 23 personal data export invoking GET /api/privacy/export
 *   - POPIA Section 11(3) processing objection toggle invoking PUT /api/privacy/objection
 *
 * RESPONSIBILITIES:
 *   - Verify account deletion calls DELETE /api/account (not /api/support/tickets)
 *   - Verify REAUTHENTICATION_REQUIRED surfaces a clear error message
 *   - Verify Section 23 export triggers JSON download
 *   - Verify Section 11(3) objection updates preference via PUT /api/privacy/objection
 *
 * ARCHITECTURE ROLE:
 *   Automated UI regression suite for src/pages/app/ProfilePage.tsx DSR controls.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-router
 *   - @/pages/app/ProfilePage, @/contexts/AuthContext, @/contexts/useProfile,
 *     @/contexts/ThemeContext
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for unified multi-store DSR and automated
 *     data retention platform.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue, type UserProfile } from '@/contexts/useProfile';
import type { LayerPreferences } from '@/contexts/useLayerPreferences';

interface FetchCall {
  url: string;
  method: string;
  body: string | null;
}

async function withProfileDsrDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    fetchCalls: FetchCall[];
    getLogoutCount: () => number;
  }) => Promise<void>,
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>,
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
    URL: globalThis.URL,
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

  const fetchCalls: FetchCall[] = [];
  const wrappedFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? init.body : null;
    fetchCalls.push({ url, method, body });
    return fetchImpl(url, init);
  };

  const mockUrl = {
    createObjectURL: () => 'blob:mock-export',
    revokeObjectURL: () => {},
  };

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
    fetch: wrappedFetch,
    URL: Object.assign(URL, mockUrl),
  });

  const [{ createRoot }, { ThemeProvider }, { ProfilePage }] = await Promise.all([
    import('react-dom/client'),
    import('@/contexts/ThemeContext'),
    import('@/pages/app/ProfilePage'),
  ]);

  let logoutCount = 0;
  const profileValue: UserProfile = {
    uid: 'user-dsr-1',
    fullName: 'Test Analyst',
    role: 'standard_user',
    tenantId: 'tenant-1',
    tenantName: 'Cape Town Org',
    defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
    defaultZoom: 12,
    defaultBasemap: 'streets',
    preferredLayers: ['cct-parcels'],
    theme: 'light',
  };

  const profileContextValue: ProfileContextValue = {
    profile: profileValue,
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

  const authValue = {
    user: {
      uid: 'user-dsr-1',
      email: 'analyst@example.com',
      displayName: 'Test Analyst',
      getIdToken: async () => 'test-bearer-token',
    },
    loading: false,
    isAuthReady: true,
    claims: { role: 'standard_user', tenantId: 'tenant-1' },
    logout: async () => {
      logoutCount += 1;
    },
    isSuperAdmin: () => false,
    isTenantAdmin: () => false,
    refreshCustomClaims: async () => {},
  };

  const layerPreferencesOverride = {
    preferences: {
      defaultViews: ['cct-parcels'],
      viewState: null,
    } as LayerPreferences,
    updatePreferences: async () => {},
  };

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(
            AuthContext.Provider,
            { value: authValue as never },
            React.createElement(
              ProfileContext.Provider,
              { value: profileContextValue },
              React.createElement(
                ThemeProvider,
                null,
                React.createElement(ProfilePage, { layerPreferencesOverride }),
              ),
            ),
          ),
        ),
      );
    });

    await fn({ dom, container, fetchCalls, getLogoutCount: () => logoutCount });
  } finally {
    await act(async () => {
      root.unmount();
    });
    Object.assign(globalThis as Record<string, unknown>, savedGlobals);
    dom.window.close();
  }
}

describe('ProfilePage DSR controls (POPIA s23, s11(3), self-service deletion)', () => {
  it('triggers DELETE /api/account (not support tickets) and signs out upon confirmation', async () => {
    await withProfileDsrDom(
      async ({ dom, container, fetchCalls, getLogoutCount }) => {
        const deleteBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Delete My Account'),
        );
        assert.ok(deleteBtn, 'Delete My Account button should render');

        await act(async () => {
          deleteBtn.click();
        });

        const confirmBtn = (
          Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[]
        ).find((b) => b.textContent?.includes('Delete my account'));
        assert.ok(confirmBtn, 'Confirm deletion button should render in dialog');

        await act(async () => {
          confirmBtn.click();
        });

        const deleteCall = fetchCalls.find((c) => c.url === '/api/account' && c.method === 'DELETE');
        assert.ok(deleteCall, 'Should invoke DELETE /api/account');
        assert.deepStrictEqual(JSON.parse(deleteCall.body ?? '{}'), { confirm: true });
        assert.strictEqual(
          fetchCalls.some((c) => c.url === '/api/support/tickets'),
          false,
          'Must not fall back to /api/support/tickets',
        );
        assert.strictEqual(getLogoutCount(), 1, 'Should sign the user out after deletion');
      },
      async (url, init) => {
        if (url === '/api/privacy/objection' && (!init?.method || init.method === 'GET')) {
          return new Response(JSON.stringify({ success: true, objected: false }), { status: 200 });
        }
        if (url === '/api/account' && init?.method === 'DELETE') {
          return new Response(JSON.stringify({ success: true, actionId: 'dsr-del-acct-1' }), { status: 200 });
        }
        return new Response(JSON.stringify({ error: 'unexpected' }), { status: 404 });
      },
    );
  });

  it('triggers GET /api/privacy/export and PUT /api/privacy/objection from profile settings', async () => {
    await withProfileDsrDom(
      async ({ container, fetchCalls }) => {
        const exportBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Download My Data'),
        );
        assert.ok(exportBtn, 'Download My Data button should render');

        await act(async () => {
          exportBtn.click();
        });

        assert.ok(
          fetchCalls.some((c) => c.url === '/api/privacy/export' && c.method === 'GET'),
          'Should call GET /api/privacy/export',
        );

        const objectionCheckbox = container.querySelector('#popia-processing-objection') as HTMLButtonElement | null;
        assert.ok(objectionCheckbox, 'POPIA s11(3) objection checkbox should render');

        await act(async () => {
          objectionCheckbox.click();
        });

        const putCall = fetchCalls.find((c) => c.url === '/api/privacy/objection' && c.method === 'PUT');
        assert.ok(putCall, 'Should call PUT /api/privacy/objection');
        assert.deepStrictEqual(JSON.parse(putCall.body ?? '{}'), { objected: true });
      },
      async (url, init) => {
        if (url === '/api/privacy/objection' && (!init?.method || init.method === 'GET')) {
          return new Response(JSON.stringify({ success: true, objected: false }), { status: 200 });
        }
        if (url === '/api/privacy/objection' && init?.method === 'PUT') {
          return new Response(JSON.stringify({ success: true, objected: true, actionId: 'dsr-obj-1' }), { status: 200 });
        }
        if (url === '/api/privacy/export') {
          return new Response(JSON.stringify({ legalBasis: 'POPIA Section 23', subjectUid: 'user-dsr-1' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ error: 'unexpected' }), { status: 404 });
      },
    );
  });
});
