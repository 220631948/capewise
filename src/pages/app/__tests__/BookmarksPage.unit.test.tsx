/**
 * ============================================================
 * FILE: src/pages/app/__tests__/BookmarksPage.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for BookmarksPage deferred deletion UX:
 *   optimistic hiding, Undo restoration, toast label and fallback copy,
 *   timer-expiry commit with the real bookmark ID, Firestore error rollback,
 *   concurrent delete key isolation, and unmount flush.
 *
 * RESPONSIBILITIES:
 *   - Verify Delete hides the bookmark immediately and shows an Undo toast with the real label
 *   - Verify Undo restores bookmark visibility, dismisses the toast, and never calls deleteBookmark
 *   - Verify empty or missing bookmark labels fall back to "Untitled Bookmark" while committing the valid ID
 *   - Verify timer expiration commits deleteBookmark(bookmark.id)
 *   - Verify Firestore error restores visibility and displays a destructive toast
 *   - Verify rapid consecutive deletes keep per-ID pending keys isolated
 *   - Verify unmount flushes uncancelled pending deletes
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting BookmarksPage destructive action UX.
 *
 * KEY ELEMENTS:
 *   - jsdom + MemoryRouter + CompareProvider + DestructiveActionProvider + createRoot + act harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/BookmarksPage, @/contexts/CompareContext, @/contexts/DestructiveActionContext
 *   - @/components/ui/Toaster, @/components/ui/useToast
 *
 * DATA FLOW:
 *   Input: Mocked useBookmarks hook + DOM click events
 *   Output: Verified DOM state, toast copy, and deleteBookmark(id) calls
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added regression tests for live Erf lookup primitive dependency stability, IntersectionObserver visibility gating, concurrency throttling, coordinate deduplication, and AbortSignal unmount cancellation.
 *   - 2026-12-27: Extended suite to cover edit dialog, project assignment, share link copy, error toasts, and Open Map activeLayers handoff.
 *   - 2026-12-27: Initial test suite verifying LiveBookmarkItem onDelete(bookmark) handoff and deferred delete flows.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type React from 'react';
import { JSDOM } from 'jsdom';
import type { AuthContext } from '@/contexts/AuthContext';
import type { Bookmark, useBookmarks } from '@/hooks/useBookmarks';
import type { SavedProject, useProjects } from '@/hooks/useProjects';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type AuthContextValue = NonNullable<React.ComponentProps<typeof AuthContext.Provider>['value']>;

function makeAuthValue(): AuthContextValue {
  return {
    user: null,
    claims: null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => {
      throw new Error('not implemented in test');
    },
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

const SAMPLE_BOOKMARKS: Bookmark[] = [
  {
    id: 'bm-1',
    ownerUid: 'user-1',
    label: 'Sea Point Erf 123',
    type: 'feature',
    projectId: null,
    sourceRefs: ['cct-123'],
    notes: 'Corner site near promenade',
    createdAt: null,
    updatedAt: null,
  },
  {
    id: 'bm-2',
    ownerUid: 'user-1',
    label: 'Claremont Mixed-Use',
    type: 'placeholder',
    projectId: null,
    sourceRefs: [],
    notes: 'Follow up with zoning',
    createdAt: null,
    updatedAt: null,
  },
];

interface DomHarness {
  doc: Document;
  win: Window;
  mountPage: (
    hook: typeof useBookmarks,
    deleteDelayMs?: number,
    options?: {
      projectsHook?: typeof useProjects;
      onMapNavigate?: (location: { pathname: string; search: string; state: unknown }) => void;
    },
  ) => Promise<void>;
  unmount: () => Promise<void>;
  click: (el: Element | null) => Promise<void>;
  setValue: (el: Element | null, value: string) => Promise<void>;
  submitForm: (el: Element | null) => Promise<void>;
  findButtonByText: (text: string) => HTMLButtonElement | null;
  wait: (ms: number) => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/bookmarks',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    EventTarget: g.EventTarget,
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
  g.NodeFilter = dom.window.NodeFilter;
  g.EventTarget = dom.window.EventTarget;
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
  const { MemoryRouter, Routes, Route, useLocation } = await import('react-router');
  const { AuthContext: AuthCtx } = await import('@/contexts/AuthContext');
  const { CompareProvider } = await import('@/contexts/CompareContext');
  const { DestructiveActionProvider } = await import('@/contexts/DestructiveActionContext');
  const { BookmarksPage } = await import('@/pages/app/BookmarksPage');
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
    win: dom.window as unknown as Window,
    mountPage: async (hook, deleteDelayMs, options) => {
      function MapCapture() {
        const loc = useLocation();
        options?.onMapNavigate?.({
          pathname: loc.pathname,
          search: loc.search,
          state: loc.state,
        });
        return ReactMod.createElement('div', { 'data-testid': 'map-route' }, 'Map Workspace');
      }

      const pageEl = ReactMod.createElement(BookmarksPage, {
        bookmarksHook: hook,
        ...(options?.projectsHook ? { projectsHook: options.projectsHook } : {}),
      });

      const routeTree = options?.onMapNavigate
        ? ReactMod.createElement(
            Routes,
            null,
            ReactMod.createElement(Route, { path: '/app/bookmarks', element: pageEl }),
            ReactMod.createElement(Route, { path: '/app/map', element: ReactMod.createElement(MapCapture) }),
          )
        : pageEl;

      await act(async () => {
        root.render(
          ReactMod.createElement(
            MemoryRouter,
            { initialEntries: ['/app/bookmarks'] },
            ReactMod.createElement(
              AuthCtx.Provider,
              { value: makeAuthValue() },
              ReactMod.createElement(
                CompareProvider,
                null,
                ReactMod.createElement(
                  DestructiveActionProvider,
                  { defaultDelayMs: deleteDelayMs },
                  ReactMod.createElement(ToastCleaner),
                  routeTree,
                  ReactMod.createElement(Toaster)
                )
              )
            )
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
    setValue: async (el, value) => {
      assert.ok(el, 'Expected form control to exist before setting value');
      await act(async () => {
        if (el instanceof dom.window.HTMLInputElement) {
          const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
          setter?.call(el, value);
          el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
          el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        } else if (el instanceof dom.window.HTMLTextAreaElement) {
          const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')?.set;
          setter?.call(el, value);
          el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
          el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        } else if (el instanceof dom.window.HTMLSelectElement) {
          const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value')?.set;
          setter?.call(el, value);
          el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        } else {
          throw new Error('Unsupported form element');
        }
      });
    },
    submitForm: async (el) => {
      assert.ok(el, 'Expected form element to exist before submitting');
      await act(async () => {
        el.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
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
    g.NodeFilter = prev.NodeFilter;
    g.EventTarget = prev.EventTarget;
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

function makeBookmarksHook(options: {
  bookmarks?: Bookmark[];
  updateBookmark?: (id: string, updates: Partial<Bookmark>) => Promise<void>;
  deleteBookmark?: (id: string) => Promise<void>;
}): typeof useBookmarks {
  const items = options.bookmarks ?? SAMPLE_BOOKMARKS;
  const updateFn = options.updateBookmark ?? (async () => {});
  const deleteFn = options.deleteBookmark ?? (async () => {});
  return () => ({
    bookmarks: items,
    isLoading: false,
    error: null,
    fetchBookmarks: async () => {},
    createBookmark: async () => 'bm-new',
    createBookmarksBatch: async () => [],
    updateBookmark: updateFn,
    deleteBookmark: deleteFn,
  });
}

function makeProjectsHook(projects: Array<Pick<SavedProject, 'id' | 'title'>>): typeof useProjects {
  return (() => ({
    projects: projects as SavedProject[],
    isLoading: false,
    error: null,
    fetchProjects: async () => {},
    createProject: async () => 'proj-new',
    updateProject: async () => {},
    deleteProject: async () => {},
    linkSavedMap: async () => {},
    unlinkSavedMap: async () => {},
    linkProjectParcel: async () => ({
      parcelId: '',
      erfNumber: '',
      suburb: '',
      source: 'live_coct',
      linkedAt: '',
    }),
    unlinkProjectParcel: async () => {},
  })) as unknown as typeof useProjects;
}

describe('BookmarksPage deferred undo delete', () => {
  it('hides bookmark immediately, shows real label in Undo toast, and restores on Undo without committing', async () => {
    const deletedIds: string[] = [];
    const hook = makeBookmarksHook({
      deleteBookmark: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 250);

      assert.ok(h.doc.body.textContent?.includes('Sea Point Erf 123'));

      await h.click(h.doc.querySelector('button[aria-label="Delete bookmark Sea Point Erf 123"]'));

      assert.equal(deletedIds.length, 0, 'deleteBookmark must be deferred during undo window');
      assert.ok(
        !h.doc.querySelector('button[aria-label="Delete bookmark Sea Point Erf 123"]'),
        'Bookmark card should be hidden immediately'
      );
      assert.ok(
        h.doc.body.textContent?.includes('"Sea Point Erf 123" has been removed.'),
        'Undo toast should display the real bookmark label'
      );

      const undoBtn = h.findButtonByText('Undo');
      assert.ok(undoBtn, 'Undo ToastAction button should be rendered');

      await h.click(undoBtn);

      assert.ok(
        h.doc.querySelector('button[aria-label="Delete bookmark Sea Point Erf 123"]'),
        'Bookmark card should be restored on Undo'
      );
      assert.equal(h.findButtonByText('Undo'), null, 'Toast should be dismissed promptly on Undo');

      await h.wait(320);
      assert.equal(deletedIds.length, 0, 'deleteBookmark must never run after Undo');
    });
  });

  it('commits deleteBookmark with the bookmark id after timer expiration', async () => {
    const deletedIds: string[] = [];
    const hook = makeBookmarksHook({
      deleteBookmark: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 200);

      await h.click(h.doc.querySelector('button[aria-label="Delete bookmark Sea Point Erf 123"]'));

      assert.equal(deletedIds.length, 0, 'Should not commit before timer expires');

      await h.wait(300);

      assert.deepEqual(deletedIds, ['bm-1'], 'Should commit deleteBookmark with the exact bookmark id');
    });
  });

  it('falls back to "Untitled Bookmark" in toast when label is empty or missing while committing valid id', async () => {
    const deletedIds: string[] = [];
    const emptyLabelBookmark: Bookmark = {
      id: 'bm-empty-label',
      ownerUid: 'user-1',
      label: '',
      type: 'placeholder',
      projectId: null,
      sourceRefs: [],
      createdAt: null,
      updatedAt: null,
    };
    const missingLabelBookmark = {
      id: 'bm-missing-label',
      ownerUid: 'user-1',
      type: 'placeholder',
      projectId: null,
      sourceRefs: [],
      createdAt: null,
      updatedAt: null,
    } as unknown as Bookmark;

    const hook = makeBookmarksHook({
      bookmarks: [emptyLabelBookmark, missingLabelBookmark],
      deleteBookmark: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 150);

      const deleteButtons = Array.from(
        h.doc.querySelectorAll('button[aria-label="Delete bookmark Untitled Bookmark"]')
      );
      assert.equal(deleteButtons.length, 2, 'Both unlabeled bookmarks should render accessible delete buttons');

      await h.click(deleteButtons[0]);
      assert.ok(
        h.doc.body.textContent?.includes('"Untitled Bookmark" has been removed.'),
        'Empty label should fall back to "Untitled Bookmark" in toast'
      );

      await h.click(h.doc.querySelector('button[aria-label="Delete bookmark Untitled Bookmark"]'));

      await h.wait(250);
      assert.deepEqual(
        deletedIds,
        ['bm-empty-label', 'bm-missing-label'],
        'Both unlabeled bookmarks should commit with their valid IDs'
      );
    });
  });

  it('restores bookmark visibility and shows destructive toast on Firestore failure', async () => {
    const hook = makeBookmarksHook({
      deleteBookmark: async () => {
        throw new Error('Firestore permission denied');
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 150);

      await h.click(h.doc.querySelector('button[aria-label="Delete bookmark Sea Point Erf 123"]'));

      assert.ok(
        !h.doc.querySelector('button[aria-label="Delete bookmark Sea Point Erf 123"]'),
        'Bookmark hidden during pending window'
      );

      await h.wait(250);

      assert.ok(
        h.doc.querySelector('button[aria-label="Delete bookmark Sea Point Erf 123"]'),
        'Bookmark should be restored after Firestore failure'
      );
      assert.ok(h.doc.body.textContent?.includes('Failed to delete bookmark'), 'Error toast title should appear');
      assert.ok(h.doc.body.textContent?.includes('Firestore permission denied'), 'Error toast description should appear');
    });
  });

  it('tracks independent per-ID pending keys for rapid consecutive deletes', async () => {
    const deletedIds: string[] = [];
    const hook = makeBookmarksHook({
      deleteBookmark: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 350);

      await h.click(h.doc.querySelector('button[aria-label="Delete bookmark Sea Point Erf 123"]'));
      await h.click(h.doc.querySelector('button[aria-label="Delete bookmark Claremont Mixed-Use"]'));

      const undoButtons = (Array.from(h.doc.querySelectorAll('button')) as HTMLButtonElement[]).filter(
        (b) => b.textContent?.trim() === 'Undo'
      );
      assert.equal(undoButtons.length, 2, 'Both pending deletes should show Undo toasts');

      const secondUndoBtn = undoButtons.find((b) => b.closest('li')?.textContent?.includes('Claremont Mixed-Use'));
      assert.ok(secondUndoBtn, 'Undo button for Claremont Mixed-Use toast should exist');

      await h.click(secondUndoBtn);
      await h.wait(450);

      assert.deepEqual(deletedIds, ['bm-1'], 'First bookmark should commit while second was undone');
      assert.ok(
        h.doc.querySelector('button[aria-label="Delete bookmark Claremont Mixed-Use"]'),
        'Undone bookmark should remain visible'
      );
    });
  });

  it('flushes uncancelled pending deletes on unmount', async () => {
    const deletedIds: string[] = [];
    const hook = makeBookmarksHook({
      deleteBookmark: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 5000);

      await h.click(h.doc.querySelector('button[aria-label="Delete bookmark Sea Point Erf 123"]'));

      assert.equal(deletedIds.length, 0, 'Should still be pending before unmount');

      await h.unmount();

      assert.deepEqual(deletedIds, ['bm-1'], 'Uncancelled pending delete must flush immediately on unmount');
    });
  });
});

describe('BookmarksPage edit, project assignment, share links, and layer handoff', () => {
  it('edits label, clears notes to empty string, assigns and clears projectId, and shows success toast', async () => {
    const calls: Array<{ id: string; updates: Partial<Bookmark> }> = [];
    const hook = makeBookmarksHook({
      bookmarks: [
        {
          id: 'bm-edit-1',
          ownerUid: 'user-1',
          label: 'Sea Point Erf 123',
          type: 'feature',
          projectId: 'proj-1',
          sourceRefs: ['cct-123'],
          notes: 'Original notes',
          createdAt: null,
          updatedAt: null,
        },
      ],
      updateBookmark: async (id, updates) => {
        calls.push({ id, updates });
      },
    });
    const projectsHook = makeProjectsHook([
      { id: 'proj-1', title: 'Atlantic Seaboard' },
      { id: 'proj-2', title: 'Southern Suburbs' },
    ]);

    await withDom(async (h) => {
      await h.mountPage(hook, 250, { projectsHook });

      await h.click(h.doc.querySelector('button[aria-label="Edit bookmark Sea Point Erf 123"]'));

      const labelInput = h.doc.getElementById('edit-bookmark-label') as HTMLInputElement | null;
      const notesInput = h.doc.getElementById('edit-bookmark-notes') as HTMLTextAreaElement | null;
      const projectSelect = h.doc.getElementById('edit-bookmark-project') as HTMLSelectElement | null;
      assert.ok(labelInput && notesInput && projectSelect, 'Edit dialog inputs should render');
      assert.equal(labelInput.value, 'Sea Point Erf 123');
      assert.equal(notesInput.value, 'Original notes');
      assert.equal(projectSelect.value, 'proj-1');

      await h.setValue(labelInput, '  Updated Sea Point Erf  ');
      await h.setValue(notesInput, '   ');
      await h.setValue(projectSelect, 'proj-2');
      await h.submitForm(labelInput.closest('form'));

      assert.deepEqual(calls, [
        {
          id: 'bm-edit-1',
          updates: {
            label: 'Updated Sea Point Erf',
            notes: '',
            projectId: 'proj-2',
          },
        },
      ]);
      assert.ok(h.doc.body.textContent?.includes('Bookmark updated'));
      assert.equal(h.doc.getElementById('edit-bookmark-label'), null, 'Dialog should close after saving');

      // Re-open and clear project assignment to null
      await h.click(h.doc.querySelector('button[aria-label="Edit bookmark Sea Point Erf 123"]'));
      const projectSelectAgain = h.doc.getElementById('edit-bookmark-project') as HTMLSelectElement | null;
      await h.setValue(projectSelectAgain, '');
      await h.submitForm(projectSelectAgain?.closest('form') ?? null);

      assert.equal(calls.length, 2);
      assert.equal(calls[1].updates.projectId, null);
    });
  });

  it('shows a destructive toast and keeps edit dialog open when updateBookmark fails', async () => {
    const hook = makeBookmarksHook({
      updateBookmark: async () => {
        throw new Error('Permission denied');
      },
    });
    const projectsHook = makeProjectsHook([]);

    await withDom(async (h) => {
      await h.mountPage(hook, 250, { projectsHook });

      await h.click(h.doc.querySelector('button[aria-label="Edit bookmark Sea Point Erf 123"]'));
      const labelInput = h.doc.getElementById('edit-bookmark-label') as HTMLInputElement | null;
      await h.setValue(labelInput, 'Failing Rename');
      await h.submitForm(labelInput?.closest('form') ?? null);

      assert.ok(h.doc.body.textContent?.includes('Failed to update bookmark'));
      assert.ok(h.doc.body.textContent?.includes('Permission denied'));
      assert.ok(h.doc.getElementById('edit-bookmark-label'), 'Dialog should remain open after failure');
    });
  });

  it('copies parcel URL for verified parcels, map share URL for map-state bookmarks, disables placeholder copy, and shows error toast on clipboard failure', async () => {
    const copied: string[] = [];
    const origClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard');
    let shouldFailClipboard = false;

    Object.defineProperty(globalThis.navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (shouldFailClipboard) {
            throw new Error('Clipboard blocked');
          }
          copied.push(text);
        },
      },
    });

    try {
      const hook = makeBookmarksHook({
        bookmarks: [
          {
            id: 'bm-live',
            ownerUid: 'user-1',
            label: 'Verified Erf 99',
            type: 'feature',
            featureRef: { id: 'cct-99' },
            projectId: null,
            sourceRefs: ['erf_boundaries'],
            createdAt: null,
            updatedAt: null,
          },
          {
            id: 'bm-map',
            ownerUid: 'user-1',
            label: 'CBD Flood View',
            type: 'area',
            mapState: {
              lat: -33.9249,
              lng: 18.4241,
              zoom: 15,
              activeLayers: ['erf_boundaries', 'flood_risk'],
            },
            projectId: null,
            sourceRefs: [],
            createdAt: null,
            updatedAt: null,
          },
          {
            id: 'bm-placeholder',
            ownerUid: 'user-1',
            label: 'Draft Placeholder',
            type: 'placeholder',
            projectId: null,
            sourceRefs: [],
            createdAt: null,
            updatedAt: null,
          },
        ],
      });

      await withDom(async (h) => {
        await h.mountPage(hook);

        const placeholderCopyBtn = h.doc.querySelector(
          'button[aria-label="Copy link for bookmark Draft Placeholder"]',
        ) as HTMLButtonElement | null;
        assert.ok(placeholderCopyBtn, 'Placeholder copy button should render');
        assert.equal(placeholderCopyBtn.disabled, true, 'Placeholder without coordinates or parcel ID must disable Copy Link');

        await h.click(h.doc.querySelector('button[aria-label="Copy link for bookmark Verified Erf 99"]'));
        assert.equal(copied[0], 'http://localhost/app/parcel/cct-99');
        assert.ok(h.doc.body.textContent?.includes('Bookmark link copied'));

        await h.click(h.doc.querySelector('button[aria-label="Copy link for bookmark CBD Flood View"]'));
        const mapUrl = new URL(copied[1]);
        assert.equal(mapUrl.pathname, '/app/map');
        assert.equal(mapUrl.searchParams.get('lat'), '-33.92490');
        assert.equal(mapUrl.searchParams.get('lng'), '18.42410');
        assert.equal(mapUrl.searchParams.get('z'), '15.00');
        assert.equal(mapUrl.searchParams.get('layers'), 'erf_boundaries,flood_risk');

        shouldFailClipboard = true;
        await h.click(h.doc.querySelector('button[aria-label="Copy link for bookmark Verified Erf 99"]'));
        assert.ok(h.doc.body.textContent?.includes('Could not copy bookmark link'));
      });
    } finally {
      if (origClipboard) {
        Object.defineProperty(globalThis.navigator, 'clipboard', origClipboard);
      } else {
        delete (globalThis.navigator as unknown as Record<string, unknown>).clipboard;
      }
    }
  });

  it('passes canonical query params and full activateLayers router handoff when opening a map bookmark', async () => {
    let capturedLocation: { pathname: string; search: string; state: unknown } | null = null;
    const sixLayers = [
      'erf_boundaries',
      'zoning_dms',
      'flood_risk',
      'heritage_overlay',
      'suburb_boundaries',
      'coastal_setback',
    ];
    const hook = makeBookmarksHook({
      bookmarks: [
        {
          id: 'bm-layers',
          ownerUid: 'user-1',
          label: 'Six Layer View',
          type: 'area',
          mapState: {
            lat: -33.91886,
            lng: 18.4233,
            zoom: 14.5,
            activeLayers: sixLayers,
          },
          projectId: null,
          sourceRefs: [],
          createdAt: null,
          updatedAt: null,
        },
      ],
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 250, {
        onMapNavigate: (loc) => {
          capturedLocation = loc;
        },
      });

      const openMapLink = Array.from(h.doc.querySelectorAll('a')).find((a) =>
        a.textContent?.includes('Open Map'),
      );
      assert.ok(openMapLink, 'Open Map link should render');
      await h.click(openMapLink);

      assert.ok(capturedLocation, 'Clicking Open Map should navigate to /app/map');
      const loc = capturedLocation as { pathname: string; search: string; state: any };
      assert.equal(loc.pathname, '/app/map');
      const params = new URLSearchParams(loc.search);
      assert.equal(params.get('lat'), '-33.91886');
      assert.equal(params.get('lng'), '18.42330');
      assert.equal(params.get('z'), '14.50');
      assert.equal(params.get('layers')?.split(',').length, 5, 'URL layers param respects 5-layer cap');
      assert.deepEqual(loc.state, {
        mapHandoff: {
          mode: 'camera',
          center: [18.4233, -33.91886],
          zoom: 14.5,
        },
        activateLayers: sixLayers,
      });
    });
  });
});

function makeMapStateBookmark(id: string, label: string, lng: number, lat: number, notes = ''): Bookmark {
  return {
    id,
    ownerUid: 'user-1',
    label,
    type: 'map-state',
    mapState: {
      lng,
      lat,
      zoom: 16,
    },
    projectId: null,
    sourceRefs: [],
    notes,
    createdAt: null,
    updatedAt: null,
  };
}

function makeParcelJsonResponse(objectId: number, lng: number, lat: number): Response {
  const payload = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          OBJECTID: objectId,
          PRTY_NMBR: String(objectId),
          OFC_SBRB_NAME: 'Durbanville',
          Shape__Area: 620,
        },
        geometry: {
          type: 'Point',
          coordinates: [lng, lat],
        },
      },
    ],
  };
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeZoningJsonResponse(): Response {
  const payload = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          OBJECTID: 9001,
          INT_ZONE_DESC: 'Single Residential 1 (SR1)',
        },
        geometry: null,
      },
    ],
  };
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('BookmarksPage live Erf lookup gating, throttling, deduplication, and abort cleanup', () => {
  it('does not re-run live Erf lookups when Firestore snapshot clones bookmark objects with unchanged coordinates', async () => {
    const origFetch = globalThis.fetch;
    let proxyCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/proxy')) {
        proxyCalls += 1;
        if (init?.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        if (url.includes('Zoning')) {
          return makeZoningJsonResponse();
        }
        return makeParcelJsonResponse(50101, 18.61011, -33.81011);
      }
      return origFetch(input, init);
    }) as typeof fetch;

    try {
      let setBookmarksExternal: ((next: Bookmark[]) => void) | null = null;
      const initialBookmarks = [
        makeMapStateBookmark('bm-snap-1', 'Snapshot Parcel A', 18.61011, -33.81011, 'Initial note'),
        makeMapStateBookmark('bm-snap-2', 'Snapshot Parcel B', 18.61211, -33.81211, 'Initial note'),
      ];

      await withDom(async (h) => {
        const ReactMod = await import('react');
        const useReactiveBookmarks: typeof useBookmarks = () => {
          const [items, setItems] = ReactMod.useState<Bookmark[]>(initialBookmarks);
          setBookmarksExternal = setItems;
          return {
            bookmarks: items,
            isLoading: false,
            error: null,
            fetchBookmarks: async () => {},
            createBookmark: async () => 'bm-new',
            createBookmarksBatch: async () => [],
            updateBookmark: async () => {},
            deleteBookmark: async () => {},
          };
        };

        await h.mountPage(useReactiveBookmarks);
        await h.wait(40);

        const callsAfterMount = proxyCalls;
        assert.equal(callsAfterMount, 4, '2 unique map-state bookmarks should fire 4 /api/proxy calls');

        // Simulate Firestore mapAndSortSnapshotDocs cloning every bookmark object on an unrelated edit
        await ReactMod.act(async () => {
          setBookmarksExternal?.(
            initialBookmarks.map((b, idx) => ({
              ...b,
              label: idx === 0 ? 'Snapshot Parcel A (Edited)' : b.label,
              notes: 'Updated snapshot note',
              mapState: b.mapState ? { ...b.mapState } : null,
            })),
          );
        });
        await h.wait(40);

        assert.equal(
          proxyCalls,
          callsAfterMount,
          'Cloning bookmark objects with unchanged coordinates must add 0 duplicate /api/proxy calls',
        );
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('gates live Erf lookups behind IntersectionObserver until cards intersect the viewport', async () => {
    const origFetch = globalThis.fetch;
    const g = globalThis as Record<string, unknown>;
    const origIntersectionObserver = g.IntersectionObserver;

    let proxyCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/proxy')) {
        proxyCalls += 1;
        if (init?.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        return url.includes('Zoning')
          ? makeZoningJsonResponse()
          : makeParcelJsonResponse(50201, 18.62011, -33.82011);
      }
      return origFetch(input, init);
    }) as typeof fetch;

    const observed: Array<{
      el: Element;
      cb: IntersectionObserverCallback;
      observer: IntersectionObserver;
    }> = [];

    class MockIntersectionObserver implements IntersectionObserver {
      readonly root = null;
      readonly rootMargin = '';
      readonly thresholds = [0];
      private readonly cb: IntersectionObserverCallback;

      constructor(cb: IntersectionObserverCallback) {
        this.cb = cb;
      }
      observe(target: Element) {
        observed.push({ el: target, cb: this.cb, observer: this });
      }
      unobserve() {}
      disconnect() {}
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }

    g.IntersectionObserver = MockIntersectionObserver;

    try {
      const hook = makeBookmarksHook({
        bookmarks: [
          makeMapStateBookmark('bm-io-1', 'Offscreen A', 18.62011, -33.82011),
          makeMapStateBookmark('bm-io-2', 'Offscreen B', 18.62211, -33.82211),
          makeMapStateBookmark('bm-io-3', 'Offscreen C', 18.62411, -33.82411),
        ],
      });

      await withDom(async (h) => {
        const ReactMod = await import('react');
        await h.mountPage(hook);
        await h.wait(30);

        assert.equal(observed.length, 3, 'All 3 cards should register with IntersectionObserver');
        assert.equal(proxyCalls, 0, 'No /api/proxy calls should fire before cards intersect the viewport');

        // Reveal only the first card
        await ReactMod.act(async () => {
          const first = observed[0];
          first.cb(
            [{ isIntersecting: true, target: first.el } as IntersectionObserverEntry],
            first.observer,
          );
        });
        await h.wait(40);

        assert.equal(proxyCalls, 2, 'Only the 1 visible card should fire 2 /api/proxy calls');
      });
    } finally {
      globalThis.fetch = origFetch;
      g.IntersectionObserver = origIntersectionObserver;
    }
  });

  it('caps concurrent live Erf lookups to 4 (at most 8 simultaneous /api/proxy calls)', async () => {
    const origFetch = globalThis.fetch;
    let inFlight = 0;
    let peakInFlight = 0;
    let totalCalls = 0;
    const pendingResolvers: Array<() => void> = [];

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (!url.includes('/api/proxy')) {
        return origFetch(input, init);
      }

      totalCalls += 1;
      inFlight += 1;
      if (inFlight > peakInFlight) peakInFlight = inFlight;

      return new Promise<Response>((resolve, reject) => {
        const signal = init?.signal;
        const onAbort = () => {
          inFlight = Math.max(0, inFlight - 1);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener('abort', onAbort, { once: true });

        pendingResolvers.push(() => {
          signal?.removeEventListener('abort', onAbort);
          if (signal?.aborted) return;
          inFlight = Math.max(0, inFlight - 1);
          resolve(
            url.includes('Zoning')
              ? makeZoningJsonResponse()
              : makeParcelJsonResponse(50300 + totalCalls, 18.63011, -33.83011),
          );
        });
      });
    }) as typeof fetch;

    try {
      const bookmarks = Array.from({ length: 12 }, (_, idx) =>
        makeMapStateBookmark(
          `bm-cap-${idx}`,
          `Throttled Parcel ${idx}`,
          18.63011 + idx * 0.002,
          -33.83011 - idx * 0.002,
        ),
      );
      const hook = makeBookmarksHook({ bookmarks });

      await withDom(async (h) => {
        await h.mountPage(hook);
        await h.wait(20);

        assert.equal(inFlight, 8, 'Initially only 4 lookups (8 /api/proxy calls) should be in flight');
        assert.equal(peakInFlight, 8, 'Peak concurrency must not exceed 8 /api/proxy calls');

        // Drain all batches
        while (pendingResolvers.length > 0) {
          const batch = pendingResolvers.splice(0, pendingResolvers.length);
          for (const finish of batch) finish();
          await h.wait(20);
        }

        assert.equal(totalCalls, 24, 'All 12 unique bookmarks should eventually complete (24 proxy calls)');
        assert.ok(peakInFlight <= 8, `Expected peakInFlight <= 8, got ${peakInFlight}`);
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('deduplicates concurrent lookups for duplicate coordinates and keeps shared fetch alive on partial abort', async () => {
    const origFetch = globalThis.fetch;
    let proxyCalls = 0;
    let sharedAborts = 0;
    const resolvers: Array<() => void> = [];

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (!url.includes('/api/proxy')) {
        return origFetch(input, init);
      }
      proxyCalls += 1;
      return new Promise<Response>((resolve, reject) => {
        const signal = init?.signal;
        const onAbort = () => {
          sharedAborts += 1;
          reject(new DOMException('Aborted', 'AbortError'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        resolvers.push(() => {
          signal?.removeEventListener('abort', onAbort);
          if (signal?.aborted) return;
          resolve(
            url.includes('Zoning')
              ? makeZoningJsonResponse()
              : makeParcelJsonResponse(50401, 18.65011, -33.85011),
          );
        });
      });
    }) as typeof fetch;

    try {
      // 1) Duplicate coordinates rendered simultaneously on BookmarksPage
      const dupBookmarks = Array.from({ length: 6 }, (_, idx) =>
        makeMapStateBookmark(`bm-dup-${idx}`, `Duplicate Coords ${idx}`, 18.71011, -33.71011),
      );
      const hook = makeBookmarksHook({ bookmarks: dupBookmarks });

      await withDom(async (h) => {
        await h.mountPage(hook);
        await h.wait(20);

        assert.equal(proxyCalls, 2, 'Duplicate coordinate cards must deduplicate to 2 /api/proxy calls');

        while (resolvers.length > 0) {
          const batch = resolvers.splice(0, resolvers.length);
          for (const finish of batch) finish();
          await h.wait(20);
        }

        assert.equal(proxyCalls, 2, 'Queued duplicate cards should reuse cached/in-flight result with 0 extra calls');

        // 2) Two direct callers on fresh coordinates: aborting caller A must NOT abort shared fetch for caller B
        proxyCalls = 0;
        sharedAborts = 0;
        const { getLiveErfRecord } = await import('@/source_connectors/cctOpenDataClient');
        const ctrlA = new AbortController();
        const ctrlB = new AbortController();

        const promiseA = getLiveErfRecord(18.72011, -33.72011, undefined, { signal: ctrlA.signal });
        const promiseB = getLiveErfRecord(18.72011, -33.72011, undefined, { signal: ctrlB.signal });

        await sleep(10);
        assert.equal(proxyCalls, 2, 'Concurrent callers for identical coordinates must share 2 /api/proxy calls');

        ctrlA.abort();
        await assert.rejects(
          () => promiseA,
          (err: unknown) => (err as { name?: string })?.name === 'AbortError',
          'Aborted caller A must reject immediately with AbortError',
        );
        assert.equal(sharedAborts, 0, 'Aborting one subscriber must not abort shared upstream fetch while caller B remains');

        while (resolvers.length > 0) {
          const batch = resolvers.splice(0, resolvers.length);
          for (const finish of batch) finish();
          await sleep(10);
        }

        const resultB = await promiseB;
        assert.equal(resultB?.id, 'wcgp-50401', 'Remaining subscriber B must still receive the live parcel record');
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('aborts in-flight and queued lookups on unmount without caching synthetic fallback records', async () => {
    const origFetch = globalThis.fetch;
    let proxyCalls = 0;
    let abortedSignals = 0;
    let completedAfterUnmount = 0;
    let unmounted = false;

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (!url.includes('/api/proxy')) {
        return origFetch(input, init);
      }
      proxyCalls += 1;
      const signal = init?.signal;

      return new Promise<Response>((resolve, reject) => {
        if (unmounted && !signal) {
          reject(new Error('Expected AbortSignal to be passed to /api/proxy fetch'));
          return;
        }
        const onAbort = () => {
          abortedSignals += 1;
          reject(new DOMException('Aborted', 'AbortError'));
        };
        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener('abort', onAbort, { once: true });

        setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          if (signal?.aborted) return;
          if (unmounted) completedAfterUnmount += 1;
          resolve(
            url.includes('Zoning')
              ? makeZoningJsonResponse()
              : makeParcelJsonResponse(50501, 18.75011, -33.75011),
          );
        }, 80);
      });
    }) as typeof fetch;

    try {
      const bookmarks = Array.from({ length: 8 }, (_, idx) =>
        makeMapStateBookmark(
          `bm-abort-${idx}`,
          `Abortable Parcel ${idx}`,
          18.75011 + idx * 0.002,
          -33.75011 - idx * 0.002,
        ),
      );
      const hook = makeBookmarksHook({ bookmarks });

      await withDom(async (h) => {
        await h.mountPage(hook);
        await h.wait(15);

        assert.equal(proxyCalls, 8, 'Only first 4 lookups (8 calls) should be in flight before unmount');

        unmounted = true;
        await h.unmount();
        await sleep(120);

        assert.equal(abortedSignals, 8, 'All 8 in-flight /api/proxy requests must be aborted on unmount');
        assert.equal(proxyCalls, 8, 'Queued cards must be cancelled before starting any /api/proxy calls');
        assert.equal(completedAfterUnmount, 0, '0 requests should complete after unmount');

        // Verify aborted coordinate was NOT poisoned in erfRecordCache with a synthetic fallback
        unmounted = false;
        const { getLiveErfRecord } = await import('@/source_connectors/cctOpenDataClient');
        const freshRecord = await getLiveErfRecord(18.75011, -33.75011);
        assert.equal(proxyCalls, 10, 'Fresh lookup after abort should hit the network instead of a cached fallback');
        assert.equal(
          freshRecord?.id,
          'wcgp-50501',
          'Subsequent lookup for previously aborted coordinate must fetch live data rather than returning a cached fallback',
        );
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
