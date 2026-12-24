/**
 * ============================================================
 * FILE: src/components/__tests__/hoverFocusAndTooltipA11y.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying WCAG 2.2 keyboard focus reveal, tooltip hoverability,
 *   ARIA wiring, and Escape dismissal for ConfidenceScoreBadge and DrawToolbar.
 *
 * RESPONSIBILITIES:
 *   - Verify ConfidenceScoreBadge uses a focusable button with aria-describedby,
 *     role="tooltip", group-focus-within:opacity-100, pointer-events-auto, and
 *     Escape dismissal without moving focus.
 *   - Verify DrawToolbar ToolbarButton and Layer Opacity tooltips expose
 *     role="tooltip", group-focus-within:opacity-100, pointer-events-auto,
 *     omit duplicate title attributes, and dismiss on Escape without moving focus.
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite discovered by `npm run test:discover`.
 *
 * HARNESS: node:test + jsdom + React 19 createRoot + act.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { ConfidenceScoreBadge } from '../valuation/ConfidenceScoreBadge';
import { DrawToolbar } from '../map/DrawToolbar';

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevSVGElement = globalThis.SVGElement;
  const prevElement = globalThis.Element;
  const prevNode = globalThis.Node;
  const prevKeyboardEvent = globalThis.KeyboardEvent;
  const prevFocusEvent = globalThis.FocusEvent;
  const prevMouseEvent = globalThis.MouseEvent;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).KeyboardEvent = dom.window.KeyboardEvent;
  (globalThis as Record<string, unknown>).FocusEvent = dom.window.FocusEvent;
  (globalThis as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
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
    await fn({ dom, container, mount });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    Object.defineProperty(globalThis, 'navigator', {
      value: prevNavigator,
      configurable: true,
      writable: true,
    });
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).SVGElement = prevSVGElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).KeyboardEvent = prevKeyboardEvent;
    (globalThis as Record<string, unknown>).FocusEvent = prevFocusEvent;
    (globalThis as Record<string, unknown>).MouseEvent = prevMouseEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('Tooltip accessibility and Escape dismissal', () => {
  it('ConfidenceScoreBadge renders a focusable button trigger, hoverable tooltip, and dismisses on Escape without moving focus', async () => {
    await withDom(async ({ dom, container, mount }) => {
      await mount(React.createElement(ConfidenceScoreBadge, { score: 88, category: 'High' }));

      const button = container.querySelector('button[type="button"]') as HTMLButtonElement | null;
      assert.ok(button, 'ConfidenceScoreBadge trigger must be a button[type="button"]');
      assert.ok(button.className.includes('focus-visible:ring-focus-ring'), 'Trigger must have focus-visible ring');

      const describedBy = button.getAttribute('aria-describedby');
      assert.ok(describedBy, 'Trigger must set aria-describedby');

      const tooltip = dom.window.document.getElementById(describedBy);
      assert.ok(tooltip, 'aria-describedby target must exist');
      assert.strictEqual(tooltip.getAttribute('role'), 'tooltip');
      assert.ok(tooltip.className.includes('group-focus-within:opacity-100'));
      assert.ok(tooltip.className.includes('pointer-events-auto'));

      // Focus the trigger button
      await act(async () => {
        button.focus();
      });
      assert.strictEqual(dom.window.document.activeElement, button);
      assert.ok(tooltip.className.includes('group-focus-within:opacity-100'));

      // Press Escape -> dismisses tooltip without moving focus and stops propagation
      let bubbleReceived = false;
      const bubbleListener = () => {
        bubbleReceived = true;
      };
      dom.window.addEventListener('keydown', bubbleListener);

      await act(async () => {
        dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      dom.window.removeEventListener('keydown', bubbleListener);

      assert.strictEqual(dom.window.document.activeElement, button, 'Escape must not move focus');
      assert.strictEqual(bubbleReceived, false, 'Escape should stopPropagation while tooltip is open');
      assert.ok(tooltip.className.includes('pointer-events-none'), 'Dismissed tooltip hides with pointer-events-none');
      assert.ok(!tooltip.className.includes('group-focus-within:opacity-100'), 'Dismissed tooltip overrides focus reveal');

      // Blur resets dismissed state for next focus
      await act(async () => {
        button.blur();
      });
      assert.ok(tooltip.className.includes('group-focus-within:opacity-100'), 'Blurring resets dismissed state');
      assert.ok(tooltip.className.includes('pointer-events-auto'));
    });
  });

  it('DrawToolbar tooltips expose focus reveal, hoverability, no duplicate title, and Escape dismissal', async () => {
    await withDom(async ({ dom, container, mount }) => {
      await mount(
        React.createElement(DrawToolbar, {
          activeMode: 'select',
          onModeChange: () => {},
          layerOpacity: 0.8,
          onLayerOpacityChange: () => {},
        })
      );

      // Verify ToolbarButton trigger & tooltip
      const selectButton = container.querySelector('button[aria-label="Select tool"]') as HTMLButtonElement | null;
      assert.ok(selectButton, 'Select tool toolbar button must exist');
      assert.strictEqual(selectButton.getAttribute('title'), null, 'ToolbarButton must not set duplicate title attribute');
      const selectTooltipId = selectButton.getAttribute('aria-describedby');
      assert.ok(selectTooltipId, 'ToolbarButton must set aria-describedby');
      const selectTooltip = dom.window.document.getElementById(selectTooltipId);
      assert.ok(selectTooltip, 'ToolbarButton tooltip must exist');
      assert.strictEqual(selectTooltip.getAttribute('role'), 'tooltip');
      assert.ok(selectTooltip.className.includes('group-focus-within:opacity-100'));
      assert.ok(selectTooltip.className.includes('pointer-events-auto'));
      assert.ok(selectTooltip.className.includes('pr-3'), 'Tooltip must include transparent hover-bridge padding');

      // Focus and press Escape on ToolbarButton
      await act(async () => {
        selectButton.focus();
      });
      assert.strictEqual(dom.window.document.activeElement, selectButton);
      await act(async () => {
        dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      assert.strictEqual(dom.window.document.activeElement, selectButton, 'Escape must not move focus');
      assert.ok(selectTooltip.className.includes('pointer-events-none'));
      assert.ok(!selectTooltip.className.includes('group-focus-within:opacity-100'));

      // Blur resets dismissed state
      await act(async () => {
        selectButton.blur();
      });
      assert.ok(selectTooltip.className.includes('group-focus-within:opacity-100'));

      // Verify Layer Opacity range input & tooltip
      const opacityInput = container.querySelector('#draw-toolbar-layer-opacity') as HTMLInputElement | null;
      assert.ok(opacityInput, 'Layer Opacity range input must exist');
      const opacityTooltipId = opacityInput.getAttribute('aria-describedby');
      assert.strictEqual(opacityTooltipId, 'tooltip-draw-layer-opacity');
      const opacityTooltip = dom.window.document.getElementById(opacityTooltipId!);
      assert.ok(opacityTooltip, 'Layer Opacity tooltip must exist');
      assert.strictEqual(opacityTooltip.getAttribute('role'), 'tooltip');
      assert.strictEqual(opacityTooltip.getAttribute('aria-hidden'), null, 'Layer Opacity tooltip must not be aria-hidden');
      assert.ok(opacityTooltip.className.includes('group-focus-within:opacity-100'));
      assert.ok(opacityTooltip.className.includes('pointer-events-auto'));

      // Focus and press Escape on Layer Opacity slider
      await act(async () => {
        opacityInput.focus();
      });
      await act(async () => {
        dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      assert.strictEqual(dom.window.document.activeElement, opacityInput);
      assert.ok(opacityTooltip.className.includes('pointer-events-none'));
      assert.ok(!opacityTooltip.className.includes('group-focus-within:opacity-100'));
    });
  });
});
