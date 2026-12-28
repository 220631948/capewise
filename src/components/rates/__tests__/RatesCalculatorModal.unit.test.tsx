/**
 * ============================================================
 * FILE: src/components/rates/__tests__/RatesCalculatorModal.unit.test.tsx
 * PURPOSE:
 *   Interactive jsdom regression tests for RatesCalculatorModal covering
 *   open/close lifecycle, close button callback invocation, and parcel
 *   context propagation (valuation, category, erfNumber, zoning).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';

function installModalDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLSelectElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'ResizeObserver',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  const g = globalThis as Record<string, unknown>;
  for (const key of globals) {
    saved.set(key, g[key]);
  }
  const prevNavigator = globalThis.navigator;

  for (const key of globals) {
    if (key === 'IS_REACT_ACT_ENVIRONMENT') {
      g[key] = true;
    } else if (key === 'ResizeObserver') {
      g[key] = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    } else if (key === 'requestAnimationFrame') {
      g[key] = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
    } else if (key === 'cancelAnimationFrame') {
      g[key] = (id: ReturnType<typeof setTimeout>) => clearTimeout(id);
    } else if (key === 'window') {
      g[key] = dom.window;
    } else if (key === 'document') {
      g[key] = dom.window.document;
    } else {
      g[key] = (dom.window as unknown as Record<string, unknown>)[key];
    }
  }
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });

  return {
    dom,
    restore() {
      for (const key of globals) {
        g[key] = saved.get(key);
      }
      Object.defineProperty(globalThis, 'navigator', { value: prevNavigator, configurable: true });
      dom.window.close();
    },
  };
}

describe('RatesCalculatorModal interactive regression suite', () => {
  it('renders nothing when closed, propagates parcel context when open, and fires onClose', async () => {
    const env = installModalDom();
    const { createRoot } = await import('react-dom/client');
    const { RatesCalculatorModal } = await import('@/components/rates/RatesCalculatorModal');
    const container = env.dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    let closeCount = 0;

    try {
      // Closed state: dialog must not be in DOM
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(RatesCalculatorModal, {
              isOpen: false,
              onClose: () => {
                closeCount += 1;
              },
              initialValuationZar: 12_000_000,
              initialCategory: 'industrial',
              erfNumber: '4821',
              zoning: 'GI2 General Industrial',
            })
          )
        );
      });
      assert.strictEqual(env.dom.window.document.querySelector('[role="dialog"]'), null);

      // Open state: dialog mounts with propagated parcel context
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(RatesCalculatorModal, {
              isOpen: true,
              onClose: () => {
                closeCount += 1;
              },
              initialValuationZar: 12_000_000,
              initialCategory: 'industrial',
              erfNumber: '4821',
              zoning: 'GI2 General Industrial',
            })
          )
        );
      });

      const dialog = env.dom.window.document.querySelector('[role="dialog"]');
      assert.ok(dialog, 'Dialog must render when isOpen=true');

      const dialogText = dialog.textContent || '';
      assert.ok(dialogText.includes('CoCT FY2026/27 Rates Calculator'), 'Dialog title must render');
      assert.ok(dialogText.includes('Erf 4821'), 'Parcel erfNumber context must propagate');
      assert.ok(dialogText.includes('GI2 General Industrial'), 'Parcel zoning context must propagate');

      const valInput = dialog.querySelector('#rates-valuation-input') as HTMLInputElement;
      assert.strictEqual(valInput.value, '12000000', 'Initial valuation must propagate');

      const radios = Array.from(dialog.querySelectorAll('[role="radio"]')) as HTMLButtonElement[];
      const industrialRadio = radios.find((r) => (r.textContent || '').includes('Industrial'));
      assert.ok(industrialRadio);
      assert.strictEqual(industrialRadio.getAttribute('aria-checked'), 'true', 'Industrial category must be preselected');

      // Clicking close button triggers onClose
      const closeBtn = dialog.querySelector('button[aria-label="Close dialog"]') as HTMLButtonElement;
      assert.ok(closeBtn, 'Dialog close button must be present');
      await act(async () => {
        closeBtn.click();
      });
      assert.strictEqual(closeCount, 1, 'Clicking Close dialog must invoke onClose callback');
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.restore();
    }
  });
});
