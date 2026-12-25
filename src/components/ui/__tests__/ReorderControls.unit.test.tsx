/**
 * ============================================================
 * FILE: src/components/ui/__tests__/ReorderControls.unit.test.tsx
 * PURPOSE:
 *   Unit and interaction tests for the shared ReorderControls UI primitive
 *   covering single-pointer clicks, orientations, boundary states, pointer
 *   propagation isolation, focus preservation, live-region announcements,
 *   target-size densities, and compact menu mode.
 *
 * RESPONSIBILITIES:
 *   - Verify vertical, horizontal, and grid accessible button names
 *   - Verify boundary buttons disable at position 1 and position === total
 *   - Verify single-pointer click reorders items and stops parent pointer/click propagation
 *   - Verify focus stays on triggered button after DOM reorder (or falls back at boundary)
 *   - Verify aria-live="polite" status region announces updated position
 *   - Verify default (44x44px) vs compact (24x24px) target classes and menu display mode
 *
 * ARCHITECTURE ROLE:
 *   Automated regression test suite for WCAG 2.2 SC 2.5.7 / 2.1.1 / 4.1.2 / 2.5.8.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot + act interactive harness
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:test, node:assert/strict
 *   - ../ReorderControls
 *
 * DATA FLOW:
 *   Input: ReorderControls props + simulated DOM click/pointer events
 *   Output: Verified DOM order, activeElement focus, ARIA attributes, and live text
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial creation.
 * ============================================================
 */
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import { ReorderControls } from '../ReorderControls';

async function withDom(
  fn: (doc: Document, win: JSDOM['window'], container: HTMLElement) => Promise<void>
) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    PointerEvent: g.PointerEvent,
    requestAnimationFrame: g.requestAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => {
    return setTimeout(() => cb(0), 0) as unknown as number;
  };
  dom.window.requestAnimationFrame = g.requestAnimationFrame as typeof window.requestAnimationFrame;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  try {
    await fn(dom.window.document, dom.window, container);
  } finally {
    Object.assign(g, prev);
    dom.window.close();
  }
}

test('ReorderControls renders orientation-specific aria-labels and enforces boundary disabled states', async () => {
  await withDom(async (doc, _win, container) => {
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          <div>
            <ReorderControls
              itemLabel="Zoning layer"
              orientation="vertical"
              position={1}
              total={3}
              onMovePrev={() => {}}
              onMoveNext={() => {}}
            />
            <ReorderControls
              itemLabel="Suburb column"
              orientation="horizontal"
              position={3}
              total={3}
              onMovePrev={() => {}}
              onMoveNext={() => {}}
            />
            <ReorderControls
              itemLabel="Site boundary"
              orientation="grid"
              position={2}
              total={4}
              onMovePrev={() => {}}
              onMoveNext={() => {}}
            />
          </div>
        );
      });

      const moveUp = doc.querySelector<HTMLButtonElement>(
        'button[aria-label="Move Zoning layer up"]'
      );
      const moveDown = doc.querySelector<HTMLButtonElement>(
        'button[aria-label="Move Zoning layer down"]'
      );
      assert.ok(moveUp && moveDown, 'expected vertical move buttons');
      assert.equal(moveUp.disabled, true, 'first item Move Up must be disabled');
      assert.equal(moveDown.disabled, false, 'first item Move Down must be enabled');
      assert.ok(
        moveUp.className.includes('h-11') && moveUp.className.includes('w-11'),
        'default density must be 44x44px'
      );

      const moveLeft = doc.querySelector<HTMLButtonElement>(
        'button[aria-label="Move Suburb column left"]'
      );
      const moveRight = doc.querySelector<HTMLButtonElement>(
        'button[aria-label="Move Suburb column right"]'
      );
      assert.ok(moveLeft && moveRight, 'expected horizontal move buttons');
      assert.equal(moveLeft.disabled, false);
      assert.equal(moveRight.disabled, true, 'last item Move Right must be disabled');

      const movePrev = doc.querySelector<HTMLButtonElement>(
        'button[aria-label="Move Site boundary to previous position"]'
      );
      const moveNext = doc.querySelector<HTMLButtonElement>(
        'button[aria-label="Move Site boundary to next position"]'
      );
      assert.ok(movePrev && moveNext, 'expected grid move buttons');
      assert.equal(movePrev.disabled, false);
      assert.equal(moveNext.disabled, false);
    } finally {
      await act(async () => root.unmount());
    }
  });
});

