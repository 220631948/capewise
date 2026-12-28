/**
 * ============================================================
 * FILE: src/components/ui/__tests__/TypographyPrimitives.unit.test.tsx
 * PURPOSE:
 *   Unit test suite verifying the Text and MetricValue typography
 *   primitives, their barrel re-exports from @/components/ui,
 *   semantic @theme token class output, monospace + tabular-nums
 *   enforcement, polymorphic `as` rendering, and tailwind-merge
 *   coexistence of semantic font-size and text-color utilities.
 *
 * RESPONSIBILITIES:
 *   - Verify Text and MetricValue are exported from src/components/ui/index.ts
 *   - Verify all 9 @theme semantic typography variants emit their exact
 *     `text-*` token class on both Text and MetricValue
 *   - Verify MetricValue enforces `font-mono` and `tabular-nums` alongside
 *     native JetBrains Mono weights (`font-semibold`, `font-bold`, `font-extrabold`)
 *   - Verify Text polymorphic `as` rendering (`span`, `p`, `div`, `label`, `dt`, `dd`)
 *   - Verify cn() preserves semantic `text-meta` / `text-h1` when merged with color classes
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting the CapeWise typography primitive contract.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server
 *   - @/components/ui/Text, @/components/ui/MetricValue, @/components/ui, @/lib/utils
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial unit tests for Text and MetricValue primitives.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Text, type TextVariant, type TextElement } from '@/components/ui/Text';
import {
  MetricValue,
  type MetricValueVariant,
  type MetricValueWeight,
} from '@/components/ui/MetricValue';
import {
  Text as BarrelText,
  MetricValue as BarrelMetricValue,
} from '@/components/ui';
import { cn } from '@/lib/utils';

const ALL_SEMANTIC_VARIANTS: readonly TextVariant[] = [
  'display-xl',
  'display-lg',
  'display-md',
  'h1',
  'h2',
  'h3',
  'body',
  'small',
  'meta',
] as const;

describe('Typography primitives (Text & MetricValue)', () => {
  it('re-exports Text and MetricValue from the UI barrel index', () => {
    assert.equal(BarrelText, Text);
    assert.equal(BarrelMetricValue, MetricValue);
  });

  it('maps all 9 @theme typography variants to semantic text-* classes on Text', () => {
    for (const variant of ALL_SEMANTIC_VARIANTS) {
      const html = renderToStaticMarkup(
        React.createElement(Text, { variant }, `Sample ${variant}`)
      );
      assert.ok(
        html.includes(`text-${variant}`),
        `Expected Text variant="${variant}" to include class "text-${variant}", got: ${html}`
      );
    }
  });

  it('supports polymorphic `as` elements including span, p, div, label, dt, and dd', () => {
    const tags: TextElement[] = ['span', 'p', 'div', 'label', 'dt', 'dd'];
    for (const tag of tags) {
      const props =
        tag === 'label'
          ? { as: tag, htmlFor: 'erf-input', variant: 'meta' as const }
          : { as: tag, variant: 'meta' as const };
      const html = renderToStaticMarkup(
        React.createElement(Text, props, 'Label text')
      );
      assert.match(
        html,
        new RegExp(`^<${tag}\\b[^>]*class="[^"]*text-meta[^"]*"`),
        `Expected <${tag}> with text-meta class, got: ${html}`
      );
      if (tag === 'label') {
        assert.ok(
          html.includes('for="erf-input"'),
          `Expected label htmlFor to render as for="erf-input", got: ${html}`
        );
      }
    }
  });

  it('preserves semantic font-size classes alongside text color utilities via cn()', () => {
    const merged = cn('text-meta', 'text-fg-secondary');
    assert.ok(merged.includes('text-meta'), `Expected text-meta in "${merged}"`);
    assert.ok(
      merged.includes('text-fg-secondary'),
      `Expected text-fg-secondary in "${merged}"`
    );

    const html = renderToStaticMarkup(
      React.createElement(
        Text,
        { variant: 'meta', tone: 'secondary', className: 'text-fg-muted' },
        'Metadata'
      )
    );
    assert.ok(html.includes('text-meta'), `Expected text-meta in: ${html}`);
    assert.ok(html.includes('text-fg-muted'), `Expected text-fg-muted in: ${html}`);
  });

  it('enforces font-mono and tabular-nums on MetricValue across all 9 variants and native weights', () => {
    for (const variant of ALL_SEMANTIC_VARIANTS as readonly MetricValueVariant[]) {
      const html = renderToStaticMarkup(
        React.createElement(MetricValue, { variant }, 'R 4,250,000')
      );
      assert.ok(html.includes('font-mono'), `Expected font-mono for variant="${variant}"`);
      assert.ok(html.includes('tabular-nums'), `Expected tabular-nums for variant="${variant}"`);
      assert.ok(
        html.includes(`text-${variant}`),
        `Expected text-${variant} for MetricValue, got: ${html}`
      );
    }

    const weights: MetricValueWeight[] = ['normal', 'medium', 'semibold', 'bold', 'extrabold'];
    for (const weight of weights) {
      const html = renderToStaticMarkup(
        React.createElement(MetricValue, { variant: 'small', weight }, 'ERF 12345')
      );
      assert.ok(
        html.includes(`font-${weight}`),
        `Expected font-${weight} on MetricValue, got: ${html}`
      );
      assert.ok(html.includes('font-mono'));
      assert.ok(html.includes('tabular-nums'));
    }
  });
});
