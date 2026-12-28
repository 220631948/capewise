/**
 * ============================================================
 * FILE: src/pages/__tests__/RegisterTenantPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for RegisterTenantPage verifying loading-state accessibility
 *   on the Create Workspace submit button (aria-busy, aria-hidden spinner,
 *   and preserved programmatic accessible name).
 *
 * RESPONSIBILITIES:
 *   - Verify idle Create Workspace button omits aria-busy
 *   - Verify loading state sets aria-busy="true", hides Loader2 with aria-hidden="true",
 *     and preserves the accessible name via sr-only text
 *   - Verify aria-busy is removed once submission settles
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting WCAG 2.2 SC 4.1.2 and SC 1.1.1 on /register-tenant.
 *
 * KEY ELEMENTS:
 *   - RegisterTenantPage, AuthContext.Provider
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *
 * DATA FLOW:
 *   Input: Simulated form submission with deferred fetch('/api/register-tenant')
 *   Output: Verified DOM accessibility attributes in idle, loading, and settled states
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test for RegisterTenantPage loading button accessibility.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/register-tenant',
  });
  const g = globalThis as unknown as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    EventTarget: g.EventTarget,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    Node: g.Node,
    Element: g.Element,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLFormElement: g.HTMLFormElement,
    HTMLButtonElement: g.HTMLButtonElement,
    SVGElement: g.SVGElement,
    MutationObserver: g.MutationObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };
  const prevNavigator = globalThis.navigator;

  if (!dom.window.matchMedia) {
    (dom.window as unknown as Record<string, unknown>).matchMedia = () => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
  const rAF = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const cAF = (id: number) => clearTimeout(id);
  g.requestAnimationFrame = rAF;
  g.cancelAnimationFrame = cAF;
  (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = rAF;
  (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = cAF;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('app')!,
    cleanup() {
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      Object.defineProperty(globalThis, 'navigator', { value: prevNavigator, configurable: true });
      dom.window.close();
    },
  };
}

describe('RegisterTenantPage loading button accessibility', () => {
  it('exposes aria-busy, aria-hidden spinner, and accessible name while Create Workspace is submitting', async () => {
    const env = setupDom();
    const prevFetch = globalThis.fetch;

    let resolveFetch!: (res: Response) => void;
    globalThis.fetch = (() =>
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      })) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const { MemoryRouter } = await import('react-router');
    const { AuthContext } = await import('@/contexts/AuthContext');
    const { RegisterTenantPage } = await import('@/pages/RegisterTenantPage');

    const mockUser = {
      uid: 'user-register-test',
      email: 'owner@capewise.test',
      displayName: 'Owner',
      getIdToken: async () => 'mock-bearer-for-unit-test',
    } as unknown as User;

    const authValue = {
      user: mockUser,
      claims: null,
      loading: false,
      isAuthReady: true,
      googleAccessToken: null,
      signInWithGoogle: async () => ({} as never),
      signUpWithEmail: async () => {},
      signInWithEmail: async () => {},
      logout: async () => {},
      isSuperAdmin: () => false,
      hasPermission: () => true,
      role: 'standard_user' as const,
      refreshCustomClaims: async () => {},
      logPermissionDeniedError: () => {},
    };

    const root = createRoot(env.container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: authValue },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/register-tenant'] },
              React.createElement(RegisterTenantPage)
            )
          )
        );
      });

      const input = env.container.querySelector('#tenantName') as HTMLInputElement;
      const form = env.container.querySelector('form') as HTMLFormElement;
      const submitButton = form.querySelector('button[type="submit"]') as HTMLButtonElement;
      assert.ok(input && form && submitButton);

      assert.strictEqual(submitButton.getAttribute('aria-busy'), null, 'Idle submit button must omit aria-busy');
      assert.strictEqual(submitButton.textContent?.trim(), 'Create Workspace');

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(env.dom.window.HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, 'Cape Real Estate Hub');
        input.dispatchEvent(new env.dom.window.Event('input', { bubbles: true }));
      });

      await act(async () => {
        form.dispatchEvent(new env.dom.window.Event('submit', { bubbles: true, cancelable: true }));
        await Promise.resolve();
      });

      assert.strictEqual(submitButton.getAttribute('aria-busy'), 'true', 'Submitting button must set aria-busy="true"');
      assert.strictEqual(submitButton.disabled, true, 'Submitting button must be disabled');
      const spinnerSvg = submitButton.querySelector('svg');
      assert.ok(spinnerSvg, 'Expected Loader2 spinner SVG while submitting');
      assert.strictEqual(spinnerSvg.getAttribute('aria-hidden'), 'true', 'Loader2 spinner must be aria-hidden="true"');
      const srOnly = submitButton.querySelector('.sr-only');
      assert.strictEqual(srOnly?.textContent?.trim(), 'Create Workspace');
      assert.strictEqual(submitButton.textContent?.trim(), 'Create Workspace');

      await act(async () => {
        resolveFetch({
          ok: false,
          status: 400,
          json: async () => ({ error: 'Workspace name already taken' }),
        } as unknown as Response);
        await Promise.resolve();
      });

      assert.strictEqual(submitButton.getAttribute('aria-busy'), null, 'Settled submit button must omit aria-busy');
      assert.strictEqual(submitButton.textContent?.trim(), 'Create Workspace');
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      env.cleanup();
    }
  });
});
