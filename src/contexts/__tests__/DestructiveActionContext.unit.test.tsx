/**
 * ============================================================
 * FILE: src/contexts/__tests__/DestructiveActionContext.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for the shared workspace DestructiveActionContext
 *   provider and useDestructiveAction hook, covering deferred undo toasts,
 *   rollback on error, concurrent timers, unmount flush, and shared
 *   ConfirmDialog bulk confirmations (including ComparePage Clear All).
 *
 * RESPONSIBILITIES:
 *   - Verify deferDelete hides items immediately without calling onCommit
 *   - Verify Undo cancels timer, invokes onUndo, restores item, and dismisses toast
 *   - Verify timer expiration commits onCommit and invokes onCommitted
 *   - Verify commit failure restores visibility, invokes onError, and shows destructive toast
 *   - Verify rapid consecutive deletes maintain independent timers
 *   - Verify provider unmount flushes uncancelled pending deletes
 *   - Verify confirmAction opens shared ConfirmDialog and respects Cancel vs Confirm
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting the shared workspace destructive-action contract.
 *
 * KEY ELEMENTS:
 *   - jsdom + createRoot + act harness mounting DestructiveActionProvider + Toaster
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/contexts/DestructiveActionContext
 *   - @/components/ui/Toaster, @/components/ui/useToast
 *
 * DATA FLOW:
 *   Input: Harness triggers deferDelete / confirmAction via DOM clicks
 *   Output: Verified DOM visibility, toast stack, ConfirmDialog state, and commit calls
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial unit test suite for DestructiveActionContext.
 *   - 2026-12-28: Set JSDOM EventTarget global for Radix aria-hidden compatibility
 *     and added async confirmAction loading-state coverage.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface TestItem {
  id: string;
  label: string;
}

const SAMPLE_ITEMS: TestItem[] = [
  { id: 'item-1', label: 'Camps Bay Bookmark' },
  { id: 'item-2', label: 'Sea Point Drawing' },
];

interface Harness {
  doc: Document;
  unmount: () => Promise<void>;
  click: (el: Element | null) => Promise<void>;
  findButtonByText: (text: string) => HTMLButtonElement | null;
  wait: (ms: number) => Promise<void>;
}

async function withHarness(
  options: {
    defaultDelayMs?: number;
    onCommit?: (id: string) => Promise<void>;
    onUndo?: (id: string) => void;
    onError?: (id: string, err: unknown) => void;
    onBulkConfirm?: () => void | Promise<void>;
    onBulkCancel?: () => void;
  },
  fn: (h: Harness) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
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
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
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

  const ReactMod = await import('react');
  const { act } = ReactMod;
  const { createRoot } = await import('react-dom/client');
  const { DestructiveActionProvider, useDestructiveAction } = await import(
    '@/contexts/DestructiveActionContext'
  );
  const { Toaster } = await import('@/components/ui/Toaster');
  const { useToast } = await import('@/components/ui/useToast');

  let clearToasts: (() => void) | null = null;
  function ToastCleaner() {
    const { dismiss } = useToast();
    clearToasts = () => dismiss();
    return null;
  }

  function DemoWorkspace() {
    const { deferDelete, isPendingDelete, confirmAction } = useDestructiveAction();
    const visible = SAMPLE_ITEMS.filter((item) => !isPendingDelete(`item:${item.id}`));
    return ReactMod.createElement(
      'div',
      null,
      visible.map((item) =>
        ReactMod.createElement(
          'div',
          { key: item.id, 'data-testid': item.id },
          ReactMod.createElement('span', null, item.label),
          ReactMod.createElement(
            'button',
            {
              type: 'button',
              'aria-label': `Delete ${item.label}`,
              onClick: () =>
                deferDelete({
                  key: `item:${item.id}`,
                  title: 'Item deleted',
                  description: `"${item.label}" has been removed.`,
                  undoAltText: 'Undo item deletion',
                  errorTitle: 'Failed to delete item',
                  onUndo: () => options.onUndo?.(item.id),
                  onError: (err) => options.onError?.(item.id, err),
                  onCommit: async () => {
                    await options.onCommit?.(item.id);
                  },
                }),
            },
            'Trash',
          ),
        ),
      ),
      ReactMod.createElement(
        'button',
        {
          type: 'button',
          onClick: () =>
            confirmAction({
              title: 'Clear All Comparison Items',
              description: 'Are you sure you want to remove all 2 comparison items?',
              confirmText: 'Clear All',
              cancelText: 'Cancel',
              variant: 'destructive',
              onConfirm: () => options.onBulkConfirm?.(),
              onCancel: () => options.onBulkCancel?.(),
            }),
        },
        'Trigger Clear All',
      ),
    );
  }

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  await act(async () => {
    root.render(
      ReactMod.createElement(
        DestructiveActionProvider,
        { defaultDelayMs: options.defaultDelayMs ?? 150 },
        ReactMod.createElement(ToastCleaner),
        ReactMod.createElement(DemoWorkspace),
        ReactMod.createElement(Toaster),
      ),
    );
  });

  const h: Harness = {
    doc: dom.window.document,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
    click: async (el) => {
      assert.ok(el, 'Expected element to exist before clicking');
      await act(async () => {
        (el as HTMLElement).click();
      });
    },
    findButtonByText: (text) => {
      const buttons = Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[];
      return buttons.find((b) => b.textContent?.trim() === text) ?? null;
    },
    wait: async (ms) => {
      await act(async () => {
        await sleep(ms);
      });
    },
  };

  try {
    await fn(h);
  } finally {
    if (clearToasts) {
      await act(async () => {
        clearToasts?.();
      });
    }
    await h.unmount().catch(() => {});
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.EventTarget = prev.EventTarget;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MutationObserver = prev.MutationObserver;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.ResizeObserver = prev.ResizeObserver;
    dom.window.close();
  }
}

describe('DestructiveActionContext', () => {
  it('optimistically hides item on delete and restores without backend commit on Undo', async () => {
    const committed: string[] = [];
    const undone: string[] = [];

    await withHarness(
      {
        defaultDelayMs: 250,
        onCommit: async (id) => {
          committed.push(id);
        },
        onUndo: (id) => {
          undone.push(id);
        },
      },
      async (h) => {
        await h.click(h.doc.querySelector('button[aria-label="Delete Camps Bay Bookmark"]'));

        assert.equal(committed.length, 0, 'Backend commit must not run immediately');
        assert.equal(
          h.doc.querySelector('[data-testid="item-1"]'),
          null,
          'Item should hide immediately',
        );

        const undoBtn = h.findButtonByText('Undo');
        assert.ok(undoBtn, 'Undo ToastAction button should render');
        await h.click(undoBtn);

        assert.deepEqual(undone, ['item-1'], 'onUndo callback should fire');
        assert.ok(
          h.doc.querySelector('[data-testid="item-1"]'),
          'Item should restore immediately on Undo',
        );
        assert.equal(h.findButtonByText('Undo'), null, 'Toast should dismiss promptly on Undo');

        await h.wait(320);
        assert.equal(committed.length, 0, 'Backend commit must never run after Undo');
      },
    );
  });

  it('commits backend delete after undo window expires', async () => {
    const committed: string[] = [];

    await withHarness(
      {
        defaultDelayMs: 120,
        onCommit: async (id) => {
          committed.push(id);
        },
      },
      async (h) => {
        await h.click(h.doc.querySelector('button[aria-label="Delete Camps Bay Bookmark"]'));
        assert.equal(committed.length, 0);

        await h.wait(220);
        assert.deepEqual(committed, ['item-1']);
      },
    );
  });

  it('restores item and displays destructive error toast when backend commit fails', async () => {
    const errors: string[] = [];

    await withHarness(
      {
        defaultDelayMs: 120,
        onCommit: async () => {
          throw new Error('Network unavailable');
        },
        onError: (id) => {
          errors.push(id);
        },
      },
      async (h) => {
        await h.click(h.doc.querySelector('button[aria-label="Delete Camps Bay Bookmark"]'));
        assert.equal(h.doc.querySelector('[data-testid="item-1"]'), null);

        await h.wait(220);

        assert.deepEqual(errors, ['item-1']);
        assert.ok(
          h.doc.querySelector('[data-testid="item-1"]'),
          'Item should restore when backend commit fails',
        );
        assert.ok(h.doc.body.textContent?.includes('Failed to delete item'));
        assert.ok(h.doc.body.textContent?.includes('Network unavailable'));
      },
    );
  });

  it('tracks independent timers for concurrent deletes and flushes uncancelled deletes on unmount', async () => {
    const committed: string[] = [];

    await withHarness(
      {
        defaultDelayMs: 5000,
        onCommit: async (id) => {
          committed.push(id);
        },
      },
      async (h) => {
        await h.click(h.doc.querySelector('button[aria-label="Delete Camps Bay Bookmark"]'));
        await h.click(h.doc.querySelector('button[aria-label="Delete Sea Point Drawing"]'));

        const undoButtons = (Array.from(h.doc.querySelectorAll('button')) as HTMLButtonElement[]).filter(
          (b) => b.textContent?.trim() === 'Undo',
        );
        assert.equal(undoButtons.length, 2, 'Both deletes should render independent Undo toasts');

        const secondUndo = undoButtons.find((b) =>
          b.closest('li')?.textContent?.includes('Sea Point Drawing'),
        );
        assert.ok(secondUndo);
        await h.click(secondUndo);

        assert.equal(committed.length, 0, 'First delete should still be pending before unmount');
        await h.unmount();

        assert.deepEqual(committed, ['item-1'], 'Uncancelled delete must flush on unmount');
      },
    );
  });

  it('opens shared ConfirmDialog for bulk actions and respects Cancel vs Confirm', async () => {
    let confirmed = 0;
    let cancelled = 0;

    await withHarness(
      {
        onBulkConfirm: () => {
          confirmed += 1;
        },
        onBulkCancel: () => {
          cancelled += 1;
        },
      },
      async (h) => {
        await h.click(h.findButtonByText('Trigger Clear All'));
        assert.equal(confirmed, 0, 'Must not execute before confirmation');
        assert.ok(h.doc.body.textContent?.includes('Clear All Comparison Items'));

        await h.click(h.findButtonByText('Cancel'));
        assert.equal(confirmed, 0);
        assert.equal(cancelled, 1);

        await h.click(h.findButtonByText('Trigger Clear All'));
        await h.click(h.findButtonByText('Clear All'));
        assert.equal(confirmed, 1);
      },
    );
  });

  it('keeps ConfirmDialog open with loading spinner until async confirmAction settles', async () => {
    let resolveConfirm: (() => void) | null = null;
    let started = 0;

    await withHarness(
      {
        onBulkConfirm: () => {
          started += 1;
          return new Promise<void>((resolve) => {
            resolveConfirm = resolve;
          });
        },
      },
      async (h) => {
        await h.click(h.findButtonByText('Trigger Clear All'));
        assert.ok(h.doc.body.querySelector('[role="alertdialog"]'), 'ConfirmDialog should open');

        await h.click(h.findButtonByText('Clear All'));
        assert.equal(started, 1, 'Async onConfirm should start');

        const dialogWhilePending = h.doc.body.querySelector('[role="alertdialog"]');
        assert.ok(dialogWhilePending, 'ConfirmDialog must stay open while async confirmation is pending');
        assert.equal(
          dialogWhilePending.getAttribute('aria-busy'),
          'true',
          'ConfirmDialog must expose aria-busy="true" while async confirmation is pending',
        );

        const confirmBtn = h.findButtonByText('Clear All');
        const cancelBtn = h.findButtonByText('Cancel');
        assert.ok(confirmBtn?.disabled, 'Confirm button must be disabled while async confirmation is pending');
        assert.ok(cancelBtn?.disabled, 'Cancel button must be disabled while async confirmation is pending');
        assert.ok(
          confirmBtn?.querySelector('svg.animate-spin'),
          'Loading spinner must render while async confirmation is pending',
        );

        // Settle the async promise and confirm the dialog closes cleanly
        resolveConfirm?.();
        await h.wait(20);

        assert.equal(
          h.doc.body.querySelector('[role="alertdialog"]'),
          null,
          'ConfirmDialog must close once async confirmation resolves',
        );
      },
    );
  });
});
