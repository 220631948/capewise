/**
 * ============================================================
 * FILE: src/components/ui/__tests__/Slider.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for the shared accessible Slider primitive verifying
 *   barrel export, native `<input type="range">` rendering (G108),
 *   programmatic naming (`label` + `useId()`, `aria-label`, `aria-labelledby`),
 *   domain-formatted `aria-valuetext` (`formatValueText` and explicit prop),
 *   `--focus-ring` focus styling, `min-h-[44px]` touch target container,
 *   and compile-time TypeScript enforcement via `@ts-expect-error`.
 *
 * RESPONSIBILITIES:
 *   - Assert Slider is re-exported from `@/components/ui`
 *   - Assert `label` generates matching `<label htmlFor>` and `<input id>`
 *   - Assert `aria-label` and `aria-labelledby` pass through to `<input>`
 *   - Assert `formatValueText` and explicit `aria-valuetext` populate `aria-valuetext`
 *   - Assert `focus-visible:ring-focus-ring` and `min-h-[44px]` are rendered
 *   - Assert TypeScript rejects missing accessible name or missing value text
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting Slider accessibility and type contracts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server
 *   - @/components/ui/Slider, @/components/ui
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial unit tests for Slider primitive.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Slider, type SliderProps } from '@/components/ui/Slider';
import { Slider as BarrelSlider } from '@/components/ui';

// Compile-time type contract checks (verified by `npm run typecheck`):
function _typeContractChecks() {
  // Valid: label + formatValueText
  const validWithLabel: SliderProps = {
    label: 'Weight',
    value: 5,
    formatValueText: (v) => `${v} out of 10`,
  };
  // Valid: aria-label + explicit aria-valuetext
  const validWithAriaLabel: SliderProps = {
    'aria-label': 'Opacity',
    value: 0.5,
    'aria-valuetext': '50%',
  };
  // Valid: aria-labelledby + formatValueText
  const validWithAriaLabelledBy: SliderProps = {
    'aria-labelledby': 'heading-id',
    value: 18,
    formatValueText: (v) => `${v} metres`,
  };

  // @ts-expect-error Missing accessible name (label / aria-label / aria-labelledby)
  const invalidMissingName: SliderProps = {
    value: 5,
    formatValueText: (v) => `${v} out of 10`,
  };

  // @ts-expect-error Missing value text (formatValueText / aria-valuetext)
  const invalidMissingValueText: SliderProps = {
    'aria-label': 'Weight',
    value: 5,
  };

  return [
    validWithLabel,
    validWithAriaLabel,
    validWithAriaLabelledBy,
    invalidMissingName,
    invalidMissingValueText,
  ];
}
void _typeContractChecks;

describe('Slider', () => {
  it('is re-exported from the UI barrel index', () => {
    assert.equal(BarrelSlider, Slider);
  });

  it('binds visible label via htmlFor using useId() and formats aria-valuetext', () => {
    const html = renderToStaticMarkup(
      React.createElement(Slider, {
        label: 'Transit Proximity',
        value: 7,
        min: 0,
        max: 10,
        onChange: () => {},
        formatValueText: (v) => `${v} out of 10`,
      }),
    );

    const forMatch = html.match(/<label[^>]*for="([^"]+)"/);
    const idMatch = html.match(/<input[^>]*id="([^"]+)"/);
    assert.ok(forMatch, 'should render <label htmlFor="...">');
    assert.ok(idMatch, 'should render <input id="...">');
    assert.equal(forMatch[1], idMatch[1], 'label htmlFor must match input id');
    assert.match(html, /type="range"/);
    assert.match(html, /aria-valuetext="7 out of 10"/);
    assert.match(html, /min-h-\[44px\]/);
    assert.match(html, /focus-visible:ring-focus-ring/);
  });

  it('supports aria-label and explicit aria-valuetext without rendering a label element', () => {
    const html = renderToStaticMarkup(
      React.createElement(Slider, {
        'aria-label': 'Proposed Fair Market Value',
        value: 2450000,
        min: 1000000,
        max: 5000000,
        step: 50000,
        onChange: () => {},
        'aria-valuetext': 'R 2,450,000',
      }),
    );

    assert.ok(!html.includes('<label'), 'should not render <label> when label prop is omitted');
    assert.match(html, /aria-label="Proposed Fair Market Value"/);
    assert.match(html, /aria-valuetext="R 2,450,000"/);
    assert.match(html, /min-h-\[44px\]/);
    assert.match(html, /focus-visible:ring-focus-ring/);
  });

  it('supports aria-labelledby and preserves min, max, and step attributes', () => {
    const html = renderToStaticMarkup(
      React.createElement(Slider, {
        id: 'height-slider',
        'aria-labelledby': 'height-label',
        value: 18,
        min: 4,
        max: 40,
        step: 1,
        onChange: () => {},
        formatValueText: (v) => `${v} metres (${Math.floor(v / 3)} storeys)`,
      }),
    );

    assert.match(html, /id="height-slider"/);
    assert.match(html, /aria-labelledby="height-label"/);
    assert.match(html, /aria-valuetext="18 metres \(6 storeys\)"/);
    assert.match(html, /min="4"/);
    assert.match(html, /max="40"/);
    assert.match(html, /step="1"/);
  });
});
