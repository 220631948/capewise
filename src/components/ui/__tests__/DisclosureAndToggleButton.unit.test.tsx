/**
 * ============================================================
 * FILE: src/components/ui/__tests__/DisclosureAndToggleButton.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the shared DisclosureButton and ToggleButton
 *   accessibility primitives and their barrel exports from
 *   `src/components/ui/index.ts`.
 *
 * RESPONSIBILITIES:
 *   - Verify DisclosureButton emits `type="button"`, `aria-expanded`,
 *     and optional `aria-controls` via `controlsId`
 *   - Verify ToggleButton emits `type="button"`, `aria-pressed`,
 *     and supports `chip`, `unstyled`, and `Button`-delegated variants
 *   - Verify both primitives are exported from `src/components/ui/index.ts`
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DisclosureButton } from '../DisclosureButton';
import { ToggleButton } from '../ToggleButton';
import {
  DisclosureButton as BarrelDisclosureButton,
  ToggleButton as BarrelToggleButton,
} from '../index';

describe('DisclosureButton primitive', () => {
  test('renders native button with type="button", aria-expanded, and aria-controls when controlsId is provided', () => {
    const collapsedHtml = renderToStaticMarkup(
      React.createElement(
        DisclosureButton,
        { expanded: false, controlsId: 'section-panel' },
        'Details',
      ),
    );
    assert.match(collapsedHtml, /<button\b/);
    assert.match(collapsedHtml, /type="button"/);
    assert.match(collapsedHtml, /aria-expanded="false"/);
    assert.match(collapsedHtml, /aria-controls="section-panel"/);
    assert.ok(collapsedHtml.includes('Details'));

    const expandedHtml = renderToStaticMarkup(
      React.createElement(
        DisclosureButton,
        { expanded: true, controlsId: 'section-panel' },
        'Details',
      ),
    );
    assert.match(expandedHtml, /aria-expanded="true"/);
    assert.match(expandedHtml, /aria-controls="section-panel"/);
  });

  test('omits aria-controls when neither controlsId nor aria-controls is provided', () => {
    const html = renderToStaticMarkup(
      React.createElement(DisclosureButton, { expanded: false }, 'Expand'),
    );
    assert.match(html, /aria-expanded="false"/);
    assert.ok(!html.includes('aria-controls='), `Expected no aria-controls, got: ${html}`);
  });

  test('applies focus-visible semantic ring classes by default', () => {
    const html = renderToStaticMarkup(
      React.createElement(DisclosureButton, { expanded: true }, 'Section'),
    );
    assert.ok(html.includes('focus-visible:ring-focus-ring'), `Expected focus ring token in: ${html}`);
  });
});

describe('ToggleButton primitive', () => {
  test('renders chip variant by default with type="button" and aria-pressed state', () => {
    const unpressedHtml = renderToStaticMarkup(
      React.createElement(ToggleButton, { pressed: false }, 'All'),
    );
    assert.match(unpressedHtml, /<button\b/);
    assert.match(unpressedHtml, /type="button"/);
    assert.match(unpressedHtml, /aria-pressed="false"/);
    assert.ok(unpressedHtml.includes('bg-muted'), `Expected unpressed chip token in: ${unpressedHtml}`);

    const pressedHtml = renderToStaticMarkup(
      React.createElement(ToggleButton, { pressed: true }, 'All'),
    );
    assert.match(pressedHtml, /aria-pressed="true"/);
    assert.ok(pressedHtml.includes('bg-primary-fill'), `Expected pressed chip token in: ${pressedHtml}`);
  });

  test('supports unstyled variant with semantic focus ring and aria-pressed', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        ToggleButton,
        { pressed: true, variant: 'unstyled', className: 'custom-toggle' },
        'Satellite',
      ),
    );
    assert.match(html, /type="button"/);
    assert.match(html, /aria-pressed="true"/);
    assert.ok(html.includes('custom-toggle'));
    assert.ok(html.includes('focus-visible:ring-focus-ring'));
  });

  test('delegates Button variants (outline, secondary, default) with aria-pressed', () => {
    for (const variant of ['default', 'outline', 'secondary'] as const) {
      const html = renderToStaticMarkup(
        React.createElement(
          ToggleButton,
          { pressed: true, variant, size: 'sm' },
          variant,
        ),
      );
      assert.match(html, /<button\b/);
      assert.match(html, /type="button"/);
      assert.match(html, /aria-pressed="true"/);
      assert.ok(html.includes(variant));
    }
  });
});

describe('UI barrel exports', () => {
  test('re-exports DisclosureButton and ToggleButton from src/components/ui/index.ts', () => {
    assert.strictEqual(BarrelDisclosureButton, DisclosureButton);
    assert.strictEqual(BarrelToggleButton, ToggleButton);
  });
});
