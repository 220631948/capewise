/**
 * ============================================================
 * FILE: src/pages/app/__tests__/DrawingsPage.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for DrawingsPage deletion guardrails:
 *   ConfirmDialog confirmation/cancellation, 5-second deferred soft-delete,
 *   Undo ToastAction restoration with prompt toast dismissal, timer-expiry
 *   commit, Firestore error rollback, concurrent delete timer isolation, and
 *   unmount flush.
 *
 * RESPONSIBILITIES:
 *   - Verify DrawingCard delete button opens ConfirmDialog without immediate deletion
 *   - Verify Cancel preserves the drawing and never calls deleteDrawing
 *   - Verify Confirm hides the drawing, shows Undo toast, and defers deletion
 *   - Verify Undo cancels the timer, restores visibility, and dismisses toast promptly
 *   - Verify timer expiration commits deleteDrawing(id)
 *   - Verify Firestore error restores visibility and displays a destructive toast
 *   - Verify rapid consecutive deletes maintain independent per-ID timers
 *   - Verify unmount flushes uncancelled pending deletes
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting DrawingsPage destructive action UX.
 *
 * KEY ELEMENTS:
 *   - jsdom + MemoryRouter + createRoot + act harness mounting DrawingsPage + Toaster
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/DrawingsPage, @/components/ui/Toaster, @/components/ui/useToast
 *
 * DATA FLOW:
 *   Input: Mocked useDrawings / useProjects hooks + DOM click events
 *   Output: Verified DOM state, toast queue state, and deleteDrawing calls
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial test suite for ConfirmDialog and deferred Undo toast deletion.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type React from 'react';
import { JSDOM } from 'jsdom';
import type { AuthContext } from '@/contexts/AuthContext';
import type { Drawing, useDrawings } from '@/hooks/useDrawings';
import type { useProjects } from '@/hooks/useProjects';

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

const SAMPLE_DRAWINGS: Drawing[] = [
  {
    id: 'draw-1',
    ownerUid: 'user-1',
    projectId: null,
    parcelId: null,
    title: 'Sea Point Setback Polygon',
    geometryType: 'Polygon',
    geometry: { type: 'Polygon', coordinates: [[[18.38, -33.91], [18.39, -33.91], [18.39, -33.92], [18.38, -33.91]]] },
    style: { strokeColor: '#0e98d9', strokeWidth: 2, fillColor: '#0e98d9', fillOpacity: 0.2 },
    privacy: 'private',
    sourceRefs: [],
    createdAt: null,
    updatedAt: null,
  },
  {
    id: 'draw-2',
    ownerUid: 'user-1',
    projectId: null,
    parcelId: null,
    title: 'Green Point Access Line',
    geometryType: 'LineString',
    geometry: { type: 'LineString', coordinates: [[18.4, -33.9], [18.41, -33.91]] },
    style: { strokeColor: '#0e98d9', strokeWidth: 2, fillColor: '#0e98d9', fillOpacity: 0.2 },
    privacy: 'private',
    sourceRefs: [],
    createdAt: null,
    updatedAt: null,
  },
];

interface DomHarness {
  doc: Document;
  mountPage: (hook: typeof useDrawings, deleteDelayMs?: number) => Promise<void>;
  unmount: () => Promise<void>;
  click: (el: Element | null) => Promise<void>;
  findButtonByText: (text: string) => HTMLButtonElement | null;
  wait: (ms: number) => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/drawings',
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
  const { AuthContext: AuthCtx } = await import('@/contexts/AuthContext');
  const { DrawingsPage } = await import('@/pages/app/DrawingsPage');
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
            ReactMod.createElement(
              AuthCtx.Provider,
              { value: makeAuthValue() },
              ReactMod.createElement(ToastCleaner),
              ReactMod.createElement(DrawingsPage, {
                drawingsHook: hook,
                projectsHook: mockProjectsHook,
                deleteDelayMs,
              }),
              ReactMod.createElement(Toaster)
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

function makeDrawingsHook(options: {
  drawings?: Drawing[];
  deleteDrawing?: (id: string) => Promise<void>;
}): typeof useDrawings {
  const items = options.drawings ?? SAMPLE_DRAWINGS;
  const deleteFn = options.deleteDrawing ?? (async () => {});
  return () => ({
    drawings: items,
    isLoading: false,
    error: null,
    fetchDrawings: async () => {},
    createDrawing: async () => '00000000-0000-0000-0000-000000000000' as `${string}-${string}-${string}-${string}-${string}`,
    updateDrawing: async () => {},
    deleteDrawing: deleteFn,
    reorderDrawings: async () => {},
  });
}

const mockProjectsHook = (() => ({
  projects: [],
  isLoading: false,
  error: null,
  createProject: async () => 'p-1',
  updateProject: async () => {},
  deleteProject: async () => {},
  fetchProjects: async () => {},
})) as unknown as typeof useProjects;

describe('DrawingsPage confirmation dialog and deferred undo delete', () => {
  it('opens ConfirmDialog on delete click and preserves drawing on Cancel', async () => {
    const deletedIds: string[] = [];
    const hook = makeDrawingsHook({
      deleteDrawing: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 80);

      assert.ok(h.doc.body.textContent?.includes('Sea Point Setback Polygon'));

      const deleteBtn = h.doc.querySelector('button[aria-label="Delete Sea Point Setback Polygon"]');
      await h.click(deleteBtn);

      assert.equal(deletedIds.length, 0, 'deleteDrawing must not run on initial click');
      assert.ok(h.doc.body.textContent?.includes('Delete Drawing'), 'ConfirmDialog title should render');
      assert.ok(h.doc.body.textContent?.includes('Sea Point Setback Polygon'), 'ConfirmDialog should mention drawing title');

      const cancelBtn = h.findButtonByText('Cancel');
      await h.click(cancelBtn);

      assert.equal(deletedIds.length, 0, 'deleteDrawing must not run after Cancel');
      assert.ok(!h.doc.body.textContent?.includes('Delete Drawing'), 'ConfirmDialog should close on Cancel');
      assert.ok(h.doc.querySelector('button[aria-label="Delete Sea Point Setback Polygon"]'), 'Drawing card should remain visible');
    });
  });

  it('defers deletion on Confirm and restores drawing + dismisses toast promptly on Undo', async () => {
    const deletedIds: string[] = [];
    const hook = makeDrawingsHook({
      deleteDrawing: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 250);

      await h.click(h.doc.querySelector('button[aria-label="Delete Sea Point Setback Polygon"]'));
      await h.click(h.findButtonByText('Delete'));

      assert.equal(deletedIds.length, 0, 'deleteDrawing must be deferred during undo window');
      assert.ok(!h.doc.querySelector('button[aria-label="Delete Sea Point Setback Polygon"]'), 'Drawing should be hidden immediately');
      const undoBtn = h.findButtonByText('Undo');
      assert.ok(undoBtn, 'Undo ToastAction button should be rendered');

      await h.click(undoBtn);

      assert.ok(h.doc.querySelector('button[aria-label="Delete Sea Point Setback Polygon"]'), 'Drawing should be restored on Undo');
      assert.equal(h.findButtonByText('Undo'), null, 'Toast should be dismissed promptly on Undo');

      await h.wait(320);
      assert.equal(deletedIds.length, 0, 'deleteDrawing must never run after Undo');
    });
  });

  it('commits deleteDrawing after timer expiration', async () => {
    const deletedIds: string[] = [];
    const hook = makeDrawingsHook({
      deleteDrawing: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 250);

      await h.click(h.doc.querySelector('button[aria-label="Delete Sea Point Setback Polygon"]'));
      await h.click(h.findButtonByText('Delete'));

      assert.equal(deletedIds.length, 0, 'Should not commit before timer expires');

      await h.wait(350);

      assert.deepEqual(deletedIds, ['draw-1'], 'Should commit deleteDrawing after delay expires');
    });
  });

  it('restores drawing and displays destructive toast on Firestore failure', async () => {
    const hook = makeDrawingsHook({
      deleteDrawing: async () => {
        throw new Error('Firestore network error');
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 150);

      await h.click(h.doc.querySelector('button[aria-label="Delete Sea Point Setback Polygon"]'));
      await h.click(h.findButtonByText('Delete'));

      assert.ok(!h.doc.querySelector('button[aria-label="Delete Sea Point Setback Polygon"]'), 'Drawing hidden during pending window');

      await h.wait(250);

      assert.ok(h.doc.querySelector('button[aria-label="Delete Sea Point Setback Polygon"]'), 'Drawing should be restored after Firestore failure');
      assert.ok(h.doc.body.textContent?.includes('Failed to delete drawing'), 'Error toast title should appear');
      assert.ok(h.doc.body.textContent?.includes('Firestore network error'), 'Error toast description should appear');
    });
  });

  it('tracks independent timers for rapid consecutive deletes', async () => {
    const deletedIds: string[] = [];
    const hook = makeDrawingsHook({
      deleteDrawing: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 350);

      await h.click(h.doc.querySelector('button[aria-label="Delete Sea Point Setback Polygon"]'));
      await h.click(h.findButtonByText('Delete'));

      await h.click(h.doc.querySelector('button[aria-label="Delete Green Point Access Line"]'));
      await h.click(h.findButtonByText('Delete'));

      const undoButtons = (Array.from(h.doc.querySelectorAll('button')) as HTMLButtonElement[]).filter(
        (b) => b.textContent?.trim() === 'Undo'
      );
      assert.equal(undoButtons.length, 2, 'Both pending deletes should show Undo toasts');
      const secondUndoBtn = undoButtons.find((b) => b.closest('li')?.textContent?.includes('Green Point Access Line'));
      assert.ok(secondUndoBtn, 'Undo button for Green Point Access Line toast should exist');

      await h.click(secondUndoBtn);

      await h.wait(450);

      assert.deepEqual(deletedIds, ['draw-1'], 'First drawing should still commit while second was undone');
      assert.ok(h.doc.querySelector('button[aria-label="Delete Green Point Access Line"]'), 'Undone drawing should remain visible');
    });
  });

  it('flushes uncancelled pending deletes on unmount', async () => {
    const deletedIds: string[] = [];
    const hook = makeDrawingsHook({
      deleteDrawing: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 5000);

      await h.click(h.doc.querySelector('button[aria-label="Delete Sea Point Setback Polygon"]'));
      await h.click(h.findButtonByText('Delete'));

      assert.equal(deletedIds.length, 0, 'Should still be pending before unmount');

      await h.unmount();

      assert.deepEqual(deletedIds, ['draw-1'], 'Uncancelled pending delete must flush immediately on unmount');
    });
  });

  it('keeps default Undo toast persistent (no 5s forced expiry) and commits on manual Close dismissal', async () => {
    const deletedIds: string[] = [];
    const hook = makeDrawingsHook({
      deleteDrawing: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      // Pass undefined to exercise the production default (duration: Infinity)
      await h.mountPage(hook, undefined);

      await h.click(h.doc.querySelector('button[aria-label="Delete Sea Point Setback Polygon"]'));
      await h.click(h.findButtonByText('Delete'));

      const undoBtn = h.findButtonByText('Undo');
      assert.ok(undoBtn, 'Undo button should render');

      // Focus the Undo button and wait; deletion must never fire prematurely
      undoBtn.focus();
      await h.wait(250);
      assert.equal(deletedIds.length, 0, 'Persistent Undo toast must not auto-commit while open or focused');

      // Dismissing the toast via its Close button commits permanent deletion
      const closeBtn = h.doc.querySelector('button[aria-label="Close notification"]');
      await h.click(closeBtn);
      await h.wait(20);

      assert.deepEqual(deletedIds, ['draw-1'], 'Dismissing Undo toast must commit permanent deletion');
    });
  });
});
