/**
 * ============================================================
 * FILE: src/lib/__tests__/focusFallback.unit.test.ts
 * PURPOSE:
 *   Unit test suite for src/lib/focusFallback.ts covering deterministic
 *   WCAG 2.2 SC 2.4.3 / G59 focus fallback order, hidden responsive element
 *   filtering, modal guard behavior, and tabIndex=-1 safety.
 *
 * RESPONSIBILITIES:
 *   - Verify connected trigger retains focus
 *   - Verify next sibling -> previous sibling -> explicitFallback -> heading -> #main-content order
 *   - Verify hidden / responsive-hidden controls are skipped
 *   - Verify modal guard blocks focus moves when another modal is open, while
 *     permitting focus restoration inside originModal or for a closing ignoreModalEl
 *   - Verify no positive tabIndex values are ever assigned
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite executing via `npx tsx --test`.
 *
 * KEY ELEMENTS:
 *   - JSDOM harness + captureDeletionFocusContext + restoreDeletionFocus
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom
 *   - @/lib/focusFallback
 *
 * DATA FLOW:
 *   Input: Synthetic DOM trees with items, triggers, hidden controls, and modals
 *   Output: Assertions on document.activeElement and tabIndex attributes
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial test suite for focusFallback.ts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  captureDeletionFocusContext,
  restoreDeletionFocus,
} from '../focusFallback';

function withDom(html: string, fn: (doc: Document, win: Window) => void): void {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, {
    url: 'http://localhost/app/bookmarks',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
  };
  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  try {
    fn(dom.window.document, dom.window as unknown as Window);
  } finally {
    dom.window.close();
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
  }
}

describe('focusFallback', () => {
  it('restores focus to the original trigger when it stays connected', () => {
    withDom(
      `<main id="main-content" tabindex="-1">
        <ul>
          <li><button id="btn-1">Delete 1</button></li>
          <li><button id="btn-2">Delete 2</button></li>
        </ul>
      </main>`,
      (doc) => {
        const btn1 = doc.getElementById('btn-1') as HTMLButtonElement;
        btn1.focus();
        const ctx = captureDeletionFocusContext(btn1);
        doc.body.focus();

        const moved = restoreDeletionFocus(ctx);
        assert.equal(moved, true);
        assert.equal(doc.activeElement, btn1);
      },
    );
  });

  it('moves focus to next sibling, then previous sibling, then explicit fallback, then heading, then #main-content', () => {
    withDom(
      `<main id="main-content" tabindex="-1">
        <section>
          <h2 id="section-heading">Saved Items</h2>
          <button id="fallback-btn">Add Item</button>
          <ul id="list">
            <li id="item-1"><button id="del-1">Delete 1</button></li>
            <li id="item-2"><button id="del-2">Delete 2</button></li>
            <li id="item-3"><button id="del-3">Delete 3</button></li>
          </ul>
        </section>
      </main>`,
      (doc) => {
        const item1 = doc.getElementById('item-1')!;
        const del1 = doc.getElementById('del-1') as HTMLButtonElement;
        const item2 = doc.getElementById('item-2')!;
        const del2 = doc.getElementById('del-2') as HTMLButtonElement;
        const item3 = doc.getElementById('item-3')!;
        const del3 = doc.getElementById('del-3') as HTMLButtonElement;
        const fallbackBtn = doc.getElementById('fallback-btn') as HTMLButtonElement;
        const heading = doc.getElementById('section-heading') as HTMLHeadingElement;

        // 1. Delete first item -> next sibling (item-2)
        del1.focus();
        const ctx1 = captureDeletionFocusContext(del1);
        item1.remove();
        assert.equal(restoreDeletionFocus(ctx1, fallbackBtn), true);
        assert.equal(doc.activeElement, del2);

        // 2. Delete last item (item-3) -> previous sibling (item-2)
        del3.focus();
        const ctx3 = captureDeletionFocusContext(del3);
        item3.remove();
        assert.equal(restoreDeletionFocus(ctx3, fallbackBtn), true);
        assert.equal(doc.activeElement, del2);

        // 3. Delete final remaining item (item-2) -> explicitFallback
        del2.focus();
        const ctx2 = captureDeletionFocusContext(del2);
        item2.remove();
        assert.equal(restoreDeletionFocus(ctx2, fallbackBtn), true);
        assert.equal(doc.activeElement, fallbackBtn);

        // 4. Without explicitFallback -> ancestor heading with tabIndex=-1
        assert.equal(restoreDeletionFocus(ctx2, null), true);
        assert.equal(doc.activeElement, heading);
        assert.equal(heading.getAttribute('tabindex'), '-1');

        // 5. Without heading -> ancestor landmark (<section>), then #main-content
        const section = doc.querySelector('section')!;
        heading.remove();
        assert.equal(restoreDeletionFocus(ctx2, null), true);
        assert.equal(doc.activeElement, section);
        assert.equal(section.getAttribute('tabindex'), '-1');

        section.remove();
        assert.equal(restoreDeletionFocus(ctx2, null), true);
        assert.equal(doc.activeElement, doc.getElementById('main-content'));
      },
    );
  });

  it('skips hidden and responsive-hidden elements when searching focusable descendants', () => {
    withDom(
      `<main id="main-content" tabindex="-1">
        <div id="list">
          <div id="card-1"><button id="del-1">Delete 1</button></div>
          <div id="card-2">
            <button id="hidden-style" style="display: none">Hidden Style</button>
            <button id="hidden-attr" hidden>Hidden Attr</button>
            <button id="aria-hidden" aria-hidden="true">Aria Hidden</button>
            <button id="responsive-hidden">MD Hidden</button>
            <button id="visible-btn">Visible Action</button>
          </div>
        </div>
      </main>`,
      (doc) => {
        // Simulate active browser layout engine where responsive-hidden has 0 client rects
        const fakeRect = { width: 100, height: 44 } as DOMRect;
        doc.body.getClientRects = () => [fakeRect] as unknown as DOMRectList;
        const card1 = doc.getElementById('card-1')!;
        const del1 = doc.getElementById('del-1') as HTMLButtonElement;
        const responsiveHidden = doc.getElementById('responsive-hidden') as HTMLButtonElement;
        const visibleBtn = doc.getElementById('visible-btn') as HTMLButtonElement;

        responsiveHidden.getClientRects = () => [] as unknown as DOMRectList;
        visibleBtn.getClientRects = () => [fakeRect] as unknown as DOMRectList;

        del1.focus();
        const ctx = captureDeletionFocusContext(del1);
        card1.remove();

        assert.equal(restoreDeletionFocus(ctx), true);
        assert.equal(doc.activeElement, visibleBtn);
      },
    );
  });

  it('respects modal guard when another modal is open, but allows focus inside originModal or for closing ignoreModalEl', () => {
    withDom(
      `<main id="main-content" tabindex="-1">
        <table>
          <tbody>
            <tr id="row-1"><td><button id="row-1-del">Delete 1</button></td></tr>
            <tr id="row-2"><td><button id="row-2-del">Delete 2</button></td></tr>
          </tbody>
        </table>
        <div id="other-modal" role="dialog" aria-modal="true"><button id="modal-btn">Close</button></div>
      </main>`,
      (doc) => {
        const row1 = doc.getElementById('row-1')!;
        const row1Del = doc.getElementById('row-1-del') as HTMLButtonElement;
        const row2Del = doc.getElementById('row-2-del') as HTMLButtonElement;
        const otherModal = doc.getElementById('other-modal') as HTMLDivElement;
        const modalBtn = doc.getElementById('modal-btn') as HTMLButtonElement;

        row1Del.focus();
        const ctx = captureDeletionFocusContext(row1Del);
        row1.remove();
        modalBtn.focus();

        // Another modal is open -> must NOT steal focus
        assert.equal(restoreDeletionFocus(ctx), false);
        assert.equal(doc.activeElement, modalBtn);

        // When that modal is the closing ConfirmDialog (ignoreModalEl) -> allowed
        assert.equal(restoreDeletionFocus(ctx, null, { ignoreModalEl: otherModal }), true);
        assert.equal(doc.activeElement, row2Del);
      },
    );
  });

  it('allows restoring focus between sibling items inside an open originModal', () => {
    withDom(
      `<div id="compare-modal" role="dialog" aria-modal="true">
        <div id="cards">
          <div id="card-1"><button id="remove-1">Remove 1</button></div>
          <div id="card-2"><button id="remove-2">Remove 2</button></div>
        </div>
      </div>`,
      (doc) => {
        const card1 = doc.getElementById('card-1')!;
        const remove1 = doc.getElementById('remove-1') as HTMLButtonElement;
        const remove2 = doc.getElementById('remove-2') as HTMLButtonElement;

        remove1.focus();
        const ctx = captureDeletionFocusContext(remove1);
        card1.remove();

        assert.equal(restoreDeletionFocus(ctx), true);
        assert.equal(doc.activeElement, remove2);
      },
    );
  });

  it('works cleanly when globalThis.HTMLElement is undefined (minimal JSDOM setup)', () => {
    const dom = new JSDOM(
      `<!doctype html><html><body>
        <div role="main" id="custom-main">
          <ul>
            <li id="item-1"><button id="del-1">Delete 1</button></li>
            <li id="item-2"><button id="del-2">Delete 2</button></li>
          </ul>
        </div>
      </body></html>`,
    );
    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevHTMLElement = g.HTMLElement;

    g.window = dom.window;
    g.document = dom.window.document;
    delete g.HTMLElement;

    try {
      const doc = dom.window.document;
      const item1 = doc.getElementById('item-1')!;
      const del1 = doc.getElementById('del-1') as HTMLButtonElement;
      const del2 = doc.getElementById('del-2') as HTMLButtonElement;
      const customMain = doc.getElementById('custom-main') as HTMLDivElement;

      del1.focus();
      const ctx1 = captureDeletionFocusContext(del1);
      item1.remove();
      assert.equal(restoreDeletionFocus(ctx1), true);
      assert.equal(doc.activeElement, del2);

      // Delete final item -> falls back to [role="main"] landmark via unquoted [role=main] selector
      const item2 = doc.getElementById('item-2')!;
      const ctx2 = captureDeletionFocusContext(del2);
      item2.remove();
      assert.equal(restoreDeletionFocus(ctx2), true);
      assert.equal(doc.activeElement, customMain);
      assert.equal(customMain.getAttribute('tabindex'), '-1');
    } finally {
      g.window = prevWindow;
      g.document = prevDocument;
      g.HTMLElement = prevHTMLElement;
      dom.window.close();
    }
  });
});
