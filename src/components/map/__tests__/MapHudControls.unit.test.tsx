/**
 * ============================================================
 * FILE: src/components/map/__tests__/MapHudControls.unit.test.tsx
 * PURPOSE:
 *   Unit and contract tests for the semantic-token React HUD map controls
 *   (MapAttributionHud, MapScaleBarHud, MapNavigationHud) and pure spatial
 *   helpers (extractStyleAttributions, parseAttributionHtml, computeGeodesicScale).
 *
 * RESPONSIBILITIES:
 *   - Verify dynamic attribution extraction from active MapLibre style sources
 *     and TileJSON sourceCaches, with deduplication and fallback support
 *   - Verify safe HTML attribution link parsing (blocks javascript: URLs)
 *   - Verify geodesic metric scale calculation accuracy across latitudes and zooms
 *   - Verify 44px touch targets, ARIA labels, focus-ring classes, and pan auto-fade
 *   - Verify native MapLibre control imports are removed from MapViewportModule,
 *     MapCanvas, CoreMapViewer, and Map3DPage
 *
 * ARCHITECTURE ROLE:
 *   Node test runner unit suite for src/components/map/MapHudControls.tsx.
 * ============================================================
 */

import { register } from 'node:module';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

const MOCK_MAP_KEY = '__MAP_HUD_CONTROLS_TEST_MAP__';
const MOCK_REACT_MAP_GL_URL = new URL('./__mock_hud_react_map_gl__.mjs', import.meta.url).href;

const HUD_STUB_LOADER =
  'data:text/javascript,' +
  encodeURIComponent(`
    const MOCK_URL = ${JSON.stringify(MOCK_REACT_MAP_GL_URL)};
    export async function resolve(specifier, context, nextResolve) {
      if (specifier === 'react-map-gl/maplibre') {
        return { url: MOCK_URL, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    }
    export async function load(url, context, nextLoad) {
      if (url.endsWith('.css')) {
        return { format: 'module', shortCircuit: true, source: 'export default {};' };
      }
      if (url === MOCK_URL) {
        return {
          format: 'module',
          shortCircuit: true,
          source: \`
            export function useMap() {
              const m = globalThis['${MOCK_MAP_KEY}'];
              return m ? { current: m } : {};
            }
          \`,
        };
      }
      return nextLoad(url, context);
    }
  `);

register(HUD_STUB_LOADER);

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');

interface MockMapController {
  map: {
    getStyle: () => { sources: Record<string, { attribution?: string }> };
    getZoom: () => number;
    getCenter: () => { lat: number; lng: number };
    getBearing: () => number;
    getPitch: () => number;
    easeTo: (opts: Record<string, unknown>) => void;
    flyTo: (opts: Record<string, unknown>) => void;
    on: (event: string, cb: () => void) => void;
    off: (event: string, cb: () => void) => void;
  };
  easeToCalls: Array<Record<string, unknown>>;
  setSources: (sources: Record<string, { attribution?: string }>) => void;
  setCamera: (next: { zoom?: number; lat?: number; lng?: number; bearing?: number; pitch?: number }) => void;
  emit: (event: string) => void;
}

function createMockMapController(): MockMapController {
  let sources: Record<string, { attribution?: string }> = {
    basemap: { attribution: '© Esri, Maxar, Earthstar Geographics' },
  };
  let zoom = 14;
  let lat = -33.9249;
  let lng = 18.4241;
  let bearing = 0;
  let pitch = 0;
  const listeners = new Map<string, Set<() => void>>();
  const easeToCalls: Array<Record<string, unknown>> = [];

  const emit = (event: string) => {
    const set = listeners.get(event);
    if (!set) return;
    for (const cb of set) cb();
  };

  return {
    easeToCalls,
    setSources: (next) => {
      sources = next;
      emit('styledata');
    },
    setCamera: (next) => {
      if (typeof next.zoom === 'number') zoom = next.zoom;
      if (typeof next.lat === 'number') lat = next.lat;
      if (typeof next.lng === 'number') lng = next.lng;
      if (typeof next.bearing === 'number') bearing = next.bearing;
      if (typeof next.pitch === 'number') pitch = next.pitch;
      emit('move');
    },
    emit,
    map: {
      getStyle: () => ({ sources }),
      getZoom: () => zoom,
      getCenter: () => ({ lat, lng }),
      getBearing: () => bearing,
      getPitch: () => pitch,
      easeTo: (opts) => {
        easeToCalls.push(opts);
        if (typeof opts.zoom === 'number') zoom = opts.zoom;
        if (typeof opts.bearing === 'number') bearing = opts.bearing;
        if (typeof opts.pitch === 'number') pitch = opts.pitch;
      },
      flyTo: () => {},
      on: (event, cb) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(cb);
      },
      off: (event, cb) => {
        listeners.get(event)?.delete(cb);
      },
    },
  };
}

