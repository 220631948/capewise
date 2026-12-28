/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/map3dControls.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying unified 3D terrain lifecycle gating, split DEM
 *   sources, maxPitch propagation, Reset North 3D state consistency,
 *   token-driven 3D building/sky/light specs, and the 3D view controls popover.
 *
 * RESPONSIBILITIES:
 *   - Test resolveTerrainSpecification gating on isMapReady and DEM mount
 *   - Test MapViewportModule maxPitch propagation (default 75 > 65° Table Mountain)
 *   - Test computeResetNorthCamera preserving 3D pitch or exiting 3D cleanly
 *   - Test build3DBuildingsPaint, buildHillshadePaint, build3DSkySpecification,
 *     and build3DLightSpecification runtime CSS variable resolution
 *   - Test UnifiedMapControlStack 3D View Controls popover toggle and slider
 *   - Verify MapPage.tsx splits aws-terrarium into dedicated DEM sources
 *
 * ARCHITECTURE ROLE:
 *   Node test runner unit suite auto-discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - withDom harness (jsdom + React 19 createRoot + act)
 *   - Pure assertions on map3dConfig helpers
 *   - Component assertions on UnifiedMapControlStack and MapViewportModule
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/client, jsdom
 *   - ../map3dConfig, ../capeTownViewpoints, @/components/map/controls/UnifiedMapControlStack
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation covering terrain gating, split DEM sources,
 *     maxPitch propagation, Reset North state consistency, and 3D view controls.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

import {
  DEFAULT_TERRAIN_EXAGGERATION,
  HILLSHADE_DEM_SOURCE_ID,
  MAP_3D_MAX_PITCH,
  MAX_TERRAIN_EXAGGERATION,
  MIN_TERRAIN_EXAGGERATION,
  TERRAIN_DEM_SOURCE_ID,
  build3DBuildingsPaint,
  build3DLightSpecification,
  build3DSkySpecification,
  buildHillshadePaint,
  clampTerrainExaggeration,
  computeResetNorthCamera,
  resolveTerrainSpecification,
} from '../map3dConfig';
import { CAPE_TOWN_VIEWPOINTS } from '../capeTownViewpoints';

