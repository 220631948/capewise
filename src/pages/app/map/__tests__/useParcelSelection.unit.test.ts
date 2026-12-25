/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/useParcelSelection.unit.test.ts
 * PURPOSE:
 *   Unit tests for useParcelSelection — the Slice 1 Stage 1 extraction of
 *   the parcel-selection and property-drawer state cluster out of
 *   MapPage.tsx. Proves the hook returns exactly the shape MapPage
 *   consumed, with the same initial values, live setters, and stable
 *   setter identity across re-renders.
 *
 * HARNESS: SSR (renderToStaticMarkup) for the member-shape capture; the
 * jsdom + createRoot + act pattern mirrored from
 * src/pages/__tests__/RatesCalculatorPage.unit.test.ts for rendered values
 * and interaction (textContent, not serialized HTML — SSR escapes quotes).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { useParcelSelection } from '../useParcelSelection';

const EXPECTED_INITIAL = {
  drawerOpen: false,
  selectedErf: null,
  popupInfo: null,
  assembledParcels: [] as unknown[],
  is3dEnvelopeActive: false,
  is3dSetbacksActive: false,
  envelopeScenario: null,
  rightDrawerTab: 'overview',
  drawerMounted: false,
  isFetchingFeature: false,
};

function Probe({ onRender }: { onRender?: (hook: ReturnType<typeof useParcelSelection>) => void }) {
  const hook = useParcelSelection();
  onRender?.(hook);
  return React.createElement(
    'pre',
    null,
    JSON.stringify({
      drawerOpen: hook.drawerOpen,
      selectedErf: hook.selectedErf,
      popupInfo: hook.popupInfo,
      assembledParcels: hook.assembledParcels,
      is3dEnvelopeActive: hook.is3dEnvelopeActive,
      is3dSetbacksActive: hook.is3dSetbacksActive,
      envelopeScenario: hook.envelopeScenario,
      rightDrawerTab: hook.rightDrawerTab,
      drawerMounted: hook.drawerMounted,
      isFetchingFeature: hook.isFetchingFeature,
    })
  );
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

describe('useParcelSelection (Slice 1, Stage 1 commit 2)', () => {
  it('renders the same initial values MapPage declared inline', async () => {
    await withDom(async ({ container, mount }) => {
      await mount(React.createElement(Probe));
      const parsed = JSON.parse(container.textContent || 'null');
      assert.deepStrictEqual(parsed, EXPECTED_INITIAL);
    });
  });

  it('exposes all 20 members: 10 state slots + 10 setter functions (hover state moved to mapHoverStore)', () => {
    let captured: ReturnType<typeof useParcelSelection> | null = null;
    renderToStaticMarkup(
      React.createElement(Probe, {
        onRender: (h) => {
          captured = h;
        },
      })
    );
    assert.ok(captured, 'probe must render');
    assert.strictEqual(
      'hoveredFeature' in captured,
      false,
      'hoveredFeature must live in mapHoverStore'
    );
    assert.strictEqual(
      'hoveredParcel' in captured,
      false,
      'hoveredParcel must live in mapHoverStore'
    );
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
      const renders: Array<ReturnType<typeof useParcelSelection>> = [];

      const Harness = () => {
        const hook = useParcelSelection();
        renders.push(hook);
        return React.createElement('button', { onClick: () => hook.setDrawerOpen(true) }, 'open');
      };

      await mount(React.createElement(Harness));
      await act(async () => {
        (container.querySelector('button') as HTMLButtonElement).click();
      });

      const last = renders[renders.length - 1];
      assert.ok(renders.length >= 2, 'state change must trigger a re-render');
      assert.strictEqual(last.drawerOpen, true, 'setDrawerOpen(true) must reach state');
      assert.strictEqual(
        renders[0].setDrawerOpen,
        renders[renders.length - 1].setDrawerOpen,
        'setter identity must stay stable across renders'
      );
      assert.deepStrictEqual(
        last.assembledParcels,
        [],
        'assembly stays empty — untouched slots keep defaults'
      );
      assert.strictEqual(last.rightDrawerTab, 'overview', 'untouched slots keep defaults');
    });
  });
});
