/**
 * ============================================================
 * FILE: src/contexts/__tests__/ImpersonationContext.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying ImpersonationProvider renders impersonation
 *   failure alerts as a static, persistent InlineAlert with role="alert",
 *   without `animate-bounce`, without a 6000ms auto-dismiss timer, and
 *   with a keyboard-focusable dismiss button (WCAG 2.2 SC 2.2.1, 2.2.2, 4.1.3).
 *
 * RESPONSIBILITIES:
 *   - Trigger an impersonation error via `useImpersonation().impersonateUser`
 *   - Assert `InlineAlert` renders with `role="alert"` and without `animate-bounce`
 *   - Assert no 6000ms auto-dismiss timer is scheduled
 *   - Assert clicking the dismiss button clears the alert
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting ImpersonationContext alert timing
 *   and motion accessibility invariants.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/contexts/ImpersonationContext, @/contexts/AuthContext
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unit test suite after removing 6000ms timer and animate-bounce.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';

describe('ImpersonationContext persistent static error alert', () => {
  it('renders a static persistent role="alert" without animate-bounce and dismisses on button click', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/admin',
    });

    const g = globalThis as Record<string, unknown>;
    const keys = [
      'window',
      'document',
      'HTMLElement',
      'SVGElement',
      'Element',
      'Node',
      'EventTarget',
      'Event',
      'MouseEvent',
      'KeyboardEvent',
      'IS_REACT_ACT_ENVIRONMENT',
    ] as const;

    const prev: Record<string, unknown> = {};
    for (const key of keys) prev[key] = g[key];

    g.window = dom.window;
    g.document = dom.window.document;
    g.HTMLElement = dom.window.HTMLElement;
    g.SVGElement = dom.window.SVGElement;
    g.Element = dom.window.Element;
    g.Node = dom.window.Node;
    g.EventTarget = dom.window.EventTarget;
    g.Event = dom.window.Event;
    g.MouseEvent = dom.window.MouseEvent;
    g.KeyboardEvent = dom.window.KeyboardEvent;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const prevConsoleError = console.error;
    console.error = () => {};

    const prevSetTimeout = globalThis.setTimeout;
    const autoDismissDelays: number[] = [];
    globalThis.setTimeout = ((cb: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      if (ms === 6000) autoDismissDelays.push(ms);
      return prevSetTimeout(cb, ms, ...args);
    }) as typeof setTimeout;

    const { createRoot } = await import('react-dom/client');
    const { ImpersonationProvider, useImpersonation } = await import('@/contexts/ImpersonationContext');

    let triggerImpersonate: ((uid: string, justification: string) => Promise<void>) | null = null;
    function TriggerProbe() {
      const { impersonateUser } = useImpersonation();
      triggerImpersonate = impersonateUser;
      return null;
    }

    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { user: null, hasPermission: () => true } as unknown as React.ContextType<typeof AuthContext> },
            React.createElement(
              ImpersonationProvider,
              null,
              React.createElement(TriggerProbe)
            )
          )
        );
      });

      assert.ok(triggerImpersonate, 'useImpersonation should expose impersonateUser');

      // Calling impersonateUser while unauthenticated throws "Must be logged in to start a View-As session"
      await act(async () => {
        await assert.rejects(
          () => triggerImpersonate!('target-user-1', 'TICKET-1234'),
          /Must be logged in to start a View-As session/
        );
      });

      const alertEl = dom.window.document.getElementById('impersonation-toast');
      assert.ok(alertEl, 'Impersonation error InlineAlert should render');
      assert.equal(alertEl.getAttribute('role'), 'alert', 'Error alert must expose role="alert"');
      assert.ok(
        !alertEl.className.includes('animate-bounce'),
        'Impersonation alert must not include animate-bounce'
      );
      assert.deepStrictEqual(
        autoDismissDelays,
        [],
        'ImpersonationProvider must not schedule a 6000ms auto-dismiss timer'
      );

      const dismissBtn = alertEl.querySelector(
        'button[aria-label="Dismiss View-As notice"]'
      ) as HTMLButtonElement | null;
      assert.ok(dismissBtn, 'Impersonation alert must expose a keyboard-focusable dismiss button');
      assert.equal(dismissBtn.type, 'button');

      await act(async () => {
        dismissBtn.click();
      });

      assert.equal(
        dom.window.document.getElementById('impersonation-toast'),
        null,
        'Clicking dismiss button must clear the impersonation alert'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.setTimeout = prevSetTimeout;
      console.error = prevConsoleError;
      for (const key of keys) g[key] = prev[key];
      dom.window.close();
    }
  });
});
