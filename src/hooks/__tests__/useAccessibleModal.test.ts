/**
 * ============================================================
 * FILE: src/hooks/__tests__/useAccessibleModal.test.ts
 * PURPOSE:
 *   Unit test suite for useAccessibleModal covering WCAG 2.2 dialog
 *   semantics, Tab / Shift+Tab focus trapping, nested Radix popper
 *   portal exemption, Escape top-of-stack dismissal ordering,
 *   ref-counted sibling inert / aria-hidden toggling, non-modal
 *   (peek) pass-through mode, and focus restoration on close.
 *
 * RESPONSIBILITIES:
 *   - Verify dialogProps (role="dialog", aria-modal, aria-label /
 *     aria-labelledby, tabIndex={-1})
 *   - Verify Tab wraps from last to first and Shift+Tab wraps from
 *     first to last, skipping disabled/hidden descendants
 *   - Verify Escape closes only the top-most dialog in nested stacks
 *   - Verify inert + aria-hidden="true" are applied to non-ancestor
 *     siblings when isModal=true and restored cleanly on close
 *   - Verify non-modal mode (isModal=false) leaves siblings interactive
 *     and does not trap Tab while still closing on Escape
 *   - Verify focus returns to the invoking trigger element on close
 *
 * ARCHITECTURE ROLE:
 *   Unit test gate for the shared accessible dialog hook.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../useAccessibleModal
 * ============================================================
 */

import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { useAccessibleModal } from '../useAccessibleModal';

let dom: JSDOM;
let root: Root;
let mountNode: HTMLElement;

function installDom(): void {
  dom = new JSDOM('<!doctype html><html><body><div id="bg-sibling"><button id="bg-btn">Background</button></div><div id="app-root"></div></body></html>', {
    url: 'http://localhost/',
  });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Element = dom.window.Element;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).KeyboardEvent = dom.window.KeyboardEvent;
  (globalThis as any).Event = dom.window.Event;
  (globalThis as any).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as any).requestAnimationFrame = (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  };
  mountNode = dom.window.document.getElementById('app-root') as HTMLElement;
  root = createRoot(mountNode);
}

function teardownDom(): void {
  act(() => {
    root.unmount();
  });
  dom.window.close();
}

function dispatchKey(key: string, opts: KeyboardEventInit = {}): KeyboardEvent {
  const event = new dom.window.KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...opts,
  });
  dom.window.document.dispatchEvent(event);
  return event;
}

