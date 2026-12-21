/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/useSuburbIntelligence.unit.test.ts
 * PURPOSE:
 *   Unit tests for useSuburbIntelligence — the Slice 1 Stage 1 extraction
 *   of the suburb-intelligence state cluster out of MapPage.tsx. Proves
 *   the hook returns exactly the shape MapPage consumed, with the same
 *   initial values (including the two TRUE defaults), live setters, and
 *   stable setter identity across re-renders.
 *
 * HARNESS: jsdom only — the webglAvailable initialiser probes
 * `isWebGL2Available()` (browser-only), so SSR would be a different code
 * path. jsdom + createRoot + act mirrored from
 * src/pages/__tests__/RatesCalculatorPage.unit.test.ts; rendered values are
 * read from textContent, not serialized HTML.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { useSuburbIntelligence } from '../useSuburbIntelligence';

const EXPECTED_INITIAL = {
  suburbs: [] as unknown[],
  isSuburbsLoading: false,
  suburbsError: null,
  suburbMapMetric: 'medianValueZar',
  showSuburbChoropleth: false,
  showPriceHeatmap: false,
  showProjectPulse: true,
  showSuburbScan: true,
  suburbChoroplethMetric: 'medianValueZar',
  suburbChoroplethFeatures: [] as unknown[],
  suburbChoroplethError: null,
  suburbChoroplethLoading: false,
  showMarketChat: false,
  webglAvailable: false,
  crimeCategory: 'burglary',
};

function Probe({
  onRender,
}: {
  onRender?: (hook: ReturnType<typeof useSuburbIntelligence>) => void;
}) {
  const hook = useSuburbIntelligence();
  onRender?.(hook);
  return React.createElement('pre', null, JSON.stringify(hook));
}

/** Mounts a React root in a fresh jsdom and restores globals afterwards. */
async function withDom(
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

describe('useSuburbIntelligence (Slice 1, Stage 1 commit 4)', () => {
  it('renders the same initial values MapPage declared inline', async () => {
    await withDom(async ({ container, mount }) => {
      await mount(React.createElement(Probe));
      const parsed = JSON.parse(container.textContent || 'null');
      for (const [key, value] of Object.entries(EXPECTED_INITIAL)) {
        assert.deepStrictEqual(parsed[key], value, `initial value mismatch: ${key}`);
      }
    });
  });

  it('exposes all 30 members: 15 state slots + 15 setter functions', async () => {
    await withDom(async ({ mount }) => {
      let captured: ReturnType<typeof useSuburbIntelligence> | null = null;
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
      const renders: Array<ReturnType<typeof useSuburbIntelligence>> = [];

      const Harness = () => {
        const hook = useSuburbIntelligence();
        renders.push(hook);
        return React.createElement(
          'button',
          { onClick: () => hook.setShowSuburbScan(false) },
          'toggle'
        );
      };

      await mount(React.createElement(Harness));
      await act(async () => {
        (container.querySelector('button') as HTMLButtonElement).click();
      });

      const last = renders[renders.length - 1];
      assert.ok(renders.length >= 2, 'state change must trigger a re-render');
      assert.strictEqual(last.showSuburbScan, false, 'setShowSuburbScan(false) must reach state');
      assert.strictEqual(
        renders[0].setShowSuburbScan,
        renders[renders.length - 1].setShowSuburbScan,
        'setter identity must stay stable across renders'
      );
      assert.strictEqual(last.showProjectPulse, true, 'untouched slots keep defaults');
      assert.strictEqual(
        last.suburbChoroplethMetric,
        'medianValueZar',
        'untouched slots keep defaults'
      );
    });
  });
});