async function withDom(
  controller: MockMapController | null,
  fn: (ctx: {
    container: HTMLElement;
    render: (el: React.ReactElement) => Promise<void>;
  }) => Promise<void>,
) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    mockMap: g[MOCK_MAP_KEY],
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g[MOCK_MAP_KEY] = controller?.map ?? null;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await fn({
      container,
      render: async (el) => {
        await act(async () => {
          root.render(el);
        });
      },
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.Node = prev.Node;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    g[MOCK_MAP_KEY] = prev.mockMap;
    dom.window.close();
  }
}

describe('MapHudControls pure helpers & semantic React HUD components', () => {
  it('extractStyleAttributions reads style sources + sourceCaches and deduplicates credits', async () => {
    const { extractStyleAttributions } = await import('../MapHudControls');
    const mockMap = {
      getStyle: () => ({
        sources: {
          base: { attribution: '© Esri, Maxar, Earthstar Geographics' },
          labels: { attribution: '© Esri, Maxar, Earthstar Geographics' },
          cadastre: { attribution: '© City of Cape Town' },
        },
      }),
      style: {
        sourceCaches: {
          osm: {
            _source: {
              attribution: '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>',
            },
          },
        },
      },
    };

    const credits = extractStyleAttributions(mockMap);
    assert.deepStrictEqual(credits, [
      '© Esri, Maxar, Earthstar Geographics',
      '© City of Cape Town',
      '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a>',
    ]);
  });

  it('parseAttributionHtml converts safe http(s) links and neutralizes unsafe protocols', async () => {
    const { parseAttributionHtml } = await import('../MapHudControls');
    const safe = parseAttributionHtml(
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    );
    assert.deepStrictEqual(safe, [
      { type: 'text', text: '© ' },
      { type: 'link', text: 'OpenStreetMap', href: 'https://www.openstreetmap.org/copyright' },
      { type: 'text', text: ' contributors' },
    ]);

    const unsafe = parseAttributionHtml('<a href="javascript:alert(1)">BadLink</a>');
    assert.deepStrictEqual(unsafe, [{ type: 'text', text: 'BadLink' }]);

    // Single-pass entity decoding must not double-unescape &amp;lt; into <
    const doubleEncoded = parseAttributionHtml('A &amp;lt; B &amp; C');
    assert.deepStrictEqual(doubleEncoded, [{ type: 'text', text: 'A &lt; B & C' }]);

    // Nested/malformed tags must not leave raw HTML tags in output
    const nestedTags = parseAttributionHtml('Before <scr<script>ipt>After <unclosed');
    assert.strictEqual(nestedTags.length, 1);
    assert.strictEqual(nestedTags[0].type, 'text');
    assert.ok(!nestedTags[0].text.includes('<script'));
    assert.ok(!nestedTags[0].text.includes('<'));
    assert.ok(!nestedTags[0].text.includes('>'));
  });

  it('computeGeodesicScale matches Web Mercator metric scale across zoom and latitude', async () => {
    const { computeGeodesicScale } = await import('../MapHudControls');

    // Cape Town (-33.9249) at zoom 14, maxWidth 180 -> ~713m max -> rounds to 500 m
    const capeTownZ14 = computeGeodesicScale(14, -33.9249, 180);
    assert.strictEqual(capeTownZ14.distanceMeters, 500);
    assert.strictEqual(capeTownZ14.label, '500 m');
    assert.ok(capeTownZ14.widthPx >= 115 && capeTownZ14.widthPx <= 135);

    // Zoomed out to zoom 10 -> kilometers
    const capeTownZ10 = computeGeodesicScale(10, -33.9249, 180);
    assert.strictEqual(capeTownZ10.distanceMeters, 10000);
    assert.strictEqual(capeTownZ10.label, '10 km');

    // Higher latitude has smaller ground resolution per pixel than equator
    const equatorZ12 = computeGeodesicScale(12, 0, 180);
    const highLatZ12 = computeGeodesicScale(12, -60, 180);
    assert.ok(highLatZ12.distanceMeters <= equatorZ12.distanceMeters);
  });

  it('MapAttributionHud updates dynamically on basemap style switches and fades when isMapMoving', async () => {
    const { MapAttributionHud } = await import('../MapHudControls');
    const controller = createMockMapController();

    await withDom(controller, async ({ container, render }) => {
      await render(React.createElement(MapAttributionHud, { isMapMoving: false }));
      const hud = container.querySelector('[data-overlay-id="map-attribution-hud"]');
      assert.ok(hud);
      assert.match(hud.textContent ?? '', /Esri, Maxar, Earthstar Geographics/);
      assert.match(hud.className, /opacity-100/);

      // Switch basemap to OpenTopoMap
      await act(async () => {
        controller.setSources({
          terrain: { attribution: '© OpenTopoMap (CC-BY-SA)' },
        });
      });
      assert.match(hud.textContent ?? '', /OpenTopoMap \(CC-BY-SA\)/);

      // Verify pan auto-fade when isMapMoving is true
      await render(React.createElement(MapAttributionHud, { isMapMoving: true }));
      assert.match(hud.className, /opacity-30/);
      assert.match(hud.className, /pointer-events-none/);
    });
  });

  it('MapScaleBarHud updates dynamically on map zoom and pan events', async () => {
    const { MapScaleBarHud } = await import('../MapHudControls');
    const controller = createMockMapController();

    await withDom(controller, async ({ container, render }) => {
      await render(React.createElement(MapScaleBarHud, { maxWidth: 180 }));
      const hud = container.querySelector('[data-overlay-id="map-scale-hud"]');
      assert.ok(hud);
      assert.strictEqual(hud.textContent, '500 m');

      await act(async () => {
        controller.setCamera({ zoom: 11 });
      });
      assert.strictEqual(hud.textContent, '5 km');
    });
  });

  it('MapNavigationHud renders >=44px accessible controls and drives MapLibre easeTo', async () => {
    const { MapNavigationHud } = await import('../MapHudControls');
    const controller = createMockMapController();

    await withDom(controller, async ({ container, render }) => {
      await render(
        React.createElement(MapNavigationHud, {
          showZoom: true,
          showCompass: true,
          showGeolocate: true,
          showFullscreen: true,
        }),
      );

      const zoomIn = container.querySelector('button[aria-label="Zoom in"]') as HTMLButtonElement | null;
      const zoomOut = container.querySelector('button[aria-label="Zoom out"]') as HTMLButtonElement | null;
      const compass = container.querySelector('button[aria-label*="north" i]') as HTMLButtonElement | null;
      assert.ok(zoomIn && zoomOut && compass);
      assert.match(zoomIn.className, /min-h-\[44px\]/);
      assert.match(zoomIn.className, /min-w-\[44px\]/);
      assert.match(zoomIn.className, /focus-visible:outline-\[var\(--focus-ring\)\]/);

      await act(async () => {
        zoomIn.click();
      });
      assert.strictEqual(controller.easeToCalls[controller.easeToCalls.length - 1].zoom, 15);

      await act(async () => {
        zoomOut.click();
      });
      assert.strictEqual(controller.easeToCalls[controller.easeToCalls.length - 1].zoom, 14);

      await act(async () => {
        compass.click();
      });
      const resetCall = controller.easeToCalls[controller.easeToCalls.length - 1];
      assert.strictEqual(resetCall.bearing, 0);
      assert.strictEqual(resetCall.pitch, 0);
    });
  });

  it('disables native MapLibre chrome imports across MapViewportModule, MapCanvas, CoreMapViewer, and Map3DPage', () => {
    const files = [
      'src/components/map/MapViewportModule.tsx',
      'src/components/map/MapCanvas.tsx',
      'src/components/map/CoreMapViewer.tsx',
      'src/pages/app/Map3DPage.tsx',
    ];
    for (const rel of files) {
      const source = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      assert.doesNotMatch(
        source,
        /import\s+[^;]*\b(AttributionControl|ScaleControl|NavigationControl|GeolocateControl|FullscreenControl)\b/,
        `${rel} must not import native MapLibre DOM controls`,
      );
      assert.doesNotMatch(
        source,
        /<(AttributionControl|ScaleControl|NavigationControl|GeolocateControl|FullscreenControl)\b/,
        `${rel} must not render native MapLibre DOM controls`,
      );
    }

    const popupSource = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/map/FeaturePopup.tsx'),
      'utf8',
    );
    assert.match(popupSource, /closeButton=\{false\}/);
    assert.match(popupSource, /capewise-map-popup/);
    assert.match(popupSource, /aria-label="Close parcel popup"/);
  });
});
