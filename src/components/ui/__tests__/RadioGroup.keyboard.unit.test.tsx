/**
 * ============================================================
 * FILE: src/components/ui/__tests__/RadioGroup.keyboard.unit.test.tsx
 * PURPOSE:
 *   Verify WAI-ARIA RadioGroup keyboard navigation, roving tabIndex,
 *   arrow-key wrapping, disabled item skipping, and icon aria-hidden
 *   contracts on the shared Radix UI RadioGroup primitive and migrated
 *   widgets.
 *
 * RESPONSIBILITIES:
 *   - Test RadioGroup roving tabIndex (0 on active, -1 on inactive)
 *   - Test ArrowRight, ArrowDown, ArrowLeft, ArrowUp cycling & wrapping
 *   - Test disabled RadioGroupItem skipping during arrow navigation
 *   - Test ThemeToggle segmented RadioGroup & aria-hidden decorative icons
 *   - Test UdzTaxSimulatorStudio RadioGroup isolation (no document keydown hijack)
 *   - Verify static adoption contracts for migrated widgets
 *
 * ARCHITECTURE ROLE:
 *   Unit and regression test suite for WCAG 2.2 SC 2.1.1 & SC 4.1.2.
 *
 * HARNESS: jsdom + createRoot + act (mirrored from Tabs.keyboard.unit.test.tsx).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act, useState } from 'react';
import { JSDOM } from 'jsdom';

type RadioGroupModule = typeof import('../RadioGroup');
type ThemeContextModule = typeof import('@/contexts/ThemeContext');
type ThemeToggleModule = typeof import('@/components/ThemeToggle');
type UdzModule = typeof import('@/components/tax/UdzTaxSimulatorStudio');

interface DomContext {
  dom: JSDOM;
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  pressKey: (target: Element, key: string) => Promise<void>;
  RadioGroupMod: RadioGroupModule;
  ThemeContextMod: ThemeContextModule;
  ThemeToggleMod: ThemeToggleModule;
  UdzMod: UdzModule;
}

async function withRadioDom(fn: (ctx: DomContext) => Promise<void> | void): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/profile',
    pretendToBeVisual: true,
  });

  // Polyfill matchMedia for ThemeContext / ThemeToggle in jsdom
  Object.defineProperty(dom.window, 'matchMedia', {
    writable: true,
    configurable: true,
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

  const globalsToPatch = [
    'window',
    'document',
    'HTMLElement',
    'Element',
    'Node',
    'Event',
    'KeyboardEvent',
    'MouseEvent',
    'FocusEvent',
    'localStorage',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globalsToPatch) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
    (globalThis as Record<string, unknown>)[key] = (dom.window as unknown as Record<string, unknown>)[key];
  }
  const origGetComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as Record<string, unknown>).getComputedStyle = (elt: Element, pseudoElt?: string | null) => {
    const style = origGetComputedStyle(elt, pseudoElt);
    return new Proxy(style, {
      get(target, prop, receiver) {
        if (prop === 'animationName') {
          const val = Reflect.get(target, prop, target);
          return val || 'none';
        }
        const val = Reflect.get(target, prop, receiver);
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
  };
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const RadioGroupMod = await import('../RadioGroup');
  const ThemeContextMod = await import('@/contexts/ThemeContext');
  const ThemeToggleMod = await import('@/components/ThemeToggle');
  const UdzMod = await import('@/components/tax/UdzTaxSimulatorStudio');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  const pressKey = async (target: Element, key: string) => {
    await act(async () => {
      target.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
  };

  try {
    await fn({
      dom,
      container,
      mount,
      pressKey,
      RadioGroupMod,
      ThemeContextMod,
      ThemeToggleMod,
      UdzMod,
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of globalsToPatch) {
      (globalThis as Record<string, unknown>)[key] = saved.get(key);
    }
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('Shared RadioGroup primitive keyboard & ARIA contracts', () => {
  it('supports roving tabIndex and ArrowRight/ArrowDown/ArrowLeft/ArrowUp cycling with wrapping', async () => {
    await withRadioDom(async ({ dom, container, mount, pressKey, RadioGroupMod }) => {
      const { RadioGroup, RadioGroupItem } = RadioGroupMod;
      const changes: string[] = [];

      function Harness() {
        const [value, setValue] = useState('residential');
        return (
          <RadioGroup
            variant="card"
            value={value}
            onValueChange={(next) => {
              changes.push(next);
              setValue(next);
            }}
            aria-label="Property Rating Category"
          >
            <RadioGroupItem variant="card" value="residential">Residential</RadioGroupItem>
            <RadioGroupItem variant="card" value="commercial">Commercial</RadioGroupItem>
            <RadioGroupItem variant="card" value="industrial">Industrial</RadioGroupItem>
          </RadioGroup>
        );
      }

      await mount(<Harness />);

      const group = container.querySelector('[role="radiogroup"]') as HTMLElement;
      assert.ok(group, 'radiogroup must exist');
      assert.equal(group.getAttribute('aria-label'), 'Property Rating Category');

      const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
      assert.equal(radios.length, 3);
      assert.equal(radios[0].getAttribute('aria-checked'), 'true');
      assert.equal(radios[1].getAttribute('aria-checked'), 'false');
      assert.equal(radios[2].getAttribute('aria-checked'), 'false');

      // Focus active radio -> roving tabIndex (0 on active, -1 on inactive)
      await act(async () => {
        radios[0].focus();
      });
      assert.equal(radios[0].getAttribute('tabindex'), '0');
      assert.equal(radios[1].getAttribute('tabindex'), '-1');
      assert.equal(radios[2].getAttribute('tabindex'), '-1');

      // ArrowRight -> selects Commercial and moves focus
      await pressKey(radios[0], 'ArrowRight');
      assert.equal(dom.window.document.activeElement, radios[1]);
      assert.equal(radios[1].getAttribute('aria-checked'), 'true');
      assert.equal(radios[1].getAttribute('tabindex'), '0');
      assert.equal(radios[0].getAttribute('tabindex'), '-1');

      // ArrowDown -> selects Industrial and moves focus
      await pressKey(radios[1], 'ArrowDown');
      assert.equal(dom.window.document.activeElement, radios[2]);
      assert.equal(radios[2].getAttribute('aria-checked'), 'true');

      // ArrowRight from last item -> wraps to Residential
      await pressKey(radios[2], 'ArrowRight');
      assert.equal(dom.window.document.activeElement, radios[0]);
      assert.equal(radios[0].getAttribute('aria-checked'), 'true');

      // ArrowLeft from first item -> wraps to Industrial
      await pressKey(radios[0], 'ArrowLeft');
      assert.equal(dom.window.document.activeElement, radios[2]);
      assert.equal(radios[2].getAttribute('aria-checked'), 'true');

      // ArrowUp -> moves back to Commercial
      await pressKey(radios[2], 'ArrowUp');
      assert.equal(dom.window.document.activeElement, radios[1]);
      assert.equal(radios[1].getAttribute('aria-checked'), 'true');

      assert.deepEqual(changes, ['commercial', 'industrial', 'residential', 'industrial', 'commercial']);
    });
  });

  it('skips disabled items during arrow-key navigation', async () => {
    await withRadioDom(async ({ dom, container, mount, pressKey, RadioGroupMod }) => {
      const { RadioGroup, RadioGroupItem } = RadioGroupMod;

      function DisabledHarness() {
        const [value, setValue] = useState('a');
        return (
          <RadioGroup value={value} onValueChange={setValue} aria-label="Disabled test">
            <RadioGroupItem value="a">Option A</RadioGroupItem>
            <RadioGroupItem value="b" disabled>Option B</RadioGroupItem>
            <RadioGroupItem value="c">Option C</RadioGroupItem>
          </RadioGroup>
        );
      }

      await mount(<DisabledHarness />);
      const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
      assert.equal(radios[1].disabled, true);

      await act(async () => {
        radios[0].focus();
      });

      await pressKey(radios[0], 'ArrowRight');
      assert.equal(dom.window.document.activeElement, radios[2]);
      assert.equal(radios[2].getAttribute('aria-checked'), 'true');
      assert.equal(radios[1].getAttribute('aria-checked'), 'false');
    });
  });

  it('ThemeToggle segmented variant uses RadioGroup arrow navigation and marks decorative icons aria-hidden', async () => {
    await withRadioDom(async ({ dom, container, mount, pressKey, ThemeContextMod, ThemeToggleMod }) => {
      const { ThemeProvider } = ThemeContextMod;
      const { ThemeToggle } = ThemeToggleMod;

      await mount(
        <ThemeProvider defaultTheme="light">
          <ThemeToggle variant="segmented" />
        </ThemeProvider>
      );

      const group = container.querySelector('[role="radiogroup"]') as HTMLElement;
      assert.ok(group);
      assert.equal(group.getAttribute('aria-label'), 'Select color theme');

      const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
      assert.equal(radios.length, 3);
      assert.equal(radios[0].getAttribute('aria-checked'), 'true');

      // Decorative icons inside each radio must have aria-hidden="true"
      for (const radio of radios) {
        const svg = radio.querySelector('svg');
        assert.ok(svg, 'theme radio should render an icon');
        assert.equal(svg!.getAttribute('aria-hidden'), 'true');
      }

      await act(async () => {
        radios[0].focus();
      });
      assert.equal(radios[0].getAttribute('tabindex'), '0');
      assert.equal(radios[1].getAttribute('tabindex'), '-1');

      await pressKey(radios[0], 'ArrowRight');
      assert.equal(dom.window.document.activeElement, radios[1]);
      assert.equal(radios[1].getAttribute('aria-checked'), 'true');
    });
  });

  it('UdzTaxSimulatorStudio uses RadioGroup without hijacking arrow keys from sibling RadioGroups', async () => {
    await withRadioDom(async ({ dom, container, mount, pressKey, RadioGroupMod, UdzMod }) => {
      const { RadioGroup, RadioGroupItem } = RadioGroupMod;
      const { UdzTaxSimulatorStudio } = UdzMod;

      function SiblingHarness() {
        const [crs, setCrs] = useState('lo19');
        return (
          <div>
            <RadioGroup value={crs} onValueChange={setCrs} aria-label="Sibling CRS">
              <RadioGroupItem value="lo19">Lo19</RadioGroupItem>
              <RadioGroupItem value="local">Local</RadioGroupItem>
            </RadioGroup>
            <UdzTaxSimulatorStudio />
          </div>
        );
      }

      await mount(<SiblingHarness />);

      const groups = Array.from(container.querySelectorAll('[role="radiogroup"]'));
      assert.equal(groups.length, 2);

      const siblingRadios = Array.from(groups[0].querySelectorAll<HTMLButtonElement>('[role="radio"]'));
      const udzRadios = Array.from(groups[1].querySelectorAll<HTMLButtonElement>('[role="radio"]'));
      assert.equal(udzRadios.length, 3);
      assert.equal(udzRadios[0].getAttribute('aria-checked'), 'true');

      // Navigate sibling radiogroup: UDZ radiogroup must remain untouched
      await act(async () => {
        siblingRadios[0].focus();
      });
      await pressKey(siblingRadios[0], 'ArrowRight');
      assert.equal(dom.window.document.activeElement, siblingRadios[1]);
      assert.equal(siblingRadios[1].getAttribute('aria-checked'), 'true');
      assert.equal(udzRadios[0].getAttribute('aria-checked'), 'true');

      // Navigate UDZ radiogroup directly
      await act(async () => {
        udzRadios[0].focus();
      });
      await pressKey(udzRadios[0], 'ArrowRight');
      assert.equal(dom.window.document.activeElement, udzRadios[1]);
      assert.equal(udzRadios[1].getAttribute('aria-checked'), 'true');
    });
  });

  it('migrated files use RadioGroup/RadioGroupItem and preserve native ScopeRadio + aria-hidden icons', () => {
    const root = process.cwd();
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
      const content = fs.readFileSync(path.join(root, relPath), 'utf8');
      assert.match(content, /<RadioGroup\b/, `${relPath} must use <RadioGroup>`);
      assert.match(content, /<RadioGroupItem\b/, `${relPath} must use <RadioGroupItem>`);
      assert.doesNotMatch(content, /role="radio"/, `${relPath} must not contain raw role="radio"`);
    }

    const udzContent = fs.readFileSync(
      path.join(root, 'src/components/tax/UdzTaxSimulatorStudio.tsx'),
      'utf8'
    );
    assert.doesNotMatch(
      udzContent,
      /document\.addEventListener\(\s*['"]keydown['"]/,
      'UdzTaxSimulatorStudio must not attach a global document keydown listener'
    );

    const profileContent = fs.readFileSync(path.join(root, 'src/pages/app/ProfilePage.tsx'), 'utf8');
    assert.match(profileContent, /<Sun\b[^>]*aria-hidden="true"/);
    assert.match(profileContent, /<Moon\b[^>]*aria-hidden="true"/);
    assert.match(profileContent, /<Monitor\b[^>]*aria-hidden="true"/);

    const exportChoiceContent = fs.readFileSync(
      path.join(root, 'src/components/export/ExportChoiceDialog.tsx'),
      'utf8'
    );
    assert.match(exportChoiceContent, /type="radio"/, 'ScopeRadio must remain native <input type="radio">');
  });
});
