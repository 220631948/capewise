/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/useGisAgentShell.unit.test.ts
 * PURPOSE:
 *   Unit tests for useGisAgentShell — the Slice 1 Stage 1 extraction of the
 *   GIS-agent / spatial-builder shell state cluster out of MapPage.tsx.
 *   Proves the hook returns exactly the shape MapPage consumed, with the
 *   same initial values, live setters, and stable setter identity across
 *   re-renders.
 *
 * HARNESS: SSR for shape/initial values (no browser-only initialisers in
 *   this hook); the jsdom + createRoot + act pattern mirrored from
 *   src/pages/__tests__/RatesCalculatorPage.unit.test.ts for interaction.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { useGisAgentShell } from '../useGisAgentShell';

const EXPECTED_INITIAL = {
  pendingGisAgentQuery: null,
  showSpatialBuilder: false,
  showGisAgent: false,
  rightRailTab: 'agent',
  gisAgentState: null,
};

function Probe({ onRender }: { onRender?: (hook: ReturnType<typeof useGisAgentShell>) => void }) {
  const hook = useGisAgentShell();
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

describe('useGisAgentShell (Slice 1, Stage 1 commit 8)', () => {
  it('returns the same shape and initial values MapPage declared inline', () => {
    let captured: ReturnType<typeof useGisAgentShell> | null = null;
    renderToStaticMarkup(
      React.createElement(Probe, {
        onRender: (h) => {
          captured = h;
        },
      })
    );
    assert.ok(captured, 'probe must render');
    for (const [key, value] of Object.entries(EXPECTED_INITIAL)) {
      assert.deepStrictEqual(
        (captured as unknown as Record<string, unknown>)[key],
        value,
        `initial value mismatch: ${key}`
      );
    }
  });

  it('exposes all 10 members: 5 state slots + 5 setter functions', () => {
    let captured: ReturnType<typeof useGisAgentShell> | null = null;
    renderToStaticMarkup(
      React.createElement(Probe, {
        onRender: (h) => {
          captured = h;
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

  it('jsdom: setter updates state and setter identity stays stable across re-renders', async () => {
    await withDom(async ({ container, mount }) => {
      const renders: Array<ReturnType<typeof useGisAgentShell>> = [];

      const Harness = () => {
        const hook = useGisAgentShell();
        renders.push(hook);
        return React.createElement('button', { onClick: () => hook.setShowGisAgent(true) }, 'open');
      };

      await mount(React.createElement(Harness));
      await act(async () => {
        (container.querySelector('button') as HTMLButtonElement).click();
      });

      const last = renders[renders.length - 1];
      assert.ok(renders.length >= 2, 'state change must trigger a re-render');
      assert.strictEqual(last.showGisAgent, true, 'setShowGisAgent(true) must reach state');
      assert.strictEqual(
        renders[0].setShowGisAgent,
        renders[renders.length - 1].setShowGisAgent,
        'setter identity must stay stable across renders'
      );
      assert.strictEqual(last.showSpatialBuilder, false, 'untouched slots keep defaults');
      assert.strictEqual(last.rightRailTab, 'agent', 'untouched slots keep defaults');
    });
  });
});
