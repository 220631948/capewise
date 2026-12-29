/**
 * ============================================================
 * FILE: src/components/workspace/__tests__/PropertyWorkspacePanel.loadingA11y.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying loading-state accessibility across all 8 workspace
 *   action buttons in PropertyWorkspacePanel (aria-busy, aria-hidden spinner,
 *   and preserved programmatic accessible name).
 *
 * RESPONSIBILITIES:
 *   - Verify each of the 8 action buttons omits aria-busy when idle
 *   - Verify each button exposes aria-busy="true", aria-hidden="true" on its
 *     Loader2 spinner, and a non-empty accessible name while its request runs
 *   - Verify aria-busy is cleared when the request settles
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting WCAG 2.2 SC 4.1.2 and SC 1.1.1 in PropertyWorkspacePanel.
 *
 * KEY ELEMENTS:
 *   - PropertyWorkspacePanel, AuthContext.Provider
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *
 * DATA FLOW:
 *   Input: Click + confirm on each of the 8 workspace export/action cards with deferred fetch()
 *   Output: Verified DOM accessibility attributes during idle, loading, and settled states
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial loading-state accessibility suite for all 8 workspace action buttons.
 * ============================================================
 */

import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { User } from 'firebase/auth';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:5173/app/parcel/101',
  });
  const g = globalThis as unknown as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    PointerEvent: g.PointerEvent,
    KeyboardEvent: g.KeyboardEvent,
    FocusEvent: g.FocusEvent,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    Element: g.Element,
    HTMLElement: g.HTMLElement,
    HTMLFormElement: g.HTMLFormElement,
    HTMLSelectElement: g.HTMLSelectElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLTextAreaElement: g.HTMLTextAreaElement,
    HTMLButtonElement: g.HTMLButtonElement,
    SVGElement: g.SVGElement,
    DocumentFragment: g.DocumentFragment,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.FocusEvent = dom.window.FocusEvent;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.SVGElement = dom.window.SVGElement;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const rAF = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const cAF = (id: number) => clearTimeout(id);
  g.requestAnimationFrame = rAF;
  g.cancelAnimationFrame = cAF;
  (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = rAF;
  (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = cAF;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

async function flushMicrotasks(turns = 6) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

const WORKSPACE_ACTIONS = [
  {
    cardId: 'sheets-export-card',
    label: 'Export spreadsheet',
    confirmText: 'Export',
    expectedHostname: 'sheets.googleapis.com',
  },
  {
    cardId: 'docs-export-card',
    label: 'Generate written document',
    confirmText: 'Generate',
    expectedHostname: 'docs.googleapis.com',
  },
  {
    cardId: 'slides-export-card',
    label: 'Create Presentation Deck',
    confirmText: 'Create Presentation',
    expectedHostname: 'slides.googleapis.com',
  },
  {
    cardId: 'calendar-schedule-card',
    label: 'Schedule audit',
    confirmText: 'Schedule',
    expectedHostname: 'www.googleapis.com',
    expectedPathnamePrefix: '/calendar/',
  },
  {
    cardId: 'meet-session-room-card',
    label: 'Launch Live Inspection Room',
    confirmText: 'Create Room',
    expectedHostname: 'meet.googleapis.com',
  },
  {
    cardId: 'tasks-creation-card',
    label: 'Add Task follow-up',
    confirmText: 'Create Task',
    expectedHostname: 'tasks.googleapis.com',
  },
  {
    cardId: 'gmail-dispatch-card',
    label: 'Dispatch Gmail Summary',
    confirmText: 'Send Email',
    expectedHostname: 'gmail.googleapis.com',
    needsEmail: true,
  },
  {
    cardId: 'forms-creation-card',
    label: 'Create Survey Form',
    confirmText: 'Create Form',
    expectedHostname: 'forms.googleapis.com',
  },
] as const;

describe('PropertyWorkspacePanel loading button accessibility', () => {
  it('preserves accessible name, aria-busy, and aria-hidden spinner across all 8 workspace action buttons', async () => {
    const { dom, container, cleanup } = setupDom();
    const originalFetch = globalThis.fetch;
    let activeDeferred: Deferred<Response> | null = null;
    let activeHostname = '';
    let activePathnamePrefix = '';

    globalThis.fetch = ((input: RequestInfo | URL) => {
      const parsedUrl = new URL(
        input instanceof URL ? input.toString() : typeof input === 'string' ? input : input.url,
        'http://localhost'
      );
      if (parsedUrl.hostname === 'localhost' && parsedUrl.pathname.startsWith('/api/db/')) {
        return Promise.resolve(makeJsonResponse([]));
      }
      if (parsedUrl.hostname === 'people.googleapis.com') {
        return Promise.resolve(makeJsonResponse({ connections: [] }));
      }
      if (
        activeDeferred &&
        activeHostname &&
        parsedUrl.hostname === activeHostname &&
        (!activePathnamePrefix || parsedUrl.pathname.startsWith(activePathnamePrefix))
      ) {
        return activeDeferred.promise;
      }
      return Promise.resolve(makeJsonResponse({}, 200));
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const { AuthContext } = await import('@/contexts/AuthContext');
    const { PropertyWorkspacePanel } = await import('@/components/workspace/PropertyWorkspacePanel');

    const mockUser = {
      uid: 'user-1',
      email: 'analyst@capewise.test',
      displayName: 'Analyst',
      getIdToken: async () => 'mock-bearer-for-unit-test',
    } as unknown as User;

    const authValue = {
      user: mockUser,
      claims: null,
      loading: false,
      isAuthReady: true,
      googleAccessToken: 'workspace-oauth-session',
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

    const parcel = {
      id: '101',
      erfNumber: '101',
      address: '10 Kloof St',
      allotmentArea: 'Cape Town',
      zoning: 'SR1',
      lat: -33.9249,
      lng: 18.4241,
    };

    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: authValue },
            React.createElement(PropertyWorkspacePanel, { parcel, valuation: null, risk: null })
          )
        );
        await flushMicrotasks();
      });

      for (const action of WORKSPACE_ACTIONS) {
        const card = dom.window.document.getElementById(action.cardId);
        assert.ok(card, `Expected workspace card #${action.cardId}`);

        if ('needsEmail' in action && action.needsEmail) {
          const emailInput = card.querySelector('input[type="email"]') as HTMLInputElement | null;
          assert.ok(emailInput, 'Expected email input inside Gmail dispatch card');
          await act(async () => {
            const setter = Object.getOwnPropertyDescriptor(
              dom.window.HTMLInputElement.prototype,
              'value'
            )?.set;
            setter?.call(emailInput, 'recipient@capewise.test');
            emailInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
            emailInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
          });
        }

        const actionButton = (Array.from(card.querySelectorAll('button')) as HTMLButtonElement[]).find(
          (btn) => btn.textContent?.trim() === action.label
        );
        assert.ok(actionButton, `Expected "${action.label}" button inside #${action.cardId}`);
        assert.strictEqual(
          actionButton.getAttribute('aria-busy'),
          null,
          `Idle "${action.label}" button must omit aria-busy`
        );

        activeDeferred = createDeferred<Response>();
        activeHostname = action.expectedHostname;
        activePathnamePrefix =
          'expectedPathnamePrefix' in action ? action.expectedPathnamePrefix : '';

        await act(async () => {
          actionButton.click();
          await flushMicrotasks();
        });

        const confirmButton = (
          Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[]
        ).find((btn) => btn.textContent?.trim() === action.confirmText);
        assert.ok(confirmButton, `Expected confirm button "${action.confirmText}" for "${action.label}"`);

        await act(async () => {
          confirmButton.click();
          await flushMicrotasks();
        });

        assert.strictEqual(
          actionButton.getAttribute('aria-busy'),
          'true',
          `Loading "${action.label}" button must set aria-busy="true"`
        );
        assert.strictEqual(
          actionButton.disabled,
          true,
          `Loading "${action.label}" button must be disabled`
        );
        const spinnerSvg = actionButton.querySelector('svg');
        assert.ok(spinnerSvg, `Expected Loader2 SVG inside loading "${action.label}" button`);
        assert.strictEqual(
          spinnerSvg.getAttribute('aria-hidden'),
          'true',
          `Spinner inside "${action.label}" button must have aria-hidden="true"`
        );
        const srOnly = actionButton.querySelector('.sr-only');
        assert.strictEqual(
          srOnly?.textContent?.trim(),
          action.label,
          `Expected sr-only label "${action.label}" while loading`
        );
        assert.strictEqual(
          actionButton.textContent?.trim(),
          action.label,
          `Accessible text of "${action.label}" button must remain non-empty while loading`
        );

        await act(async () => {
          activeDeferred?.resolve(makeJsonResponse({ error: 'simulated stop' }, 500));
          await flushMicrotasks();
        });

        assert.strictEqual(
          actionButton.getAttribute('aria-busy'),
          null,
          `Settled "${action.label}" button must omit aria-busy`
        );
        assert.strictEqual(actionButton.textContent?.trim(), action.label);
      }
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = originalFetch;
      cleanup();
    }
  });
});
