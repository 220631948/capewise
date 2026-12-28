/**
 * ============================================================
 * FILE: src/components/map/controls/__tests__/MapCameraPad.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying MapCameraPad single-pointer navigation controls,
 *   WCAG 2.2 SC 2.5.1 / 2.5.7 / 2.5.8 / 4.1.3 compliance, Escape key focus
 *   restoration, mutual exclusion in UnifiedMapControlStack, and reuse in
 *   MapCanvasInlineControls and DrawToolbar.
 *
 * RESPONSIBILITIES:
 *   - Verify normalizeBearing and clampPitch pure helpers
 *   - Verify 44x44px target classes, focus-visible rings, and accessible names
 *   - Verify pan, rotate, tilt, reset-north callbacks and polite role="status"
 *     announcements without stealing keyboard focus
 *   - Verify Escape closes the popover and returns focus to the trigger button
 *   - Verify mutual exclusion in UnifiedMapControlStack and mounting in
 *     MapCanvasInlineControls and DrawToolbar
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - withDom: jsdom + React 19 createRoot + act test harness
 *   - MapCameraPad, UnifiedMapControlStack, MapCanvasInlineControls, DrawToolbar
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/client, jsdom
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  MapCameraPad,
  CAMERA_PAN_STEP_PX,
  CAMERA_ROTATE_STEP_DEG,
  CAMERA_PITCH_STEP_DEG,
  clampPitch,
  normalizeBearing,
} from '../MapCameraPad';

interface DomHarness {
  dom: JSDOM;
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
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
    getComputedStyle: g.getComputedStyle,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    SVGElement: g.SVGElement,
    Node: g.Node,
    KeyboardEvent: g.KeyboardEvent,
    MouseEvent: g.MouseEvent,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 16);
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
    await h.unmount();
    dom.window.close();
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.getComputedStyle = prev.getComputedStyle;
    g.HTMLElement = prev.HTMLElement;
    g.Element = prev.Element;
    g.SVGElement = prev.SVGElement;
    g.Node = prev.Node;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MouseEvent = prev.MouseEvent;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
  }
}

describe('MapCameraPad helpers', () => {
  it('normalizes bearing into 0..359 degrees', () => {
    assert.strictEqual(normalizeBearing(0), 0);
    assert.strictEqual(normalizeBearing(360), 0);
    assert.strictEqual(normalizeBearing(-15), 345);
    assert.strictEqual(normalizeBearing(375), 15);
    assert.strictEqual(normalizeBearing(Number.NaN), 0);
  });

  it('clamps pitch between 0 and 60 degrees', () => {
    assert.strictEqual(clampPitch(-10), 0);
    assert.strictEqual(clampPitch(0), 0);
    assert.strictEqual(clampPitch(30), 30);
    assert.strictEqual(clampPitch(75), 60);
    assert.strictEqual(clampPitch(Number.NaN), 0);
  });
});

describe('MapCameraPad accessibility and camera actions', () => {
  it('opens popover, exposes 44x44 controls, invokes callbacks, announces politely, and restores focus on Escape', async () => {
    await withDom(async ({ dom, container, mount }) => {
      const panCalls: Array<[number, number]> = [];
      const rotateCalls: number[] = [];
      const pitchCalls: number[] = [];
      let resetCount = 0;

      await mount(
        React.createElement(MapCameraPad, {
          bearing: 30,
          pitch: 20,
          onPanBy: (offset) => panCalls.push(offset),
          onRotateBy: (delta) => rotateCalls.push(delta),
          onPitchBy: (delta) => pitchCalls.push(delta),
          onResetNorth: () => {
            resetCount += 1;
          },
        })
      );

      const trigger = container.querySelector('button[aria-label="Camera navigation"]') as HTMLButtonElement | null;
      assert.ok(trigger, 'Camera navigation trigger must render');
      assert.strictEqual(trigger.getAttribute('aria-expanded'), 'false');
      assert.ok(trigger.className.includes('min-h-[44px]') && trigger.className.includes('min-w-[44px]'));
      assert.ok(trigger.className.includes('focus-visible:ring-2'));

      await act(async () => {
        trigger.click();
      });

      assert.strictEqual(trigger.getAttribute('aria-expanded'), 'true');
      const region = container.querySelector('[role="region"][aria-label="Camera navigation controls"]');
      assert.ok(region, 'Camera navigation popover region must open');

      // Every button inside the popover must be >=44x44 with focus-visible ring
      const buttons = Array.from(region.querySelectorAll('button'));
      assert.strictEqual(buttons.length, 10, 'Expected Close + 4 pan + reset + 2 rotate + 2 tilt buttons');
      for (const btn of buttons) {
        assert.ok(
          btn.className.includes('min-h-[44px]') && btn.className.includes('min-w-[44px]'),
          `Button "${btn.getAttribute('aria-label')}" must have min-h-[44px] min-w-[44px]`
        );
        assert.ok(
          btn.className.includes('focus-visible:ring-2'),
          `Button "${btn.getAttribute('aria-label')}" must have focus-visible ring`
        );
      }

      const clickLabel = async (labelPrefix: string) => {
        const btn = buttons.find((b) => b.getAttribute('aria-label')?.startsWith(labelPrefix)) as HTMLButtonElement | undefined;
        assert.ok(btn, `Expected button with aria-label starting with "${labelPrefix}"`);
        await act(async () => {
          btn.focus();
          btn.click();
        });
        return btn;
      };

      await clickLabel('Pan north');
      await clickLabel('Pan south');
      await clickLabel('Pan west');
      await clickLabel('Pan east');
      assert.deepStrictEqual(panCalls, [
        [0, -CAMERA_PAN_STEP_PX],
        [0, CAMERA_PAN_STEP_PX],
        [-CAMERA_PAN_STEP_PX, 0],
        [CAMERA_PAN_STEP_PX, 0],
      ]);

      await clickLabel('Rotate counterclockwise');
      const rotateCwBtn = await clickLabel('Rotate clockwise');
      assert.deepStrictEqual(rotateCalls, [-CAMERA_ROTATE_STEP_DEG, CAMERA_ROTATE_STEP_DEG]);

      // Wait for debounced polite live-region update and verify focus stays on the activated button
      await act(async () => {
        await new Promise((r) => setTimeout(r, 160));
      });
      const statusRegion = container.querySelector('[role="status"][aria-live="polite"]');
      assert.ok(statusRegion, 'Polite status region must render');
      assert.strictEqual(statusRegion.textContent, 'Bearing 45 degrees');
      assert.strictEqual(dom.window.document.activeElement, rotateCwBtn, 'Status announcement must not steal focus');

      await clickLabel('Tilt down');
      await clickLabel('Tilt up');
      assert.deepStrictEqual(pitchCalls, [-CAMERA_PITCH_STEP_DEG, CAMERA_PITCH_STEP_DEG]);

      await clickLabel('Reset north');
      assert.strictEqual(resetCount, 1);

      // Escape closes the popover and restores focus to the trigger button
      await act(async () => {
        dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      assert.strictEqual(container.querySelector('[role="region"][aria-label="Camera navigation controls"]'), null);
      assert.strictEqual(trigger.getAttribute('aria-expanded'), 'false');
      assert.strictEqual(dom.window.document.activeElement, trigger, 'Escape must restore focus to trigger');
    });
  });

  it('disables Tilt down at 0 degrees and Tilt up at 60 degrees', async () => {
    await withDom(async ({ container, mount }) => {
      await mount(
        React.createElement(MapCameraPad, {
          open: true,
          pitch: 0,
          onPanBy: () => {},
          onRotateBy: () => {},
          onPitchBy: () => {},
          onResetNorth: () => {},
        })
      );
      const tiltDown = container.querySelector('button[aria-label^="Tilt down"]') as HTMLButtonElement | null;
      const tiltUp = container.querySelector('button[aria-label^="Tilt up"]') as HTMLButtonElement | null;
      assert.strictEqual(tiltDown?.disabled, true);
      assert.strictEqual(tiltUp?.disabled, false);

      await mount(
        React.createElement(MapCameraPad, {
          open: true,
          pitch: 60,
          onPanBy: () => {},
          onRotateBy: () => {},
          onPitchBy: () => {},
          onResetNorth: () => {},
        })
      );
      const tiltDown60 = container.querySelector('button[aria-label^="Tilt down"]') as HTMLButtonElement | null;
      const tiltUp60 = container.querySelector('button[aria-label^="Tilt up"]') as HTMLButtonElement | null;
      assert.strictEqual(tiltDown60?.disabled, false);
      assert.strictEqual(tiltUp60?.disabled, true);
    });
  });
});

describe('MapCameraPad integration across map control surfaces', () => {
  it('enforces mutual exclusion with Layers and 3D Viewpoints in UnifiedMapControlStack', async () => {
    await withDom(async ({ container, mount }) => {
      const { UnifiedMapControlStack } = await import('../UnifiedMapControlStack');
      const panCalls: Array<[number, number]> = [];
      const mockMapRef = { current: { flyTo: () => {}, panBy: () => {}, easeTo: () => {} } } as never;

      await mount(
        React.createElement(UnifiedMapControlStack, {
          mapRef: mockMapRef,
          onZoomIn: () => {},
          onZoomOut: () => {},
          is3D: true,
          onToggle3D: () => {},
          onResetNorth: () => {},
          onPanBy: (offset) => panCalls.push(offset),
          bearing: 0,
          pitch: 30,
          currentBaseMap: 'hybrid',
          onSelectBaseMap: () => {},
          activeLayers: ['erf_boundaries'],
          setActiveLayers: () => {},
          currentViewport: { latitude: -33.9249, longitude: 18.4241, zoom: 14 },
        })
      );

      const layersTrigger = container.querySelector('button[aria-label="Toggle Basemap and Overlays menu"]') as HTMLButtonElement;
      const viewpointsTrigger = container.querySelector('button[aria-label="3D Viewpoints"]') as HTMLButtonElement;
      const cameraTrigger = container.querySelector('button[aria-label="Camera navigation"]') as HTMLButtonElement;
      assert.ok(layersTrigger && viewpointsTrigger && cameraTrigger);

      // Open Layers, then open Camera pad -> Layers closes
      await act(async () => {
        layersTrigger.click();
      });
      assert.strictEqual(layersTrigger.getAttribute('aria-expanded'), 'true');
      assert.ok(container.querySelector('[data-overlay-id="basemap-flyout"]'));

      await act(async () => {
        cameraTrigger.click();
      });
      assert.strictEqual(layersTrigger.getAttribute('aria-expanded'), 'false');
      assert.strictEqual(cameraTrigger.getAttribute('aria-expanded'), 'true');
      assert.ok(container.querySelector('[data-overlay-id="camera-pad-flyout"]'));

      // Pan north invokes callback
      const panNorth = container.querySelector('button[aria-label="Pan north"]') as HTMLButtonElement;
      await act(async () => {
        panNorth.click();
      });
      assert.deepStrictEqual(panCalls, [[0, -CAMERA_PAN_STEP_PX]]);

      // Open 3D Viewpoints -> Camera pad closes
      await act(async () => {
        viewpointsTrigger.click();
      });
      assert.strictEqual(cameraTrigger.getAttribute('aria-expanded'), 'false');
      assert.strictEqual(container.querySelector('[data-overlay-id="camera-pad-flyout"]'), null);
      assert.strictEqual(viewpointsTrigger.getAttribute('aria-expanded'), 'true');
      assert.ok(container.querySelector('[data-overlay-id="viewpoints-3d-flyout"]'));
    });
  });

  it('mounts MapCameraPad inside MapCanvasInlineControls and invokes mapRef panBy/easeTo', async () => {
    await withDom(async ({ container, mount }) => {
      const { MapCanvasInlineControls } = await import('../../MapCanvas');
      const panCalls: unknown[][] = [];
      const easeCalls: unknown[][] = [];
      const mockMapRef = {
        current: {
          getZoom: () => 14,
          getBearing: () => 0,
          getPitch: () => 0,
          panBy: (...args: unknown[]) => panCalls.push(args),
          easeTo: (...args: unknown[]) => easeCalls.push(args),
        },
      };

      await mount(
        React.createElement(MapCanvasInlineControls, {
          mapRef: mockMapRef,
          bearing: 0,
          pitch: 0,
        })
      );

      const trigger = container.querySelector('button[aria-label="Camera navigation"]') as HTMLButtonElement | null;
      assert.ok(trigger, 'MapCanvasInlineControls must render Camera navigation trigger');

      await act(async () => {
        trigger.click();
      });
      const panEast = container.querySelector('button[aria-label="Pan east"]') as HTMLButtonElement;
      const rotateCw = container.querySelector('button[aria-label^="Rotate clockwise"]') as HTMLButtonElement;
      await act(async () => {
        panEast.click();
        rotateCw.click();
      });

      assert.strictEqual(panCalls.length, 1);
      assert.deepStrictEqual(panCalls[0][0], [CAMERA_PAN_STEP_PX, 0]);
      assert.strictEqual(easeCalls.length, 1);
      assert.strictEqual((easeCalls[0][0] as { bearing: number }).bearing, CAMERA_ROTATE_STEP_DEG);
    });
  });

  it('mounts MapCameraPad inside DrawToolbar', async () => {
    await withDom(async ({ container, mount }) => {
      const { TooltipProvider } = await import('@/components/ui/Tooltip');
      const { DrawToolbar } = await import('../../DrawToolbar');

      await mount(
        <TooltipProvider delayDuration={0}>
          <DrawToolbar activeMode="select" onModeChange={() => {}} />
        </TooltipProvider>
      );

      const trigger = container.querySelector('button[aria-label="Camera navigation"]') as HTMLButtonElement | null;
      assert.ok(trigger, 'DrawToolbar must render Camera navigation trigger');
      await act(async () => {
        trigger.click();
      });
      assert.ok(container.querySelector('[data-overlay-id="camera-pad-flyout"]'));
    });
  });
});
