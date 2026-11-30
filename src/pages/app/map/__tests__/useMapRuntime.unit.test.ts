/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/useMapRuntime.unit.test.ts
 * PURPOSE:
 *   Unit tests for useMapRuntime — the Slice 1 Stage 1 extraction of the
 *   map runtime + lifecycle state cluster out of MapPage.tsx. Proves the
 *   hook returns exactly the shape MapPage consumed, with the same initial
 *   values, live setters, and stable setter identity across re-renders.
 *
 * HARNESS: jsdom only — the mapsAuthError initialiser reads
 * `window.googleMapsAuthFailed` (browser-only, preserved verbatim), so SSR
 * would throw. jsdom + createRoot + act mirrored from
 * src/pages/__tests__/RatesCalculatorPage.unit.test.ts; rendered values are
 * read from textContent, not serialized HTML (SSR escapes quotes).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { useMapRuntime } from '../useMapRuntime';

const EXPECTED_INITIAL = {
  showCrosshair: false,
  isMapMoving: false,
  mapsAuthError: false,
  canMountMap: false,
  mapViewportBundle: null,
  mapViewportLoadError: false,
  mapViewportRetryCount: 0,
  isMapLoading: false,
  isMapReady: false,
  is3DMap: false,
  activeHeatmapMode: 'none',
};

function Probe({ onRender }: { onRender?: (hook: ReturnType<typeof useMapRuntime>) => void }) {
  const hook = useMapRuntime();
  onRender?.(hook);
  return React.createElement('pre', null, JSON.stringify(hook));
}

/** Mounts a React root in a fresh jsdom and restores globals afterwards. */
async function withDom(
  fn: (ctx: { container: HTMLElement; mount: (element: React.ReactElement) => Promise<void> }) => Promise<void> | void
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/map',
  });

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
    await fn({ container, mount });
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

describe('useMapRuntime (Slice 1, Stage 1 commit 3)', () => {
  it('renders the same initial values MapPage declared inline', async () => {
    await withDom(async ({ container, mount }) => {
      await mount(React.createElement(Probe));
      const parsed = JSON.parse(container.textContent || 'null');
      for (const [key, value] of Object.entries(EXPECTED_INITIAL)) {
        assert.deepStrictEqual(parsed[key], value, `initial value mismatch: ${key}`);
      }
    });
  });

  it('exposes all 22 members: 11 state slots + 11 setter functions', async () => {
    await withDom(async ({ mount }) => {
      let captured: ReturnType<typeof useMapRuntime> | null = null;
      await mount(
        React.createElement(Probe, {
          onRender: (h) => {
            if (!captured) captured = h;
          },
        })
      );
      assert.ok(captured, 'probe must render');
      for (const key of Object.keys(EXPECTED_INITIAL)) {
        assert.ok(key in captured, `missing state slot: ${key}`);
        const setter = `set${key[0].toUpperCase()}${key.slice(1)}`;
        assert.strictEqual(
          typeof (captured as unknown as Record<string, unknown>)[setter],
          'function',
          `missing setter: ${setter}`
        );
      }
    });
  });

  it('jsdom: setter updates state and setter identity stays stable across re-renders', async () => {
    await withDom(async ({ container, mount }) => {
      const renders: Array<ReturnType<typeof useMapRuntime>> = [];

      const Harness = () => {
        const hook = useMapRuntime();
        renders.push(hook);
        return React.createElement(
          'button',
          { onClick: () => hook.setCanMountMap(true) },
          'mount'
        );
      };

      await mount(React.createElement(Harness));
      await act(async () => {
        (container.querySelector('button') as HTMLButtonElement).click();
      });

      const last = renders[renders.length - 1];
      assert.ok(renders.length >= 2, 'state change must trigger a re-render');
      assert.strictEqual(last.canMountMap, true, 'setCanMountMap(true) must reach state');
      assert.strictEqual(
        renders[0].setCanMountMap,
        renders[renders.length - 1].setCanMountMap,
        'setter identity must stay stable across renders'
      );
      assert.strictEqual(last.activeHeatmapMode, 'none', 'untouched slots keep defaults');
      assert.strictEqual(last.mapViewportRetryCount, 0, 'untouched slots keep defaults');
    });
  });
});