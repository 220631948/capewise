/**
 * ============================================================
 * FILE: src/hooks/__tests__/useListDeletionFocus.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for the shared useListDeletionFocus hook covering
 *   deterministic next -> previous -> fallback focus resolution,
 *   preventScroll: true, modal focus-trap guards, StrictMode / unmount rAF
 *   cancellation, and ConfirmDialog close-autofocus integration.
 *
 * RESPONSIBILITIES:
 *   - Verify middle-item deletion moves focus to next sibling with preventScroll: true
 *   - Verify last-item deletion moves focus to previous sibling
 *   - Verify sole-item deletion moves focus to fallbackRef or resolveFallback
 *   - Verify external open dialogs block focus transfer while containing dialogs allow it
 *   - Verify unmount cancels pending animation frames cleanly
 *   - Verify prepareDeleteFocus + onDialogCloseAutoFocus handles confirm vs cancel paths
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test guarding WCAG 2.2 SC 2.4.3 / Technique G59 focus contract.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot + act harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/hooks/useListDeletionFocus
 *
 * DATA FLOW:
 *   Input: Harness renders interactive lists using useListDeletionFocus
 *   Output: Verified document.activeElement and focus({ preventScroll: true }) calls
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unit test suite for useListDeletionFocus.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

function flushFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 25));
}

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    doc: Document;
    focusCalls: Array<{ el: HTMLElement; options: FocusOptions | undefined }>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM(
    '<!doctype html><html><body><main id="main-content" tabindex="-1"></main><div id="app"></div></body></html>',
    { url: 'http://localhost/app/bookmarks' },
  );

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;

  const focusCalls: Array<{ el: HTMLElement; options: FocusOptions | undefined }> = [];
  const origFocus = dom.window.HTMLElement.prototype.focus;
  dom.window.HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
    focusCalls.push({ el: this, options });
    return origFocus.call(this, options);
  };

  try {
    await fn({ dom, doc: dom.window.document, focusCalls });
  } finally {
    dom.window.HTMLElement.prototype.focus = origFocus;
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MutationObserver = prev.MutationObserver;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    dom.window.close();
  }
}

describe('useListDeletionFocus', () => {
  it('focuses next sibling, then previous sibling, then fallbackRef with preventScroll: true', async () => {
    await withDom(async ({ doc, focusCalls }) => {
      const React = await import('react');
      const { act, useRef, useState } = React;
      const { createRoot } = await import('react-dom/client');
      const { useListDeletionFocus } = await import('@/hooks/useListDeletionFocus');

      function ListHarness() {
        const [items, setItems] = useState(['a', 'b', 'c']);
        const fallbackRef = useRef<HTMLHeadingElement>(null);
        const { registerItemRef, focusAfterDelete } = useListDeletionFocus({
          itemKeys: items,
          fallbackRef,
        });

        const remove = (id: string) => {
          focusAfterDelete(id);
          setItems((prev) => prev.filter((item) => item !== id));
        };

        return React.createElement(
          'div',
          null,
          React.createElement('h1', { ref: fallbackRef, tabIndex: -1, id: 'list-heading' }, 'Items'),
          items.map((id) =>
            React.createElement(
              'button',
              {
                key: id,
                id: `delete-${id}`,
                ref: registerItemRef(id),
                type: 'button',
                onClick: () => remove(id),
              },
              `Delete ${id}`,
            ),
          ),
        );
      }

      const root = createRoot(doc.getElementById('app')!);
      await act(async () => {
        root.render(React.createElement(React.StrictMode, null, React.createElement(ListHarness)));
      });

      // 1. Delete middle item 'b' -> focuses next sibling 'c'
      const btnB = doc.getElementById('delete-b') as HTMLButtonElement;
      btnB.focus();
      focusCalls.length = 0;
      await act(async () => {
        btnB.click();
        await flushFrame();
      });
      assert.equal(doc.activeElement?.id, 'delete-c', 'Middle delete should focus next sibling');
      assert.deepEqual(
        focusCalls.at(-1)?.options,
        { preventScroll: true },
        'Must focus with preventScroll: true',
      );

      // 2. Delete last item 'c' -> focuses previous sibling 'a'
      const btnC = doc.getElementById('delete-c') as HTMLButtonElement;
      focusCalls.length = 0;
      await act(async () => {
        btnC.click();
        await flushFrame();
      });
      assert.equal(doc.activeElement?.id, 'delete-a', 'Last item delete should focus previous sibling');
      assert.deepEqual(focusCalls.at(-1)?.options, { preventScroll: true });

      // 3. Delete sole remaining item 'a' -> focuses fallback heading
      const btnA = doc.getElementById('delete-a') as HTMLButtonElement;
      focusCalls.length = 0;
      await act(async () => {
        btnA.click();
        await flushFrame();
      });
      assert.equal(doc.activeElement?.id, 'list-heading', 'Sole item delete should focus fallbackRef');
      assert.notEqual(doc.activeElement, doc.body, 'Focus must never drop to document.body');
      assert.deepEqual(focusCalls.at(-1)?.options, { preventScroll: true });

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('uses resolveFallback when component unmounts on empty list (e.g. floating tray)', async () => {
    await withDom(async ({ doc }) => {
      const React = await import('react');
      const { act, useState } = React;
      const { createRoot } = await import('react-dom/client');
      const { useListDeletionFocus } = await import('@/hooks/useListDeletionFocus');

      function TrayHarness() {
        const [items, setItems] = useState(['only']);
        const { registerItemRef, focusAfterDelete } = useListDeletionFocus({
          itemKeys: items,
          resolveFallback: () => doc.getElementById('main-content'),
        });

        if (items.length === 0) return null;

        return React.createElement(
          'div',
          null,
          items.map((id) =>
            React.createElement(
              'button',
              {
                key: id,
                id: `chip-${id}`,
                ref: registerItemRef(id),
                type: 'button',
                onClick: () => {
                  focusAfterDelete(id);
                  setItems([]);
                },
              },
              'Remove',
            ),
          ),
        );
      }

      const root = createRoot(doc.getElementById('app')!);
      await act(async () => {
        root.render(React.createElement(TrayHarness));
      });

      const chip = doc.getElementById('chip-only') as HTMLButtonElement;
      chip.focus();
      await act(async () => {
        chip.click();
        await flushFrame();
      });

      assert.equal(doc.activeElement?.id, 'main-content', 'Empty unmounted tray should focus #main-content');

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('does not steal focus when an external modal dialog is open, but allows focus within a containing dialog', async () => {
    await withDom(async ({ doc }) => {
      const React = await import('react');
      const { act, useState } = React;
      const { createRoot } = await import('react-dom/client');
      const { useListDeletionFocus } = await import('@/hooks/useListDeletionFocus');

      function ModalListHarness({ wrapInDialog }: { wrapInDialog: boolean }) {
        const [items, setItems] = useState(['x', 'y']);
        const { registerItemRef, focusAfterDelete } = useListDeletionFocus({
          itemKeys: items,
        });

        const content = React.createElement(
          'div',
          null,
          items.map((id) =>
            React.createElement(
              'button',
              {
                key: id,
                id: `modal-item-${id}`,
                ref: registerItemRef(id),
                type: 'button',
                onClick: () => {
                  focusAfterDelete(id);
                  setItems((prev) => prev.filter((item) => item !== id));
                },
              },
              id,
            ),
          ),
        );

        return wrapInDialog
          ? React.createElement('div', { role: 'dialog', 'aria-modal': 'true' }, content)
          : content;
      }

      // Case A: external open modal blocks focus transfer
      const externalModal = doc.createElement('div');
      externalModal.setAttribute('role', 'alertdialog');
      const externalBtn = doc.createElement('button');
      externalBtn.id = 'external-modal-btn';
      externalModal.appendChild(externalBtn);
      doc.body.appendChild(externalModal);
      externalBtn.focus();

      const root = createRoot(doc.getElementById('app')!);
      await act(async () => {
        root.render(React.createElement(ModalListHarness, { key: 'case-a', wrapInDialog: false }));
      });

      await act(async () => {
        (doc.getElementById('modal-item-x') as HTMLButtonElement).click();
        await flushFrame();
      });
      assert.equal(
        doc.activeElement?.id,
        'external-modal-btn',
        'Must not steal focus from an open external alertdialog',
      );

      externalModal.remove();

      // Case B: list inside a modal dialog moves focus to next sibling inside that dialog
      await act(async () => {
        root.render(React.createElement(ModalListHarness, { key: 'case-b', wrapInDialog: true }));
      });
      const insideBtn = doc.getElementById('modal-item-x') as HTMLButtonElement;
      insideBtn.focus();
      await act(async () => {
        insideBtn.click();
        await flushFrame();
      });
      assert.equal(
        doc.activeElement?.id,
        'modal-item-y',
        'List rendered inside a modal dialog should still move focus to next sibling inside that modal',
      );

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('supports prepareDeleteFocus + onDialogCloseAutoFocus and cancels pending rAF on unmount', async () => {
    await withDom(async ({ doc }) => {
      const React = await import('react');
      const { act, useRef, useState } = React;
      const { createRoot } = await import('react-dom/client');
      const { useListDeletionFocus } = await import('@/hooks/useListDeletionFocus');

      let latestApi: {
        prepareDeleteFocus: (key: string) => void;
        onDialogCloseAutoFocus: (e: Event) => void;
        deleteRow: (key: string) => void;
      } | null = null;

      function DialogFlowHarness() {
        const [items, setItems] = useState(['r1', 'r2']);
        const headingRef = useRef<HTMLHeadingElement>(null);
        const { registerItemRef, prepareDeleteFocus, onDialogCloseAutoFocus } = useListDeletionFocus({
          itemKeys: items,
          fallbackRef: headingRef,
        });

        latestApi = {
          prepareDeleteFocus,
          onDialogCloseAutoFocus,
          deleteRow: (key: string) => setItems((prev) => prev.filter((item) => item !== key)),
        };

        return React.createElement(
          'div',
          null,
          React.createElement('h2', { ref: headingRef, tabIndex: -1, id: 'rows-heading' }, 'Rows'),
          items.map((id) =>
            React.createElement(
              'button',
              { key: id, id: `row-${id}`, ref: registerItemRef(id), type: 'button' },
              id,
            ),
          ),
        );
      }

      const root = createRoot(doc.getElementById('app')!);
      await act(async () => {
        root.render(React.createElement(DialogFlowHarness));
      });

      assert.ok(latestApi);

      // Cancel path: prepareDeleteFocus was NOT called -> event.defaultPrevented remains false
      const cancelEvent = new Event('closeAutoFocus', { cancelable: true });
      latestApi!.onDialogCloseAutoFocus(cancelEvent);
      assert.equal(cancelEvent.defaultPrevented, false, 'Cancel must allow ConfirmDialog opener restoration');

      // Confirm path: prepareDeleteFocus called, row deleted, then onDialogCloseAutoFocus fires
      await act(async () => {
        latestApi!.prepareDeleteFocus('r1');
        latestApi!.deleteRow('r1');
      });
      const confirmEvent = new Event('closeAutoFocus', { cancelable: true });
      await act(async () => {
        latestApi!.onDialogCloseAutoFocus(confirmEvent);
        await flushFrame();
      });
      assert.equal(confirmEvent.defaultPrevented, true, 'Confirmed delete must prevent default focus restoration');
      assert.equal(doc.activeElement?.id, 'row-r2', 'Focus should land on next sibling row-r2');

      // Unmount while a rAF is pending should not throw or move focus
      await act(async () => {
        latestApi!.prepareDeleteFocus('r2');
        latestApi!.onDialogCloseAutoFocus(new Event('closeAutoFocus', { cancelable: true }));
        root.unmount();
        await flushFrame();
      });
    });
  });
});
