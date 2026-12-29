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

  it('recovers keyboard focus to the next remaining bookmark card when deleting via deferDelete', async () => {
    const hook = makeBookmarksHook({});
    await withDom(async (h) => {
      await h.mountPage(hook, 250);

      const firstDeleteBtn = h.doc.querySelector(
        'button[aria-label="Delete bookmark Sea Point Erf 123"]',
      ) as HTMLButtonElement | null;
      assert.ok(firstDeleteBtn, 'First bookmark delete button should render');

      firstDeleteBtn.focus();
      assert.equal(h.doc.activeElement, firstDeleteBtn);

      await h.click(firstDeleteBtn);
      await h.wait(40);

      assert.equal(firstDeleteBtn.isConnected, false, 'Deleted bookmark button should unmount');
      assert.notEqual(h.doc.activeElement, h.doc.body, 'Focus must not drop to document.body');
      assert.ok(
        Boolean(h.doc.activeElement && h.doc.activeElement.isConnected),
        'Focus must land on a connected remaining control',
      );
    });
  });
});
