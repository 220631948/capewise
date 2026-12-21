/**
 * ============================================================
 * FILE: src/components/ui/__tests__/FormField.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared FormField primitive and its automatic
 *   accessibility wiring across Input, Textarea, SelectTrigger, and
 *   native form elements (direct children and FormFieldControl).
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { FormField, FormFieldControl, type FormFieldProps } from '../FormField';
import { Input } from '../Input';
import { Textarea } from '../Textarea';
import { Select, SelectTrigger, SelectValue } from '../select';

function createField(props: Omit<FormFieldProps, 'children'>, children: React.ReactNode) {
  return React.createElement(FormField, { ...props, children });
}

function installDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevHTMLFormElement = globalThis.HTMLFormElement;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).HTMLFormElement = dom.window.HTMLFormElement;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    restore() {
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
      (globalThis as Record<string, unknown>).HTMLFormElement = prevHTMLFormElement;
      Object.defineProperty(globalThis, 'navigator', {
        value: prevNavigator,
        configurable: true,
      });
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    },
  };
}

async function renderIntoDom(element: React.ReactElement) {
  const env = installDom();
  const { createRoot } = await import('react-dom/client');
  const container = env.dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  return {
    container,
    document: env.dom.window.document,
    async cleanup() {
      await act(async () => {
        root.unmount();
      });
      env.restore();
    },
  };
}

test('1. FormField auto-wires label htmlFor and Input id via useId()', async () => {
  const { container, cleanup } = await renderIntoDom(
    createField(
      { label: 'Work Email', required: true },
      React.createElement(Input, { type: 'email', autoComplete: 'email' })
    )
  );
  try {
    const label = container.querySelector('label');
    const input = container.querySelector('input');
    assert.ok(label, 'Expected label element');
    assert.ok(input, 'Expected input element');
    assert.ok(input.id.length > 0, 'Expected generated id on input');
    assert.strictEqual(label.getAttribute('for'), input.id);
    assert.strictEqual(input.getAttribute('aria-required'), 'true');
    assert.strictEqual(input.getAttribute('autocomplete'), 'email');
    assert.strictEqual(input.getAttribute('aria-invalid'), null);
  } finally {
    await cleanup();
  }
});

test('2. FormField wires helperText and inline error (role="alert") into aria-describedby and aria-invalid', async () => {
  const { container, document, cleanup } = await renderIntoDom(
    createField(
      {
        label: 'Password',
        helperText: 'At least 8 characters.',
        error: 'Password is too short.',
      },
      React.createElement(Input, { type: 'password' })
    )
  );
  try {
    const input = container.querySelector('input')!;
    const alert = container.querySelector('[role="alert"]');
    assert.ok(alert, 'Expected inline error element with role="alert"');
    assert.strictEqual(alert.textContent, 'Password is too short.');
    assert.strictEqual(input.getAttribute('aria-invalid'), 'true');

    const describedBy = (input.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    assert.strictEqual(describedBy.length, 2, 'Expected both helper and error IDs in aria-describedby');
    assert.ok(describedBy.includes(alert.id), 'aria-describedby must include error alert id');
    const helperEl = document.getElementById(describedBy[0]);
    assert.ok(helperEl, 'Expected helper text element referenced by aria-describedby');
    assert.strictEqual(helperEl.textContent, 'At least 8 characters.');
  } finally {
    await cleanup();
  }
});

test('3. FormField supports external errorId and invalid flag for form-level alert banners', async () => {
  const { container, cleanup } = await renderIntoDom(
    createField(
      {
        label: 'Email Address',
        invalid: true,
        errorId: 'signin-error',
      },
      React.createElement(Input, { type: 'email' })
    )
  );
  try {
    const input = container.querySelector('input')!;
    assert.strictEqual(input.getAttribute('aria-invalid'), 'true');
    assert.strictEqual(input.getAttribute('aria-describedby'), 'signin-error');
    assert.strictEqual(container.querySelector('[role="alert"]'), null);
  } finally {
    await cleanup();
  }
});

test('4. FormField hideLabel applies sr-only while keeping programmatic label association', async () => {
  const { container, cleanup } = await renderIntoDom(
    createField(
      { label: 'Search parcels', hideLabel: true },
      React.createElement(Input, { type: 'search' })
    )
  );
  try {
    const label = container.querySelector('label')!;
    const input = container.querySelector('input')!;
    assert.ok(label.className.includes('sr-only'));
    assert.strictEqual(label.getAttribute('for'), input.id);
  } finally {
    await cleanup();
  }
});

test('5. FormField wires Textarea and SelectTrigger automatically', async () => {
  const { container, cleanup } = await renderIntoDom(
    React.createElement(
      'div',
      null,
      createField(
        { label: 'Motivation', error: 'Required' },
        React.createElement(Textarea, { rows: 3 })
      ),
      createField(
        { label: 'Zoning', helperText: 'Select a target zone' },
        React.createElement(
          Select,
          { defaultValue: 'GR2' },
          React.createElement(
            SelectTrigger,
            null,
            React.createElement(SelectValue, { placeholder: 'Choose zone' })
          )
        )
      )
    )
  );
  try {
    const labels = container.querySelectorAll('label');
    const textarea = container.querySelector('textarea')!;
    const selectTrigger = container.querySelector('button[role="combobox"]')!;
    assert.strictEqual(labels[0].getAttribute('for'), textarea.id);
    assert.strictEqual(textarea.getAttribute('aria-invalid'), 'true');
    assert.ok(textarea.getAttribute('aria-describedby'));

    assert.strictEqual(labels[1].getAttribute('for'), selectTrigger.id);
    assert.ok(selectTrigger.getAttribute('aria-describedby'));
  } finally {
    await cleanup();
  }
});

test('6. FormFieldControl forwards id, aria-invalid, and aria-describedby to nested native select/input elements', async () => {
  const { container, cleanup } = await renderIntoDom(
    createField(
      { label: 'Link to Project', required: true, error: 'Please select a project' },
      React.createElement(
        'div',
        { className: 'relative' },
        React.createElement(
          FormFieldControl,
          null,
          React.createElement(
            'select',
            { defaultValue: '' },
            React.createElement('option', { value: '' }, 'None')
          )
        )
      )
    )
  );
  try {
    const label = container.querySelector('label')!;
    const select = container.querySelector('select')!;
    const alert = container.querySelector('[role="alert"]')!;
    assert.strictEqual(label.getAttribute('for'), select.id);
    assert.strictEqual(select.getAttribute('aria-invalid'), 'true');
    assert.strictEqual(select.getAttribute('aria-required'), 'true');
    assert.strictEqual(select.getAttribute('aria-describedby'), alert.id);
  } finally {
    await cleanup();
  }
});

test('7. Direct native input child inside FormField auto-wires via Radix Slot', async () => {
  const { container, cleanup } = await renderIntoDom(
    createField(
      { label: 'Company Name', error: 'Organization name is required' },
      React.createElement('input', { type: 'text', autoComplete: 'organization' })
    )
  );
  try {
    const label = container.querySelector('label')!;
    const input = container.querySelector('input')!;
    const alert = container.querySelector('[role="alert"]')!;
    assert.strictEqual(label.getAttribute('for'), input.id);
    assert.strictEqual(input.getAttribute('aria-invalid'), 'true');
    assert.strictEqual(input.getAttribute('aria-describedby'), alert.id);
    assert.strictEqual(input.getAttribute('autocomplete'), 'organization');
  } finally {
    await cleanup();
  }
});
