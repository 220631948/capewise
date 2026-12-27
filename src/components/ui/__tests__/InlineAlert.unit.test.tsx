/**
 * ============================================================
 * FILE: src/components/ui/__tests__/InlineAlert.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for the shared InlineAlert primitive verifying
 *   WCAG 2.2 SC 4.1.3 live-region roles (role="alert" for error,
 *   role="status" for warning/success/info), decorative aria-hidden
 *   icons, semantic state-* design tokens, and barrel export.
 *
 * RESPONSIBILITIES:
 *   - Assert error variant renders role="alert" with state-error tokens
 *   - Assert warning, success, and info variants render role="status" with state-* tokens
 *   - Assert default decorative icons carry aria-hidden="true"
 *   - Assert title, custom icon, and icon={false} props work as expected
 *   - Assert InlineAlert is re-exported from @/components/ui
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting InlineAlert accessibility and token contracts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server
 *   - @/components/ui/InlineAlert, @/components/ui
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial unit tests for InlineAlert primitive.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { InlineAlert as BarrelInlineAlert, HeadingSection } from '@/components/ui';

describe('InlineAlert', () => {
  it('is re-exported from the UI barrel index', () => {
    assert.equal(BarrelInlineAlert, InlineAlert);
  });

  it('renders error variant with role="alert", state-error tokens, and aria-hidden icon', () => {
    const html = renderToStaticMarkup(
      React.createElement(InlineAlert, { variant: 'error', title: 'Request failed' }, 'Unable to save record.')
    );
    assert.match(html, /role="alert"/);
    assert.match(html, /bg-state-error-bg/);
    assert.match(html, /border-state-error-border/);
    assert.match(html, /text-state-error/);
    assert.match(html, /aria-hidden="true"/);
    assert.ok(html.includes('Request failed'));
    assert.ok(html.includes('Unable to save record.'));
  });

  it('renders warning, success, and info variants with role="status" and matching state-* tokens', () => {
    const cases = [
      { variant: 'warning' as const, token: 'state-warning' },
      { variant: 'success' as const, token: 'state-success' },
      { variant: 'info' as const, token: 'state-info' },
    ];

    for (const { variant, token } of cases) {
      const html = renderToStaticMarkup(
        React.createElement(InlineAlert, { variant }, `${variant} message`)
      );
      assert.match(html, /role="status"/, `${variant} variant must expose role="status"`);
      assert.ok(html.includes(`bg-${token}-bg`), `${variant} variant must use bg-${token}-bg`);
      assert.ok(html.includes(`border-${token}-border`), `${variant} variant must use border-${token}-border`);
      assert.ok(html.includes(`text-${token}`), `${variant} variant must use text-${token}`);
      assert.match(html, /aria-hidden="true"/, `${variant} default icon must be aria-hidden`);
    }
  });

  it('omits the icon when icon={false} and accepts a custom icon element', () => {
    const noIconHtml = renderToStaticMarkup(
      React.createElement(InlineAlert, { variant: 'error', icon: false }, 'Compact error')
    );
    assert.ok(!noIconHtml.includes('<svg'), 'icon={false} should omit the decorative icon');

    const customIconHtml = renderToStaticMarkup(
      React.createElement(
        InlineAlert,
        { variant: 'info', icon: React.createElement('span', { 'data-custom-icon': 'yes', 'aria-hidden': 'true' }) },
        'Custom icon notice'
      )
    );
    assert.ok(customIconHtml.includes('data-custom-icon="yes"'));
  });

  it('supports compact density, trailing action slot, and explicit role override', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        InlineAlert,
        {
          variant: 'warning',
          density: 'compact',
          role: 'alert',
          action: React.createElement('button', { type: 'button' }, 'Retry'),
        },
        'Evaluation service unavailable.'
      )
    );
    assert.match(html, /role="alert"/, 'explicit role="alert" override must be honored');
    assert.match(html, /bg-state-warning-bg/);
    assert.match(html, /px-2\.5 py-1\.5/, 'compact density must apply compact padding');
    assert.ok(html.includes('Retry'), 'trailing action slot must render');
    assert.ok(html.includes('Evaluation service unavailable.'));
  });

  it('renders title as a div by default and as the active SectionHeading level when titleAsHeading is true', () => {
    const defaultHtml = renderToStaticMarkup(
      React.createElement(
        HeadingSection,
        null,
        React.createElement(InlineAlert, { variant: 'error', title: 'Plain Title' }, 'Body text')
      )
    );
    assert.match(defaultHtml, /<div class="font-semibold">Plain Title<\/div>/);
    assert.doesNotMatch(defaultHtml, /<h[1-6]\b/);

    const h2Html = renderToStaticMarkup(
      React.createElement(
        HeadingSection,
        null,
        React.createElement(
          InlineAlert,
          {
            variant: 'error',
            title: 'Nested H2 Alert',
            titleAsHeading: true,
            titleClassName: 'text-xs font-bold',
          },
          'Error details'
        )
      )
    );
    assert.match(h2Html, /role="alert"/);
    assert.match(h2Html, /<h2 class="text-xs font-bold">Nested H2 Alert<\/h2>/);

    const h3Html = renderToStaticMarkup(
      React.createElement(
        HeadingSection,
        null,
        React.createElement(
          HeadingSection,
          null,
          React.createElement(
            InlineAlert,
            { variant: 'warning', title: 'Nested H3 Notice', titleAsHeading: true },
            'Warning details'
          )
        )
      )
    );
    assert.match(h3Html, /role="status"/);
    assert.match(h3Html, /<h3 class="font-semibold">Nested H3 Notice<\/h3>/);
  });
});
