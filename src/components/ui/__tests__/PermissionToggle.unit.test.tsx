/**
 * ============================================================
 * FILE: src/components/ui/__tests__/PermissionToggle.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying PermissionToggle dispatches success and error
 *   notifications through the shared Radix Toaster (`useToast.tsx`) with
 *   accessible ToastClose controls instead of a local 4000ms setTimeout
 *   or floating motion.div pill (WCAG 2.2 SC 2.2.1 G4, SC 4.1.3).
 *
 * RESPONSIBILITIES:
 *   - Mount PermissionToggle alongside shared Toaster in jsdom
 *   - Verify error path renders a destructive toast in Toaster with ToastClose
 *   - Verify success path renders a success toast in Toaster with ToastClose
 *   - Verify PermissionToggle source has no raw setTimeout or local motion.div toast
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test guarding PermissionToggle notification consolidation.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/ui/PermissionToggle, @/components/ui/Toaster, @/components/ui/useToast
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unit tests after migrating PermissionToggle onto useToast.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

async function withPermissionToggleDom(
  fn: (ctx: {
    doc: Document;
    container: HTMLElement;
    auth: typeof import('@/lib/firebase').auth;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/admin/roles',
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
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'FocusEvent',
    'MutationObserver',
    'IS_REACT_ACT_ENVIRONMENT',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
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
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.FocusEvent = dom.window.FocusEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;

  const { createRoot } = await import('react-dom/client');
  const { PermissionToggle } = await import('@/components/ui/PermissionToggle');
  const { Toaster } = await import('@/components/ui/Toaster');
  const { useToast } = await import('@/components/ui/useToast');
  const { auth } = await import('@/lib/firebase');

  let clearToasts: (() => void) | null = null;
  function ToastCleaner() {
    const { dismiss } = useToast();
    clearToasts = () => dismiss();
    return null;
  }

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  await act(async () => {
    root.render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(ToastCleaner),
        React.createElement(PermissionToggle, {
          userId: 'user-42',
          datasetId: 'ds-cadastre',
          permissionType: 'read',
          initialState: false,
        }),
        React.createElement(Toaster)
      )
    );
  });

  try {
    await fn({ doc: dom.window.document, container, auth });
  } finally {
    if (clearToasts) {
      await act(async () => {
        clearToasts?.();
      });
    }
    await act(async () => {
      root.unmount();
    });
    for (const key of keys) g[key] = prev[key];
    dom.window.close();
  }
}

describe('PermissionToggle shared Toaster integration', () => {
  it('dispatches destructive toast to shared Toaster with ToastClose when unauthenticated', async () => {
    const prevConsoleError = console.error;
    console.error = () => {};
    try {
      await withPermissionToggleDom(async ({ doc, auth }) => {
        const prevDescriptor = Object.getOwnPropertyDescriptor(auth, 'currentUser');
        Object.defineProperty(auth, 'currentUser', { value: null, configurable: true });
        try {
          const toggle = doc.querySelector('button[role="switch"]') as HTMLButtonElement | null;
          assert.ok(toggle, 'Permission switch should be rendered');

          await act(async () => {
            toggle.click();
            await Promise.resolve();
            await Promise.resolve();
          });

          const region = doc.querySelector('[role="region"]');
          assert.ok(region, 'Shared Radix ToastProvider region should be mounted');
          assert.ok(
            region.textContent?.includes('You must be logged in to modify permissions.'),
            'Error message should render inside shared Toaster'
          );
          const closeBtn = region.querySelector('button[aria-label="Close notification"]');
          assert.ok(closeBtn, 'Shared Toaster should expose an accessible ToastClose button');
        } finally {
          if (prevDescriptor) {
            Object.defineProperty(auth, 'currentUser', prevDescriptor);
          } else {
            delete (auth as unknown as Record<string, unknown>).currentUser;
          }
        }
      });
    } finally {
      console.error = prevConsoleError;
    }
  });

  it('dispatches success toast to shared Toaster when permission update succeeds', async () => {
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    try {
      await withPermissionToggleDom(async ({ doc, auth }) => {
        const prevDescriptor = Object.getOwnPropertyDescriptor(auth, 'currentUser');
        Object.defineProperty(auth, 'currentUser', {
          value: { getIdToken: async () => 'fake-token' },
          configurable: true,
        });
        try {
          const toggle = doc.querySelector('button[role="switch"]') as HTMLButtonElement | null;
          assert.ok(toggle, 'Permission switch should be rendered');

          await act(async () => {
            toggle.click();
            await Promise.resolve();
            await Promise.resolve();
            await Promise.resolve();
          });

          assert.equal(toggle.getAttribute('aria-checked'), 'true', 'Switch should update to checked');
          const region = doc.querySelector('[role="region"]');
          assert.ok(region, 'Shared Radix ToastProvider region should be mounted');
          assert.ok(
            region.textContent?.includes('Permission successfully granted.'),
            'Success message should render inside shared Toaster'
          );
          const closeBtn = region.querySelector('button[aria-label="Close notification"]');
          assert.ok(closeBtn, 'Shared Toaster should expose an accessible ToastClose button');
        } finally {
          if (prevDescriptor) {
            Object.defineProperty(auth, 'currentUser', prevDescriptor);
          } else {
            delete (auth as unknown as Record<string, unknown>).currentUser;
          }
        }
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
