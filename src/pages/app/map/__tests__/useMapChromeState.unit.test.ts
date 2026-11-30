/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/useMapChromeState.unit.test.ts
 * PURPOSE:
 *   Unit tests for useMapChromeState — the Slice 1 Stage 1 commit-1
 *   extraction of the map chrome state cluster out of MapPage.tsx. Pins the
 *   five initial values MapPage declared inline, the viewport-responsive
 *   panel-expansion default, live setters, and setter identity stability.
 *
 * HARNESS: SSR (renderToStaticMarkup) for the no-window branch; jsdom +
 * createRoot + act, mirrored from
 * src/pages/app/map/__tests__/useParcelSelection.unit.test.ts, for rendered
 * values and interaction. matchMedia is stubbed per-test because jsdom has no
 * layout engine and would otherwise always report non-matching.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { useMapChromeState } from '../useMapChromeState';

/** The media query the hook must use for the panel-expansion default. */
const PANEL_QUERY = '(min-width: 1024px)';

/**
 * The five serialisable members of the hook result. Setters are excluded —
 * they are covered by the setter-liveness and identity-stability tests.
 */
const EXPECTED_DEFAULTS = {
  sidebarCollapsed: false,
  panelWidth: 320,
  isToolsOpen: false,
  leftDiscoveryTool: 'layers',
};

function Probe({
  onRender,
}: {
  onRender?: (hook: ReturnType<typeof useMapChromeState>) => void;
}) {
  const hook = useMapChromeState();
  onRender?.(hook);
  return React.createElement(
    'pre',
    null,
    JSON.stringify({
      sidebarCollapsed: hook.sidebarCollapsed,
      isPanelExpanded: hook.isPanelExpanded,
      panelWidth: hook.panelWidth,
      isToolsOpen: hook.isToolsOpen,
      leftDiscoveryTool: hook.leftDiscoveryTool,
    })
  );
}

/** Records every media query the hook asks matchMedia about. */
function installMatchMedia(
  dom: JSDOM,
  matches: boolean,
  queries: string[]
): void {
  dom.window.matchMedia = ((query: string) => {
    queries.push(query);
    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    };
  }) as unknown as typeof dom.window.matchMedia;
}

/**
 * Mounts a React root in a fresh jsdom and restores globals afterwards, so
 * tests cannot leak a window into one another (the SSR branch depends on
 * globalThis.window being absent).
 */
async function withDom(
  matches: boolean,
  fn: (ctx: {
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
    queries: string[];
  }) => Promise<void> | void
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/map',
  });
  const queries: string[] = [];
  installMatchMedia(dom, matches, queries);

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ container, mount, queries });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

/** Renders the probe and returns the parsed serialised state plus all hooks seen. */
async function capture(
  matches: boolean
): Promise<{ parsed: Record<string, unknown>; hooks: Array<ReturnType<typeof useMapChromeState>>; queries: string[] }> {
  const hooks: Array<ReturnType<typeof useMapChromeState>> = [];
  const queries: string[] = [];
  let parsed: Record<string, unknown> = {};
  await withDom(matches, async ({ container, mount, queries: seen }) => {
    await mount(React.createElement(Probe, { onRender: (h) => hooks.push(h) }));
    parsed = JSON.parse(container.textContent || 'null');
    queries.push(...seen);
  });
  return { parsed, hooks, queries };
}

