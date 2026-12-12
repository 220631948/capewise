/**
 * ============================================================
 * FILE: src/components/map/__tests__/AddressPointLayer.hooksOrder.unit.test.tsx
 * PURPOSE:
 *   Regression gate for React error #310 ("Rendered more hooks than during
 *   the previous render") in the clustered GeoJSON map layers. Both
 *   AddressPointLayer and SuburbBoundaryLayer used to call useMemo/useEffect
 *   AFTER a conditional `return null`, so the render where fetched data first
 *   arrived crashed the whole map subtree (observed live: MapErrorBoundary
 *   "Something went wrong" on /app/map when address_points resolved data).
 *
 * RESPONSIBILITIES:
 *   - Render each layer with visible=true and a fetch that resolves one
 *     feature; assert the post-fetch render does NOT throw a hooks error.
 *   - Render each layer with a fetch that resolves zero features; assert the
 *     empty path renders null without throwing.
 *
 * HARNESS: jsdom + createRoot + act, mirrored from
 *   src/components/map/__tests__/MapLegend.unit.test.ts. globalThis.fetch is
 *   stubbed so queryCctStreetAddressNumbers / queryAllCctSuburbWardsGeoJson
 *   resolve locally through the /api/proxy client path.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import AddressPointLayer from '../AddressPointLayer';
import SuburbBoundaryLayer from '../SuburbBoundaryLayer';

const HOOKS_ERROR = /more hooks|hook order|#310/i;

function geojsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

const ONE_ADDRESS_POINT = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
      properties: { OBJECTID: 1, FULL_ADR: '1 Test Road', OFC_SBRB_NAME: 'Cape Town' },
    },
  ],
};

const ONE_WARD = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4, -33.9],
            [18.5, -33.9],
            [18.5, -34.0],
            [18.4, -34.0],
            [18.4, -33.9],
          ],
        ],
      },
      properties: { OBJECTID: 42, WARD_NAME: 'Ward 42', WARD_CODE: '101' },
    },
  ],
};

interface DomHarness {
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  flush: () => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: g.fetch,
    getComputedStyle: g.getComputedStyle,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const h: DomHarness = {
    container,
    mount: async (element) => {
      await act(async () => {
        root.render(element);
      });
    },
    flush: async () => {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 25));
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };

  try {
    await fn(h);
  } finally {
    await h.unmount().catch(() => {});
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.fetch = prev.fetch;
    g.getComputedStyle = prev.getComputedStyle;
    dom.window.close();
  }
}

function stubFetch(body: unknown) {
  (globalThis as Record<string, unknown>).fetch = async () => geojsonResponse(body);
}

describe('map layer hook order (React #310 regression)', () => {
  beforeEach(() => {});
  afterEach(() => {});

  it('AddressPointLayer: populated fetch does not throw a hooks error', async () => {
    stubFetch(ONE_ADDRESS_POINT);
    await withDom(async ({ mount, flush }) => {
      let thrown: unknown = null;
      try {
        await mount(
          React.createElement(AddressPointLayer, {
            visible: true,
            center: [18.4241, -33.9249],
            radiusM: 2000,
          })
        );
        await flush();
        await flush();
      } catch (err) {
        thrown = err;
      }
      // A missing Map provider makes <Source> throw a map-context error in
      // jsdom; that artifact is fine. A hooks-order error is the regression.
      assert.ok(
        !(thrown instanceof Error && HOOKS_ERROR.test(thrown.message)),
        `hooks-order regression: ${thrown instanceof Error ? thrown.message : thrown}`
      );
    });
  });

  it('AddressPointLayer: empty fetch renders null without throwing', async () => {
    stubFetch({ type: 'FeatureCollection', features: [] });
    await withDom(async ({ container, mount, flush }) => {
      await mount(
        React.createElement(AddressPointLayer, {
          visible: true,
          center: [18.4241, -33.9249],
          radiusM: 2000,
        })
      );
      await flush();
      assert.strictEqual(container.innerHTML, '');
    });
  });

  it('SuburbBoundaryLayer: populated fetch does not throw a hooks error', async () => {
    stubFetch(ONE_WARD);
    await withDom(async ({ mount, flush }) => {
      let thrown: unknown = null;
      try {
        await mount(React.createElement(SuburbBoundaryLayer, { visible: true }));
        await flush();
        await flush();
      } catch (err) {
        thrown = err;
      }
      assert.ok(
        !(thrown instanceof Error && HOOKS_ERROR.test(thrown.message)),
        `must not be a hooks-order error, got: ${thrown instanceof Error ? thrown.message : thrown}`
      );
    });
  });

  it('SuburbBoundaryLayer: empty fetch renders null without throwing', async () => {
    stubFetch({ type: 'FeatureCollection', features: [] });
    await withDom(async ({ container, mount, flush }) => {
      await mount(React.createElement(SuburbBoundaryLayer, { visible: true }));
      await flush();
      assert.strictEqual(container.innerHTML, '');
    });
  });
});
