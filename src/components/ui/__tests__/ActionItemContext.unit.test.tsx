/**
 * ============================================================
 * FILE: src/components/ui/__tests__/ActionItemContext.unit.test.tsx
 * PURPOSE:
 *   Unit tests for ActionItemContext, formatItemActionLabel, and
 *   Button's optional itemContext prop (including asChild Slot
 *   composition, dynamic visible labels, and separation from
 *   accessibleDescription / aria-describedby).
 *
 * RESPONSIBILITIES:
 *   - Verify formatItemActionLabel enforces prefix-preserving `${visibleLabel}: ${itemName}`
 *   - Verify ActionItemContext renders sr-only suffix and omits output when itemName is empty
 *   - Verify Button itemContext works for both native <button> and asChild <Link>
 *   - Verify dynamic button labels stay synced with accessible names (WCAG 2.2 SC 2.5.3)
 *   - Verify accessibleDescription stays separate on aria-describedby
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for shared item-context accessibility primitive.
 *
 * KEY ELEMENTS:
 *   - renderToString + JSDOM assertions for ActionItemContext and Button
 *
 * DEPENDENCIES:
 *   - react, react-dom/server, react-router, node:test, node:assert/strict
 *   - ../ActionItemContext, ../Button
 *
 * DATA FLOW:
 *   Input: ActionItemContext / Button props
 *   Output: Verified HTML and accessible name semantics
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created unit tests for ActionItemContext and Button itemContext.
 * ============================================================
 */
import React from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter, Link } from 'react-router';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ActionItemContext, NewTabCue, formatItemActionLabel } from '../ActionItemContext';
import { NewTabCue as BarrelNewTabCue } from '../index';
import { Button } from '../Button';

function parseHtml(html: string): Document {
  return new JSDOM(`<!doctype html><html><body>${html}</body></html>`).window.document;
}

describe('formatItemActionLabel', () => {
  it('formats prefix-preserving "${visibleLabel}: ${itemName}" labels', () => {
    assert.equal(formatItemActionLabel('Open Map', 'Cape Flats Study'), 'Open Map: Cape Flats Study');
    assert.equal(formatItemActionLabel('  Delete  ', '  Regional Admin  '), 'Delete: Regional Admin');
  });

  it('returns the trimmed visible label when itemName is empty or nullish', () => {
    assert.equal(formatItemActionLabel('Edit', ''), 'Edit');
    assert.equal(formatItemActionLabel('Edit', '   '), 'Edit');
    assert.equal(formatItemActionLabel('Edit', null), 'Edit');
    assert.equal(formatItemActionLabel('Edit', undefined), 'Edit');
  });
});

describe('ActionItemContext', () => {
  it('renders a visually hidden sr-only suffix with default ": " separator', () => {
    const html = renderToString(<ActionItemContext itemName="Cape Flats Study" />);
    const doc = parseHtml(html);
    const span = doc.querySelector('span.sr-only');
    assert.ok(span, 'expected <span class="sr-only">');
    assert.equal(span.textContent, ': Cape Flats Study');
  });

  it('returns null when itemName is blank or omitted', () => {
    assert.equal(renderToString(<ActionItemContext itemName="" />), '');
    assert.equal(renderToString(<ActionItemContext itemName="   " />), '');
    assert.equal(renderToString(<ActionItemContext itemName={null} />), '');
  });
});

describe('NewTabCue', () => {
  it('is re-exported from the UI barrel and renders sr-only new-tab warning', () => {
    assert.equal(BarrelNewTabCue, NewTabCue);
    const html = renderToString(<NewTabCue />);
    const doc = parseHtml(html);
    const span = doc.querySelector('span.sr-only');
    assert.ok(span, 'expected <span class="sr-only">');
    assert.equal(span.textContent, ' (opens in new tab)');
  });
});

describe('Button itemContext support', () => {
  it('appends sr-only item context to native buttons and keeps dynamic labels synced (SC 2.5.3)', () => {
    const compareDoc = parseHtml(
      renderToString(<Button itemContext="Cape Flats Study">Compare</Button>),
    );
    const compareBtn = compareDoc.querySelector('button');
    assert.ok(compareBtn);
    assert.equal(compareBtn.textContent, 'Compare: Cape Flats Study');
    assert.ok(compareBtn.querySelector('span.sr-only'));

    const comparingDoc = parseHtml(
      renderToString(<Button itemContext="Cape Flats Study">Comparing</Button>),
    );
    const comparingBtn = comparingDoc.querySelector('button');
    assert.ok(comparingBtn);
    assert.equal(comparingBtn.textContent, 'Comparing: Cape Flats Study');
  });

  it('appends sr-only item context to asChild Link elements without breaking Slot composition', () => {
    const html = renderToString(
      <MemoryRouter>
        <Button asChild itemContext="Cape Flats Study">
          <Link to="/app/map">Open Map</Link>
        </Button>
      </MemoryRouter>,
    );
    const doc = parseHtml(html);
    const link = doc.querySelector('a[href="/app/map"]');
    assert.ok(link, 'expected rendered anchor element');
    assert.equal(link.textContent, 'Open Map: Cape Flats Study');
    assert.equal(link.querySelector('span.sr-only')?.textContent, ': Cape Flats Study');
  });

  it('keeps accessibleDescription separate on aria-describedby without replacing itemContext', () => {
    const html = renderToString(
      <Button
        itemContext="Cape Flats Study"
        accessibleDescription="Opens the saved viewport in the map workspace"
      >
        Open Map
      </Button>,
    );
    const doc = parseHtml(html);
    const btn = doc.querySelector('button');
    assert.ok(btn);
    assert.equal(btn.textContent, 'Open Map: Cape Flats Study');

    const describedById = btn.getAttribute('aria-describedby');
    assert.ok(describedById, 'expected aria-describedby attribute');
    const descEl = doc.getElementById(describedById);
    assert.ok(descEl, 'expected sibling description span');
    assert.equal(descEl.textContent, 'Opens the saved viewport in the map workspace');
    assert.ok(!btn.contains(descEl), 'description span must remain a sibling outside button accessible name');
  });
});