describe('useMapChromeState (Slice 1, Stage 1 commit 1)', () => {
  it('renders the same initial values MapPage declared inline (wide viewport)', async () => {
    const { parsed, queries } = await capture(true);
    assert.deepStrictEqual(
      parsed,
      { ...EXPECTED_DEFAULTS, isPanelExpanded: true }
    );
    // The panel default must be decided by exactly the documented breakpoint.
    assert.deepStrictEqual(queries, [PANEL_QUERY]);
  });

  it('collapses the workspace panel on viewports below the 1024px slide-over threshold', async () => {
    const { parsed } = await capture(false);
    assert.equal(parsed.isPanelExpanded, false);
    assert.equal(parsed.sidebarCollapsed, false);
  });

  it('expands the panel when there is no window (SSR / pre-hydration)', () => {
    // Deliberately renders the boolean raw: renderToStaticMarkup escapes
    // JSON quotes to ", which would make this test about HTML escaping
    // rather than about the hook's no-window branch.
    const SsrProbe = () => {
      const { isPanelExpanded } = useMapChromeState();
      return React.createElement('pre', null, isPanelExpanded ? 'expanded' : 'collapsed');
    };

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    (globalThis as Record<string, unknown>).window = undefined;
    (globalThis as Record<string, unknown>).document = undefined;
    try {
      const html = renderToStaticMarkup(React.createElement(SsrProbe));
      assert.ok(
        html.includes('expanded'),
        `expected the SSR branch to default the panel expanded, got: ${html}`
      );
    } finally {
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
    }
  });

  it('returns exactly the ten members MapPage destructures', async () => {
    const { hooks } = await capture(true);
    assert.deepStrictEqual(
      Object.keys(hooks[0]).sort(),
      [
        'isPanelExpanded',
        'isToolsOpen',
        'leftDiscoveryTool',
        'panelWidth',
        'setIsPanelExpanded',
        'setIsToolsOpen',
        'setLeftDiscoveryTool',
        'setPanelWidth',
        'setSidebarCollapsed',
        'sidebarCollapsed',
      ]
    );
  });

  it('provides live setters that update the owning state only', async () => {
    let latest: ReturnType<typeof useMapChromeState> | undefined;
    await withDom(true, async ({ container, mount }) => {
      await mount(
        React.createElement(Probe, { onRender: (h) => { latest = h; } })
      );

      await act(async () => {
        latest!.setSidebarCollapsed(true);
      });
      assert.ok(
        (container.textContent || '').includes('"sidebarCollapsed":true'),
        `setSidebarCollapsed did not take effect: ${container.textContent}`
      );
      assert.ok(
        (container.textContent || '').includes('"isPanelExpanded":true'),
        'setSidebarCollapsed must not disturb the panel expansion default'
      );

      await act(async () => {
        latest!.setIsPanelExpanded(false);
      });
      assert.ok(
        (container.textContent || '').includes('"isPanelExpanded":false'),
        `setIsPanelExpanded did not take effect: ${container.textContent}`
      );

      await act(async () => {
        latest!.setPanelWidth(480);
      });
      assert.ok(
        (container.textContent || '').includes('"panelWidth":480'),
        `setPanelWidth did not take effect: ${container.textContent}`
      );

      await act(async () => {
        latest!.setIsToolsOpen(true);
      });
      assert.ok(
        (container.textContent || '').includes('"isToolsOpen":true'),
        `setIsToolsOpen did not take effect: ${container.textContent}`
      );

      await act(async () => {
        latest!.setLeftDiscoveryTool('bookmarks');
      });
      assert.ok(
        (container.textContent || '').includes('"leftDiscoveryTool":"bookmarks"'),
        `setLeftDiscoveryTool did not take effect: ${container.textContent}`
      );
    });
  });

  it('keeps every setter identity stable across re-renders', async () => {
    const { hooks } = await capture(true);
    // The probe re-rendered at least once; MapPage effects depend on stable
    // setter identity (mobile-sheet resize), so assert per-slot stability.
    const slots = [
      'setSidebarCollapsed',
      'setIsPanelExpanded',
      'setPanelWidth',
      'setIsToolsOpen',
      'setLeftDiscoveryTool',
    ] as const;
    for (const slot of slots) {
      for (let i = 1; i < hooks.length; i += 1) {
        assert.strictEqual(
          hooks[i][slot],
          hooks[0][slot],
          `${slot} identity changed between render ${i - 1} and ${i}`
        );
      }
    }
  });
});