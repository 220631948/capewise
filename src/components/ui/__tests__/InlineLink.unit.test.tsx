/**
 * ============================================================
 * FILE: src/components/ui/__tests__/InlineLink.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for the shared InlineLink primitive verifying
 *   barrel export, React Router Link and native anchor rendering,
 *   resting underline + underline-offset-4 classes, focus-visible ring
 *   tokens, and default/editorial color tones.
 *
 * RESPONSIBILITIES:
 *   - Assert InlineLink is re-exported from @/components/ui
 *   - Assert React Router `to` mode renders an anchor with resting underline,
 *     underline-offset-4, focus-visible ring, and default light/dark tokens
 *   - Assert `tone="editorial"` renders sanctioned primary-400/primary-300 tokens
 *   - Assert native `href` mode renders a standard anchor with resting underline
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting InlineLink WCAG 2.2 SC 1.4.1 / G183 / F73
 *   and design-token contracts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server, react-router
 *   - @/components/ui/InlineLink, @/components/ui
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial unit tests for InlineLink primitive.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { InlineLink } from '@/components/ui/InlineLink';
import { InlineLink as BarrelInlineLink } from '@/components/ui';

describe('InlineLink', () => {
  it('is re-exported from the UI barrel index', () => {
    assert.equal(BarrelInlineLink, InlineLink);
  });

  it('renders React Router links with resting underline, offset, focus ring, and default adaptive tokens', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(InlineLink, { to: '/app/drawings', className: 'font-semibold' }, 'Manage drawings')
      )
    );
    assert.match(html, /href="\/app\/drawings"/);
    assert.ok(html.includes('Manage drawings'));
    assert.match(html, /\bunderline\b/);
    assert.match(html, /\bunderline-offset-4\b/);
    assert.ok(html.includes('focus-visible:ring-2'));
    assert.ok(html.includes('focus-visible:ring-focus-ring'));
    assert.ok(html.includes('text-primary-600'));
    assert.ok(html.includes('dark:text-primary-400'));
    assert.ok(html.includes('font-semibold'));
  });

  it('supports editorial tone for dark .public-editorial surfaces', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(InlineLink, { to: '/sign-up', tone: 'editorial' }, 'Create an account')
      )
    );
    assert.match(html, /href="\/sign-up"/);
    assert.ok(html.includes('Create an account'));
    assert.match(html, /\bunderline\b/);
    assert.match(html, /\bunderline-offset-4\b/);
    assert.ok(html.includes('text-primary-400'));
    assert.ok(html.includes('hover:text-primary-300'));
    assert.ok(html.includes('focus-visible:ring-focus-ring'));
  });

  it('renders native anchor elements when href is supplied and adds rel + new-tab cue for target="_blank"', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        InlineLink,
        { href: 'https://www.capetown.gov.za', target: '_blank', rel: 'noreferrer' },
        'City of Cape Town'
      )
    );
    assert.match(html, /href="https:\/\/www\.capetown\.gov\.za"/);
    assert.ok(html.includes('target="_blank"'));
    assert.ok(html.includes('rel="noopener noreferrer"'));
    assert.ok(html.includes('City of Cape Town'));
    assert.ok(html.includes('<span class="sr-only"> (opens in new tab)</span>'));
    assert.match(html, /\bunderline\b/);
    assert.match(html, /\bunderline-offset-4\b/);
    assert.ok(html.includes('focus-visible:ring-focus-ring'));
  });

  it('automatically adds rel="noopener noreferrer" and new-tab cue when target="_blank" is set without rel', () => {
    const anchorHtml = renderToStaticMarkup(
      React.createElement(
        InlineLink,
        { href: 'https://www.capetown.gov.za', target: '_blank' },
        'Open Data Portal'
      )
    );
    assert.ok(anchorHtml.includes('rel="noopener noreferrer"'));
    assert.ok(anchorHtml.includes('<span class="sr-only"> (opens in new tab)</span>'));

    const routerHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          InlineLink,
          { to: '/sources', target: '_blank' },
          'Data Sources'
        )
      )
    );
    assert.ok(routerHtml.includes('rel="noopener noreferrer"'));
    assert.ok(routerHtml.includes('<span class="sr-only"> (opens in new tab)</span>'));
  });

  it('omits the new-tab cue when target is not "_blank"', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        InlineLink,
        { href: 'https://www.capetown.gov.za' },
        'City of Cape Town'
      )
    );
    assert.ok(!html.includes('opens in new tab'));
  });
});
