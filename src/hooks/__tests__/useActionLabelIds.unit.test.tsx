/**
 * ============================================================
 * FILE: src/hooks/__tests__/useActionLabelIds.unit.test.tsx
 * PURPOSE:
 *   Unit tests for useActionLabelIds, useItemActionIds, sanitizeIdSegment,
 *   and Button asChild aria-labelledby forwarding onto slotted Link elements.
 *
 * RESPONSIBILITIES:
 *   - Verify injective, whitespace-free ID segment encoding
 *   - Verify zero duplicate IDs across list items and multiple mounted instances
 *   - Verify labelledBy always places action label ID before item heading ID (WCAG 2.5.3)
 *   - Verify Button with asChild forwards aria-labelledby onto slotted Link
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting shared aria-labelledby ID plumbing.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot + act harness
 *   - sanitizeIdSegment, useActionLabelIds, useItemActionIds, Button asChild
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/hooks/useActionLabelIds, @/components/ui/Button
 *
 * DATA FLOW:
 *   Input:  Rendered React components with repeated action controls
 *   Output: Verified DOM IDs and aria-labelledby attribute resolution
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial unit test suite.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Link } from 'react-router';
import {
  sanitizeIdSegment,
  useActionLabelIds,
  useItemActionIds,
} from '@/hooks/useActionLabelIds';
import { Button } from '@/components/ui/Button';

async function withDom(fn: (doc: Document, mount: (el: React.ReactElement) => Promise<void>) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    EventTarget: g.EventTarget,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  let root: Root | null = null;
  const mount = async (el: React.ReactElement) => {
    const container = dom.window.document.getElementById('app');
    assert.ok(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(el);
    });
  };

  try {
    await fn(dom.window.document, mount);
  } finally {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
    }
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    dom.window.close();
  }
}

describe('sanitizeIdSegment', () => {
  it('produces whitespace-free, injective segments for special characters and empty strings', () => {
    const inputs = ['', 'empty', 'a b', 'a-b', 'a_b', 'a/b', 'item:1', 'item 1'];
    const outputs = inputs.map((v) => sanitizeIdSegment(v));
    for (const out of outputs) {
      assert.equal(/\s/.test(out), false, `Segment "${out}" must not contain whitespace`);
      assert.ok(out.length > 0, 'Segment must be non-empty');
    }
    assert.equal(new Set(outputs).size, inputs.length, 'Distinct inputs must not collide');
  });
});

describe('useActionLabelIds and useItemActionIds', () => {
  it('generates collision-free IDs across sibling lists and multiple component instances', async () => {
    function SampleList({ items }: { items: Array<{ id: string; title: string }> }) {
      const listIds = useActionLabelIds('sample');
      return (
        <div>
          {items.map((item) => {
            const ids = listIds.forItem(item.id);
            const edit = ids.action('edit');
            const del = ids.action('delete');
            return (
              <div key={item.id}>
                <h2 id={ids.headingId}>{item.title}</h2>
                <button type="button" aria-labelledby={edit.labelledBy}>
                  <span id={edit.labelId}>Edit</span>
                </button>
                <button type="button" aria-labelledby={del.labelledBy}>
                  <span id={del.labelId}>Delete</span>
                </button>
              </div>
            );
          })}
        </div>
      );
    }

    function SampleCard({ title }: { title: string }) {
      const ids = useItemActionIds('card');
      const open = ids.action('open');
      return (
        <div>
          <h3 id={ids.headingId}>{title}</h3>
          <Button asChild aria-labelledby={open.labelledBy}>
            <Link to="/app/map">
              <span id={open.labelId}>Open Map</span>
            </Link>
          </Button>
        </div>
      );
    }

    const items = [
      { id: 'item 1', title: 'Cape Flats Study' },
      { id: 'item-1', title: 'Table Bay Corridor' },
    ];

    await withDom(async (doc, mount) => {
      await mount(
        <MemoryRouter>
          <SampleList items={items} />
          <SampleList items={items} />
          <SampleCard title="Card One" />
          <SampleCard title="Card Two" />
        </MemoryRouter>
      );

      const elementsWithId = Array.from(doc.querySelectorAll('[id]'));
      const seenIds = new Set<string>();
      for (const el of elementsWithId) {
        const id = el.getAttribute('id') ?? '';
        assert.ok(id.length > 0, 'id attribute must not be empty');
        assert.equal(/\s/.test(id), false, `id "${id}" must not contain whitespace`);
        assert.equal(seenIds.has(id), false, `Duplicate DOM id detected: "${id}"`);
        seenIds.add(id);
      }

      // Verify every aria-labelledby resolves and puts visible action text first
      const controls = Array.from(doc.querySelectorAll('[aria-labelledby]'));
      assert.equal(controls.length, 10, 'Expected 8 list buttons + 2 slotted Link buttons');

      for (const control of controls) {
        const tokens = (control.getAttribute('aria-labelledby') ?? '').trim().split(/\s+/);
        assert.equal(tokens.length, 2, 'Expected [actionLabelId, headingId]');
        const [labelId, headingId] = tokens;
        const labelEl = doc.getElementById(labelId);
        const headingEl = doc.getElementById(headingId);
        assert.ok(labelEl, `Missing action label element for id "${labelId}"`);
        assert.ok(headingEl, `Missing heading element for id "${headingId}"`);
        assert.ok(control.contains(labelEl), 'First aria-labelledby token must reference the control’s own visible label');
      }

      // Specifically verify Button asChild forwarded aria-labelledby onto the slotted <a>
      const links = Array.from(doc.querySelectorAll('a'));
      assert.equal(links.length, 2);
      const linkNames = links.map((link) => {
        const tokens = (link.getAttribute('aria-labelledby') ?? '').trim().split(/\s+/);
        return tokens.map((id) => doc.getElementById(id)?.textContent?.trim() ?? '').join(' ');
      });
      assert.deepEqual(linkNames, ['Open Map Card One', 'Open Map Card Two']);
    });
  });
});
