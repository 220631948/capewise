/**
 * ============================================================
 * FILE: src/pages/app/__tests__/SavedMapsPage.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for SavedMapsPage editing, project assignment, shareable
 *   link copy, error toasts, touch-target/accessibility guardrails, and
 *   useSavedMaps.updateSavedMap hardening.
 *
 * RESPONSIBILITIES:
 *   - Verify editing saved map title, clearing description to '', and assigning/clearing projectId
 *   - Verify destructive toast and retained dialog on updateSavedMap failure
 *   - Verify Copy Link builds a canonical /app/map URL with viewport, layers, and baseMap
 *   - Verify Copy Link disables for invalid/Null-Island coordinates and shows error toast on clipboard failure
 *   - Verify card action buttons preserve 44px minimum touch targets and accessible item-scoped labels
 *   - Verify useSavedMaps.updateSavedMap guards unauthenticated callers and strips undefined fields
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting SavedMapsPage metadata editing, sharing, and persistence guards.
 *
 * KEY ELEMENTS:
 *   - jsdom + MemoryRouter + CompareProvider + DestructiveActionProvider + Toaster harness
 *   - Mock useSavedMaps and useProjects hooks
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/SavedMapsPage, @/contexts/CompareContext, @/contexts/DestructiveActionContext
 *   - @/contexts/ConnectionHealthContext, @/components/ui/Toaster, @/components/ui/useToast
 *
 * DATA FLOW:
 *   Input: Mocked useSavedMaps / useProjects hooks + DOM events
 *   Output: Verified updateSavedMap calls, clipboard URLs, toast copy, and DOM attributes
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial unit test suite for SavedMapsPage edit, assign, share, and updateSavedMap hardening.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import type { SavedMap, useSavedMaps } from '@/hooks/useSavedMaps';
import type { SavedProject, useProjects } from '@/hooks/useProjects';
import type { SavedMapsPageProps } from '@/pages/app/SavedMapsPage';

const SAMPLE_SAVED_MAPS: SavedMap[] = [
  {
    id: 'map-1',
    ownerUid: 'user-1',
    projectId: 'proj-1',
    title: 'Cape Flats Flood Study',
    description: '1:100 year floodline overlay',
    viewport: {
      longitude: 18.51234,
      latitude: -34.01234,
      zoom: 13.5,
      pitch: 0,
      bearing: 0,
    },
    visibleLayers: ['erf_boundaries', 'flood_risk', 'zoning_dms'],
    activeFilters: { baseMap: 'satellite' },
    selectedParcelId: null,
    compareTrayIds: [],
    createdAt: null,
    updatedAt: null,
  },
  {
    id: 'map-null-island',
    ownerUid: 'user-1',
    projectId: null,
    title: 'Broken Legacy View',
    description: 'Missing coordinates',
    viewport: {
      longitude: 0,
      latitude: 0,
      zoom: 12,
      pitch: 0,
      bearing: 0,
    },
    visibleLayers: [],
    activeFilters: {},
    selectedParcelId: null,
    compareTrayIds: [],
    createdAt: null,
    updatedAt: null,
  },
];

interface DomHarness {
  doc: Document;
  mountPage: (
    savedMapsHook: typeof useSavedMaps,
    projectsHook?: typeof useProjects,
    extraProps?: Partial<SavedMapsPageProps>,
  ) => Promise<void>;
  unmount: () => Promise<void>;
  click: (el: Element | null) => Promise<void>;
  setValue: (el: Element | null, value: string) => Promise<void>;
  submitForm: (el: Element | null) => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/saved-maps',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLFormElement: g.HTMLFormElement,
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
  g.HTMLFormElement = dom.window.HTMLFormElement;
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
  const { MemoryRouter } = await import('react-router');
  const { ConnectionHealthProvider } = await import('@/contexts/ConnectionHealthContext');
  const { CompareProvider } = await import('@/contexts/CompareContext');
  const { DestructiveActionProvider } = await import('@/contexts/DestructiveActionContext');
  const { SavedMapsPage } = await import('@/pages/app/SavedMapsPage');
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
    mountPage: async (savedMapsHook, projectsHook, extraProps) => {
      await act(async () => {
        root.render(
          ReactMod.createElement(
            MemoryRouter,
            { initialEntries: ['/app/saved-maps'] },
            ReactMod.createElement(
              ConnectionHealthProvider,
              null,
              ReactMod.createElement(
                CompareProvider,
                null,
                ReactMod.createElement(
                  DestructiveActionProvider,
                  null,
                  ReactMod.createElement(ToastCleaner),
                  ReactMod.createElement(SavedMapsPage, {
                    savedMapsHook,
                    ...(projectsHook ? { projectsHook } : {}),
                    ...(extraProps ?? {}),
                  }),
                  ReactMod.createElement(Toaster),
                ),
              ),
            ),
          ),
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
    g.HTMLFormElement = prev.HTMLFormElement;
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

function makeSavedMapsHook(options: {
  savedMaps?: SavedMap[];
  updateSavedMap?: (id: string, updates: Partial<SavedMap>) => Promise<void>;
  deleteSavedMap?: (id: string) => Promise<void>;
}): typeof useSavedMaps {
  const items = options.savedMaps ?? SAMPLE_SAVED_MAPS;
  const updateFn = options.updateSavedMap ?? (async () => {});
  const deleteFn = options.deleteSavedMap ?? (async () => {});
  return () => ({
    savedMaps: items,
    isLoading: false,
    error: null,
    fetchSavedMaps: async () => {},
    createSavedMap: async () => '00000000-0000-0000-0000-000000000001',
    updateSavedMap: updateFn,
    deleteSavedMap: deleteFn,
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

describe('SavedMapsPage edit, project assignment, share links, and accessibility', () => {
  it('edits title, clears description to empty string, assigns and clears projectId, and shows success toast', async () => {
    const calls: Array<{ id: string; updates: Partial<SavedMap> }> = [];
    const savedMapsHook = makeSavedMapsHook({
      updateSavedMap: async (id, updates) => {
        calls.push({ id, updates });
      },
    });
    const projectsHook = makeProjectsHook([
      { id: 'proj-1', title: 'Flood Resilience' },
      { id: 'proj-2', title: 'Metro Densification' },
    ]);

    await withDom(async (h) => {
      await h.mountPage(savedMapsHook, projectsHook);

      await h.click(h.doc.querySelector('button[aria-label="Edit saved map Cape Flats Flood Study"]'));

      const titleInput = h.doc.getElementById('edit-saved-map-title') as HTMLInputElement | null;
      const descInput = h.doc.getElementById('edit-saved-map-description') as HTMLTextAreaElement | null;
      const projectSelect = h.doc.getElementById('edit-saved-map-project') as HTMLSelectElement | null;
      assert.ok(titleInput && descInput && projectSelect, 'Edit saved map dialog inputs should render');
      assert.equal(titleInput.value, 'Cape Flats Flood Study');
      assert.equal(descInput.value, '1:100 year floodline overlay');
      assert.equal(projectSelect.value, 'proj-1');

      await h.setValue(titleInput, '  Updated Flood Study  ');
      await h.setValue(descInput, '   ');
      await h.setValue(projectSelect, 'proj-2');
      await h.submitForm(titleInput.closest('form'));

      assert.deepEqual(calls, [
        {
          id: 'map-1',
          updates: {
            title: 'Updated Flood Study',
            description: '',
            projectId: 'proj-2',
          },
        },
      ]);
      assert.ok(h.doc.body.textContent?.includes('Saved map updated'));
      assert.equal(h.doc.getElementById('edit-saved-map-title'), null, 'Dialog should close after saving');

      // Re-open and unassign project
      await h.click(h.doc.querySelector('button[aria-label="Edit saved map Cape Flats Flood Study"]'));
      const projectSelectAgain = h.doc.getElementById('edit-saved-map-project') as HTMLSelectElement | null;
      await h.setValue(projectSelectAgain, '');
      await h.submitForm(projectSelectAgain?.closest('form') ?? null);

      assert.equal(calls.length, 2);
      assert.equal(calls[1].updates.projectId, null);
    });
  });

  it('shows destructive toast and keeps edit dialog open when updateSavedMap rejects', async () => {
    const savedMapsHook = makeSavedMapsHook({
      updateSavedMap: async () => {
        throw new Error('Must be logged in.');
      },
    });
    const projectsHook = makeProjectsHook([]);

    await withDom(async (h) => {
      await h.mountPage(savedMapsHook, projectsHook);

      await h.click(h.doc.querySelector('button[aria-label="Edit saved map Cape Flats Flood Study"]'));
      const titleInput = h.doc.getElementById('edit-saved-map-title') as HTMLInputElement | null;
      await h.setValue(titleInput, 'Cannot Save');
      await h.submitForm(titleInput?.closest('form') ?? null);

      assert.ok(h.doc.body.textContent?.includes('Failed to update saved map'));
      assert.ok(h.doc.body.textContent?.includes('Must be logged in.'));
      assert.ok(h.doc.getElementById('edit-saved-map-title'), 'Dialog should remain open on error');
    });
  });

  it('mints a /share/map/:token URL with viewport, layers, and baseMap, disables invalid coordinates, and handles clipboard errors', async () => {
    const copied: string[] = [];
    const mintedPayloads: unknown[] = [];
    const origClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard');
    let failClipboard = false;

    Object.defineProperty(globalThis.navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (failClipboard) throw new Error('Clipboard write failed');
          copied.push(text);
        },
      },
    });

    try {
      const savedMapsHook = makeSavedMapsHook({});
      await withDom(async (h) => {
        await h.mountPage(savedMapsHook, undefined, {
          listSnapshotsFn: async () => [],
          createSnapshotFn: async (input) => {
            mintedPayloads.push(input);
            return {
              success: true,
              snapshotId: 'a1b2c3d4e5f6a1b2c3d4e5f6',
              token: 'cw1.a1b2c3d4e5f6a1b2c3d4e5f6.sample-sig',
              sharePath: '/share/map/cw1.a1b2c3d4e5f6a1b2c3d4e5f6.sample-sig',
              shareUrl: 'http://localhost/share/map/cw1.a1b2c3d4e5f6a1b2c3d4e5f6.sample-sig',
              kind: 'map',
              title: input.title ?? 'Cape Flats Flood Study',
              createdAt: '2026-12-28T10:00:00.000Z',
              expiresAt: '2027-01-04T10:00:00.000Z',
            };
          },
        });

        const disabledShareBtn = h.doc.querySelector(
          'button[aria-label="Share link for saved map Broken Legacy View"]',
        ) as HTMLButtonElement | null;
        assert.ok(disabledShareBtn, 'Share link button should render for Null Island view');
        assert.equal(disabledShareBtn.disabled, true, 'Share link must be disabled when viewport is Null Island');

        await h.click(h.doc.querySelector('button[aria-label="Share link for saved map Cape Flats Flood Study"]'));
        const generateBtn = Array.from(h.doc.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Generate & Copy Link'),
        );
        assert.ok(generateBtn, 'Generate & Copy Link button should appear in share dialog');
        await h.click(generateBtn);

        assert.equal(mintedPayloads.length, 1);
        const minted = mintedPayloads[0] as any;
        assert.equal(minted.kind, 'map');
        assert.equal(minted.payload.viewport.longitude, 18.51234);
        assert.equal(minted.payload.viewport.latitude, -34.01234);
        assert.equal(minted.payload.viewport.zoom, 13.5);
        assert.deepEqual(minted.payload.activeLayers, ['erf_boundaries', 'flood_risk', 'zoning_dms']);
        assert.equal(minted.payload.baseMap, 'satellite');

        assert.equal(copied.length, 1);
        const url = new URL(copied[0]);
        assert.ok(url.pathname.startsWith('/share/map/'));
        assert.ok(h.doc.body.textContent?.includes('Read-only share link copied'));

        failClipboard = true;
        await h.click(h.doc.querySelector('button[aria-label="Copy generated share link"]'));
        assert.ok(h.doc.body.textContent?.includes('Could not copy link automatically'));
      });
    } finally {
      if (origClipboard) {
        Object.defineProperty(globalThis.navigator, 'clipboard', origClipboard);
      } else {
        delete (globalThis.navigator as unknown as Record<string, unknown>).clipboard;
      }
    }
  });

  it('keeps 44px minimum touch targets and item-scoped labels on all SavedMapsPage card buttons', async () => {
    const savedMapsHook = makeSavedMapsHook({
      savedMaps: [SAMPLE_SAVED_MAPS[0]],
    });
    await withDom(async (h) => {
      await h.mountPage(savedMapsHook);

      const editBtn = h.doc.querySelector('button[aria-label="Edit saved map Cape Flats Flood Study"]');
      const shareBtn = h.doc.querySelector('button[aria-label="Share link for saved map Cape Flats Flood Study"]');
      const deleteBtn = h.doc.querySelector('button[aria-label="Delete saved map Cape Flats Flood Study"]');
      assert.ok(editBtn && shareBtn && deleteBtn, 'Edit, Share Link, and Delete buttons should have item-scoped aria-labels');

      for (const btn of [editBtn, shareBtn, deleteBtn]) {
        assert.ok(
          btn.className.includes('min-h-[44px]'),
          `Expected 44px min-height on button "${btn.getAttribute('aria-label')}"`,
        );
      }
    });
  });

  it('hardens useSavedMaps.updateSavedMap with unauthenticated guard and sanitizeForFirestore', () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), 'src/hooks/useSavedMaps.ts'), 'utf8');
    const fnStart = src.indexOf('const updateSavedMap =');
    const fnEnd = src.indexOf('const deleteSavedMap =');
    assert.ok(fnStart !== -1 && fnEnd !== -1 && fnEnd > fnStart, 'updateSavedMap should be defined in useSavedMaps.ts');
    const body = src.slice(fnStart, fnEnd);
    assert.match(body, /if\s*\(!user\)\s*throw new Error\(/, 'updateSavedMap must throw when unauthenticated');
    assert.match(body, /sanitizeForFirestore\(/, 'updateSavedMap must sanitize updates with sanitizeForFirestore');
    assert.match(body, /value !== undefined/, 'updateSavedMap must strip top-level undefined fields');
  });
});