interface DomHarness {
  dom: JSDOM;
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map?view=3d',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLButtonElement: g.HTMLButtonElement,
    HTMLFormElement: g.HTMLFormElement,
    Element: g.Element,
    SVGElement: g.SVGElement,
    Node: g.Node,
    Event: g.Event,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.Element = dom.window.Element;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const h: DomHarness = {
    dom,
    container,
    mount: async (element) => {
      await act(async () => {
        root.render(element);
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
    g.getComputedStyle = prev.getComputedStyle;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLInputElement = prev.HTMLInputElement;
    g.HTMLButtonElement = prev.HTMLButtonElement;
    g.HTMLFormElement = prev.HTMLFormElement;
    g.Element = prev.Element;
    g.SVGElement = prev.SVGElement;
    g.Node = prev.Node;
    g.Event = prev.Event;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    dom.window.close();
  }
}

describe('map3dConfig terrain lifecycle gating and DEM split', () => {
  it('returns undefined before isMapReady or before terrain DEM source mounts', () => {
    assert.strictEqual(
      resolveTerrainSpecification({
        isMapReady: false,
        is3DMap: true,
        showHillshade: true,
        hasTerrainDemSource: true,
        exaggeration: 1.5,
      }),
      undefined,
      'Must not return terrainSpecification while isMapReady is false',
    );

    assert.strictEqual(
      resolveTerrainSpecification({
        isMapReady: true,
        is3DMap: true,
        showHillshade: false,
        hasTerrainDemSource: false,
        exaggeration: 1.5,
      }),
      undefined,
      'Must not return terrainSpecification before DEM source is mounted',
    );

    assert.strictEqual(
      resolveTerrainSpecification({
        isMapReady: true,
        is3DMap: false,
        showHillshade: false,
        hasTerrainDemSource: true,
        exaggeration: 1.5,
      }),
      undefined,
      'Must not return terrainSpecification when neither 3D nor hillshade is active',
    );
  });

  it('returns dedicated aws-terrarium-dem source with clamped exaggeration once ready and mounted', () => {
    const spec = resolveTerrainSpecification({
      isMapReady: true,
      is3DMap: true,
      showHillshade: false,
      hasTerrainDemSource: true,
      exaggeration: 2.2,
    });
    assert.deepStrictEqual(spec, {
      source: TERRAIN_DEM_SOURCE_ID,
      exaggeration: 2.2,
    });
    assert.notStrictEqual(TERRAIN_DEM_SOURCE_ID, HILLSHADE_DEM_SOURCE_ID);

    assert.strictEqual(clampTerrainExaggeration(0.1), MIN_TERRAIN_EXAGGERATION);
    assert.strictEqual(clampTerrainExaggeration(9.9), MAX_TERRAIN_EXAGGERATION);
    assert.strictEqual(clampTerrainExaggeration(Number.NaN), DEFAULT_TERRAIN_EXAGGERATION);
  });
});

describe('Reset North 3D camera state consistency', () => {
  it('preserves active 3D pitch and keeps is3DMap true when resetting north in 3D mode', () => {
    const tableMountain = CAPE_TOWN_VIEWPOINTS.find((vp) => vp.id === 'table-mountain');
    assert.ok(tableMountain, 'Table Mountain preset must exist');
    assert.strictEqual(tableMountain.tilt, 65);
    assert.ok(MAP_3D_MAX_PITCH >= tableMountain.tilt, 'maxPitch must not clamp Table Mountain 65° tilt');

    const result = computeResetNorthCamera({ is3DMap: true, currentPitch: tableMountain.tilt });
    assert.deepStrictEqual(result, {
      bearing: 0,
      pitch: 65,
      nextIs3DMap: true,
    });
  });

  it('flattens pitch to 0 and exits 3D mode when pitch is already 0 or in 2D mode', () => {
    assert.deepStrictEqual(
      computeResetNorthCamera({ is3DMap: true, currentPitch: 0 }),
      { bearing: 0, pitch: 0, nextIs3DMap: false },
    );
    assert.deepStrictEqual(
      computeResetNorthCamera({ is3DMap: false, currentPitch: 45 }),
      { bearing: 0, pitch: 0, nextIs3DMap: false },
    );
  });
});

describe('Token-driven 3D shading, sky, and directional light', () => {
  it('resolves 3D building vertical gradient, height ramp, sky, and directional light from CSS variables', async () => {
    await withDom(async ({ dom }) => {
      const root = dom.window.document.documentElement;
      root.style.setProperty('--surface-300', 'rgb(203, 213, 225)');
      root.style.setProperty('--surface-400', 'rgb(148, 163, 184)');
      root.style.setProperty('--color-primary-500', 'rgb(0, 102, 153)');
      root.style.setProperty('--color-primary-700', 'rgb(3, 105, 161)');
      root.style.setProperty('--color-primary-300', 'rgb(125, 211, 252)');
      root.style.setProperty('--color-primary-100', 'rgb(224, 242, 254)');
      root.style.setProperty('--bg-canvas', 'rgb(248, 250, 252)');
      root.style.setProperty('--bg-elevated', 'rgb(255, 255, 255)');
      root.style.setProperty('--fg-secondary', 'rgb(71, 85, 105)');
      root.style.setProperty('--border-default', 'rgb(203, 213, 225)');

      const paint = build3DBuildingsPaint(false, dom.window.document);
      assert.strictEqual(paint['fill-extrusion-vertical-gradient'], true);
      const colorExpr = paint['fill-extrusion-color'] as unknown[];
      assert.ok(Array.isArray(colorExpr), 'fill-extrusion-color should be a height interpolate expression');
      assert.strictEqual(colorExpr[0], 'interpolate');
      assert.ok(colorExpr.includes('rgb(203, 213, 225)'));
      assert.ok(colorExpr.includes('rgb(0, 102, 153)'));

      const hillshade = buildHillshadePaint(dom.window.document);
      assert.strictEqual(hillshade['hillshade-shadow-color'], 'rgb(71, 85, 105)');
      assert.strictEqual(hillshade['hillshade-highlight-color'], 'rgb(255, 255, 255)');

      const sky = build3DSkySpecification(false, dom.window.document);
      assert.strictEqual(sky['sky-color'], 'rgb(125, 211, 252)');
      assert.strictEqual(sky['horizon-color'], 'rgb(224, 242, 254)');

      const light = build3DLightSpecification(false, dom.window.document);
      assert.strictEqual(light.anchor, 'map');
      assert.strictEqual(light.color, 'rgb(255, 255, 255)');
      assert.ok(Array.isArray(light.position));
    });
  });

  it('keeps map3dConfig.ts free of raw hex literals', () => {
    const configSource = fs.readFileSync(
      path.resolve('src/pages/app/map/map3dConfig.ts'),
      'utf8',
    );
    assert.strictEqual(
      /#[0-9a-fA-F]{3,8}\b/.test(configSource),
      false,
      'map3dConfig.ts must not contain raw hex literals',
    );
  });
});

describe('MapViewportModule maxPitch propagation and MapPage split DEM wiring', () => {
  it('MapViewportModule defaults maxPitch to 75 and propagates maxPitch, sky, and light to Map', () => {
    const source = fs.readFileSync(
      path.resolve('src/components/map/MapViewportModule.tsx'),
      'utf8',
    );
    assert.ok(source.includes('maxPitch = 75'), 'MapViewportModule should default maxPitch to 75');
    assert.ok(source.includes('maxPitch={maxPitch}'), 'MapViewportModule should propagate maxPitch to Map');
    assert.ok(source.includes('sky={sky as never}'), 'MapViewportModule should propagate sky to Map');
    assert.ok(source.includes('light={light as never}'), 'MapViewportModule should propagate light to Map');
  });

  it('MapPage splits DEM sources and removes legacy shared aws-terrarium and flat #1e293b', () => {
    const mapPageSource = fs.readFileSync(
      path.resolve('src/pages/app/MapPage.tsx'),
      'utf8',
    );
    assert.ok(
      mapPageSource.includes('id={TERRAIN_DEM_SOURCE_ID}'),
      'MapPage should mount dedicated terrain DEM source',
    );
    assert.ok(
      mapPageSource.includes('id={HILLSHADE_DEM_SOURCE_ID}'),
      'MapPage should mount dedicated hillshade DEM source',
    );
    assert.strictEqual(
      mapPageSource.includes('id="aws-terrarium"'),
      false,
      'MapPage must not keep legacy shared aws-terrarium source',
    );
    assert.ok(
      mapPageSource.includes('maxPitch={MAP_3D_MAX_PITCH}'),
      'MapPage should pass MAP_3D_MAX_PITCH to Viewport',
    );
    assert.strictEqual(
      mapPageSource.includes("'fill-extrusion-color': '#1e293b'"),
      false,
      'capewise-3d-buildings-fill must not hardcode #1e293b',
    );
  });
});

describe('UnifiedMapControlStack 3D View Controls popover', () => {
  it('shows 3D View Controls only in 3D mode and wires 3D buildings switch and exaggeration slider', async () => {
    await withDom(async ({ dom, container, mount }) => {
      const { UnifiedMapControlStack } = await import(
        '@/components/map/controls/UnifiedMapControlStack'
      );

      let show3DBuildings = true;
      let terrainExaggeration = 1.5;

      const baseProps = {
        mapRef: { current: null },
        onZoomIn: () => {},
        onZoomOut: () => {},
        onToggle3D: () => {},
        onResetNorth: () => {},
        currentBaseMap: 'hybrid' as const,
        onSelectBaseMap: () => {},
        activeLayers: [],
        setActiveLayers: () => {},
        currentViewport: { latitude: -33.9249, longitude: 18.4241, zoom: 14 },
        show3DBuildings,
        onToggle3DBuildings: () => {
          show3DBuildings = !show3DBuildings;
        },
        terrainExaggeration,
        onTerrainExaggerationChange: (val: number) => {
          terrainExaggeration = val;
        },
      };

      // In 2D mode, 3D View Controls trigger must not render
      await mount(React.createElement(UnifiedMapControlStack, { ...baseProps, is3D: false }));
      assert.strictEqual(
        container.querySelector('button[aria-label="3D View Controls"]'),
        null,
        '3D View Controls button should be hidden in 2D mode',
      );

      // In 3D mode, trigger renders and opens popover
      await mount(React.createElement(UnifiedMapControlStack, { ...baseProps, is3D: true }));
      const trigger = container.querySelector('button[aria-label="3D View Controls"]') as HTMLButtonElement | null;
      assert.ok(trigger, '3D View Controls button should render in 3D mode');

      await act(async () => {
        trigger.click();
      });

      const popover = container.querySelector('[data-overlay-id="controls-3d-flyout"]');
      assert.ok(popover, '3D View Controls popover should open on click');

      const buildingsSwitch = popover.querySelector('button[role="switch"]') as HTMLButtonElement | null;
      assert.ok(buildingsSwitch, '3D Buildings switch should exist inside popover');
      assert.strictEqual(buildingsSwitch.getAttribute('aria-checked'), 'true');

      await act(async () => {
        buildingsSwitch.click();
      });
      assert.strictEqual(show3DBuildings, false, 'Clicking 3D Buildings switch should invoke callback');

      const slider = popover.querySelector('input[type="range"]#terrain-exaggeration-slider') as HTMLInputElement | null;
      assert.ok(slider, 'Terrain Exaggeration range slider should exist inside popover');
      assert.strictEqual(slider.value, '1.5');

      const nativeValueSetter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value',
      )?.set;
      await act(async () => {
        nativeValueSetter?.call(slider, '2.4');
        slider.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        slider.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      });
      assert.strictEqual(terrainExaggeration, 2.4, 'Changing slider should update terrain exaggeration immediately');
    });
  });
});
