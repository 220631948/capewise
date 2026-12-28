/**
 * ============================================================
 * FILE: src/components/rates/__tests__/RatesCalculatorModal.unit.test.tsx
 * PURPOSE:
 *   Interactive jsdom unit tests for RatesCalculatorModal covering open/close
 *   lifecycle, close button callback propagation, and parcel context props
 *   (initialValuationZar, initialCategory, erfNumber, zoning).
 *
 * RESPONSIBILITIES:
 *   - Verify modal content is absent when isOpen is false
 *   - Verify modal renders title, description, and RatesCalculatorPanel when isOpen is true
 *   - Verify parcel props propagate to the embedded RatesCalculatorPanel
 *   - Verify clicking the close trigger invokes onClose
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/components/rates/RatesCalculatorModal.tsx.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - ../RatesCalculatorModal
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created interactive jsdom test suite for RatesCalculatorModal.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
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
    'HTMLButtonElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
  }

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    restore() {
      for (const [key, value] of saved.entries()) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

test('RatesCalculatorModal renders nothing when closed and opens with parcel props when isOpen=true', async () => {
  const env = setupDom();
  const { createRoot } = await import('react-dom/client');
  const { RatesCalculatorModal } = await import('../RatesCalculatorModal');

  const container = env.dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  let closeCalls = 0;

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(RatesCalculatorModal, {
            isOpen: false,
            onClose: () => {
              closeCalls += 1;
            },
            initialValuationZar: 5_000_000,
            initialCategory: 'industrial',
            erfNumber: '4821',
            zoning: 'GI1',
          })
        )
      );
    });

    assert.strictEqual(
      env.dom.window.document.querySelector('[role="dialog"]'),
      null,
      'Closed modal must not mount dialog content'
    );

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(RatesCalculatorModal, {
            isOpen: true,
            onClose: () => {
              closeCalls += 1;
            },
            initialValuationZar: 5_000_000,
            initialCategory: 'industrial',
            erfNumber: '4821',
            zoning: 'GI1',
          })
        )
      );
    });

    const dialog = env.dom.window.document.querySelector('[role="dialog"]');
    assert.ok(dialog, 'Open modal must render role="dialog"');

    const dialogText = dialog.textContent || '';
    assert.ok(dialogText.includes('CoCT FY2026/27 Rates Calculator'), 'Dialog title must render');
    assert.ok(dialogText.includes('Erf 4821'), 'Parcel erfNumber prop must propagate');
    assert.ok(dialogText.includes('(GI1)'), 'Parcel zoning prop must propagate');

    const valuationInput = dialog.querySelector('#rates-valuation-input') as HTMLInputElement;
    assert.ok(valuationInput, 'Embedded RatesCalculatorPanel input must render');
    assert.strictEqual(valuationInput.value, '5000000');

    const radios = Array.from(dialog.querySelectorAll('[role="radio"]')) as HTMLButtonElement[];
    const commercialRadio = radios.find((el) => (el.textContent || '').includes('Industrial'));
    assert.ok(commercialRadio);
    assert.strictEqual(commercialRadio.getAttribute('aria-checked'), 'true');

    // Click close button
    const closeBtn = dialog.querySelector('button[aria-label="Close dialog"]') as HTMLButtonElement;
    assert.ok(closeBtn, 'Close dialog button must render');
    await act(async () => {
      closeBtn.click();
    });
    assert.strictEqual(closeCalls, 1, 'Clicking close button must invoke onClose once');
  } finally {
    await act(async () => {
      root.unmount();
    });
    env.restore();
  }
});
