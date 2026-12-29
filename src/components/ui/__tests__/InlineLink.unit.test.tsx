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
import { JSDOM } from 'jsdom';
import { InlineLink } from '@/components/ui/InlineLink';
import { InlineLink as BarrelInlineLink } from '@/components/ui';

function parseHtml(html: string): Document {
  return new JSDOM(`<!doctype html><html><body>${html}</body></html>`).window.document;
}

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

  it('renders native anchor elements when href is supplied and enforces rel + new-tab cue on target="_blank"', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        InlineLink,
        { href: 'https://www.capetown.gov.za', target: '_blank', rel: 'noreferrer' },
        'City of Cape Town'
      )
    );
    const doc = parseHtml(html);
    const link = doc.querySelector('a');
    assert.ok(link);
    assert.equal(link.getAttribute('href'), 'https://www.capetown.gov.za');
    assert.equal(link.getAttribute('target'), '_blank');
    const relTokens = (link.getAttribute('rel') || '').split(/\s+/);
    assert.ok(relTokens.includes('noopener'));
    assert.ok(relTokens.includes('noreferrer'));
    assert.equal(link.textContent, 'City of Cape Town (opens in new tab)');
    assert.match(html, /\bunderline\b/);
    assert.match(html, /\bunderline-offset-4\b/);
    assert.ok(html.includes('focus-visible:ring-focus-ring'));
  });

  it('supports external, itemContext, showExternalIcon, and variant="plain" with prefix-preserving accessible name order', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        InlineLink,
        {
          href: 'https://www.capetown.gov.za/terms',
          external: true,
          variant: 'plain',
          itemContext: 'City of Cape Town',
          showExternalIcon: true,
          externalIconClassName: 'h-3 w-3',
          className: 'flex items-center gap-1 text-xs',
        },
        React.createElement('span', null, 'Terms')
      )
    );
    const doc = parseHtml(html);
    const link = doc.querySelector('a');
    assert.ok(link);
    assert.equal(link.getAttribute('target'), '_blank');
    assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(link.textContent, 'Terms: City of Cape Town (opens in new tab)');
    assert.ok(!link.className.includes('underline-offset-4'), 'plain variant must not inject prose underline-offset-4');
    assert.ok(link.className.includes('flex items-center gap-1 text-xs'));

    const svg = link.querySelector('svg');
    assert.ok(svg, 'expected decorative ExternalLink svg');
    assert.equal(svg.getAttribute('aria-hidden'), 'true');
  });

  it('supports itemContext on internal Router links without adding new-tab text', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          InlineLink,
          { to: '/app/map?erf=12345', variant: 'plain', itemContext: 'ERF 12345' },
          'View on Map'
        )
      )
    );
    const doc = parseHtml(html);
    const link = doc.querySelector('a');
    assert.ok(link);
    assert.equal(link.getAttribute('target'), null);
    assert.equal(link.textContent, 'View on Map: ERF 12345');
  });

  it('appends new-tab cue to explicit aria-label instead of overridden sr-only child span', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        InlineLink,
        {
          href: 'https://example.com',
          external: true,
          'aria-label': 'Official Documentation',
        },
        'Official Documentation'
      )
    );
    const doc = parseHtml(html);
    const link = doc.querySelector('a');
    assert.ok(link);
    assert.equal(link.getAttribute('aria-label'), 'Official Documentation (opens in new tab)');
    assert.equal(link.querySelector('span.sr-only'), null);
  });
});
