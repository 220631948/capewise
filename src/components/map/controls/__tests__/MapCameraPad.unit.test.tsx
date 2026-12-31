/**
 * ============================================================
 * FILE: src/components/map/controls/__tests__/MapCameraPad.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying the shared MapCameraPad popover, keyboard/focus
 *   management, polite role="status" announcements, 44x44 target sizing,
 *   UnifiedMapControlStack mutual exclusion, and reuse inside
 *   MapCanvasInlineControls and DrawToolbar.
 *
 * RESPONSIBILITIES:
 *   - Verify all 9 camera controls (pan N/S/E/W, rotate CCW/CW, tilt up/down,
 *     reset north) invoke callbacks with expected pixel and degree steps
 *   - Verify every button renders with min-h-[44px] min-w-[44px], accessible
 *     names, and visible focus-visible ring tokens
 *   - Verify Escape closes the popover and restores focus to the trigger button
 *   - Verify polite role="status" announces debounced outcomes without moving focus
 *   - Verify UnifiedMapControlStack mutual exclusion and secondary surface mounting
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite for WCAG 2.2 SC 2.5.1, 2.5.7, 2.5.8, and 4.1.3.
 *
 * KEY ELEMENTS:
 *   - withDom() jsdom + React 19 createRoot harness
 *   - MapCameraPad, UnifiedMapControlStack, MapCanvasInlineControls, DrawToolbar tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/client, jsdom
 *   - ../MapCameraPad, ../UnifiedMapControlStack, ../../MapCanvas, ../../DrawToolbar
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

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
    g.Element = prev.Element;
    g.SVGElement = prev.SVGElement;
    g.Node = prev.Node;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MouseEvent = prev.MouseEvent;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    dom.window.close();
  }
}

describe('MapCameraPad shared popover controls', () => {
  it('renders 44x44 single-pointer controls, dispatches pan/rotate/pitch/reset, announces via role=status without moving focus, and restores focus on Escape', async () => {
    await withDom(async ({ dom, container, mount }) => {
      const {
        MapCameraPad,
        CAMERA_PAN_STEP_PX,
        CAMERA_ROTATE_STEP_DEG,
        CAMERA_PITCH_STEP_DEG,
      } = await import('../MapCameraPad');

      const panCalls: Array<[number, number]> = [];
      const rotateCalls: number[] = [];
      const pitchCalls: number[] = [];
      let resetCount = 0;

      await mount(
        React.createElement(MapCameraPad, {
          bearing: 0,
          pitch: 0,
          statusDebounceMs: 0,
          onPanBy: (offset) => panCalls.push(offset),
          onRotateBy: (delta) => rotateCalls.push(delta),
          onPitchBy: (delta) => pitchCalls.push(delta),
          onResetNorth: () => {
            resetCount += 1;
          },
        })
      );

      const trigger = container.querySelector(
        'button[aria-label="Camera navigation"]'
      ) as HTMLButtonElement | null;
      assert.ok(trigger, 'Camera navigation trigger must render');
      assert.strictEqual(trigger.getAttribute('aria-expanded'), 'false');
      assert.ok(trigger.className.includes('min-h-[44px]'));
      assert.ok(trigger.className.includes('min-w-[44px]'));
      assert.ok(trigger.className.includes('focus-visible:ring-2'));

      // Open popover
      await act(async () => {
        trigger.click();
      });
      assert.strictEqual(trigger.getAttribute('aria-expanded'), 'true');

      const region = container.querySelector('[role="region"][aria-label="Camera navigation"]');
      assert.ok(region, 'Camera navigation region must open');

      // Every button inside the popover must be >=44x44 with explicit aria-label and focus-visible ring
      const buttons = Array.from(region.querySelectorAll('button'));
      assert.ok(buttons.length >= 10, `Expected at least 10 buttons (9 controls + close), got ${buttons.length}`);
      for (const btn of buttons) {
        assert.ok(btn.getAttribute('aria-label'), 'Every camera button must have an accessible name');
        assert.ok(btn.className.includes('min-h-[44px]'), `Button "${btn.getAttribute('aria-label')}" missing min-h-[44px]`);
        assert.ok(btn.className.includes('min-w-[44px]'), `Button "${btn.getAttribute('aria-label')}" missing min-w-[44px]`);
        assert.ok(btn.className.includes('focus-visible:ring-2'), `Button "${btn.getAttribute('aria-label')}" missing focus-visible ring`);
      }

      const statusRegion = region.querySelector('[role="status"]');
      assert.ok(statusRegion, 'Polite role="status" live region must exist');
      assert.strictEqual(statusRegion.getAttribute('aria-live'), 'polite');

      const clickControl = async (label: string) => {
        const btn = region.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
        assert.ok(btn, `Expected button "${label}"`);
        btn.focus();
        await act(async () => {
          btn.click();
        });
        assert.strictEqual(
          dom.window.document.activeElement,
          btn,
          `Clicking "${label}" must not move focus away from the button`
        );
      };

      await clickControl('Pan north');
      assert.strictEqual(statusRegion.textContent, 'Panned north');
      await clickControl('Pan south');
      assert.strictEqual(statusRegion.textContent, 'Panned south');
      await clickControl('Pan east');
      assert.strictEqual(statusRegion.textContent, 'Panned east');
      await clickControl('Pan west');
      assert.strictEqual(statusRegion.textContent, 'Panned west');

      assert.deepStrictEqual(panCalls, [
        [0, -CAMERA_PAN_STEP_PX],
        [0, CAMERA_PAN_STEP_PX],
        [CAMERA_PAN_STEP_PX, 0],
        [-CAMERA_PAN_STEP_PX, 0],
      ]);

      await clickControl('Rotate clockwise');
      assert.strictEqual(statusRegion.textContent, 'Bearing 15 degrees');
      await clickControl('Rotate counterclockwise');
      assert.strictEqual(statusRegion.textContent, 'Bearing 0 degrees');
      assert.deepStrictEqual(rotateCalls, [CAMERA_ROTATE_STEP_DEG, -CAMERA_ROTATE_STEP_DEG]);

      await clickControl('Tilt up');
      assert.strictEqual(statusRegion.textContent, 'Pitch 10 degrees');
      await clickControl('Tilt down');
      assert.strictEqual(statusRegion.textContent, 'Pitch 0 degrees');
      assert.deepStrictEqual(pitchCalls, [CAMERA_PITCH_STEP_DEG, -CAMERA_PITCH_STEP_DEG]);

      await clickControl('Reset north');
      assert.strictEqual(resetCount, 1);
      assert.strictEqual(
        statusRegion.textContent,
        'Reset orientation to north, bearing 0 degrees, pitch 0 degrees'
      );

      // Pressing Escape closes popover and restores focus to trigger
      await act(async () => {
        dom.window.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
      });
      assert.strictEqual(trigger.getAttribute('aria-expanded'), 'false');
      assert.strictEqual(
        container.querySelector('[role="region"][aria-label="Camera navigation"]'),
        null
      );
      assert.strictEqual(
        dom.window.document.activeElement,
        trigger,
        'Pressing Escape must restore focus to the Camera navigation trigger'
      );
    });
  });

  it('UnifiedMapControlStack enforces mutual exclusion across Layers, Viewpoints, and Camera navigation and restores focus on Escape', async () => {
    await withDom(async ({ dom, container, mount }) => {
      const { UnifiedMapControlStack } = await import('../UnifiedMapControlStack');

      const panCalls: Array<[number, number]> = [];
      const rotateCalls: number[] = [];
      const pitchCalls: number[] = [];

      await mount(
        React.createElement(UnifiedMapControlStack, {
          mapRef: { current: null } as never,
          onZoomIn: () => {},
          onZoomOut: () => {},
          is3D: true,
          onToggle3D: () => {},
          onResetNorth: () => {},
          onPanBy: (o) => panCalls.push(o),
          onRotateBy: (d) => rotateCalls.push(d),
          onPitchBy: (d) => pitchCalls.push(d),
          bearing: 30,
          pitch: 45,
          currentBaseMap: 'hybrid',
          onSelectBaseMap: () => {},
          activeLayers: ['erf_boundaries'],
          setActiveLayers: () => {},
          currentViewport: { latitude: -33.9249, longitude: 18.4241, zoom: 14 },
        })
      );

      const layersTrigger = container.querySelector(
        'button[aria-label="Toggle Basemap and Overlays menu"]'
      ) as HTMLButtonElement;
      const viewpointsTrigger = container.querySelector(
        'button[aria-label="3D Viewpoints"]'
      ) as HTMLButtonElement;
      const cameraTrigger = container.querySelector(
        'button[aria-label="Camera navigation"]'
      ) as HTMLButtonElement;

      assert.ok(layersTrigger && viewpointsTrigger && cameraTrigger);

      // Open Layers, then open Camera -> Layers closes
      await act(async () => {
        layersTrigger.click();
      });
      assert.strictEqual(layersTrigger.getAttribute('aria-expanded'), 'true');

      await act(async () => {
        cameraTrigger.click();
      });
      assert.strictEqual(cameraTrigger.getAttribute('aria-expanded'), 'true');
      assert.strictEqual(layersTrigger.getAttribute('aria-expanded'), 'false');

      // Invoke camera controls from the stack flyout
      const panNorth = container.querySelector('button[aria-label="Pan north"]') as HTMLButtonElement;
      const rotateCw = container.querySelector('button[aria-label="Rotate clockwise"]') as HTMLButtonElement;
      const tiltUp = container.querySelector('button[aria-label="Tilt up"]') as HTMLButtonElement;
      assert.ok(panNorth && rotateCw && tiltUp);

      await act(async () => {
        panNorth.click();
        rotateCw.click();
        tiltUp.click();
      });
      assert.deepStrictEqual(panCalls, [[0, -120]]);
      assert.deepStrictEqual(rotateCalls, [15]);
      assert.deepStrictEqual(pitchCalls, [10]);

      // Opening Viewpoints closes Camera pad
      await act(async () => {
        viewpointsTrigger.click();
      });
      assert.strictEqual(viewpointsTrigger.getAttribute('aria-expanded'), 'true');
      assert.strictEqual(cameraTrigger.getAttribute('aria-expanded'), 'false');

      // Re-open Camera pad and dismiss via Escape -> focus returns to cameraTrigger
      await act(async () => {
        cameraTrigger.click();
      });
      assert.strictEqual(cameraTrigger.getAttribute('aria-expanded'), 'true');
      const tiltDown = container.querySelector('button[aria-label="Tilt down"]') as HTMLButtonElement;
      tiltDown.focus();

      await act(async () => {
        dom.window.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
      });
      assert.strictEqual(cameraTrigger.getAttribute('aria-expanded'), 'false');
      assert.strictEqual(dom.window.document.activeElement, cameraTrigger);
    });
  });

  it('UnifiedMapControlStack omits Map utilities when no utility callbacks are provided and enforces mutual exclusion + Escape focus restore for quota-monitor-flyout and map-utilities-flyout', async () => {
    await withDom(async ({ dom, container, mount }) => {
      const [{ UnifiedMapControlStack }, { useOverlayRegistry }] = await Promise.all([
        import('../UnifiedMapControlStack'),
        import('@/store/overlayRegistryStore'),
      ]);

      useOverlayRegistry.setState({ activeControlFlyout: 'none' });

      // 1. Without onLocate, onToggleCrosshair, or onToggleFullscreen, Map utilities trigger is omitted
      await mount(
        React.createElement(UnifiedMapControlStack, {
          mapRef: { current: null } as never,
          onZoomIn: () => {},
          onZoomOut: () => {},
          is3D: true,
          onToggle3D: () => {},
          onResetNorth: () => {},
          currentBaseMap: 'hybrid',
          onSelectBaseMap: () => {},
          activeLayers: ['erf_boundaries'],
          setActiveLayers: () => {},
          currentViewport: { latitude: -33.9249, longitude: 18.4241, zoom: 14 },
        })
      );
      assert.strictEqual(
        container.querySelector('button[aria-label="Map utilities"]'),
        null,
        'Map utilities trigger must be omitted when locate/crosshair/fullscreen callbacks are all undefined'
      );

      // 2. With utility callbacks, Map utilities groups Locate, Crosshair, and Fullscreen in a 44x44 flyout
      let locateCount = 0;
      let crosshairCount = 0;
      let fullscreenCount = 0;

      await mount(
        React.createElement(UnifiedMapControlStack, {
          mapRef: { current: null } as never,
          onZoomIn: () => {},
          onZoomOut: () => {},
          is3D: true,
          onToggle3D: () => {},
          onResetNorth: () => {},
          onLocate: () => {
            locateCount += 1;
          },
          showCrosshair: false,
          onToggleCrosshair: () => {
            crosshairCount += 1;
          },
          isMapFullscreen: false,
          onToggleFullscreen: () => {
            fullscreenCount += 1;
          },
          currentBaseMap: 'hybrid',
          onSelectBaseMap: () => {},
          activeLayers: ['erf_boundaries'],
          setActiveLayers: () => {},
          currentViewport: { latitude: -33.9249, longitude: 18.4241, zoom: 14 },
        })
      );

      const quotaTrigger = container.querySelector(
        'button[aria-label*="API requests used"]'
      ) as HTMLButtonElement | null;
      const utilitiesTrigger = container.querySelector(
        'button[aria-label="Map utilities"]'
      ) as HTMLButtonElement | null;
      const layersTrigger = container.querySelector(
        'button[aria-label="Toggle Basemap and Overlays menu"]'
      ) as HTMLButtonElement | null;

      assert.ok(quotaTrigger, 'Quota trigger must render');
      assert.ok(utilitiesTrigger, 'Map utilities trigger must render when utility callbacks exist');
      assert.ok(layersTrigger, 'Layers trigger must render');
      assert.ok(utilitiesTrigger.className.includes('min-h-[44px]'));
      assert.ok(utilitiesTrigger.className.includes('min-w-[44px]'));
      assert.ok(quotaTrigger.className.includes('min-h-[44px]'));

      // Open quota flyout -> sets store activeControlFlyout to quota-monitor-flyout
      await act(async () => {
        quotaTrigger.click();
      });
      assert.strictEqual(quotaTrigger.getAttribute('aria-expanded'), 'true');
      assert.strictEqual(useOverlayRegistry.getState().activeControlFlyout, 'quota-monitor-flyout');
      assert.ok(container.querySelector('[data-overlay-id="quota-monitor-flyout"]'));

      // Opening Map utilities closes quota flyout
      await act(async () => {
        utilitiesTrigger.click();
      });
      assert.strictEqual(utilitiesTrigger.getAttribute('aria-expanded'), 'true');
      assert.strictEqual(quotaTrigger.getAttribute('aria-expanded'), 'false');
      assert.strictEqual(useOverlayRegistry.getState().activeControlFlyout, 'map-utilities-flyout');

      const utilitiesFlyout = container.querySelector(
        '[data-overlay-id="map-utilities-flyout"]'
      ) as HTMLElement | null;
      assert.ok(utilitiesFlyout, 'map-utilities-flyout must render');
      const utilityButtons = Array.from(utilitiesFlyout.querySelectorAll('button'));
      assert.strictEqual(utilityButtons.length, 4, 'Expected close + locate + crosshair + fullscreen buttons');
      for (const btn of utilityButtons) {
        assert.ok(btn.className.includes('min-h-[44px]'), `Button "${btn.getAttribute('aria-label')}" missing min-h-[44px]`);
        assert.ok(btn.className.includes('min-w-[44px]'), `Button "${btn.getAttribute('aria-label')}" missing min-w-[44px]`);
      }

      const crosshairBtn = utilitiesFlyout.querySelector('button[aria-label="Toggle crosshair"]') as HTMLButtonElement;
      const fullscreenBtn = utilitiesFlyout.querySelector('button[aria-label="Enter fullscreen"]') as HTMLButtonElement;
      const locateBtn = utilitiesFlyout.querySelector('button[aria-label="Zoom to my location"]') as HTMLButtonElement;
      assert.ok(crosshairBtn && fullscreenBtn && locateBtn);

      await act(async () => {
        crosshairBtn.click();
        fullscreenBtn.click();
      });
      assert.strictEqual(crosshairCount, 1);
      assert.strictEqual(fullscreenCount, 1);

      // Escape dismisses map-utilities-flyout and restores focus to Map utilities trigger
      crosshairBtn.focus();
      await act(async () => {
        dom.window.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
      });
      assert.strictEqual(utilitiesTrigger.getAttribute('aria-expanded'), 'false');
      assert.strictEqual(useOverlayRegistry.getState().activeControlFlyout, 'none');
      assert.strictEqual(dom.window.document.activeElement, utilitiesTrigger);

      // Re-open Map utilities, click Locate -> invokes callback and closes flyout
      await act(async () => {
        utilitiesTrigger.click();
      });
      const locateBtn2 = container.querySelector(
        '[data-overlay-id="map-utilities-flyout"] button[aria-label="Zoom to my location"]'
      ) as HTMLButtonElement;
      await act(async () => {
        locateBtn2.click();
      });
      assert.strictEqual(locateCount, 1);
      assert.strictEqual(useOverlayRegistry.getState().activeControlFlyout, 'none');

      // Open Layers, then open Quota -> Layers closes; Escape closes Quota and restores focus to quotaTrigger
      await act(async () => {
        layersTrigger.click();
      });
      assert.strictEqual(layersTrigger.getAttribute('aria-expanded'), 'true');
      await act(async () => {
        quotaTrigger.click();
      });
      assert.strictEqual(layersTrigger.getAttribute('aria-expanded'), 'false');
      assert.strictEqual(quotaTrigger.getAttribute('aria-expanded'), 'true');

      await act(async () => {
        dom.window.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
      });
      assert.strictEqual(quotaTrigger.getAttribute('aria-expanded'), 'false');
      assert.strictEqual(useOverlayRegistry.getState().activeControlFlyout, 'none');
      assert.strictEqual(dom.window.document.activeElement, quotaTrigger);
    });
  });

  it('MapCanvasInlineControls and DrawToolbar expose the shared MapCameraPad popover', async () => {
    await withDom(async ({ container, mount }) => {
      const [{ MapCanvasInlineControls }, { DrawToolbar }, { TooltipProvider }] = await Promise.all([
        import('../../MapCanvas'),
        import('../../DrawToolbar'),
        import('@/components/ui/Tooltip'),
      ]);

      const panCalls: Array<[number, number]> = [];
      const easeCalls: Array<Record<string, unknown>> = [];
      const mockMap = {
        getZoom: () => 14,
        getBearing: () => 0,
        getPitch: () => 0,
        panBy: (offset: [number, number]) => panCalls.push(offset),
        easeTo: (opts: Record<string, unknown>) => easeCalls.push(opts),
      };

      await mount(
        React.createElement(MapCanvasInlineControls, {
          mapRef: { current: { getMap: () => mockMap } },
          bearing: 0,
          pitch: 0,
        })
      );

      const inlineTrigger = container.querySelector(
        'button[aria-label="Camera navigation"]'
      ) as HTMLButtonElement | null;
      assert.ok(inlineTrigger, 'MapCanvasInlineControls must render Camera navigation trigger');

      await act(async () => {
        inlineTrigger.click();
      });
      const panEast = container.querySelector('button[aria-label="Pan east"]') as HTMLButtonElement | null;
      const rotateCw = container.querySelector('button[aria-label="Rotate clockwise"]') as HTMLButtonElement | null;
      assert.ok(panEast && rotateCw);

      await act(async () => {
        panEast.click();
        rotateCw.click();
      });
      assert.deepStrictEqual(panCalls, [[120, 0]]);
      assert.strictEqual(easeCalls[0]?.bearing, 15);

      // Verify DrawToolbar also mounts the shared MapCameraPad trigger without redundant title attribute
      await mount(
        <TooltipProvider delayDuration={0}>
          <DrawToolbar activeMode="select" onModeChange={() => {}} />
        </TooltipProvider>
      );

      const drawTrigger = container.querySelector(
        'button[aria-label="Camera navigation"]'
      ) as HTMLButtonElement | null;
      assert.ok(drawTrigger, 'DrawToolbar must render Camera navigation trigger');
      assert.strictEqual(drawTrigger.getAttribute('title'), null);

      await act(async () => {
        drawTrigger.click();
      });
      assert.ok(
        container.querySelector('[role="region"][aria-label="Camera navigation"]'),
        'DrawToolbar Camera navigation trigger must open MapCameraPad popover'
      );
    });
  });
});
