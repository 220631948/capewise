/**
 * ============================================================
 * FILE: src/pages/app/__tests__/FeatureVerificationPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for FeatureVerificationPage verifying loading-state accessibility
 *   on the Audit Impersonation Ledger button (aria-busy, aria-hidden spinner,
 *   and preserved programmatic accessible name).
 *
 * RESPONSIBILITIES:
 *   - Verify idle Audit Impersonation Ledger button omits aria-busy
 *   - Verify loading state sets aria-busy="true", hides RefreshCw with aria-hidden="true",
 *     and preserves the accessible name via sr-only text
 *   - Verify aria-busy is cleared once the audit request settles
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting WCAG 2.2 SC 4.1.2 and SC 1.1.1 in FeatureVerificationPage.
 *
 * KEY ELEMENTS:
 *   - FeatureVerificationPage, AuthContext.Provider
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *
 * DATA FLOW:
 *   Input: Click on Audit Impersonation Ledger button with intercepted audit timer & fetch
 *   Output: Verified DOM accessibility attributes in idle, loading, and settled states
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test for FeatureVerificationPage loading button accessibility.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/diagnostics',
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
    NodeFilter: g.NodeFilter,
    Element: g.Element,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLButtonElement: g.HTMLButtonElement,
    SVGElement: g.SVGElement,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    localStorage: g.localStorage,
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
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.localStorage = dom.window.localStorage;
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

describe('FeatureVerificationPage loading button accessibility', () => {
  it('exposes aria-busy, aria-hidden spinner, and accessible name while Audit Impersonation Ledger is running', async () => {
    const env = setupDom();
    const prevFetch = globalThis.fetch;
    const prevSetTimeout = globalThis.setTimeout;

    let captureAuditTimer = false;
    const capturedAuditCallbacks: Array<() => void> = [];
    globalThis.setTimeout = ((fn: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => {
      if (captureAuditTimer && delay === 1000) {
        capturedAuditCallbacks.push(() => fn(...args));
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }
      return prevSetTimeout(fn, delay, ...args);
    }) as typeof setTimeout;

    globalThis.fetch = (async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({ logs: [] }),
      }) as unknown as Response) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const { AuthContext } = await import('@/contexts/AuthContext');
    const { FeatureVerificationPage } = await import('@/pages/app/FeatureVerificationPage');

    const authValue = {
      user: null,
      claims: null,
      loading: false,
      isAuthReady: true,
      googleAccessToken: null,
      signInWithGoogle: async () => ({} as never),
      signUpWithEmail: async () => {},
      signInWithEmail: async () => {},
      logout: async () => {},
      isSuperAdmin: () => true,
      hasPermission: () => true,
      role: 'super_admin' as const,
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
            React.createElement(FeatureVerificationPage)
          )
        );
      });

      const auditButton = (
        Array.from(env.container.querySelectorAll('button')) as HTMLButtonElement[]
      ).find((btn) => btn.textContent?.trim() === 'Audit Impersonation Ledger');
      assert.ok(auditButton, 'Expected Audit Impersonation Ledger button');
      assert.strictEqual(auditButton.getAttribute('aria-busy'), null, 'Idle audit button must omit aria-busy');

      await act(async () => {
        captureAuditTimer = true;
        auditButton.click();
        captureAuditTimer = false;
      });

      assert.strictEqual(auditButton.getAttribute('aria-busy'), 'true', 'Auditing button must set aria-busy="true"');
      assert.strictEqual(auditButton.disabled, true, 'Auditing button must be disabled');
      const spinnerSvg = auditButton.querySelector('svg');
      assert.ok(spinnerSvg, 'Expected RefreshCw spinner SVG while auditing');
      assert.strictEqual(spinnerSvg.getAttribute('aria-hidden'), 'true', 'RefreshCw spinner must be aria-hidden="true"');
      const srOnly = auditButton.querySelector('.sr-only');
      assert.strictEqual(srOnly?.textContent?.trim(), 'Audit Impersonation Ledger');
      assert.strictEqual(auditButton.textContent?.trim(), 'Audit Impersonation Ledger');

      assert.strictEqual(capturedAuditCallbacks.length, 1, 'Expected scheduled audit timer callback');
      await act(async () => {
        capturedAuditCallbacks[0]();
        await Promise.resolve();
        await Promise.resolve();
      });

      assert.strictEqual(auditButton.getAttribute('aria-busy'), null, 'Settled audit button must omit aria-busy');
      assert.strictEqual(auditButton.textContent?.trim(), 'Audit Impersonation Ledger');
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.setTimeout = prevSetTimeout;
      globalThis.fetch = prevFetch;
      env.cleanup();
    }
  });
});
