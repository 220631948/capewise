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
import {
  useMapSessionBinding,
  parseMapUrlState,
  applyMapStateToSearchParams,
  buildMapShareUrl,
  resolveUrl3DViewTransition,
  shouldApplyDebouncedUrlSync,
} from '../useMapSessionBinding';

function Probe({ onRender }: { onRender?: (hook: ReturnType<typeof useMapSessionBinding>) => void }) {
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
    mount: (element: React.ReactElement, initialEntries?: string[]) => Promise<void>;
    localStorage: Storage;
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

  const mount = async (element: React.ReactElement, initialEntries?: string[]) => {
    await act(async () => {
      root.render(React.createElement(MemoryRouter, initialEntries ? { initialEntries } : null, element));
    });
  };

  try {
    await fn({ container, mount, localStorage: dom.window.localStorage });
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
      assert.strictEqual(typeof view.initialSession, 'object', 'initialSession is the read-only seed');
      assert.ok(Array.isArray(view.activeLayers), 'activeLayers is an array');
      assert.strictEqual(typeof view.setActiveLayersRaw, 'function', 'setActiveLayersRaw is a function');
      assert.strictEqual('setInitialSession' in view, false, 'initialSession has no setter (read-only seed)');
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
      const dom = (globalThis as Record<string, unknown>).window as { document: { querySelector: (s: string) => HTMLButtonElement | null } };
      await act(async () => {
        dom.document.querySelector('button')?.click();
      });

      const last = renders[renders.length - 1];
      assert.strictEqual(last.searchParams.get('erf'), '1029', 'setSearchParams must reach the live URL');
      // No identity assertion for setSearchParams: react-router recreates the
      // setter per render by design, and MapPage never lists it in any effect
      // dependency (verified), so identity was never load-bearing — the pure
      // move preserves that exact semantics.
      assert.strictEqual(last.activeLayers.length, 2, 'untouched slots keep defaults');
    });
  });

  it('hydrates valid lat, lng, z, layers, and base from URL, overriding localStorage and normalizing legacy IDs', async () => {
    await withRouterDom(async ({ mount, localStorage }) => {
      localStorage.setItem(
        'capewise_map_session_state',
        JSON.stringify({
          schemaVersion: 1,
          center: { lat: -33.9, lng: 18.4 },
          zoom: 12,
          activeLayers: ['erf_boundaries'],
          baseMap: 'streets',
        })
      );

      let captured: ReturnType<typeof useMapSessionBinding> | null = null;
      await mount(
        React.createElement(Probe, {
          onRender: (h) => {
            if (!captured) captured = h;
          },
        }),
        ['/app/map?lat=-33.9512&lng=18.4721&z=16.5&layers=wcgp-cadastre-vector,zoning_dms,suburb_boundaries&base=satellite']
      );

      assert.ok(captured);
      assert.deepStrictEqual(captured!.initialSession.center, { lat: -33.9512, lng: 18.4721 });
      assert.strictEqual(captured!.initialSession.zoom, 16.5);
      assert.strictEqual(captured!.initialSession.baseMap, 'satellite');
      assert.deepStrictEqual(captured!.activeLayers, ['erf_boundaries', 'zoning_dms', 'suburb_boundaries']);
      assert.deepStrictEqual(captured!.urlOverrides, {
        hasCamera: true,
        hasLayers: true,
        hasBaseMap: true,
      });
    });
  });

  it('ignores malformed, out-of-range, and Null Island URL parameters and caps layers to 5 canonical IDs', () => {
    const invalid = parseMapUrlState(
      new URLSearchParams('lat=NaN&lng=18.42&z=99&base=unknown_style')
    );
    assert.deepStrictEqual(invalid, {});

    const outOfRange = parseMapUrlState(
      new URLSearchParams('lat=89.5&lng=18.42&z=-1')
    );
    assert.deepStrictEqual(outOfRange, {});

    const nullIsland = parseMapUrlState(new URLSearchParams('lat=0&lng=0'));
    assert.strictEqual(nullIsland.center, undefined, 'Null Island [0, 0] must be rejected');

    const capped = parseMapUrlState(
      new URLSearchParams('layers=l1,l2,l3,l4,l5,l6,l7')
    );
    assert.deepStrictEqual(capped.activeLayers, ['l1', 'l2', 'l3', 'l4', 'l5']);
  });

  it('serializes map state to searchParams and share URL while preserving erf, tab, and location', () => {
    const existing = new URLSearchParams('erf=1029&tab=planning&location=claremont');
    const next = applyMapStateToSearchParams(existing, {
      lat: -33.9801234,
      lng: 18.4654321,
      zoom: 15.256,
      activeLayers: ['erf_boundaries', 'zoning_dms', 'erf_boundaries'],
      baseMap: 'hybrid',
    });

    assert.strictEqual(next.get('erf'), '1029');
    assert.strictEqual(next.get('tab'), 'planning');
    assert.strictEqual(next.get('location'), 'claremont');
    assert.strictEqual(next.get('lat'), '-33.98012');
    assert.strictEqual(next.get('lng'), '18.46543');
    assert.strictEqual(next.get('z'), '15.26');
    assert.strictEqual(next.get('layers'), 'erf_boundaries,zoning_dms');
    assert.strictEqual(next.get('base'), 'hybrid');

    const shareUrl = buildMapShareUrl('https://capewise.app', '/app/map', existing, {
      lat: -33.98012,
      lng: 18.46543,
      zoom: 15.25,
      activeLayers: ['erf_boundaries'],
      baseMap: 'satellite',
    });
    assert.ok(shareUrl.startsWith('https://capewise.app/app/map?'));
    assert.ok(shareUrl.includes('erf=1029'));
    assert.ok(shareUrl.includes('tab=planning'));
    assert.ok(shareUrl.includes('location=claremont'));
    assert.ok(shareUrl.includes('base=satellite'));
  });

  it('hydrates ?view=3d and ?viewpoint=table-mountain with satellite hybrid default and 3D camera seed', async () => {
    await withRouterDom(async ({ mount }) => {
      let captured: ReturnType<typeof useMapSessionBinding> | null = null;
      await mount(
        React.createElement(Probe, {
          onRender: (h) => {
            if (!captured) captured = h;
          },
        }),
        ['/app/map?view=3d&viewpoint=table-mountain']
      );

      assert.ok(captured);
      assert.strictEqual(captured!.initialIs3D, true);
      assert.strictEqual(captured!.initialViewpoint?.name, 'Table Mountain');
      assert.strictEqual(captured!.initialSession.baseMap, 'hybrid');
      assert.deepStrictEqual(captured!.initialSession.center, { lat: -33.9573, lng: 18.4241 });
      assert.strictEqual(captured!.initialSession.zoom, 13.5);
      assert.strictEqual(captured!.initialSession.pitch, 65);
      assert.strictEqual(captured!.initialSession.bearing, 320);

      const serialized3D = applyMapStateToSearchParams(new URLSearchParams('erf=1029'), {
        lat: -33.9573,
        lng: 18.4241,
        zoom: 13.5,
        activeLayers: ['erf_boundaries'],
        baseMap: 'hybrid',
        is3D: true,
      });
      assert.strictEqual(serialized3D.get('view'), '3d');
      assert.strictEqual(serialized3D.get('erf'), '1029');

      const serialized2D = applyMapStateToSearchParams(
        new URLSearchParams('view=3d&viewpoint=table-mountain&erf=1029'),
        {
          lat: -33.9573,
          lng: 18.4241,
          zoom: 13.5,
          activeLayers: ['erf_boundaries'],
          baseMap: 'hybrid',
          is3D: false,
        }
      );
      assert.strictEqual(serialized2D.get('view'), null);
      assert.strictEqual(serialized2D.get('viewpoint'), null);
      assert.strictEqual(serialized2D.get('erf'), '1029');
    });
  });

  it('resolves URL 3D/2D view transitions and guards stale debounced URL snapshots', () => {
    // Entering 3D from 2D URL
    assert.strictEqual(resolveUrl3DViewTransition(null, '3d', false), 'enter-3d');
    assert.strictEqual(resolveUrl3DViewTransition('2d', '3D', false), 'enter-3d');

    // Already in 3D URL -> no-op
    assert.strictEqual(resolveUrl3DViewTransition('3d', '3d', true), 'none');

    // Leaving view=3d via navigation (sidebar click or browser Back) while map is in 3D -> exit-3d
    assert.strictEqual(resolveUrl3DViewTransition('3d', null, true), 'exit-3d');
    assert.strictEqual(resolveUrl3DViewTransition('3d', '2d', true), 'exit-3d');

    // Leaving view=3d after in-map toggle already exited 3D -> no duplicate camera reset
    assert.strictEqual(resolveUrl3DViewTransition('3d', null, false), 'none');

    // User toggled 3D in-map before 500ms debounce wrote view=3d, while another param changes -> stay in 3D
    assert.strictEqual(resolveUrl3DViewTransition(null, null, true), 'none');

    // Debounced URL sync guard blocks stale is3D=true snapshot after navigation cleared 3D
    assert.strictEqual(shouldApplyDebouncedUrlSync(true, false), false);
    assert.strictEqual(shouldApplyDebouncedUrlSync(false, true), false);
    assert.strictEqual(shouldApplyDebouncedUrlSync(false, false), true);
    assert.strictEqual(shouldApplyDebouncedUrlSync(true, true), true);
    assert.strictEqual(shouldApplyDebouncedUrlSync(undefined, false), true);
  });
});