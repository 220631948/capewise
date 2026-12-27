/**
 * ============================================================
 * FILE: src/components/ui/__tests__/StatusPill.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for the shared StatusPill primitive verifying
 *   WCAG 2.2 SC 4.1.3 live-region roles (role="status" by default for
 *   info/success/warning, role="alert" for error), semantic state-*
 *   design tokens, optional icon slot, role override, and barrel export.
 *
 * RESPONSIBILITIES:
 *   - Assert StatusPill is re-exported from @/components/ui
 *   - Assert default, info, success, and warning variants render role="status" with state-* tokens
 *   - Assert error variant renders role="alert" with state-error tokens
 *   - Assert optional icon slot and explicit role override work as expected
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting StatusPill accessibility and token contracts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server
 *   - @/components/ui/StatusPill, @/components/ui
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial unit tests for StatusPill primitive.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StatusPill } from '@/components/ui/StatusPill';
import { StatusPill as BarrelStatusPill } from '@/components/ui';

describe('StatusPill', () => {
  it('is re-exported from the UI barrel index', () => {
    assert.equal(BarrelStatusPill, StatusPill);
  });

  it('defaults to role="status" with state-info tokens', () => {
    const html = renderToStaticMarkup(
      React.createElement(StatusPill, null, 'Lasso tool active')
    );
    assert.match(html, /role="status"/);
    assert.match(html, /bg-state-info-bg/);
    assert.match(html, /border-state-info-border/);
    assert.match(html, /text-state-info/);
    assert.ok(html.includes('Lasso tool active'));
  });

  it('renders info, success, and warning variants with role="status" and matching state-* tokens', () => {
    const cases = [
      { variant: 'info' as const, token: 'state-info' },
      { variant: 'success' as const, token: 'state-success' },
      { variant: 'warning' as const, token: 'state-warning' },
    ];

    for (const { variant, token } of cases) {
      const html = renderToStaticMarkup(
        React.createElement(StatusPill, { variant }, `Saved ${variant}`)
      );
      assert.match(html, /role="status"/, `${variant} variant must expose role="status"`);
      assert.ok(html.includes(`bg-${token}-bg`), `${variant} variant must use bg-${token}-bg`);
      assert.ok(html.includes(`border-${token}-border`), `${variant} variant must use border-${token}-border`);
      assert.ok(html.includes(`text-${token}`), `${variant} variant must use text-${token}`);
    }
  });

  it('renders error variant with role="alert" and state-error tokens', () => {
    const html = renderToStaticMarkup(
      React.createElement(StatusPill, { variant: 'error' }, 'Sync failed')
    );
    assert.match(html, /role="alert"/);
    assert.match(html, /bg-state-error-bg/);
    assert.match(html, /border-state-error-border/);
    assert.match(html, /text-state-error/);
    assert.ok(html.includes('Sync failed'));
  });

  it('supports optional icon slot and explicit role override', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        StatusPill,
        {
          variant: 'warning',
          role: 'alert',
          icon: React.createElement('span', { 'data-pill-icon': 'yes', 'aria-hidden': 'true' }),
        },
        'Buffer picking active'
      )
    );
    assert.match(html, /role="alert"/);
    assert.ok(html.includes('data-pill-icon="yes"'));
    assert.ok(html.includes('Buffer picking active'));
  });
});
