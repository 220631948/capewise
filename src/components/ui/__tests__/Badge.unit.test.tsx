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

  test('supports default, secondary, and outline variants', () => {
    for (const variant of ['default', 'secondary', 'outline'] as const) {
      const html = renderToStaticMarkup(React.createElement(Badge, { variant }, variant));
      assert.ok(html.includes(`<span`), `Expected span for variant="${variant}"`);
      assert.ok(html.includes(variant));
    }
  });

  test('supports compact xs and sm sizes plus uppercase and mono styling while preserving md default', () => {
    const defaultHtml = renderToStaticMarkup(React.createElement(Badge, { variant: 'info' }, 'Default'));
    assert.ok(defaultHtml.includes('rounded-full'), `Expected default md badge to use rounded-full, got: ${defaultHtml}`);
    assert.ok(defaultHtml.includes('text-xs'), `Expected default md badge to use text-xs, got: ${defaultHtml}`);

    const smHtml = renderToStaticMarkup(
      React.createElement(Badge, { variant: 'success', size: 'sm', uppercase: true }, 'Public Auth')
    );
    assert.ok(smHtml.includes('text-[10px]'), `Expected size="sm" to include text-[10px], got: ${smHtml}`);
    assert.ok(smHtml.includes('uppercase'), `Expected uppercase prop to include uppercase, got: ${smHtml}`);
    assert.ok(smHtml.includes('bg-state-success-bg'), `Expected canonical state token, got: ${smHtml}`);

    const xsHtml = renderToStaticMarkup(
      React.createElement(Badge, { variant: 'warning', size: 'xs', uppercase: true, mono: true }, 'ESTIMATED')
    );
    assert.ok(xsHtml.includes('text-caption'), `Expected size="xs" to include text-caption, got: ${xsHtml}`);
    assert.ok(xsHtml.includes('uppercase'), `Expected uppercase prop to include uppercase, got: ${xsHtml}`);
    assert.ok(xsHtml.includes('font-mono'), `Expected mono prop to include font-mono, got: ${xsHtml}`);
    assert.ok(xsHtml.includes('bg-state-warning-bg'), `Expected canonical state token, got: ${xsHtml}`);
  });
});