describe('useAccessibleModal', () => {
  beforeEach(() => {
    installDom();
  });

  afterEach(() => {
    teardownDom();
  });

  test('1. Exposes standardized dialog ARIA props, traps Tab & Shift+Tab, and skips disabled elements', () => {
    let closed = false;

    function TestModal({ open }: { open: boolean }) {
      const { dialogProps } = useAccessibleModal({
        isOpen: open,
        onClose: () => {
          closed = true;
        },
        ariaLabel: 'Test Modal',
      });

      if (!open) return null;
      return React.createElement(
        'div',
        { ...dialogProps, id: 'test-dialog' },
        React.createElement('button', { id: 'btn-first' }, 'First'),
        React.createElement('button', { id: 'btn-disabled', disabled: true }, 'Disabled'),
        React.createElement('input', { id: 'input-mid', type: 'text' }),
        React.createElement('button', { id: 'btn-last' }, 'Last')
      );
    }

    act(() => {
      root.render(React.createElement(TestModal, { open: true }));
    });

    const dialog = dom.window.document.getElementById('test-dialog')!;
    assert.strictEqual(dialog.getAttribute('role'), 'dialog');
    assert.strictEqual(dialog.getAttribute('aria-modal'), 'true');
    assert.strictEqual(dialog.getAttribute('aria-label'), 'Test Modal');
    assert.strictEqual(dialog.getAttribute('tabindex'), '-1');

    const first = dom.window.document.getElementById('btn-first')!;
    const last = dom.window.document.getElementById('btn-last')!;

    // Auto-focused first visible enabled element
    assert.strictEqual(dom.window.document.activeElement, first);

    // Shift+Tab from first wraps to last
    const shiftTabEvt = dispatchKey('Tab', { shiftKey: true });
    assert.strictEqual(shiftTabEvt.defaultPrevented, true);
    assert.strictEqual(dom.window.document.activeElement, last);

    // Tab from last wraps to first
    const tabEvt = dispatchKey('Tab', { shiftKey: false });
    assert.strictEqual(tabEvt.defaultPrevented, true);
    assert.strictEqual(dom.window.document.activeElement, first);

    assert.strictEqual(closed, false);
  });

  test('2. Restores focus to the triggering element on close', () => {
    let setOpenRef: (v: boolean) => void = () => {};

    function Harness() {
      const [open, setOpen] = React.useState(false);
      setOpenRef = setOpen;
      const { dialogProps } = useAccessibleModal({
        isOpen: open,
        onClose: () => setOpen(false),
        ariaLabelledBy: 'modal-heading',
      });

      return React.createElement(
        'div',
        null,
        React.createElement('button', { id: 'trigger-btn', onClick: () => setOpen(true) }, 'Open'),
        open
          ? React.createElement(
              'div',
              { ...dialogProps, id: 'modal-surface' },
              React.createElement('h2', { id: 'modal-heading' }, 'Heading'),
              React.createElement('button', { id: 'inside-btn' }, 'Inside')
            )
          : null
      );
    }

    act(() => {
      root.render(React.createElement(Harness));
    });

    const trigger = dom.window.document.getElementById('trigger-btn')!;
    trigger.focus();
    assert.strictEqual(dom.window.document.activeElement, trigger);

    act(() => {
      setOpenRef(true);
    });
    const inside = dom.window.document.getElementById('inside-btn')!;
    assert.strictEqual(dom.window.document.activeElement, inside);

    // Close via Escape
    act(() => {
      dispatchKey('Escape');
    });

    assert.strictEqual(dom.window.document.getElementById('modal-surface'), null);
    assert.strictEqual(dom.window.document.activeElement, trigger);
  });

  test('3. Escape closes nested dialogs strictly in top-of-stack order', () => {
    const closeOrder: string[] = [];

    function NestedHarness() {
      const [outerOpen, setOuterOpen] = React.useState(true);
      const [innerOpen, setInnerOpen] = React.useState(true);

      const outer = useAccessibleModal({
        isOpen: outerOpen,
        onClose: () => {
          closeOrder.push('outer');
          setOuterOpen(false);
        },
        ariaLabel: 'Outer Modal',
      });

      const inner = useAccessibleModal({
        isOpen: innerOpen,
        onClose: () => {
          closeOrder.push('inner');
          setInnerOpen(false);
        },
        ariaLabel: 'Inner Modal',
      });

      return React.createElement(
        'div',
        null,
        outerOpen
          ? React.createElement(
              'div',
              { ...outer.dialogProps, id: 'outer-dialog' },
              React.createElement('button', { id: 'outer-btn' }, 'Outer')
            )
          : null,
        innerOpen
          ? React.createElement(
              'div',
              { ...inner.dialogProps, id: 'inner-dialog' },
              React.createElement('button', { id: 'inner-btn' }, 'Inner')
            )
          : null
      );
    }

    act(() => {
      root.render(React.createElement(NestedHarness));
    });

    // First Escape closes only inner
    act(() => {
      dispatchKey('Escape');
    });
    assert.deepStrictEqual(closeOrder, ['inner']);
    assert.strictEqual(dom.window.document.getElementById('inner-dialog'), null);
    assert.notStrictEqual(dom.window.document.getElementById('outer-dialog'), null);

    // Second Escape closes outer
    act(() => {
      dispatchKey('Escape');
    });
    assert.deepStrictEqual(closeOrder, ['inner', 'outer']);
    assert.strictEqual(dom.window.document.getElementById('outer-dialog'), null);
  });

  test('4. Toggles inert and aria-hidden on non-ancestor siblings with ref-counting for nested modals', () => {
    let setInnerOpenRef: (v: boolean) => void = () => {};
    let setOuterOpenRef: (v: boolean) => void = () => {};

    function SiblingInertHarness() {
      const [outerOpen, setOuterOpen] = React.useState(true);
      const [innerOpen, setInnerOpen] = React.useState(true);
      setOuterOpenRef = setOuterOpen;
      setInnerOpenRef = setInnerOpen;

      const outer = useAccessibleModal({
        isOpen: outerOpen,
        onClose: () => setOuterOpen(false),
        ariaLabel: 'Outer',
      });

      const inner = useAccessibleModal({
        isOpen: innerOpen,
        onClose: () => setInnerOpen(false),
        ariaLabel: 'Inner',
      });

      return React.createElement(
        'div',
        { id: 'workspace-shell' },
        React.createElement('div', { id: 'map-canvas' }, 'Map'),
        outerOpen
          ? React.createElement('div', { ...outer.dialogProps, id: 'outer' }, React.createElement('button', null, 'Outer Btn'))
          : null,
        innerOpen
          ? React.createElement('div', { ...inner.dialogProps, id: 'inner' }, React.createElement('button', null, 'Inner Btn'))
          : null
      );
    }

    act(() => {
      root.render(React.createElement(SiblingInertHarness));
    });

    const bgSibling = dom.window.document.getElementById('bg-sibling')!;
    const mapCanvas = dom.window.document.getElementById('map-canvas')!;
    const workspaceShell = dom.window.document.getElementById('workspace-shell')!;

    // Siblings are inert + aria-hidden, ancestors are NOT
    assert.strictEqual(bgSibling.hasAttribute('inert'), true);
    assert.strictEqual(bgSibling.getAttribute('aria-hidden'), 'true');
    assert.strictEqual(mapCanvas.hasAttribute('inert'), true);
    assert.strictEqual(mapCanvas.getAttribute('aria-hidden'), 'true');
    assert.strictEqual(workspaceShell.hasAttribute('inert'), false);

    // Closing inner keeps background inert because outer is still open
    act(() => {
      setInnerOpenRef(false);
    });
    assert.strictEqual(bgSibling.hasAttribute('inert'), true);
    assert.strictEqual(mapCanvas.hasAttribute('inert'), true);

    // Closing outer releases inert & aria-hidden cleanly
    act(() => {
      setOuterOpenRef(false);
    });
    assert.strictEqual(bgSibling.hasAttribute('inert'), false);
    assert.strictEqual(bgSibling.getAttribute('aria-hidden'), null);
    assert.strictEqual(mapCanvas.hasAttribute('inert'), false);
    assert.strictEqual(mapCanvas.getAttribute('aria-hidden'), null);
  });

  test('5. Non-modal mode (isModal=false) leaves siblings interactive, does not trap Tab, and still closes on Escape', () => {
    let closed = false;

    function PeekSheet() {
      const { dialogProps } = useAccessibleModal({
        isOpen: true,
        isModal: false,
        onClose: () => {
          closed = true;
        },
        ariaLabel: 'Peek Sheet',
      });

      return React.createElement(
        'div',
        { id: 'shell' },
        React.createElement('div', { id: 'map' }, 'Interactive Map'),
        React.createElement(
          'div',
          { ...dialogProps, id: 'peek-sheet' },
          React.createElement('button', { id: 'peek-btn' }, 'Resize')
        )
      );
    }

    act(() => {
      root.render(React.createElement(PeekSheet));
    });

    const sheet = dom.window.document.getElementById('peek-sheet')!;
    const map = dom.window.document.getElementById('map')!;
    const bgSibling = dom.window.document.getElementById('bg-sibling')!;

    assert.strictEqual(sheet.getAttribute('role'), 'dialog');
    assert.strictEqual(sheet.getAttribute('aria-modal'), 'false');
    assert.strictEqual(map.hasAttribute('inert'), false);
    assert.strictEqual(bgSibling.hasAttribute('inert'), false);

    // Tab is NOT prevented in non-modal peek mode
    const tabEvt = dispatchKey('Tab');
    assert.strictEqual(tabEvt.defaultPrevented, false);

    // Escape still closes
    act(() => {
      dispatchKey('Escape');
    });
    assert.strictEqual(closed, true);
  });

  test('6. Allows focus inside nested [data-radix-popper-content-wrapper] portals without hijacking Tab or Escape', () => {
    let closed = false;

    function ModalWithRadixPopper() {
      const { dialogProps } = useAccessibleModal({
        isOpen: true,
        onClose: () => {
          closed = true;
        },
        ariaLabel: 'Modal With Select',
      });

      return React.createElement(
        'div',
        { ...dialogProps, id: 'radix-host-modal' },
        React.createElement('button', { id: 'select-trigger' }, 'Select')
      );
    }

    act(() => {
      root.render(React.createElement(ModalWithRadixPopper));
    });

    // Simulate a Radix popper portal mounted on document.body
    const popper = dom.window.document.createElement('div');
    popper.setAttribute('data-radix-popper-content-wrapper', '');
    const option = dom.window.document.createElement('button');
    option.id = 'radix-option';
    option.textContent = 'Option A';
    popper.appendChild(option);
    dom.window.document.body.appendChild(popper);
    option.focus();

    const tabEvt = dispatchKey('Tab');
    assert.strictEqual(tabEvt.defaultPrevented, false);
    assert.strictEqual(dom.window.document.activeElement, option);

    const escEvt = dispatchKey('Escape');
    assert.strictEqual(escEvt.defaultPrevented, false);
    assert.strictEqual(closed, false);

    popper.remove();
  });
});
