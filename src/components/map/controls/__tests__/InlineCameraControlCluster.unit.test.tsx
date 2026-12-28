/**
 * ============================================================
 * FILE: src/components/map/controls/__tests__/InlineCameraControlCluster.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying single-pointer pan, rotate, tilt, 3D pitch step bar,
 *   roving tabindex keyboard navigation, polite role="status" announcements,
 *   reduced-motion duration handling, WebGL2 pitch hiding, and integration in
 *   UnifiedMapControlStack, MapCanvasInlineControls, and DrawToolbar.
 *
 * RESPONSIBILITIES:
 *   - Verify WCAG 2.2 SC 2.5.1, SC 2.5.7, SC 2.5.8, and SC 4.1.3 contracts
 *   - Verify fallback mapRef passthrough and reduced-motion duration=0
 *   - Verify host map control surfaces render the shared cluster
 *
 * ARCHITECTURE ROLE:
 *   JSDOM unit test suite executed via tsx --test.
 *
 * KEY ELEMENTS:
 *   - InlineCameraControlCluster unit tests
 *   - UnifiedMapControlStack, MapCanvasInlineControls, and DrawToolbar mount checks
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../InlineCameraControlCluster
 *   - ../UnifiedMapControlStack
 *   - ../../MapCanvas
 *   - ../../DrawToolbar
 *
 * DATA FLOW:
 *   Simulated button clicks & keyboard events -> callback/mapRef spies & DOM assertions.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite for inline single-pointer map camera controls.
 *
 * AI AGENT NOTES:
 *   - Uses JSDOM with post-DOM dynamic imports so React/Radix bind to DOM globals.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    mount: (node: React.ReactElement) => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3000/app/map',
    pretendToBeVisual: true,
  });

  const g = globalThis as unknown as Record<string, unknown>;
  const saved: Record<string, PropertyDescriptor | undefined> = {};
  const setGlobal = (key: string, value: unknown) => {
    saved[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value,
    });
  };

  setGlobal('window', dom.window);
  setGlobal('document', dom.window.document);
  setGlobal('navigator', dom.window.navigator);
  setGlobal('HTMLElement', dom.window.HTMLElement);
  setGlobal('Element', dom.window.Element);
  setGlobal('Node', dom.window.Node);
  setGlobal('SVGElement', dom.window.SVGElement);
  setGlobal('Event', dom.window.Event);
  setGlobal('KeyboardEvent', dom.window.KeyboardEvent);
  setGlobal('MouseEvent', dom.window.MouseEvent);
  setGlobal('PointerEvent', dom.window.MouseEvent);
  setGlobal('getComputedStyle', dom.window.getComputedStyle.bind(dom.window));
  setGlobal('MutationObserver', dom.window.MutationObserver);
  setGlobal('localStorage', dom.window.localStorage);
  setGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0));
  setGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  setGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const mount = async (node: React.ReactElement) => {
    await act(async () => {
      root.render(node);
    });
  };

  try {
    await fn({ dom, container, mount });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const [key, desc] of Object.entries(saved)) {
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        delete g[key];
      }
    }
    dom.window.close();
  }
}

describe('InlineCameraControlCluster', () => {
  it('invokes pan, rotate, tilt, and 3D pitch step handlers and announces via polite role="status" without stealing focus', async () => {
    await withDom(async ({ dom, container, mount }) => {
      const { InlineCameraControlCluster } = await import('../InlineCameraControlCluster');

      const panCalls: string[] = [];
      const rotateCalls: number[] = [];
      const pitchCalls: number[] = [];

      await mount(
        React.createElement(InlineCameraControlCluster, {
          bearing: 30,
          pitch: 20,
          is3D: true,
          onPan: (dir) => panCalls.push(dir),
          onRotate: (delta) => rotateCalls.push(delta),
          onSetPitch: (next) => pitchCalls.push(next),
        })
      );

      const status = container.querySelector('[role="status"]');
      assert.ok(status, 'Polite role="status" live region must exist');
      assert.strictEqual(status.getAttribute('aria-live'), 'polite');

      const panNorth = container.querySelector('button[aria-label="Pan map north"]') as HTMLButtonElement;
      const panSouth = container.querySelector('button[aria-label="Pan map south"]') as HTMLButtonElement;
      const panEast = container.querySelector('button[aria-label="Pan map east"]') as HTMLButtonElement;
      const panWest = container.querySelector('button[aria-label="Pan map west"]') as HTMLButtonElement;
      const rotateLeft = container.querySelector('button[aria-label="Rotate map left"]') as HTMLButtonElement;
      const rotateRight = container.querySelector('button[aria-label="Rotate map right"]') as HTMLButtonElement;
      const tiltUp = container.querySelector('button[aria-label="Tilt map up"]') as HTMLButtonElement;
      const tiltDown = container.querySelector('button[aria-label="Tilt map down"]') as HTMLButtonElement;
      const pitch40 = container.querySelector('button[aria-label="Set pitch to 40 degrees"]') as HTMLButtonElement;

      assert.ok(panNorth && panSouth && panEast && panWest);
      assert.ok(rotateLeft && rotateRight && tiltUp && tiltDown && pitch40);

      // Focus and click Pan North: status announces without stealing focus
      panNorth.focus();
      await act(async () => {
        panNorth.click();
      });
      assert.deepEqual(panCalls, ['north']);
      assert.strictEqual(status.textContent?.trim(), 'Panned map north');
      assert.strictEqual(dom.window.document.activeElement, panNorth);

      await act(async () => {
        panSouth.click();
        panEast.click();
        panWest.click();
      });
      assert.deepEqual(panCalls, ['north', 'south', 'east', 'west']);
      assert.strictEqual(status.textContent?.trim(), 'Panned map west');

      // Rotate left/right
      rotateRight.focus();
      await act(async () => {
        rotateRight.click();
      });
      assert.deepEqual(rotateCalls, [15]);
      assert.strictEqual(status.textContent?.trim(), 'Rotated map right, bearing 45 degrees');
      assert.strictEqual(dom.window.document.activeElement, rotateRight);

      await act(async () => {
        rotateLeft.click();
      });
      assert.deepEqual(rotateCalls, [15, -15]);
      assert.strictEqual(status.textContent?.trim(), 'Rotated map left, bearing 15 degrees');

      // Tilt up/down and discrete pitch preset bar
      await act(async () => {
        tiltUp.click();
      });
      assert.deepEqual(pitchCalls, [30]);
      assert.strictEqual(status.textContent?.trim(), 'Tilted map up, pitch 30 degrees');

      await act(async () => {
        tiltDown.click();
      });
      assert.deepEqual(pitchCalls, [30, 10]);
      assert.strictEqual(status.textContent?.trim(), 'Tilted map down, pitch 10 degrees');

      await act(async () => {
        pitch40.click();
      });
      assert.deepEqual(pitchCalls, [30, 10, 40]);
      assert.strictEqual(status.textContent?.trim(), 'Set map pitch to 40 degrees');
    });
  });

  it('uses mapRef fallback with duration 0 when reduced motion is enabled and hides pitch buttons when showPitch is false', async () => {
    await withDom(async ({ container, mount }) => {
      const { InlineCameraControlCluster } = await import('../InlineCameraControlCluster');

      const panByCalls: unknown[][] = [];
      const easeToCalls: Record<string, unknown>[] = [];
      const mapRef = {
        current: {
          getBearing: () => 90,
          getPitch: () => 15,
          panBy: (...args: unknown[]) => panByCalls.push(args),
          easeTo: (opts: Record<string, unknown>) => easeToCalls.push(opts),
        },
      };

      await mount(
        React.createElement(InlineCameraControlCluster, {
          mapRef,
          isMotionReduced: true,
          showPitch: false,
        })
      );

      assert.strictEqual(container.querySelector('button[aria-label="Tilt map up"]'), null);
      assert.strictEqual(container.querySelector('button[aria-label="Tilt map down"]'), null);
      assert.strictEqual(container.querySelector('[aria-label="3D pitch presets"]'), null);

      const panEast = container.querySelector('button[aria-label="Pan map east"]') as HTMLButtonElement;
      const rotateRight = container.querySelector('button[aria-label="Rotate map right"]') as HTMLButtonElement;

      await act(async () => {
        panEast.click();
        rotateRight.click();
      });

      assert.deepEqual(panByCalls, [[[120, 0], { duration: 0 }]]);
      assert.deepEqual(easeToCalls, [{ bearing: 105, duration: 0, essential: true }]);
    });
  });

  it('supports roving tabindex toolbar navigation with Arrow, Home, and End keys', async () => {
    await withDom(async ({ dom, container, mount }) => {
      const { InlineCameraControlCluster } = await import('../InlineCameraControlCluster');

      await mount(
        React.createElement(InlineCameraControlCluster, {
          is3D: false,
          showPitch: true,
        })
      );

      const toolbar = container.querySelector('[role="toolbar"]') as HTMLElement;
      assert.ok(toolbar);
      const buttons = Array.from(toolbar.querySelectorAll<HTMLButtonElement>('button'));
      assert.strictEqual(buttons.length, 8);
      assert.strictEqual(buttons.filter((b) => b.tabIndex === 0).length, 1);
      assert.strictEqual(buttons[0].tabIndex, 0);

      buttons[0].focus();
      await act(async () => {
        buttons[0].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      });
      assert.strictEqual(dom.window.document.activeElement, buttons[1]);
      assert.strictEqual(buttons[1].tabIndex, 0);
      assert.strictEqual(buttons[0].tabIndex, -1);

      await act(async () => {
        buttons[1].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      });
      assert.strictEqual(dom.window.document.activeElement, buttons[7]);
      assert.strictEqual(buttons[7].tabIndex, 0);

      await act(async () => {
        buttons[7].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      });
      assert.strictEqual(dom.window.document.activeElement, buttons[0]);
      assert.strictEqual(buttons[0].tabIndex, 0);
    });
  });

  it('renders InlineCameraControlCluster inside UnifiedMapControlStack, MapCanvasInlineControls, and DrawToolbar', async () => {
    await withDom(async ({ container, mount }) => {
      const [
        { UnifiedMapControlStack },
        { MapCanvasInlineControls },
        { DrawToolbar },
        { TooltipProvider },
      ] = await Promise.all([
        import('../UnifiedMapControlStack'),
        import('../../MapCanvas'),
        import('../../DrawToolbar'),
        import('@/components/ui/Tooltip'),
      ]);

      const mockMapRef = {
        current: {
          panBy: () => {},
          easeTo: () => {},
          flyTo: () => {},
          getZoom: () => 14,
          getBearing: () => 0,
          getPitch: () => 0,
        },
      } as never;

      await mount(
        React.createElement(UnifiedMapControlStack, {
          mapRef: mockMapRef,
          onZoomIn: () => {},
          onZoomOut: () => {},
          is3D: true,
          onToggle3D: () => {},
          onResetNorth: () => {},
          currentBaseMap: 'roadmap',
          onSelectBaseMap: () => {},
          activeLayers: [],
          setActiveLayers: () => {},
          currentViewport: { latitude: -33.9249, longitude: 18.4241, zoom: 14 },
        })
      );
      assert.ok(container.querySelector('[data-overlay-id="inline-camera-controls"]'));
      assert.ok(container.querySelector('button[aria-label="Pan map north"]'));
      assert.ok(container.querySelector('[aria-label="3D pitch presets"]'));

      await mount(
        React.createElement(MapCanvasInlineControls, {
          mapRef: mockMapRef,
          bearing: 0,
          pitch: 0,
        })
      );
      assert.ok(container.querySelector('[data-overlay-id="inline-camera-controls"]'));
      assert.ok(container.querySelector('button[aria-label="Rotate map right"]'));

      await mount(
        <TooltipProvider delayDuration={0}>
          <DrawToolbar activeMode="select" onModeChange={() => {}} />
        </TooltipProvider>
      );
      assert.ok(container.querySelector('[data-overlay-id="inline-camera-controls"]'));
      assert.ok(container.querySelector('button[aria-label="Pan map south"]'));
    });
  });
});
