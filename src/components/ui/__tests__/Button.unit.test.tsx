/**
 * ============================================================
 * FILE: src/components/ui/__tests__/Button.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for the shared Button primitive verifying
 *   accessible loading-state semantics (WCAG 2.2 SC 4.1.2 Name, Role, Value
 *   and SC 1.1.1 Non-text Content), optional loadingLabel override,
 *   aria-busy state, decorative aria-hidden spinner, and barrel export.
 *
 * RESPONSIBILITIES:
 *   - Assert Button is re-exported from @/components/ui
 *   - Assert idle Button omits aria-busy, disabled, and spinner markup
 *   - Assert loading Button sets disabled, aria-busy="true", renders
 *     an aria-hidden="true" spinner, and preserves children by default
 *   - Assert loadingLabel replaces visible text only while loading is true
 *   - Assert blank/whitespace loadingLabel falls back to children
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting Button loading accessibility contracts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server
 *   - @/components/ui/Button, @/components/ui
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit tests for Button loading and loadingLabel props.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Button } from '@/components/ui/Button';
import { Button as BarrelButton } from '@/components/ui';

describe('Button', () => {
  it('is re-exported from the UI barrel index', () => {
    assert.equal(BarrelButton, Button);
  });

  it('renders idle state without aria-busy, disabled, or spinner svg', () => {
    const html = renderToStaticMarkup(
      React.createElement(Button, { type: 'submit' }, 'Create Workspace')
    );

    assert.ok(html.includes('Create Workspace'));
    assert.doesNotMatch(html, /aria-busy=/);
    assert.doesNotMatch(html, /\sdisabled(?:=""|(?=\s|>))/);
    assert.doesNotMatch(html, /<svg\b/);
  });

  it('preserves children, sets disabled and aria-busy="true", and hides spinner from AT while loading', () => {
    const html = renderToStaticMarkup(
      React.createElement(Button, { type: 'submit', loading: true }, 'Verify Certificate')
    );

    assert.match(html, /\bdisabled=""/);
    assert.match(html, /aria-busy="true"/);
    assert.match(html, /<svg[^>]*aria-hidden="true"[^>]*>/);
    assert.match(html, /animate-spin/);
    assert.ok(html.includes('Verify Certificate'), 'Button must keep its accessible label mounted while loading');
  });

  it('renders loadingLabel beside the decorative spinner when loading is true', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        Button,
        { type: 'submit', loading: true, loadingLabel: 'Creating workspace...' },
        'Create Workspace'
      )
    );

    assert.match(html, /\bdisabled=""/);
    assert.match(html, /aria-busy="true"/);
    assert.match(html, /<svg[^>]*aria-hidden="true"[^>]*>/);
    assert.ok(html.includes('Creating workspace...'));
    assert.ok(!html.includes('Create Workspace'));
  });

  it('renders default children when loading is false even if loadingLabel is provided', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        Button,
        { type: 'submit', loading: false, loadingLabel: 'Creating workspace...' },
        'Create Workspace'
      )
    );

    assert.ok(html.includes('Create Workspace'));
    assert.ok(!html.includes('Creating workspace...'));
    assert.doesNotMatch(html, /aria-busy=/);
  });

  it('falls back to children when loadingLabel is blank whitespace', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        Button,
        { type: 'button', loading: true, loadingLabel: '   ' },
        'Apply'
      )
    );

    assert.match(html, /aria-busy="true"/);
    assert.ok(html.includes('Apply'), 'Blank loadingLabel must not strip the button accessible name');
  });
});
