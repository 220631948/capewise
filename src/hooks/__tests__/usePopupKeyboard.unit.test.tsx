/**
 * ============================================================
 * FILE: src/hooks/__tests__/usePopupKeyboard.unit.test.tsx
 * PURPOSE:
 *   Unit tests for usePopupKeyboard covering ArrowDown, ArrowUp, Home, End,
 *   Escape dismissal, initial focus entry, and trigger / previous-element
 *   focus restoration.
 *
 * RESPONSIBILITIES:
 *   - Verify initial focus enters the selected option (or first item / initialFocusRef).
 *   - Verify ArrowDown, ArrowUp (with wrap-around), Home, and End roving focus.
 *   - Verify Escape invokes onClose and restores focus to triggerRef.
 *   - Verify fallback focus restoration to previously focused element when
 *     triggerRef is omitted.
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite executing via `npx tsx --test` with JSDOM.
 *
 * KEY ELEMENTS:
 *   - withDom() JSDOM + React 19 createRoot + act harness
 *   - TestListbox and TestMenu harness components
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../usePopupKeyboard
 *
 * DATA FLOW:
 *   Input:  Simulated open/close state transitions and KeyboardEvent dispatches
 *   Output: Assertions against document.activeElement and onClose invocations
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test suite for usePopupKeyboard.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/usePopupKeyboard.unit.test.tsx`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import { usePopupKeyboard } from '../usePopupKeyboard';

interface DomHarness {
  dom: JSDOM;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
  flushRaf: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    KeyboardEvent: g.KeyboardEvent,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  let rafQueue: Array<{ id: number; cb: FrameRequestCallback }> = [];
  let nextRafId = 1;
  const mockRaf = (cb: FrameRequestCallback): number => {
    const id = nextRafId++;
    rafQueue.push({ id, cb });
    return id;
  };
  const mockCancelRaf = (id: number): void => {
    rafQueue = rafQueue.filter((entry) => entry.id !== id);
  };

  dom.window.requestAnimationFrame = mockRaf;
  dom.window.cancelAnimationFrame = mockCancelRaf;

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.requestAnimationFrame = mockRaf;
  g.cancelAnimationFrame = mockCancelRaf;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const harness: DomHarness = {
    dom,
    mount: async (element) => {
      await act(async () => {
        root.render(element);
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
    flushRaf: async () => {
      await act(async () => {
        const queued = rafQueue;
        rafQueue = [];
        for (const entry of queued) {
          entry.cb(0);
        }
      });
    },
  };

  try {
    await fn(harness);
  } finally {
    await harness.unmount();
    dom.window.close();
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.Node = prev.Node;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
  }
}

function dispatchKey(dom: JSDOM, target: Element, key: string): void {
  target.dispatchEvent(
    new dom.window.KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
    }),
  );
}

describe('usePopupKeyboard', () => {
  it('focuses selected option on open, supports ArrowDown/ArrowUp/Home/End, and restores focus to trigger on Escape', async () => {
    await withDom(async ({ dom, mount, flushRaf }) => {
      let setOpenRef: ((open: boolean) => void) | null = null;

      function TestListbox() {
        const [isOpen, setIsOpen] = useState(false);
        setOpenRef = setIsOpen;
        const triggerRef = useRef<HTMLButtonElement>(null);
        const listboxRef = useRef<HTMLUListElement>(null);

        const { onKeyDown } = usePopupKeyboard({
          isOpen,
          onClose: () => setIsOpen(false),
          containerRef: listboxRef,
          triggerRef,
          itemSelector: '[role="option"]',
        });

        return (
          <div>
            <button
              ref={triggerRef}
              id="trigger"
              type="button"
              aria-haspopup="listbox"
              aria-expanded={isOpen}
              aria-controls="test-listbox"
              onClick={() => setIsOpen((v) => !v)}
            >
              Open
            </button>
            {isOpen && (
              <ul
                ref={listboxRef}
                id="test-listbox"
                role="listbox"
                aria-label="Choices"
                onKeyDown={onKeyDown}
              >
                <li role="none">
                  <button id="opt-0" type="button" role="option" aria-selected="false">
                    Alpha
                  </button>
                </li>
                <li role="none">
                  <button id="opt-1" type="button" role="option" aria-selected="true">
                    Beta
                  </button>
                </li>
                <li role="none">
                  <button id="opt-2" type="button" role="option" aria-selected="false">
                    Gamma
                  </button>
                </li>
              </ul>
            )}
          </div>
        );
      }

      await mount(<TestListbox />);
      const trigger = dom.window.document.getElementById('trigger') as HTMLButtonElement;
      trigger.focus();
      assert.equal(dom.window.document.activeElement, trigger);

      // Open popup -> should focus aria-selected="true" option (opt-1)
      await act(async () => {
        setOpenRef!(true);
      });
      await flushRaf();
      const opt0 = dom.window.document.getElementById('opt-0')!;
      const opt1 = dom.window.document.getElementById('opt-1')!;
      const opt2 = dom.window.document.getElementById('opt-2')!;
      assert.equal(dom.window.document.activeElement, opt1, 'initial focus enters selected option');

      // ArrowDown moves to opt-2, then wraps to opt-0
      await act(async () => {
        dispatchKey(dom, opt1, 'ArrowDown');
      });
      assert.equal(dom.window.document.activeElement, opt2, 'ArrowDown moves to next option');

      await act(async () => {
        dispatchKey(dom, opt2, 'ArrowDown');
      });
      assert.equal(dom.window.document.activeElement, opt0, 'ArrowDown wraps from last to first');

      // ArrowUp wraps from opt-0 to opt-2
      await act(async () => {
        dispatchKey(dom, opt0, 'ArrowUp');
      });
      assert.equal(dom.window.document.activeElement, opt2, 'ArrowUp wraps from first to last');

      // Home moves to opt-0, End moves to opt-2
      await act(async () => {
        dispatchKey(dom, opt2, 'Home');
      });
      assert.equal(dom.window.document.activeElement, opt0, 'Home moves to first option');

      await act(async () => {
        dispatchKey(dom, opt0, 'End');
      });
      assert.equal(dom.window.document.activeElement, opt2, 'End moves to last option');

      // Escape closes popup and restores focus to triggerRef
      await act(async () => {
        dispatchKey(dom, opt2, 'Escape');
      });
      assert.equal(dom.window.document.getElementById('test-listbox'), null, 'Escape closes popup');
      assert.equal(dom.window.document.activeElement, trigger, 'Escape restores focus to trigger');
    });
  });

  it('supports initialFocusRef for filterable popups and navigates from input into options', async () => {
    await withDom(async ({ dom, mount, flushRaf }) => {
      let setOpenRef: ((open: boolean) => void) | null = null;

      function FilterablePopup() {
        const [isOpen, setIsOpen] = useState(false);
        setOpenRef = setIsOpen;
        const triggerRef = useRef<HTMLButtonElement>(null);
        const popupRef = useRef<HTMLDivElement>(null);
        const inputRef = useRef<HTMLInputElement>(null);

        const { onKeyDown } = usePopupKeyboard({
          isOpen,
          onClose: () => setIsOpen(false),
          containerRef: popupRef,
          triggerRef,
          initialFocusRef: inputRef,
          itemSelector: '[role="option"]',
        });

        return (
          <div>
            <button
              ref={triggerRef}
              id="filter-trigger"
              type="button"
              aria-haspopup="listbox"
              aria-expanded={isOpen}
              aria-controls="filter-list"
            >
              Filter
            </button>
            {isOpen && (
              <div ref={popupRef}>
                <input
                  ref={inputRef}
                  id="filter-input"
                  type="text"
                  aria-label="Filter items"
                  onKeyDown={onKeyDown}
                />
                <ul id="filter-list" role="listbox" aria-label="Items" onKeyDown={onKeyDown}>
                  <li role="none">
                    <button id="f-0" type="button" role="option" aria-selected="false">
                      First
                    </button>
                  </li>
                  <li role="none">
                    <button id="f-1" type="button" role="option" aria-selected="false">
                      Second
                    </button>
                  </li>
                </ul>
              </div>
            )}
          </div>
        );
      }

      await mount(<FilterablePopup />);
      const trigger = dom.window.document.getElementById('filter-trigger') as HTMLButtonElement;
      trigger.focus();

      await act(async () => {
        setOpenRef!(true);
      });
      await flushRaf();

      const input = dom.window.document.getElementById('filter-input') as HTMLInputElement;
      const f0 = dom.window.document.getElementById('f-0')!;
      assert.equal(dom.window.document.activeElement, input, 'initialFocusRef receives focus');

      // ArrowDown from search input moves to first option
      await act(async () => {
        dispatchKey(dom, input, 'ArrowDown');
      });
      assert.equal(dom.window.document.activeElement, f0, 'ArrowDown moves from input to first option');

      // Escape from option closes and restores focus to trigger
      await act(async () => {
        dispatchKey(dom, f0, 'Escape');
      });
      assert.equal(dom.window.document.activeElement, trigger, 'focus restored to trigger');
    });
  });

  it('restores focus to previously focused element when triggerRef is omitted (context menu pattern)', async () => {
    await withDom(async ({ dom, mount, flushRaf }) => {
      let setOpenRef: ((open: boolean) => void) | null = null;

      function ContextMenuHarness() {
        const [isOpen, setIsOpen] = useState(false);
        setOpenRef = setIsOpen;
        const menuRef = useRef<HTMLDivElement>(null);

        const { onKeyDown } = usePopupKeyboard({
          isOpen,
          onClose: () => setIsOpen(false),
          containerRef: menuRef,
          itemSelector: '[role="menuitem"]',
          initialFocusStrategy: 'first',
        });

        return (
          <div>
            <button id="map-canvas" type="button">
              Map Canvas
            </button>
            {isOpen && (
              <div
                ref={menuRef}
                role="menu"
                tabIndex={-1}
                aria-label="Map actions"
                onKeyDown={onKeyDown}
              >
                <button id="m-0" type="button" role="menuitem">
                  Center
                </button>
                <button id="m-1" type="button" role="menuitem">
                  Copy
                </button>
              </div>
            )}
          </div>
        );
      }

      await mount(<ContextMenuHarness />);
      const canvas = dom.window.document.getElementById('map-canvas') as HTMLElement;
      canvas.focus();
      assert.equal(dom.window.document.activeElement, canvas);

      await act(async () => {
        setOpenRef!(true);
      });
      await flushRaf();
      const m0 = dom.window.document.getElementById('m-0')!;
      const m1 = dom.window.document.getElementById('m-1')!;
      assert.equal(dom.window.document.activeElement, m0, 'first menuitem receives initial focus');

      await act(async () => {
        dispatchKey(dom, m0, 'ArrowDown');
      });
      assert.equal(dom.window.document.activeElement, m1, 'ArrowDown moves to second menuitem');

      await act(async () => {
        dispatchKey(dom, m1, 'Escape');
      });
      assert.equal(dom.window.document.activeElement, canvas, 'focus restored to previously focused canvas');
    });
  });
});
