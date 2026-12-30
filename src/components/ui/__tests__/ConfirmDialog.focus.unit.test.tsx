/**
 * ============================================================
 * FILE: src/components/ui/__tests__/ConfirmDialog.focus.unit.test.tsx
 * PURPOSE:
 *   Unit test suite verifying ConfirmDialog focus restoration and async
 *   deletion lifecycle: Cancel restores trigger focus, failed async onConfirm
 *   keeps the dialog open and preserves trigger focus on cancel, and successful
 *   async onConfirm moves focus to next sibling or fallbackFocusRef when the
 *   trigger element unmounts.
 *
 * RESPONSIBILITIES:
 *   - Verify Cancel restores focus to the trigger button (openerRef.current)
 *   - Verify failed async onConfirm keeps dialog open without dropping focus
 *   - Verify successful async row deletion focuses next sibling via useListDeletionFocus
 *   - Verify deleting the sole row falls back to fallbackFocusRef when trigger unmounts
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting ConfirmDialog + useListDeletionFocus integration.
 *
 * KEY ELEMENTS:
 *   - JSDOM + Radix AlertDialog globals + React 19 createRoot + act harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/ui/ConfirmDialog
 *   - @/hooks/useListDeletionFocus
 *
 * DATA FLOW:
 *   Input: Harness simulates Cancel, async failure, and async success row deletions
 *   Output: Verified dialog open state and document.activeElement
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial ConfirmDialog focus restoration unit test suite.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

function flushFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 35));
}

async function withRadixDom(fn: (doc: Document) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/admin/users',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    Event: g.Event,
    EventTarget: g.EventTarget,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    getComputedStyle: g.getComputedStyle,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    ResizeObserver: g.ResizeObserver,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.EventTarget = dom.window.EventTarget;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  try {
    await fn(dom.window.document);
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.Event = prev.Event;
    g.EventTarget = prev.EventTarget;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MutationObserver = prev.MutationObserver;
    g.getComputedStyle = prev.getComputedStyle;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.ResizeObserver = prev.ResizeObserver;
    dom.window.close();
  }
}

describe('ConfirmDialog focus restoration', () => {
  it('restores opener focus on Cancel, keeps dialog open on failed async delete, and focuses next sibling then fallback on success', async () => {
    await withRadixDom(async (doc) => {
      const React = await import('react');
      const { act, useRef, useState } = React;
      const { createRoot } = await import('react-dom/client');
      const { ConfirmDialog } = await import('@/components/ui/ConfirmDialog');
      const { useListDeletionFocus } = await import('@/hooks/useListDeletionFocus');

      let shouldFailNextDelete = false;

      function TableDeleteHarness() {
        const [rows, setRows] = useState(['u1', 'u2']);
        const [targetId, setTargetId] = useState<string | null>(null);
        const [isDeleting, setIsDeleting] = useState(false);
        const headingRef = useRef<HTMLHeadingElement>(null);

        const { registerItemRef, prepareDeleteFocus, onDialogCloseAutoFocus } = useListDeletionFocus({
          itemKeys: rows,
          fallbackRef: headingRef,
        });

        const handleConfirm = async () => {
          if (!targetId) return;
          setIsDeleting(true);
          try {
            await new Promise((resolve) => setTimeout(resolve, 10));
            if (shouldFailNextDelete) {
              throw new Error('Server rejected delete');
            }
            prepareDeleteFocus(targetId);
            setRows((prev) => prev.filter((id) => id !== targetId));
            setTargetId(null);
          } catch {
            // Keep dialog open on error so user can retry or cancel
          } finally {
            setIsDeleting(false);
          }
        };

        return React.createElement(
          'div',
          null,
          React.createElement('h1', { ref: headingRef, tabIndex: -1, id: 'users-heading' }, 'Users'),
          rows.map((id) =>
            React.createElement(
              'button',
              {
                key: id,
                id: `remove-${id}`,
                ref: registerItemRef(id),
                type: 'button',
                onClick: () => setTargetId(id),
              },
              `Remove ${id}`,
            ),
          ),
          React.createElement(ConfirmDialog, {
            open: Boolean(targetId),
            onOpenChange: (open: boolean) => {
              if (!open && !isDeleting) setTargetId(null);
            },
            title: 'Remove User',
            description: 'Are you sure?',
            confirmText: 'Remove',
            cancelText: 'Cancel',
            variant: 'destructive',
            isLoading: isDeleting,
            onConfirm: handleConfirm,
            onCloseAutoFocus: onDialogCloseAutoFocus,
            fallbackFocusRef: headingRef,
          }),
        );
      }

      const findBtn = (text: string) =>
        (Array.from(doc.querySelectorAll('button')) as HTMLButtonElement[]).find(
          (b) => b.textContent?.trim() === text,
        ) ?? null;

      const root = createRoot(doc.getElementById('app')!);
      await act(async () => {
        root.render(React.createElement(TableDeleteHarness));
      });

      // 1. Open dialog from remove-u1 and Cancel -> focus restores to remove-u1
      const removeU1 = doc.getElementById('remove-u1') as HTMLButtonElement;
      removeU1.focus();
      await act(async () => {
        removeU1.click();
        await flushFrame();
      });
      assert.ok(doc.querySelector('[role="alertdialog"]'), 'ConfirmDialog should open');

      await act(async () => {
        findBtn('Cancel')?.click();
        await flushFrame();
      });
      assert.equal(doc.querySelector('[role="alertdialog"]'), null, 'ConfirmDialog should close on Cancel');
      assert.equal(doc.activeElement?.id, 'remove-u1', 'Cancel must restore focus to opener trigger');

      // 2. Async failure keeps dialog open; subsequent Cancel restores opener
      shouldFailNextDelete = true;
      await act(async () => {
        removeU1.click();
        await flushFrame();
      });
      await act(async () => {
        findBtn('Remove')?.click();
        await flushFrame();
      });
      assert.ok(
        doc.querySelector('[role="alertdialog"]'),
        'Dialog must stay open when async onConfirm fails without closing',
      );
      await act(async () => {
        findBtn('Cancel')?.click();
        await flushFrame();
      });
      assert.equal(doc.activeElement?.id, 'remove-u1', 'Cancel after error must restore opener trigger');

      // 3. Successful async delete of u1 -> focuses next sibling remove-u2
      shouldFailNextDelete = false;
      await act(async () => {
        removeU1.click();
        await flushFrame();
      });
      await act(async () => {
        findBtn('Remove')?.click();
        await flushFrame();
      });
      await act(async () => {
        await flushFrame();
      });
      assert.equal(doc.getElementById('remove-u1'), null, 'Deleted row trigger should unmount');
      assert.equal(doc.activeElement?.id, 'remove-u2', 'Successful delete should focus next sibling');

      // 4. Successful async delete of last row u2 -> focuses fallback heading
      const removeU2 = doc.getElementById('remove-u2') as HTMLButtonElement;
      await act(async () => {
        removeU2.click();
        await flushFrame();
      });
      await act(async () => {
        findBtn('Remove')?.click();
        await flushFrame();
      });
      await act(async () => {
        await flushFrame();
      });
      assert.equal(doc.getElementById('remove-u2'), null, 'Last row trigger should unmount');
      assert.equal(
        doc.activeElement?.id,
        'users-heading',
        'Deleting last row should focus fallback heading, not document.body',
      );

      await act(async () => {
        root.unmount();
      });
    });
  });
});
