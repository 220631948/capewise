/**
 * ============================================================
 * FILE: src/components/ui/__tests__/StatusBadge.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for the shared StatusBadge primitive verifying
 *   visible status text, distinct aria-hidden icons for every semantic
 *   state, sanctioned state-* and surface-* design tokens, compact icon
 *   indicator mode, barrel export, and absence of default role="status".
 *
 * RESPONSIBILITIES:
 *   - Assert StatusBadge is re-exported from @/components/ui
 *   - Assert every semantic state (success, warning, destructive, info,
 *     loading, neutral) renders visible text, semantic tokens, and a
 *     distinct decorative SVG icon marked aria-hidden="true"
 *   - Assert appearance="icon" renders a compact aria-hidden warning
 *     triangle indicator suitable for dense 44x44 icon buttons
 *   - Assert role="status" is not emitted by default on static badges
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting StatusBadge WCAG 2.2 SC 1.4.1 and
 *   design-token contracts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server
 *   - @/components/ui/StatusBadge, @/components/ui
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial unit tests for StatusBadge primitive.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StatusBadge, type StatusBadgeState } from '@/components/ui/StatusBadge';
import { StatusBadge as BarrelStatusBadge } from '@/components/ui';

function extractSvgInnerPaths(html: string): string {
  const match = html.match(/<svg[^>]*>([\s\S]*?)<\/svg>/);
  assert.ok(match, `Expected an inline <svg> icon in markup: ${html}`);
  return match[1];
}

describe('StatusBadge', () => {
  it('is re-exported from the UI barrel index', () => {
    assert.equal(BarrelStatusBadge, StatusBadge);
  });

  it('renders visible text, sanctioned tokens, and distinct aria-hidden icons for all semantic states', () => {
    const cases: Array<{ state: StatusBadgeState; label: string; tokens: string[] }> = [
      {
        state: 'success',
        label: 'Healthy',
        tokens: ['bg-state-success-bg', 'border-state-success-border', 'text-state-success'],
      },
      {
        state: 'warning',
        label: 'Degraded',
        tokens: ['bg-state-warning-bg', 'border-state-warning-border', 'text-state-warning'],
      },
      {
        state: 'destructive',
        label: 'Error',
        tokens: ['bg-state-error-bg', 'border-state-error-border', 'text-state-error'],
      },
      {
        state: 'info',
        label: 'Synced',
        tokens: ['bg-state-info-bg', 'border-state-info-border', 'text-state-info'],
      },
      {
        state: 'loading',
        label: 'Checking',
        tokens: ['bg-state-warning-bg', 'border-state-warning-border', 'text-state-warning', 'motion-safe:animate-spin'],
      },
      {
        state: 'neutral',
        label: 'Read',
        tokens: ['border-surface-300', 'bg-surface-100', 'text-surface-700'],
      },
    ];

    const renderedShapes = new Set<string>();

    for (const { state, label, tokens } of cases) {
      const html = renderToStaticMarkup(
        React.createElement(StatusBadge, { state, size: 'sm' }, label)
      );
      assert.ok(html.includes(label), `Expected visible status label "${label}" for state="${state}"`);
      assert.match(html, /<svg[^>]*aria-hidden="true"/, `Expected decorative SVG icon with aria-hidden="true" for state="${state}"`);
      assert.ok(!html.includes('role="status"'), `Static StatusBadge should not emit role="status" by default for state="${state}"`);
      for (const token of tokens) {
        assert.ok(html.includes(token), `Expected token "${token}" for state="${state}", got: ${html}`);
      }
      renderedShapes.add(extractSvgInnerPaths(html));
    }

    assert.equal(
      renderedShapes.size,
      cases.length,
      'Every semantic state must map to a distinct icon shape'
    );
  });

  it('supports compact icon-indicator appearance for dense icon buttons', () => {
    const html = renderToStaticMarkup(
      React.createElement(StatusBadge, {
        state: 'warning',
        appearance: 'icon',
        size: 'sm',
      })
    );
    assert.match(html, /^<span[^>]*aria-hidden="true"/, 'Icon indicator wrapper must be aria-hidden');
    assert.match(html, /<svg[^>]*aria-hidden="true"/, 'Warning icon inside indicator must be aria-hidden');
    assert.ok(html.includes('bg-state-warning-bg'));
    assert.ok(html.includes('border-state-warning-border'));
    assert.ok(html.includes('text-state-warning'));
    assert.ok(!html.includes('role="status"'));
  });
});
