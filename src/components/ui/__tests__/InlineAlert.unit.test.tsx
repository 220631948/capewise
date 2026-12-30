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

  it('renders title as a div by default and supports titleAs heading tags (h2, h3, h4) and titleClassName', () => {
    const defaultHtml = renderToStaticMarkup(
      React.createElement(
        InlineAlert,
        { variant: 'error', title: 'Default Title', titleClassName: 'text-xs font-bold' },
        'Error body'
      )
    );
    assert.match(defaultHtml, /role="alert"/);
    assert.match(defaultHtml, /<div class="[^"]*font-bold[^"]*">Default Title<\/div>/);
    assert.doesNotMatch(defaultHtml, /<h[1-6]/, 'default titleAs must not render a heading element');

    for (const tag of ['h2', 'h3', 'h4'] as const) {
      const errorHtml = renderToStaticMarkup(
        React.createElement(
          InlineAlert,
          { variant: 'error', title: `Error ${tag}`, titleAs: tag, titleClassName: 'text-state-error' },
          'Alert detail'
        )
      );
      assert.match(errorHtml, /role="alert"/, `${tag} error alert must keep role="alert"`);
      assert.match(
        errorHtml,
        new RegExp(`<${tag} class="[^"]*font-semibold[^"]*text-state-error[^"]*">Error ${tag}</${tag}>`),
        `titleAs="${tag}" must render <${tag}> with merged titleClassName`
      );

      const statusHtml = renderToStaticMarkup(
        React.createElement(
          InlineAlert,
          { variant: 'warning', title: `Status ${tag}`, titleAs: tag },
          'Status detail'
        )
      );
      assert.match(statusHtml, /role="status"/, `${tag} warning alert must keep role="status"`);
      assert.match(
        statusHtml,
        new RegExp(`<${tag} class="font-semibold">Status ${tag}</${tag}>`),
        `titleAs="${tag}" must render <${tag}> for status variants`
      );
    }
  });

  it('renders solid emphasis variants with bg-state-*-solid, border-state-*-border, and text-state-*-on-solid', () => {
    const cases = [
      { variant: 'error' as const, token: 'state-error', expectedRole: 'alert' },
      { variant: 'warning' as const, token: 'state-warning', expectedRole: 'status' },
      { variant: 'success' as const, token: 'state-success', expectedRole: 'status' },
      { variant: 'info' as const, token: 'state-info', expectedRole: 'status' },
    ];

    for (const { variant, token, expectedRole } of cases) {
      const html = renderToStaticMarkup(
        React.createElement(InlineAlert, { variant, emphasis: 'solid' }, `Solid ${variant} message`)
      );
      assert.match(html, new RegExp(`role="${expectedRole}"`), `solid ${variant} must expose role="${expectedRole}"`);
      assert.ok(html.includes(`bg-${token}-solid`), `solid ${variant} must use bg-${token}-solid`);
      assert.ok(html.includes(`border-${token}-border`), `solid ${variant} must use border-${token}-border`);
      assert.ok(html.includes(`text-${token}-on-solid`), `solid ${variant} must use text-${token}-on-solid`);
      assert.match(html, /aria-hidden="true"/, `solid ${variant} default icon must be aria-hidden`);
    }
  });

  it('renders an accessible dismiss button with on-solid foreground when onDismiss is provided', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        InlineAlert,
        {
          variant: 'error',
          emphasis: 'solid',
          onDismiss: () => {},
          dismissLabel: 'Dismiss proximity alert',
        },
        'Critical buffer proximity warning'
      )
    );
    assert.match(html, /role="alert"/);
    assert.match(html, /<button[^>]*type="button"[^>]*aria-label="Dismiss proximity alert"/);
    assert.match(html, /text-state-error-on-solid/);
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
    assert.match(h2Html, /<h2 class="font-display text-xs font-bold">Nested H2 Alert<\/h2>/);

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
    assert.match(h3Html, /<h3 class="font-display font-semibold">Nested H3 Notice<\/h3>/);
  });

  it('renders a keyboard-focusable Keep open toggle button with aria-pressed when onToggleKeepOpen is provided', () => {
    const unpinnedHtml = renderToStaticMarkup(
      React.createElement(
        InlineAlert,
        {
          variant: 'success',
          onDismiss: () => {},
          dismissLabel: 'Dismiss status',
          keepOpen: false,
          onToggleKeepOpen: () => {},
        },
        'Saved changes'
      )
    );
    assert.match(unpinnedHtml, /role="status"/);
    assert.match(unpinnedHtml, /aria-pressed="false"/);
    assert.ok(unpinnedHtml.includes('Keep open'));
    assert.match(unpinnedHtml, /aria-label="Dismiss status"/);

    const pinnedHtml = renderToStaticMarkup(
      React.createElement(
        InlineAlert,
        {
          variant: 'info',
          onDismiss: () => {},
          keepOpen: true,
          onToggleKeepOpen: () => {},
        },
        'Draw a polygon'
      )
    );
    assert.match(pinnedHtml, /aria-pressed="true"/);
    assert.ok(pinnedHtml.includes('Keeping open'));
  });
});