test('ReorderControls reorders list on single click, stops parent propagation, preserves focus, and announces status', async () => {
  await withDom(async (doc, _win, container) => {
    const root = createRoot(container);
    let parentPointerDowns = 0;

    const Harness = () => {
      const [items, setItems] = useState(['Alpha', 'Beta', 'Gamma']);
      const move = (idx: number, dir: -1 | 1) => {
        setItems((prev) => {
          const next = [...prev];
          const target = idx + dir;
          if (target < 0 || target >= next.length) return prev;
          const [item] = next.splice(idx, 1);
          next.splice(target, 0, item);
          return next;
        });
      };

      return (
        <div
          onPointerDown={() => {
            parentPointerDowns += 1;
          }}
        >
          {items.map((name, idx) => (
            <div key={name} data-item={name}>
              <span>{name}</span>
              <ReorderControls
                itemLabel={`${name} layer`}
                orientation="vertical"
                position={idx + 1}
                total={items.length}
                onMovePrev={() => move(idx, -1)}
                onMoveNext={() => move(idx, 1)}
              />
            </div>
          ))}
        </div>
      );
    };

    try {
      await act(async () => {
        root.render(<Harness />);
      });

      const betaDown = doc.querySelector<HTMLButtonElement>(
        'button[aria-label="Move Beta layer down"]'
      );
      assert.ok(betaDown);
      betaDown.focus();

      await act(async () => {
        betaDown.dispatchEvent(new doc.defaultView!.MouseEvent('pointerdown', { bubbles: true }));
        betaDown.click();
        await new Promise((resolve) => setTimeout(resolve, 10));
      });

      const orderedNames = Array.from(doc.querySelectorAll('[data-item]')).map((el) =>
        el.getAttribute('data-item')
      );
      assert.deepEqual(
        orderedNames,
        ['Alpha', 'Gamma', 'Beta'],
        'Beta should move from position 2 to 3'
      );
      assert.equal(parentPointerDowns, 0, 'pointerdown must not propagate to parent drag listener');

      // Beta moved to last position (3 of 3), so Move Down is now disabled and focus falls back to Move Up
      const betaUp = doc.querySelector<HTMLButtonElement>(
        'button[aria-label="Move Beta layer up"]'
      );
      assert.ok(betaUp);
      assert.equal(
        doc.activeElement,
        betaUp,
        'focus should fall back to opposite enabled button at boundary'
      );

      const liveRegions = Array.from(
        doc.querySelectorAll('[role="status"][aria-live="polite"]')
      ).map((el) => el.textContent);
      assert.ok(
        liveRegions.some((text) => text === 'Moved Beta layer to position 3 of 3'),
        `expected polite live announcement, got: ${JSON.stringify(liveRegions)}`
      );

      // Now move Beta back up to position 2 of 3 — Move Up stays enabled and retains focus
      await act(async () => {
        betaUp.click();
        await new Promise((resolve) => setTimeout(resolve, 10));
      });

      const orderedAfterUp = Array.from(doc.querySelectorAll('[data-item]')).map((el) =>
        el.getAttribute('data-item')
      );
      assert.deepEqual(orderedAfterUp, ['Alpha', 'Beta', 'Gamma']);
      assert.equal(
        doc.activeElement,
        betaUp,
        'focus must remain on triggered button when still enabled'
      );
    } finally {
      await act(async () => root.unmount());
    }
  });
});

test('ReorderControls supports compact 24x24px density and menu display mode', async () => {
  await withDom(async (doc, _win, container) => {
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          <div>
            <ReorderControls
              itemLabel="ERF column"
              orientation="horizontal"
              density="compact"
              displayMode="buttons"
              position={2}
              total={5}
              onMovePrev={() => {}}
              onMoveNext={() => {}}
            />
            <ReorderControls
              itemLabel="Valuation column"
              orientation="horizontal"
              density="compact"
              displayMode="menu"
              position={2}
              total={5}
              onMovePrev={() => {}}
              onMoveNext={() => {}}
            />
          </div>
        );
      });

      const compactLeft = doc.querySelector<HTMLButtonElement>(
        'button[aria-label="Move ERF column left"]'
      );
      assert.ok(compactLeft);
      assert.ok(
        compactLeft.className.includes('min-h-[24px]') &&
          compactLeft.className.includes('min-w-[24px]')
      );

      const menuTrigger = doc.querySelector<HTMLButtonElement>(
        'button[aria-label="Reorder Valuation column"]'
      );
      assert.ok(menuTrigger, 'menu displayMode must render an accessible trigger button');
      assert.equal(menuTrigger.getAttribute('aria-haspopup'), 'menu');
      assert.ok(
        menuTrigger.className.includes('min-h-[24px]') &&
          menuTrigger.className.includes('min-w-[24px]')
      );
    } finally {
      await act(async () => root.unmount());
    }
  });
});
