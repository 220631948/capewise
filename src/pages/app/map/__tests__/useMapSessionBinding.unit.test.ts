/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/useMapSessionBinding.unit.test.ts
 * PURPOSE:
 *   Unit tests for useMapSessionBinding — the Slice 1 Stage 1 extraction of
 *   the URL-session binding state cluster out of MapPage.tsx. Proves the
 *   hook returns exactly the members MapPage consumed, seeds the session
 *   from (empty) localStorage with the documented defaults, and that the
 *   router binding is live inside the hook.
 *
 * HARNESS: jsdom + MemoryRouter + createRoot + act (useSearchParams needs a
 *   router context), mirrored from
 *   src/pages/__tests__/RatesCalculatorPage.unit.test.ts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { useMapSessionBinding } from '../useMapSessionBinding';

function Probe({
  onRender,
}: {
  onRender?: (hook: ReturnType<typeof useMapSessionBinding>) => void;
}) {
  const hook = useMapSessionBinding();
  onRender?.(hook);
  return React.createElement(
    'pre',
    null,
    JSON.stringify({
      searchParamsSize: Array.from(hook.searchParams.keys()).length,
      initialSessionKeys: Object.keys(hook.initialSession).sort(),
      activeLayers: hook.activeLayers,
    })
  );
}

/** Mounts a React root in a fresh jsdom and restores globals afterwards. */
async function withRouterDom(
  fn: (ctx: {
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void> | void
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  // getSavedMapSessionState guards on `typeof window` but reads the bare
  // `localStorage` binding, which node does not globalise — provide jsdom's.
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(React.createElement(MemoryRouter, null, element));
    });
  };

  try {
    await fn({ container, mount });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('useMapSessionBinding (Slice 1, Stage 1 commit 9)', () => {
  it('seeds an empty localStorage session with the documented defaults', async () => {
    await withRouterDom(async ({ container, mount }) => {
      await mount(React.createElement(Probe));
      const parsed = JSON.parse(container.textContent || 'null');
      assert.strictEqual(parsed.searchParamsSize, 0, 'fresh route has no search params');
      assert.deepStrictEqual(
        parsed.activeLayers,
        ['erf_boundaries', 'zoning_dms'],
        'empty storage yields DEFAULT_SESSION_STATE, whose two active layers ' +
          'win over the three-layer no-session fallback (Lean-Core-Default)'
      );
      assert.ok(
        Array.isArray(parsed.initialSessionKeys) && parsed.initialSessionKeys.length > 0,
        'initialSession seed must be the persisted-session object'
      );
      assert.ok(parsed.initialSessionKeys.includes('center'), 'seed carries a center');
      assert.ok(parsed.initialSessionKeys.includes('activeLayers'), 'seed carries activeLayers');
    });
  });

  it('exposes the five members MapPage consumed: searchParams, setSearchParams, initialSession, activeLayers, setActiveLayersRaw', async () => {
    await withRouterDom(async ({ mount }) => {
      let captured: ReturnType<typeof useMapSessionBinding> | null = null;
      await mount(
        React.createElement(Probe, {
          onRender: (h) => {
            if (!captured) captured = h;
          },
        })
      );
      assert.ok(captured, 'probe must render');
      const view = captured as unknown as Record<string, unknown>;
      assert.strictEqual(typeof view.searchParams, 'object', 'searchParams is a URLSearchParams');
      assert.strictEqual(typeof view.setSearchParams, 'function', 'setSearchParams is a function');
      assert.strictEqual(
        typeof view.initialSession,
        'object',
        'initialSession is the read-only seed'
      );
      assert.ok(Array.isArray(view.activeLayers), 'activeLayers is an array');
      assert.strictEqual(
        typeof view.setActiveLayersRaw,
        'function',
        'setActiveLayersRaw is a function'
      );
      assert.strictEqual(
        'setInitialSession' in view,
        false,
        'initialSession has no setter (read-only seed)'
      );
    });
  });

  it('router binding is live: setSearchParams inside the hook updates the URL', async () => {
    await withRouterDom(async ({ mount }) => {
      const renders: Array<ReturnType<typeof useMapSessionBinding>> = [];

      const Harness = () => {
        const hook = useMapSessionBinding();
        renders.push(hook);
        return React.createElement(
          'button',
          {
            onClick: () => {
              const next = new URLSearchParams();
              next.set('erf', '1029');
              hook.setSearchParams(next);
            },
          },
          'deep-link'
        );
      };

      await mount(React.createElement(Harness));
      const dom = (globalThis as Record<string, unknown>).window as {
        document: { querySelector: (s: string) => HTMLButtonElement | null };
      };
      await act(async () => {
        dom.document.querySelector('button')?.click();
      });

      const last = renders[renders.length - 1];
      assert.strictEqual(
        last.searchParams.get('erf'),
        '1029',
        'setSearchParams must reach the live URL'
      );
      // No identity assertion for setSearchParams: react-router recreates the
      // setter per render by design, and MapPage never lists it in any effect
      // dependency (verified), so identity was never load-bearing — the pure
      // move preserves that exact semantics.
      assert.strictEqual(last.activeLayers.length, 2, 'untouched slots keep defaults');
    });
  });
});
