/**
 * ============================================================
 * FILE: src/components/ui/__tests__/TooltipAccessibility.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying WCAG 2.2 SC 1.4.13, SC 2.1.1, and SC 2.4.7
 *   compliance for ConfidenceScoreBadge, DrawToolbar Radix tooltips,
 *   and map/StreetViewCard keyboard activation without nested buttons.
 *
 * HARNESS: node:test + jsdom + React 19 createRoot + act.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
    focusElement: (el: HTMLElement) => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const globalsToPatch: Array<[string, unknown]> = [
    ['window', dom.window],
    ['document', dom.window.document],
    ['EventTarget', dom.window.EventTarget],
    ['Event', dom.window.Event],
    ['CustomEvent', dom.window.CustomEvent],
    ['KeyboardEvent', dom.window.KeyboardEvent],
    ['MouseEvent', dom.window.MouseEvent],
    ['PointerEvent', dom.window.MouseEvent],
    ['FocusEvent', dom.window.FocusEvent],
    ['NodeFilter', dom.window.NodeFilter],
    ['HTMLElement', dom.window.HTMLElement],
    ['SVGElement', dom.window.SVGElement],
    ['Element', dom.window.Element],
    ['Node', dom.window.Node],
    ['MutationObserver', dom.window.MutationObserver],
    ['getComputedStyle', dom.window.getComputedStyle.bind(dom.window)],
    ['ResizeObserver', class ResizeObserver { observe() {} unobserve() {} disconnect() {} }],
    ['DOMRect', class DOMRect {
      x = 0; y = 0; width = 0; height = 0; top = 0; right = 0; bottom = 0; left = 0;
      static fromRect() { return new this(); }
      toJSON() { return {}; }
    }],
    ['requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number],
    ['cancelAnimationFrame', (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>)],
    ['IS_REACT_ACT_ENVIRONMENT', true],
  ];

  const prevValues = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, val] of globalsToPatch) {
    prevValues.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {
      value: val,
      configurable: true,
      writable: true,
    });
  }
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  const focusElement = async (el: HTMLElement) => {
    await act(async () => {
      el.focus();
      await new Promise((r) => setTimeout(r, 20));
    });
  };

  try {
    await fn({ dom, container, mount, focusElement });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const [key, desc] of prevValues.entries()) {
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        delete (globalThis as Record<string, unknown>)[key];
      }
    }
    if (prevNav) {
      Object.defineProperty(globalThis, 'navigator', prevNav);
    }
    dom.window.close();
  }
}

describe('Radix Tooltip keyboard and Escape compliance', () => {
  it('ConfidenceScoreBadge renders a focusable button that opens a portaled tooltip on focus and closes on Escape', async () => {
    await withDom(async ({ dom, container, mount, focusElement }) => {
      const { TooltipProvider } = await import('@/components/ui/Tooltip');
      const { ConfidenceScoreBadge } = await import('@/components/valuation/ConfidenceScoreBadge');
      await mount(
        <TooltipProvider delayDuration={0} disableHoverableContent={false}>
          <ConfidenceScoreBadge score={88} category="High" />
        </TooltipProvider>
      );

      const trigger = container.querySelector('button[type="button"]') as HTMLButtonElement | null;
      assert.ok(trigger, 'ConfidenceScoreBadge must render a native button trigger');
      assert.ok(
        trigger.className.includes('focus-visible:ring-2'),
        'ConfidenceScoreBadge trigger must include a visible focus ring'
      );
      assert.ok(trigger.textContent?.includes('High (88%)'));

      // Focusing the trigger opens the portaled Radix tooltip in document.body
      await focusElement(trigger);

      const tooltip = dom.window.document.querySelector('[role="tooltip"]');
      assert.ok(tooltip, 'Focusing ConfidenceScoreBadge must render role="tooltip"');
      assert.ok(
        tooltip.textContent?.includes('how reliable the estimated property value is'),
        'Tooltip must display reliability copy'
      );
      assert.ok(
        trigger.getAttribute('aria-describedby'),
        'Radix Tooltip must link trigger via aria-describedby'
      );

      // Pressing Escape dismisses the tooltip without moving focus
      await act(async () => {
        dom.window.document.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
      });

      assert.strictEqual(
        dom.window.document.querySelector('[role="tooltip"]'),
        null,
        'Pressing Escape must dismiss the active tooltip'
      );
      assert.strictEqual(
        dom.window.document.activeElement,
        trigger,
        'Dismissing tooltip on Escape must keep focus on trigger'
      );
    });
  });

  it('ConfidenceScoreBadge renders safely without an explicit TooltipProvider ancestor', async () => {
    await withDom(async ({ container, mount }) => {
      const { ConfidenceScoreBadge } = await import('@/components/valuation/ConfidenceScoreBadge');
      await mount(<ConfidenceScoreBadge score={75} category="Moderate" />);

      const trigger = container.querySelector('button[type="button"]') as HTMLButtonElement | null;
      assert.ok(trigger, 'Standalone ConfidenceScoreBadge must still render a button trigger');
      assert.ok(trigger.textContent?.includes('Moderate (75%)'));
    });
  });

  it('DrawToolbar buttons and opacity slider open Radix tooltips on focus without redundant title attributes', async () => {
    await withDom(async ({ dom, container, mount, focusElement }) => {
      const { TooltipProvider } = await import('@/components/ui/Tooltip');
      const { DrawToolbar } = await import('@/components/map/DrawToolbar');
      await mount(
        <TooltipProvider delayDuration={0} disableHoverableContent={false}>
          <DrawToolbar
            activeMode="select"
            onModeChange={() => {}}
            onDelete={() => {}}
            onProperties={() => {}}
            onAnnotate={() => {}}
            isSelected={false}
            layerOpacity={0.75}
            onLayerOpacityChange={() => {}}
          />
        </TooltipProvider>
      );

      const polygonBtn = container.querySelector('button[aria-label="Draw Polygon"]') as HTMLButtonElement | null;
      assert.ok(polygonBtn, 'Draw Polygon toolbar button must render');
      assert.strictEqual(
        polygonBtn.getAttribute('title'),
        null,
        'ToolbarButton must not set redundant native title attribute'
      );

      await focusElement(polygonBtn);

      const btnTooltip = dom.window.document.querySelector('[role="tooltip"]');
      assert.ok(btnTooltip, 'Focusing ToolbarButton must open Radix tooltip');
      assert.ok(btnTooltip.textContent?.includes('Draw Polygon'));

      await act(async () => {
        dom.window.document.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
      });
      assert.strictEqual(dom.window.document.querySelector('[role="tooltip"]'), null);

      // Opacity range input opens tooltip on focus and closes on Escape
      const slider = container.querySelector('#draw-toolbar-layer-opacity') as HTMLInputElement | null;
      assert.ok(slider, 'Layer opacity range slider must render');
      assert.strictEqual(slider.getAttribute('title'), null);

      await focusElement(slider);
      const sliderTooltip = dom.window.document.querySelector('[role="tooltip"]');
      assert.ok(sliderTooltip, 'Focusing opacity slider must open Radix tooltip');
      assert.ok(sliderTooltip.textContent?.includes('Map Layer Opacity'));

      await act(async () => {
        dom.window.document.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        );
      });
      assert.strictEqual(dom.window.document.querySelector('[role="tooltip"]'), null);
    });
  });

  it('map/StreetViewCard renders no nested buttons and activates preview with focus-reveal button', async () => {
    await withDom(async ({ dom, container, mount }) => {
      const { StreetViewCard } = await import('@/components/map/StreetViewCard');
      const { clearMapsMediaTokenCache } = await import('@/utils/mapsMediaAuth');
      clearMapsMediaTokenCache();
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes('/api/maps/media-token')) {
          return {
            ok: true,
            json: async () => ({ token: 'test-media-token', expiresInSeconds: 300 }),
          } as unknown as Response;
        }
        return {
          ok: true,
          json: async () => ({ available: true }),
        } as unknown as Response;
      }) as typeof fetch;

      try {
        await mount(
          <StreetViewCard
            lat={-33.9249}
            lng={18.4241}
            propertyId="erf-101"
          />
        );
        // Allow availability fetch promise to resolve
        await act(async () => {
          await new Promise((r) => setTimeout(r, 10));
        });

        const buttons = Array.from(container.querySelectorAll('button'));
        assert.strictEqual(buttons.length, 1, 'StreetViewCard must render exactly one expand button (no nested buttons)');
        for (const btn of buttons) {
          assert.strictEqual(btn.querySelector('button'), null, 'No nested button elements allowed');
        }

        const expandBtn = buttons[0];
        assert.strictEqual(expandBtn.getAttribute('aria-label'), 'Expand Street View preview');
        assert.ok(
          expandBtn.className.includes('reveal-on-hover-or-focus'),
          'Expand Street View button must use reveal-on-hover-or-focus'
        );

        // Activating the button opens the lightbox modal (portaled to document.body by Radix Dialog)
        await act(async () => {
          expandBtn.click();
        });
        assert.ok(
          dom.window.document.body.textContent?.includes('Ground-Level Visual Reference'),
          'Activating Expand Street View preview must open the lightbox'
        );
      } finally {
        clearMapsMediaTokenCache();
        globalThis.fetch = origFetch;
      }
    });
  });
});
