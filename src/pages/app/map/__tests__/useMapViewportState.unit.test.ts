/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/useMapViewportState.unit.test.ts
 * PURPOSE:
 *   Unit tests for useMapViewportState — the Slice 1 Stage 1 extraction of
 *   the viewport + map-preference state cluster out of MapPage.tsx. Proves
 *   the hook returns exactly the shape MapPage consumed, seeds the camera
 *   from its session-seed input (with the Cape Town fallback), keeps live
 *   setters, and holds setter identity across re-renders.
 *
 * HARNESS: SSR for shape/initial values (the only input is a plain seed
 *   object); the jsdom + createRoot + act pattern mirrored from
 *   src/pages/__tests__/RatesCalculatorPage.unit.test.ts for interaction.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { useMapViewportState, INITIAL_VIEW_STATE } from '../useMapViewportState';
import type { MapSessionSeed } from '../useMapSessionBinding';

const SEED: MapSessionSeed = {
  center: { lng: 18.5, lat: -34.0 },
  zoom: 15,
  pitch: 10,
  bearing: 20,
};

const EXPECTED_INITIAL = {
  viewState: { longitude: 18.5, latitude: -34.0, zoom: 15, pitch: 10, bearing: 20 },
  viewportBBox: null,
  mapTheme: 'analyst-neutral',
  layerOpacities: {},
  showHillshade: false,
  projectMaskGeoJson: null,
  historicalYear: null,
  isTimeSeriesOpen: false,
  timeSeriesMode: 'all',
  timeSeriesFilterStrategy: 'exact',
  layerPanelOpen: false,
  selectedLayerId: null,
  filterPanelOpen: false,
};

function Probe({
  seed,
  onRender,
}: {
  seed: MapSessionSeed;
  onRender?: (hook: ReturnType<typeof useMapViewportState>) => void;
}) {
  const hook = useMapViewportState(seed);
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

describe('useMapViewportState (Slice 1, Stage 1 commit 10)', () => {
  it('returns the same shape and initial values MapPage declared inline', () => {
    let captured: ReturnType<typeof useMapViewportState> | null = null;
    renderToStaticMarkup(
      React.createElement(Probe, {
        seed: SEED,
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

  it('falls back to the Cape Town INITIAL_VIEW_STATE when the seed omits camera fields', () => {
    let captured: ReturnType<typeof useMapViewportState> | null = null;
    const sparseSeed = {
      center: { lng: INITIAL_VIEW_STATE.longitude, lat: INITIAL_VIEW_STATE.latitude },
      zoom: INITIAL_VIEW_STATE.zoom,
    } as MapSessionSeed;
    renderToStaticMarkup(
      React.createElement(Probe, {
        seed: sparseSeed,
        onRender: (h) => {
          captured = h;
        },
      })
    );
    assert.ok(captured, 'probe must render');
    assert.deepStrictEqual(captured.viewState, {
      longitude: INITIAL_VIEW_STATE.longitude,
      latitude: INITIAL_VIEW_STATE.latitude,
      zoom: INITIAL_VIEW_STATE.zoom,
      pitch: 0,
      bearing: 0,
    });
  });

  it('exposes all 26 members: 13 state slots + 13 setter functions', () => {
    let captured: ReturnType<typeof useMapViewportState> | null = null;
    renderToStaticMarkup(
      React.createElement(Probe, {
        seed: SEED,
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
      const renders: Array<ReturnType<typeof useMapViewportState>> = [];

      const Harness = () => {
        const hook = useMapViewportState(SEED);
        renders.push(hook);
        return React.createElement('button', { onClick: () => hook.setMapTheme('muted') }, 'theme');
      };

      await mount(React.createElement(Harness));
      await act(async () => {
        (container.querySelector('button') as HTMLButtonElement).click();
      });

      const last = renders[renders.length - 1];
      assert.ok(renders.length >= 2, 'state change must trigger a re-render');
      assert.strictEqual(last.mapTheme, 'muted', "setMapTheme('muted') must reach state");
      assert.strictEqual(
        renders[0].setViewState,
        renders[renders.length - 1].setViewState,
        'setter identity must stay stable across renders'
      );
      assert.deepStrictEqual(
        last.viewState,
        EXPECTED_INITIAL.viewState,
        'untouched slots keep defaults'
      );
      assert.strictEqual(last.selectedLayerId, null, 'untouched slots keep defaults');
    });
  });
});
