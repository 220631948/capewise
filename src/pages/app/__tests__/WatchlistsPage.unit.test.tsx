/**
 * ============================================================
 * FILE: src/pages/app/__tests__/WatchlistsPage.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for WatchlistsPage deletion guardrails:
 *   ConfirmDialog confirmation/cancellation, 5-second deferred soft-delete,
 *   Undo ToastAction restoration with prompt toast dismissal, timer-expiry
 *   commit, Firestore error rollback, concurrent delete timer isolation, and
 *   unmount flush.
 *
 * RESPONSIBILITIES:
 *   - Verify single-click delete opens ConfirmDialog without immediate deletion
 *   - Verify Cancel preserves the watchlist and never calls deleteWatchlist
 *   - Verify Confirm hides the watchlist, shows Undo toast, and defers deletion
 *   - Verify Undo cancels the timer, restores visibility, and dismisses toast promptly
 *   - Verify timer expiration commits deleteWatchlist(id)
 *   - Verify Firestore error restores visibility and displays a destructive toast
 *   - Verify rapid consecutive deletes maintain independent per-ID timers
 *   - Verify unmount flushes uncancelled pending deletes
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting WatchlistsPage destructive action UX.
 *
 * KEY ELEMENTS:
 *   - jsdom + MemoryRouter + createRoot + act harness mounting WatchlistsPage + Toaster
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/WatchlistsPage, @/components/ui/Toaster, @/components/ui/useToast
 *
 * DATA FLOW:
 *   Input: Mocked useWatchlists hook + DOM click events
 *   Output: Verified DOM state, toast queue state, and deleteWatchlist calls
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial test suite for ConfirmDialog and deferred Undo toast deletion.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { Watchlist, useWatchlists } from '@/hooks/useWatchlists';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const SAMPLE_WATCHLISTS: Watchlist[] = [
  {
    id: 'wl-1',
    ownerUid: 'user-1',
    name: 'Camps Bay Luxury',
    filters: { allotmentArea: 'CAMPS BAY', zoning: 'SR1' },
    alertsEnabled: true,
  },
  {
    id: 'wl-2',
    ownerUid: 'user-1',
    name: 'Claremont Infill',
    filters: { allotmentArea: 'CLAREMONT', zoning: 'GR2' },
    alertsEnabled: false,
  },
];

interface DomHarness {
  doc: Document;
  mountPage: (hook: typeof useWatchlists, deleteDelayMs?: number) => Promise<void>;
  unmount: () => Promise<void>;
  click: (el: Element | null) => Promise<void>;
  findButtonByText: (text: string) => HTMLButtonElement | null;
  wait: (ms: number) => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/watchlists',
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
  const { MemoryRouter } = await import('react-router');
  const { WatchlistsPage } = await import('@/pages/app/WatchlistsPage');
  const { Toaster } = await import('@/components/ui/Toaster');
  const { useToast } = await import('@/components/ui/useToast');

  let clearToasts: (() => void) | null = null;
  function ToastCleaner() {
    const { dismiss } = useToast();
    clearToasts = () => dismiss();
    return null;
  }

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const h: DomHarness = {
    doc: dom.window.document,
    mountPage: async (hook, deleteDelayMs) => {
      await act(async () => {
        root.render(
          ReactMod.createElement(
            MemoryRouter,
            null,
            ReactMod.createElement(ToastCleaner),
            ReactMod.createElement(WatchlistsPage, { watchlistsHook: hook, deleteDelayMs }),
            ReactMod.createElement(Toaster)
          )
        );
      });
    },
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

function makeWatchlistsHook(options: {
  watchlists?: Watchlist[];
  deleteWatchlist?: (id: string) => Promise<void>;
}): typeof useWatchlists {
  const items = options.watchlists ?? SAMPLE_WATCHLISTS;
  const deleteFn = options.deleteWatchlist ?? (async () => {});
  return () => ({
    watchlists: items,
    matchLogs: [],
    isLoading: false,
    error: null,
    retry: () => {},
    createWatchlist: async () => 'new-id',
    updateWatchlist: async () => {},
    deleteWatchlist: deleteFn,
    markMatchLogRead: async () => {},
  });
}

describe('WatchlistsPage confirmation dialog and deferred undo delete', () => {
  it('opens ConfirmDialog on delete click and preserves watchlist on Cancel', async () => {
    const deletedIds: string[] = [];
    const hook = makeWatchlistsHook({
      deleteWatchlist: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 80);

      assert.ok(h.doc.body.textContent?.includes('Camps Bay Luxury'));

      const deleteBtn = h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]');
      await h.click(deleteBtn);

      assert.equal(deletedIds.length, 0, 'deleteWatchlist must not run on initial click');
      assert.ok(h.doc.body.textContent?.includes('Delete Watchlist'), 'ConfirmDialog title should render');
      assert.ok(h.doc.body.textContent?.includes('Camps Bay Luxury'), 'ConfirmDialog should mention watchlist name');

      const cancelBtn = h.findButtonByText('Cancel');
      await h.click(cancelBtn);

      assert.equal(deletedIds.length, 0, 'deleteWatchlist must not run after Cancel');
      assert.ok(!h.doc.body.textContent?.includes('Delete Watchlist'), 'ConfirmDialog should close on Cancel');
      assert.ok(h.doc.body.textContent?.includes('Camps Bay Luxury'), 'Watchlist should remain visible');
    });
  });

  it('defers deletion on Confirm and restores watchlist + dismisses toast promptly on Undo', async () => {
    const deletedIds: string[] = [];
    const hook = makeWatchlistsHook({
      deleteWatchlist: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 250);

      await h.click(h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'));
      await h.click(h.findButtonByText('Delete'));

      // Hidden immediately, toast with Undo visible, Firestore delete not yet called
      assert.equal(deletedIds.length, 0, 'deleteWatchlist must be deferred during undo window');
      assert.ok(!h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'), 'Watchlist should be hidden immediately');
      const undoBtn = h.findButtonByText('Undo');
      assert.ok(undoBtn, 'Undo ToastAction button should be rendered');

      // Click Undo before delay elapses
      await h.click(undoBtn);

      // Restored immediately and toast dismissed promptly without waiting for a second delay
      assert.ok(h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'), 'Watchlist should be restored on Undo');
      assert.equal(h.findButtonByText('Undo'), null, 'Toast should be dismissed promptly on Undo');

      // Wait past original delay to verify timer was cancelled
      await h.wait(320);
      assert.equal(deletedIds.length, 0, 'deleteWatchlist must never run after Undo');
    });
  });

  it('commits deleteWatchlist after timer expiration', async () => {
    const deletedIds: string[] = [];
    const hook = makeWatchlistsHook({
      deleteWatchlist: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 250);

      await h.click(h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'));
      await h.click(h.findButtonByText('Delete'));

      assert.equal(deletedIds.length, 0, 'Should not commit before timer expires');

      await h.wait(350);

      assert.deepEqual(deletedIds, ['wl-1'], 'Should commit deleteWatchlist after delay expires');
    });
  });

  it('restores watchlist and displays destructive toast on Firestore failure', async () => {
    const hook = makeWatchlistsHook({
      deleteWatchlist: async () => {
        throw new Error('Firestore permission denied');
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 150);

      await h.click(h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'));
      await h.click(h.findButtonByText('Delete'));

      assert.ok(!h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'), 'Watchlist hidden during pending window');

      await h.wait(250);

      assert.ok(h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'), 'Watchlist should be restored after Firestore failure');
      assert.ok(h.doc.body.textContent?.includes('Failed to delete watchlist'), 'Error toast title should appear');
      assert.ok(h.doc.body.textContent?.includes('Firestore permission denied'), 'Error toast description should appear');
    });
  });

  it('tracks independent timers for rapid consecutive deletes', async () => {
    const deletedIds: string[] = [];
    const hook = makeWatchlistsHook({
      deleteWatchlist: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 350);

      // Delete first watchlist
      await h.click(h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'));
      await h.click(h.findButtonByText('Delete'));

      // Immediately delete second watchlist
      await h.click(h.doc.querySelector('button[aria-label="Delete watchlist Claremont Infill"]'));
      await h.click(h.findButtonByText('Delete'));

      // Two Undo buttons exist; click Undo specifically on the Claremont Infill (wl-2) toast
      const undoButtons = (Array.from(h.doc.querySelectorAll('button')) as HTMLButtonElement[]).filter(
        (b) => b.textContent?.trim() === 'Undo'
      );
      assert.equal(undoButtons.length, 2, 'Both pending deletes should show Undo toasts');
      const secondUndoBtn = undoButtons.find((b) => b.closest('li')?.textContent?.includes('Claremont Infill'));
      assert.ok(secondUndoBtn, 'Undo button for Claremont Infill toast should exist');

      await h.click(secondUndoBtn);

      await h.wait(450);

      assert.deepEqual(deletedIds, ['wl-1'], 'First watchlist should still commit while second was undone');
      assert.ok(h.doc.querySelector('button[aria-label="Delete watchlist Claremont Infill"]'), 'Undone watchlist should remain visible');
    });
  });

  it('flushes uncancelled pending deletes on unmount', async () => {
    const deletedIds: string[] = [];
    const hook = makeWatchlistsHook({
      deleteWatchlist: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 5000);

      await h.click(h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'));
      await h.click(h.findButtonByText('Delete'));

      assert.equal(deletedIds.length, 0, 'Should still be pending before unmount');

      await h.unmount();

      assert.deepEqual(deletedIds, ['wl-1'], 'Uncancelled pending delete must flush immediately on unmount');
    });
  });

  it('keeps default Undo toast persistent (no 5s forced expiry) and commits on manual Close dismissal', async () => {
    const deletedIds: string[] = [];
    const hook = makeWatchlistsHook({
      deleteWatchlist: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      // Pass undefined to exercise the production default (duration: Infinity)
      await h.mountPage(hook, undefined);

      await h.click(h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'));
      await h.click(h.findButtonByText('Delete'));

      const undoBtn = h.findButtonByText('Undo');
      assert.ok(undoBtn, 'Undo button should render');

      undoBtn.focus();
      await h.wait(250);
      assert.equal(deletedIds.length, 0, 'Persistent Undo toast must not auto-commit while open or focused');

      const closeBtn = h.doc.querySelector('button[aria-label="Close notification"]');
      await h.click(closeBtn);
      await h.wait(20);

      assert.deepEqual(deletedIds, ['wl-1'], 'Dismissing Undo toast must commit permanent deletion');
    });
  });
});
