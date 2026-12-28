/**
 * ============================================================
 * FILE: src/components/ui/__tests__/Card.unit.test.tsx
 * PURPOSE:
 *   Unit tests for CardTitle confirming default Space Grotesk
 *   (`font-display`) typography and className font override support.
 *
 * RESPONSIBILITIES:
 *   - Verify CardTitle renders an h2 with `font-display` by default
 *   - Verify callers can override `font-display` via `className` (e.g. `font-sans`, `font-mono`)
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting the shared CardTitle heading primitive.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server, jsdom
 *   - @/components/ui/Card
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created CardTitle typography unit tests.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';

function parseHtml(html: string): Document {
  return new JSDOM(`<!doctype html><html><body>${html}</body></html>`).window.document;
}

describe('CardTitle', () => {
  it('applies font-display by default on rendered h2 elements', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        Card,
        null,
        React.createElement(
          CardHeader,
          null,
          React.createElement(CardTitle, null, 'Parcel Summary')
        )
      )
    );

    const doc = parseHtml(html);
    const heading = doc.querySelector('h2');
    assert.ok(heading, 'CardTitle should render an h2 element');
    const classes = heading.className.split(/\s+/);
    assert.ok(classes.includes('font-display'), 'CardTitle should include font-display by default');
    assert.ok(classes.includes('font-semibold'), 'CardTitle should preserve default font-semibold');
  });

  it('allows callers to override font-display via className', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        'div',
        null,
        React.createElement(CardTitle, { className: 'font-sans text-base' }, 'Sans Card Title'),
        React.createElement(CardTitle, { className: 'font-mono text-xs' }, 'Mono Card Title')
      )
    );

    const doc = parseHtml(html);
    const headings = Array.from(doc.querySelectorAll('h2'));
    assert.equal(headings.length, 2);

    const sansClasses = headings[0].className.split(/\s+/);
    assert.ok(sansClasses.includes('font-sans'), 'CardTitle should apply font-sans override');
    assert.ok(!sansClasses.includes('font-display'), 'CardTitle should drop font-display when overridden with font-sans');

    const monoClasses = headings[1].className.split(/\s+/);
    assert.ok(monoClasses.includes('font-mono'), 'CardTitle should apply font-mono override');
    assert.ok(!monoClasses.includes('font-display'), 'CardTitle should drop font-display when overridden with font-mono');
  });
});
