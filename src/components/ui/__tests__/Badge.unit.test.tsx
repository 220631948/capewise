/**
 * ============================================================
 * FILE: src/components/ui/__tests__/Badge.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the shared Badge primitive verifying all 7
 *   supported variants render with explicit semantic token pairs.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Badge, type BadgeProps } from '../Badge';

describe('Badge primitive', () => {
  test('renders semantic bg-state-*-bg, border-state-*-border, and text-state-* pairs for status variants', () => {
    const cases: Array<{ variant: NonNullable<BadgeProps['variant']>; expected: string[] }> = [
      { variant: 'success', expected: ['bg-state-success-bg', 'border-state-success-border', 'text-state-success'] },
      { variant: 'warning', expected: ['bg-state-warning-bg', 'border-state-warning-border', 'text-state-warning'] },
      { variant: 'destructive', expected: ['bg-state-error-bg', 'border-state-error-border', 'text-state-error'] },
      { variant: 'info', expected: ['bg-state-info-bg', 'border-state-info-border', 'text-state-info'] },
    ];

    for (const { variant, expected } of cases) {
      const html = renderToStaticMarkup(React.createElement(Badge, { variant }, variant));
      for (const token of expected) {
        assert.ok(html.includes(token), `Expected Badge variant="${variant}" to include "${token}", got: ${html}`);
      }
    }
  });

  test('renders semantic bg-state-*-solid, border-state-*-border, and text-state-*-on-solid pairs when emphasis="solid"', () => {
    const cases: Array<{ variant: NonNullable<BadgeProps['variant']>; expected: string[] }> = [
      { variant: 'success', expected: ['bg-state-success-solid', 'border-state-success-border', 'text-state-success-on-solid'] },
      { variant: 'warning', expected: ['bg-state-warning-solid', 'border-state-warning-border', 'text-state-warning-on-solid'] },
      { variant: 'destructive', expected: ['bg-state-error-solid', 'border-state-error-border', 'text-state-error-on-solid'] },
      { variant: 'info', expected: ['bg-state-info-solid', 'border-state-info-border', 'text-state-info-on-solid'] },
    ];

    for (const { variant, expected } of cases) {
      const html = renderToStaticMarkup(React.createElement(Badge, { variant, emphasis: 'solid' }, variant));
      for (const token of expected) {
        assert.ok(html.includes(token), `Expected solid Badge variant="${variant}" to include "${token}", got: ${html}`);
      }
    }
  });

  test('supports default, secondary, and outline variants with resolved semantic token classes', () => {
    const extractClassTokens = (html: string): Set<string> => {
      const match = html.match(/class="([^"]*)"/);
      assert.ok(match, `Expected class attribute in rendered Badge markup, got: ${html}`);
      return new Set(match[1].split(/\s+/).filter(Boolean));
    };

    for (const element of [
      React.createElement(Badge, null, 'default'),
      React.createElement(Badge, { variant: 'default' }, 'default'),
    ]) {
      const html = renderToStaticMarkup(element);
      assert.ok(html.includes('<span'), `Expected span for default variant, got: ${html}`);
      assert.ok(html.includes('default'));
      const classes = extractClassTokens(html);
      for (const expectedToken of [
        'bg-inverse',
        'text-fg-inverse',
        'hover:bg-inverse/80',
        'border-transparent',
        'dark:border-border-default',
      ]) {
        assert.ok(
          classes.has(expectedToken),
          `Expected default Badge to include "${expectedToken}", got: ${Array.from(classes).join(' ')}`
        );
      }
      for (const forbiddenToken of [
        'bg-muted',
        'bg-surface-900',
        'text-surface-50',
        'hover:bg-muted',
        'hover:bg-surface-900/80',
      ]) {
        assert.ok(
          !classes.has(forbiddenToken),
          `Expected default Badge to exclude "${forbiddenToken}", got: ${Array.from(classes).join(' ')}`
        );
      }
    }

    const secondaryHtml = renderToStaticMarkup(React.createElement(Badge, { variant: 'secondary' }, 'secondary'));
    assert.ok(secondaryHtml.includes('<span'));
    assert.ok(secondaryHtml.includes('secondary'));
    const secondaryClasses = extractClassTokens(secondaryHtml);
    for (const expectedToken of ['bg-muted/90', 'text-fg-primary', 'border-transparent', 'hover:bg-surface-200']) {
      assert.ok(
        secondaryClasses.has(expectedToken),
        `Expected secondary Badge to include "${expectedToken}", got: ${Array.from(secondaryClasses).join(' ')}`
      );
    }

    const outlineHtml = renderToStaticMarkup(React.createElement(Badge, { variant: 'outline' }, 'outline'));
    assert.ok(outlineHtml.includes('<span'));
    assert.ok(outlineHtml.includes('outline'));
    const outlineClasses = extractClassTokens(outlineHtml);
    for (const expectedToken of ['border-border-default', 'text-fg-primary']) {
      assert.ok(
        outlineClasses.has(expectedToken),
        `Expected outline Badge to include "${expectedToken}", got: ${Array.from(outlineClasses).join(' ')}`
      );
    }
    assert.ok(!outlineClasses.has('bg-inverse'), 'Expected outline Badge to exclude "bg-inverse"');
    assert.ok(!outlineClasses.has('bg-muted'), 'Expected outline Badge to exclude "bg-muted"');
  });
});
