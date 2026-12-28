/**
 * ============================================================
 * FILE: src/components/ui/__tests__/RadioGroup.unit.test.tsx
 * PURPOSE:
 *   Unit and contract tests for the zero-dependency native RadioGroup
 *   and RadioGroupOption primitives, plus migration checks across all
 *   migrated radio group widgets.
 *
 * RESPONSIBILITIES:
 *   - Verify RadioGroup and RadioGroupOption are exported from @/components/ui
 *   - Verify unique useId() HTML name isolation across multiple groups
 *   - Verify checked-state rendering and onChange updates on native inputs
 *   - Verify group-level and option-level disabled behavior
 *   - Verify relative <label>, sr-only <input type="radio">, and
 *     focus-within:ring-2 focus-within:ring-focus-ring classes
 *   - Verify ThemeToggle segmented variant renders native radios and
 *     aria-hidden="true" on decorative icons
 *   - Verify all migrated widgets use RadioGroup/RadioGroupOption with
 *     zero hand-rolled role="radio" controls and zero document keydown listeners
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite protecting WCAG 2.2 SC 2.1.1 and
 *   SC 4.1.2 radio group accessibility contracts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - jsdom, react, react-dom/client
 *   - @/components/ui/RadioGroup, @/components/ui
 *   - @/components/ThemeToggle, @/contexts/ThemeContext
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unit and migration contract tests for RadioGroup.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act, useState } from 'react';
import { JSDOM } from 'jsdom';
import { RadioGroup, RadioGroupOption } from '@/components/ui/RadioGroup';
import {
  RadioGroup as BarrelRadioGroup,
  RadioGroupOption as BarrelRadioGroupOption,
} from '@/components/ui';
import { ThemeToggle } from '@/components/ThemeToggle';
import { ThemeProvider } from '@/contexts/ThemeContext';

const ROOT = path.resolve(import.meta.dirname, '../../../..');

async function withDom(fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });

  // Provide matchMedia stub for ThemeContext / ThemeToggle
  if (typeof dom.window.matchMedia !== 'function') {
    Object.defineProperty(dom.window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }

  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevHTMLElement = g.HTMLElement;
  const prevNode = g.Node;
  const prevEvent = g.Event;
  const prevLocalStorage = g.localStorage;
  const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;

  try {
    await fn({ dom, container });
  } finally {
    g.window = prevWindow;
    g.document = prevDocument;
    g.HTMLElement = prevHTMLElement;
    g.Node = prevNode;
    g.Event = prevEvent;
    g.localStorage = prevLocalStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('RadioGroup primitive', () => {
  it('exports RadioGroup and RadioGroupOption from the UI barrel', () => {
    assert.equal(BarrelRadioGroup, RadioGroup);
    assert.equal(BarrelRadioGroupOption, RadioGroupOption);
  });

  it('generates unique HTML name attributes per group via useId() and isolates groups', async () => {
    await withDom(async ({ container }) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      await act(async () => {
        root.render(
          React.createElement(
            'div',
            null,
            React.createElement(
              RadioGroup,
              { value: 'a', onChange: () => {}, 'aria-label': 'Group One' },
              React.createElement(RadioGroupOption, { value: 'a' }, 'Option A'),
              React.createElement(RadioGroupOption, { value: 'b' }, 'Option B')
            ),
            React.createElement(
              RadioGroup,
              { value: 'x', onChange: () => {}, 'aria-label': 'Group Two' },
              React.createElement(RadioGroupOption, { value: 'x' }, 'Option X'),
              React.createElement(RadioGroupOption, { value: 'y' }, 'Option Y')
            )
          )
        );
      });

      const groups = container.querySelectorAll('[role="radiogroup"]');
      assert.equal(groups.length, 2);

      const group1Inputs = Array.from(groups[0].querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
      const group2Inputs = Array.from(groups[1].querySelectorAll('input[type="radio"]')) as HTMLInputElement[];

      assert.equal(group1Inputs.length, 2);
      assert.equal(group2Inputs.length, 2);

      assert.ok(group1Inputs[0].name.length > 0, 'Group 1 must have a generated name');
      assert.equal(group1Inputs[0].name, group1Inputs[1].name, 'All options in Group 1 share one name');
      assert.equal(group2Inputs[0].name, group2Inputs[1].name, 'All options in Group 2 share one name');
      assert.notEqual(group1Inputs[0].name, group2Inputs[0].name, 'Distinct groups must have distinct names');

      assert.equal(group1Inputs[0].checked, true);
      assert.equal(group1Inputs[1].checked, false);
      assert.equal(group2Inputs[0].checked, true);
      assert.equal(group2Inputs[1].checked, false);

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('renders relative labels with focus-within ring classes wrapping sr-only native radios and updates checked state', async () => {
    await withDom(async ({ container }) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);
      const changes: string[] = [];

      function Harness() {
        const [val, setVal] = useState<'res' | 'com' | 'ind'>('res');
        return React.createElement(
          RadioGroup<'res' | 'com' | 'ind'>,
          {
            value: val,
            onChange: (next) => {
              changes.push(next);
              setVal(next);
            },
            'aria-label': 'Category',
          },
          React.createElement(RadioGroupOption, { value: 'res' }, 'Residential'),
          React.createElement(RadioGroupOption, { value: 'com' }, 'Commercial'),
          React.createElement(RadioGroupOption, { value: 'ind' }, 'Industrial')
        );
      }

      await act(async () => {
        root.render(React.createElement(Harness));
      });

      const labels = Array.from(container.querySelectorAll('label'));
      assert.equal(labels.length, 3);
      for (const label of labels) {
        assert.ok(label.className.includes('relative'), 'Label must be positioned relative to prevent scroll jumps');
        assert.ok(label.className.includes('focus-within:ring-2'), 'Label must expose focus-within:ring-2');
        assert.ok(label.className.includes('focus-within:ring-focus-ring'), 'Label must expose focus-within:ring-focus-ring');
        const input = label.querySelector('input[type="radio"]') as HTMLInputElement | null;
        assert.ok(input, 'Each label must wrap a native radio input');
        assert.ok(input.className.includes('sr-only'), 'Native radio input must be sr-only');
      }

      const inputs = Array.from(container.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
      assert.equal(inputs[0].checked, true);
      assert.equal(labels[0].getAttribute('data-state'), 'checked');
      assert.equal(labels[1].getAttribute('data-state'), 'unchecked');

      await act(async () => {
        inputs[1].click();
      });

      assert.deepEqual(changes, ['com']);
      assert.equal(inputs[0].checked, false);
      assert.equal(inputs[1].checked, true);
      assert.equal(labels[1].getAttribute('data-state'), 'checked');

      await act(async () => {
        labels[2].click();
      });

      assert.deepEqual(changes, ['com', 'ind']);
      assert.equal(inputs[2].checked, true);
      assert.equal(labels[2].getAttribute('data-state'), 'checked');

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('respects both group-level and option-level disabled states', async () => {
    await withDom(async ({ container }) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);
      const changes: string[] = [];

      await act(async () => {
        root.render(
          React.createElement(
            'div',
            null,
            React.createElement(
              RadioGroup,
              {
                value: 'a',
                onChange: (v) => changes.push(v),
                'aria-label': 'Partial disabled group',
              },
              React.createElement(RadioGroupOption, { value: 'a' }, 'Enabled A'),
              React.createElement(RadioGroupOption, { value: 'b', disabled: true }, 'Disabled B')
            ),
            React.createElement(
              RadioGroup,
              {
                value: 'x',
                disabled: true,
                onChange: (v) => changes.push(v),
                'aria-label': 'Fully disabled group',
              },
              React.createElement(RadioGroupOption, { value: 'x' }, 'Disabled X'),
              React.createElement(RadioGroupOption, { value: 'y' }, 'Disabled Y')
            )
          )
        );
      });

      const groups = container.querySelectorAll('[role="radiogroup"]');
      const partialInputs = Array.from(groups[0].querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
      const fullInputs = Array.from(groups[1].querySelectorAll('input[type="radio"]')) as HTMLInputElement[];

      assert.equal(partialInputs[0].disabled, false);
      assert.equal(partialInputs[1].disabled, true);
      assert.equal(fullInputs[0].disabled, true);
      assert.equal(fullInputs[1].disabled, true);

      await act(async () => {
        partialInputs[1].click();
        fullInputs[1].click();
      });

      assert.deepEqual(changes, [], 'Disabled radio options must not invoke onChange');

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('ThemeToggle segmented variant renders native radio inputs and marks decorative icons aria-hidden', async () => {
    await withDom(async ({ container }) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      await act(async () => {
        root.render(
          React.createElement(
            ThemeProvider,
            null,
            React.createElement(ThemeToggle, { variant: 'segmented' })
          )
        );
      });

      const group = container.querySelector('[role="radiogroup"][aria-label="Select color theme"]');
      assert.ok(group, 'ThemeToggle segmented variant must render a radiogroup');

      const inputs = Array.from(group.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
      assert.equal(inputs.length, 3, 'ThemeToggle segmented variant must render 3 native radio inputs');
      assert.deepEqual(
        inputs.map((i) => i.value),
        ['light', 'dark', 'system']
      );
      assert.equal(inputs[0].name, inputs[1].name);
      assert.equal(inputs[1].name, inputs[2].name);

      const svgs = Array.from(group.querySelectorAll('svg'));
      assert.equal(svgs.length, 3, 'ThemeToggle segmented variant must render 3 theme icons');
      for (const svg of svgs) {
        assert.equal(svg.getAttribute('aria-hidden'), 'true', 'Decorative theme icons must have aria-hidden="true"');
      }

      await act(async () => {
        inputs[1].click();
      });
      assert.equal(inputs[1].checked, true, 'Clicking dark mode native radio must select dark theme');

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('verifies all 7 migrated widgets use RadioGroup/RadioGroupOption with zero custom role="radio" controls', () => {
    const migratedFiles = [
      'src/components/rates/RatesCalculatorPanel.tsx',
      'src/components/ThemeToggle.tsx',
      'src/components/export/ExportChoiceDialog.tsx',
      'src/components/map/ExportDataModal.tsx',
      'src/components/WorkspaceOnboardingModal.tsx',
      'src/pages/app/ProfilePage.tsx',
      'src/components/tax/UdzTaxSimulatorStudio.tsx',
    ];

    for (const relPath of migratedFiles) {
      const content = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      assert.match(content, /\bRadioGroup\b/, `${relPath} must use RadioGroup`);
      assert.match(content, /\bRadioGroupOption\b/, `${relPath} must use RadioGroupOption`);
      assert.doesNotMatch(
        content,
        /role="radio"/,
        `${relPath} must not contain hand-rolled role="radio" buttons`
      );
    }

    const udzContent = fs.readFileSync(
      path.join(ROOT, 'src/components/tax/UdzTaxSimulatorStudio.tsx'),
      'utf8'
    );
    assert.doesNotMatch(
      udzContent,
      /document\.addEventListener\(['"]keydown['"]/,
      'UdzTaxSimulatorStudio must not register a document-level keydown listener for radio navigation'
    );

    const profileContent = fs.readFileSync(path.join(ROOT, 'src/pages/app/ProfilePage.tsx'), 'utf8');
    assert.match(profileContent, /<Sun\b[^>]*aria-hidden="true"/);
    assert.match(profileContent, /<Moon\b[^>]*aria-hidden="true"/);
    assert.match(profileContent, /<Monitor\b[^>]*aria-hidden="true"/);
  });
});
