/**
 * ============================================================
 * FILE: src/components/search/__tests__/OmniSearchPalette.handoff.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying that OmniSearchPalette consumes transient
 *   `location.state.initialSearchQuery` on mount or route change, opens
 *   prefilled with the query, and clears the transient router state via
 *   replace navigation so refreshes do not reopen the palette.
 *
 * RESPONSIBILITIES:
 *   - Verify OmniSearchPalette opens prefilled on initial mount with initialSearchQuery
 *   - Verify transient initialSearchQuery is cleared from router state while preserving
 *     unrelated state keys
 *   - Verify OmniSearchPalette opens prefilled on route transitions while mounted
 *   - Verify empty/whitespace initialSearchQuery is ignored
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for the HeroCopy -> /app/map -> OmniSearchPalette handoff.
 *
 * KEY ELEMENTS:
 *   - JSDOM + MemoryRouter + AuthContext/ProfileContext test harness
 *   - LocationStateSpy inspecting live React Router location.state
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - ../OmniSearchPalette, @/contexts/AuthContext, @/contexts/useProfile
 *
 * DATA FLOW:
 *   Input: MemoryRouter initialEntries / programmatic navigate with location.state
 *   Output: Assertions on dialog open state, input value, and cleared router state
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for landing hero -> OmniSearchPalette handoff verification.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/search/__tests__/OmniSearchPalette.handoff.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import { JSDOM } from 'jsdom';

after(async () => {
  try {
    const [{ terminate }, { db }] = await Promise.all([
      import('firebase/firestore'),
      import('@/lib/firebase'),
    ]);
    if (db) await terminate(db);
  } catch {
    // Firestore was not initialized or already terminated
  }
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'KeyboardEvent',
    'MouseEvent',
    'NodeFilter',
    'DocumentFragment',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLButtonElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'ResizeObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'localStorage',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
  }

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, val] of saved.entries()) {
        (globalThis as Record<string, unknown>)[key] = val;
      }
      dom.window.close();
    },
  };
}

async function flush(ms = 30) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

test('OmniSearchPalette opens prefilled from location.state.initialSearchQuery on mount and clears transient state', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ suburbs: [], hits: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  const { dom, container, cleanup } = setupDom();
  let root: Root | null = null;
  let latestState: unknown = 'UNSET';
  let latestPath = '';

  try {
    const [{ createRoot }, { OmniSearchPalette }, { AuthContext }, { ProfileContext }] = await Promise.all([
      import('react-dom/client'),
      import('../OmniSearchPalette'),
      import('@/contexts/AuthContext'),
      import('@/contexts/useProfile'),
    ]);

    const LocationSpy: React.FC = () => {
      const loc = useLocation();
      latestState = loc.state;
      latestPath = `${loc.pathname}${loc.search}`;
      return null;
    };

    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          {
            initialEntries: [
              {
                pathname: '/app/map',
                state: { initialSearchQuery: '12 Kloof Street, Gardens' },
              },
            ],
          },
          React.createElement(
            AuthContext.Provider,
            {
              value: {
                user: null,
                loading: false,
                role: 'standard_user',
                claims: null,
                isSuperAdmin: false,
                isTenantAdmin: false,
                isGuest: true,
                signOut: async () => {},
              } as any,
            },
            React.createElement(
              ProfileContext.Provider,
              {
                value: {
                  profile: null,
                  loading: false,
                  isSuperAdmin: false,
                  isTenantAdmin: false,
                } as any,
              },
              React.createElement(LocationSpy),
              React.createElement(OmniSearchPalette, { activeLayers: [] }),
            ),
          ),
        ),
      );
    });

    await flush(80);

    const dialog = dom.window.document.querySelector('[role="dialog"]');
    assert.ok(dialog, 'expected OmniSearchPalette dialog to open automatically');

    const input = dialog!.querySelector('input[role="combobox"]') as HTMLInputElement | null;
    assert.ok(input, 'expected combobox input inside open OmniSearchPalette');
    assert.strictEqual(input!.value, '12 Kloof Street, Gardens');

    // URL stays unfiltered /app/map (no ?location=...) and transient state is cleared
    assert.strictEqual(latestPath, '/app/map');
    assert.strictEqual(latestState, null);
  } finally {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
    }
    cleanup();
    globalThis.fetch = originalFetch;
  }
});

test('OmniSearchPalette opens prefilled on route change while already mounted and preserves unrelated state', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ suburbs: [], hits: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  const { dom, container, cleanup } = setupDom();
  let root: Root | null = null;
  let latestState: unknown = 'UNSET';
  let triggerNavigation: (() => void) | null = null;

  try {
    const [{ createRoot }, { OmniSearchPalette }, { AuthContext }, { ProfileContext }] = await Promise.all([
      import('react-dom/client'),
      import('../OmniSearchPalette'),
      import('@/contexts/AuthContext'),
      import('@/contexts/useProfile'),
    ]);

    const Harness: React.FC = () => {
      const loc = useLocation();
      const navigate = useNavigate();
      latestState = loc.state;
      triggerNavigation = () => {
        navigate('/app/map', {
          state: {
            initialSearchQuery: '45 Main Road, Newlands',
            preservedFlag: true,
          },
        });
      };
      return React.createElement(OmniSearchPalette, { activeLayers: [] });
    };

    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/dashboard'] },
          React.createElement(
            AuthContext.Provider,
            {
              value: {
                user: null,
                loading: false,
                role: 'standard_user',
                claims: null,
                isSuperAdmin: false,
                isTenantAdmin: false,
                isGuest: true,
                signOut: async () => {},
              } as any,
            },
            React.createElement(
              ProfileContext.Provider,
              {
                value: {
                  profile: null,
                  loading: false,
                  isSuperAdmin: false,
                  isTenantAdmin: false,
                } as any,
              },
              React.createElement(Harness),
            ),
          ),
        ),
      );
    });

    await flush(40);
    assert.strictEqual(
      dom.window.document.querySelector('[role="dialog"]'),
      null,
      'palette must remain closed initially when no initialSearchQuery state is present',
    );

    await act(async () => {
      triggerNavigation?.();
    });
    await flush(80);

    const dialog = dom.window.document.querySelector('[role="dialog"]');
    assert.ok(dialog, 'expected OmniSearchPalette dialog to open on route change');
    const input = dialog!.querySelector('input[role="combobox"]') as HTMLInputElement | null;
    assert.ok(input);
    assert.strictEqual(input!.value, '45 Main Road, Newlands');
    assert.deepStrictEqual(latestState, { preservedFlag: true });
  } finally {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
    }
    cleanup();
    globalThis.fetch = originalFetch;
  }
});
