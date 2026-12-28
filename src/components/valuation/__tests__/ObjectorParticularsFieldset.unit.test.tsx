/**
 * ============================================================
 * FILE: src/components/valuation/__tests__/ObjectorParticularsFieldset.unit.test.tsx
 * PURPOSE:
 *   Unit tests for ObjectorParticularsFieldset verifying standardized
 *   labels, legal capacity options, dark-mode classes, density layouts,
 *   unique useId label/control bindings, and WCAG 2.2 AA validation alerts.
 *
 * RESPONSIBILITIES:
 *   - Verify standardized legend, SA ID / Registration # label,
 *     Authorized Representative role option, and explicit dark:* input classes
 *   - Verify compact (drawer) vs standard (page) density spacing and grid classes
 *   - Verify all six controls have unique id/htmlFor bindings
 *   - Verify blur triggers role="alert", aria-invalid="true", and aria-describedby
 *   - Verify typing valid input updates state and clears the validation alert
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for the shared MPRA Section 50 objector fieldset component.
 *
 * KEY ELEMENTS:
 *   - renderToString markup and density assertions
 *   - JSDOM interactive blur/change accessibility assertions
 *
 * DEPENDENCIES:
 *   - react, react-dom/server, react-dom/client, jsdom, node:test, node:assert/strict
 *   - ../ObjectorParticularsFieldset, ../useObjectorParticularsForm
 *
 * DATA FLOW:
 *   Input: ObjectorParticularsFieldset mounted with useObjectorParticularsForm
 *   Output: DOM/HTML assertions verifying accessibility and styling parity
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created unit test suite for ObjectorParticularsFieldset.
 * ============================================================
 */

import React, { act } from 'react';
import { renderToString } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import { ObjectorParticularsFieldset, type ObjectorFieldsetDensity } from '../ObjectorParticularsFieldset';
import { useObjectorParticularsForm } from '../useObjectorParticularsForm';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = globalThis.Node;
  const prevEvent = globalThis.Event;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevHTMLInputElement = globalThis.HTMLInputElement;
  (globalThis as unknown as Record<string, unknown>).window = dom.window;
  (globalThis as unknown as Record<string, unknown>).document = dom.window.document;
  (globalThis as unknown as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as unknown as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as unknown as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as unknown as Record<string, unknown>).HTMLInputElement = dom.window.HTMLInputElement;
  (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      (globalThis as unknown as Record<string, unknown>).window = prevWindow;
      (globalThis as unknown as Record<string, unknown>).document = prevDocument;
      (globalThis as unknown as Record<string, unknown>).Node = prevNode;
      (globalThis as unknown as Record<string, unknown>).Event = prevEvent;
      (globalThis as unknown as Record<string, unknown>).HTMLElement = prevHTMLElement;
      (globalThis as unknown as Record<string, unknown>).HTMLInputElement = prevHTMLInputElement;
    },
  };
}

function FieldsetHarness({ density }: { density?: ObjectorFieldsetDensity }) {
  const form = useObjectorParticularsForm({ authUser: null, parcelAddress: '' });
  return <ObjectorParticularsFieldset form={form} density={density} />;
}

test('renders standardized legend, SA ID label, Authorized Representative option, and dark-mode input classes in both densities', () => {
  for (const density of ['compact', 'standard'] as const) {
    const html = renderToString(<FieldsetHarness density={density} />);

    assert.ok(
      html.includes('Objector Particulars (MPRA Section 50)'),
      `${density}: must render standardized MPRA Section 50 legend text`
    );
    assert.ok(
      !html.includes('Section 49'),
      `${density}: must not cite invalid MPRA Section 49`
    );
    assert.ok(
      html.includes('SA ID / Registration #'),
      `${density}: must render standardized SA ID / Registration # label`
    );
    assert.ok(
      html.includes('Authorized Representative'),
      `${density}: must render standardized Authorized Representative role option`
    );
    assert.ok(
      !html.includes('Authorized Agent'),
      `${density}: must not render legacy drifted Authorized Agent label`
    );
    assert.ok(
      html.includes('bg-elevated') &&
        html.includes('text-fg-primary') &&
        html.includes('border-border-default'),
      `${density}: must include semantic theme-aware input classes`
    );
  }

  const compactHtml = renderToString(<FieldsetHarness density="compact" />);
  const standardHtml = renderToString(<FieldsetHarness density="standard" />);

  assert.ok(compactHtml.includes('space-y-2.5 p-3'), 'compact density preserves drawer spacing');
  assert.ok(compactHtml.includes('grid-cols-2 gap-2'), 'compact density preserves 2-col drawer grid');
  assert.ok(standardHtml.includes('space-y-3'), 'standard density preserves page spacing');
  assert.ok(
    standardHtml.includes('grid-cols-1 gap-3 sm:grid-cols-2'),
    'standard density preserves responsive page grid'
  );
});

test('binds unique useId htmlFor/id pairs and shows accessible role="alert" errors on blur', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(React.createElement(FieldsetHarness, { density: 'standard' }));
    });

    const labels = Array.from(container.querySelectorAll('label')) as Element[];
    assert.equal(labels.length, 6, 'must render 6 labeled objector controls');

    const ids = new Set<string>();
    for (const label of labels) {
      const targetId = label.getAttribute('for');
      assert.ok(targetId, 'each label must have an htmlFor attribute');
      assert.equal(ids.has(targetId), false, 'each control id must be unique');
      ids.add(targetId);
      assert.ok(container.querySelector(`[id="${targetId}"]`), `control with id=${targetId} must exist`);
    }

    const nameInput = container.querySelector('input[autocomplete="name"]') as HTMLInputElement;
    assert.ok(nameInput, 'Full Legal Name input must exist');
    assert.equal(nameInput.getAttribute('aria-invalid'), 'false');
    assert.equal(nameInput.getAttribute('aria-describedby'), null);
    assert.equal(container.querySelector('[role="alert"]'), null);

    // Trigger blur without entering a name -> reveals inline role="alert" error
    await act(async () => {
      nameInput.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }));
    });

    assert.equal(nameInput.getAttribute('aria-invalid'), 'true');
    const errorId = nameInput.getAttribute('aria-describedby');
    assert.equal(errorId, `${nameInput.id}-error`);

    const alertEl = container.querySelector(`[id="${errorId}"]`);
    assert.ok(alertEl, 'linked error element must be rendered');
    assert.equal(alertEl?.getAttribute('role'), 'alert');
    assert.equal(alertEl?.textContent, 'Full legal name is required.');

    // Enter a valid name -> error clears and aria-invalid resets to false
    await act(async () => {
      const nativeValueSetter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      nativeValueSetter?.call(nameInput, 'Thabo Mokoena');
      nameInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      nameInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });

    assert.equal(nameInput.getAttribute('aria-invalid'), 'false');
    assert.equal(nameInput.getAttribute('aria-describedby'), null);
    assert.equal(container.querySelector(`[id="${errorId}"]`), null);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
