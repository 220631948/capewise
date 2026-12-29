/**
 * ============================================================
 * FILE: src/components/ui/__tests__/ConfirmDialog.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for ConfirmDialog keyboard focus management:
 *   verifying Cancel restores focus to the original opener button,
 *   and confirming an async row deletion with isLoading keeps the
 *   dialog open until the row unmounts and then moves focus to the
 *   next sibling row, previous row, or ancestor heading/landmark.
 *
 * RESPONSIBILITIES:
 *   - Verify Cancel restores focus to the original trigger button
 *   - Verify Confirm with async onConfirm + isLoading keeps dialog open
 *     until deletion finishes and moves focus to next remaining row
 *   - Verify deleting the last row falls back to the previous row, then heading
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting ConfirmDialog WCAG 2.2 SC 2.4.3 compliance.
 *
 * KEY ELEMENTS:
 *   - JSDOM + createRoot + act harness mounting a table with ConfirmDialog
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/ui/ConfirmDialog
 *
 * DATA FLOW:
 *   Input: Simulated keyboard/click interactions on table rows and ConfirmDialog
 *   Output: Assertions on document.activeElement and dialog open state
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unit test suite for ConfirmDialog focus fallback.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withConfirmHarness(
  fn: (h: {
    doc: Document;
    click: (el: Element | null) => Promise<void>;
    findButtonByText: (text: string) => HTMLButtonElement | null;
    wait: (ms: number) => Promise<void>;
    completePendingDelete: () => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/users',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    DocumentFragment: g.DocumentFragment,
    SVGElement: g.SVGElement,
    Event: g.Event,
    EventTarget: g.EventTarget,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.SVGElement = dom.window.SVGElement;
  g.Event = dom.window.Event;
  g.EventTarget = dom.window.EventTarget;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 16) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const ReactMod = await import('react');
  const { act, useState } = ReactMod;
  const { createRoot } = await import('react-dom/client');
  const { ConfirmDialog } = await import('@/components/ui/ConfirmDialog');

  let resolveDelete: (() => void) | null = null;

  function DemoTable() {
    const [rows, setRows] = useState([
      { id: 'u-1', name: 'Alice' },
      { id: 'u-2', name: 'Bob' },
      { id: 'u-3', name: 'Carol' },
    ]);
    const [pendingId, setPendingId] = useState<string | null>(null);
    const [isDeleting, setIsDeleting] = useState(false);

    const handleConfirm = async () => {
      if (!pendingId) return;
      setIsDeleting(true);
      await new Promise<void>((resolve) => {
        resolveDelete = resolve;
      });
      setRows((prevRows) => prevRows.filter((r) => r.id !== pendingId));
      setIsDeleting(false);
      setPendingId(null);
    };

    return ReactMod.createElement(
      'main',
      { id: 'main-content', tabIndex: -1 },
      ReactMod.createElement('h1', { id: 'users-heading' }, 'Team Members'),
      ReactMod.createElement(
        'table',
        null,
        ReactMod.createElement(
          'tbody',
          null,
          rows.map((row) =>
            ReactMod.createElement(
              'tr',
              { key: row.id, 'data-row-id': row.id },
              ReactMod.createElement('td', null, row.name),
              ReactMod.createElement(
                'td',
                null,
                ReactMod.createElement(
                  'button',
                  {
                    type: 'button',
                    id: `remove-${row.id}`,
                    onClick: () => setPendingId(row.id),
                  },
                  `Remove ${row.name}`,
                ),
              ),
            ),
          ),
        ),
      ),
      ReactMod.createElement(ConfirmDialog, {
        open: pendingId !== null,
        onOpenChange: (open: boolean) => {
          if (!open && !isDeleting) setPendingId(null);
        },
        isLoading: isDeleting,
        onConfirm: handleConfirm,
        title: 'Remove Team Member',
        description: 'Confirm removal?',
        confirmText: 'Remove',
        cancelText: 'Cancel',
        variant: 'destructive',
      }),
    );
  }

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  await act(async () => {
    root.render(ReactMod.createElement(DemoTable));
  });

  const h = {
    doc: dom.window.document,
    click: async (el: Element | null) => {
      assert.ok(el, 'Expected element to exist before clicking');
      await act(async () => {
        (el as HTMLElement).click();
      });
    },
    findButtonByText: (text: string) => {
      const buttons = Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[];
      return buttons.find((b) => b.textContent?.trim() === text) ?? null;
    },
    wait: async (ms: number) => {
      await act(async () => {
        await sleep(ms);
      });
    },
    completePendingDelete: async () => {
      assert.ok(resolveDelete, 'Expected an in-flight delete promise');
      const resolve = resolveDelete;
      resolveDelete = null;
      await act(async () => {
        resolve();
        await Promise.resolve();
      });
    },
  };

  try {
    await fn(h);
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.NodeFilter = prev.NodeFilter;
    g.DocumentFragment = prev.DocumentFragment;
    g.SVGElement = prev.SVGElement;
    g.Event = prev.Event;
    g.EventTarget = prev.EventTarget;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MutationObserver = prev.MutationObserver;
    g.ResizeObserver = prev.ResizeObserver;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    dom.window.close();
  }
}

describe('ConfirmDialog focus fallback', () => {
  it('restores focus to the original trigger button when canceled', async () => {
    await withConfirmHarness(async (h) => {
      const removeAlice = h.doc.getElementById('remove-u-1') as HTMLButtonElement;
      removeAlice.focus();
      await h.click(removeAlice);
      await h.wait(10);

      const cancelBtn = h.findButtonByText('Cancel');
      assert.ok(cancelBtn, 'Cancel button should render');
      await h.click(cancelBtn);
      await h.wait(20);

      assert.equal(h.doc.activeElement, removeAlice);
    });
  });

  it('keeps dialog open during async delete and moves focus to next row, previous row, then heading', async () => {
    await withConfirmHarness(async (h) => {
      // 1. Delete first row (Alice) -> focus moves to Bob's button
      const removeAlice = h.doc.getElementById('remove-u-1') as HTMLButtonElement;
      removeAlice.focus();
      await h.click(removeAlice);
      await h.wait(10);

      const confirmBtn1 = h.findButtonByText('Remove');
      assert.ok(confirmBtn1, 'Confirm button should render');
      await h.click(confirmBtn1);
      // Dialog stays open while async mutation is in flight
      assert.ok(h.doc.querySelector('[role="alertdialog"]'), 'Dialog must stay open while isLoading');
      await h.completePendingDelete();
      await h.wait(25);

      assert.equal(h.doc.getElementById('remove-u-1'), null, 'Alice row should be unmounted');
      assert.equal(h.doc.activeElement, h.doc.getElementById('remove-u-2'), 'Focus must move to next row (Bob)');
      assert.notEqual(h.doc.activeElement, h.doc.body);

      // 2. Delete last row (Carol) -> focus moves to previous row (Bob)
      const removeCarol = h.doc.getElementById('remove-u-3') as HTMLButtonElement;
      removeCarol.focus();
      await h.click(removeCarol);
      await h.wait(20);
      await h.click(h.findButtonByText('Remove'));
      await h.completePendingDelete();
      await h.wait(25);

      assert.equal(h.doc.activeElement, h.doc.getElementById('remove-u-2'), 'Focus must move to previous row (Bob)');

      // 3. Delete final row (Bob) -> focus moves to heading (never document.body)
      const removeBob = h.doc.getElementById('remove-u-2') as HTMLButtonElement;
      removeBob.focus();
      await h.click(removeBob);
      await h.wait(20);
      await h.click(h.findButtonByText('Remove'));
      await h.completePendingDelete();
      await h.wait(25);

      assert.equal(h.doc.activeElement, h.doc.getElementById('users-heading'));
      assert.notEqual(h.doc.activeElement, h.doc.body);
    });
  });
});
