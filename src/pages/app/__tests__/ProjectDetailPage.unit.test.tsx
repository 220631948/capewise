/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ProjectDetailPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying ProjectDetailPage control wiring, error handling,
 *   upload retry behavior, Evidence Workbench upload support, and removal
 *   of permanent verification stubs.
 *
 * RESPONSIBILITIES:
 *   - Verify Linked Maps Unlink invokes unlinkSavedMap, guards duplicate clicks,
 *     removes the card on success, and surfaces a destructive toast on failure
 *   - Verify Linked Maps Open navigates to /app/map with { savedMapId }
 *   - Verify Project Bookmarks View navigates to /app/parcel/:id for cct-* features,
 *     navigates to /app/map with buildCameraHandoff for coordinate bookmarks, and
 *     disables View when neither parcel ID nor valid coordinates exist
 *   - Verify field photo upload handles oversized files, uploadImage failures, and
 *     addEvidence rejections with destructive toast, inline alert, and input reset
 *   - Verify Evidence Workbench exposes Upload Photo directly without redirect copy
 *   - Verify permanently disabled verification stubs are removed while provenance
 *     limitations remain visible
 *   - Verify useProjects.updateProject propagates Firestore write rejections
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite protecting ProjectDetailPage interactive contracts.
 *
 * KEY ELEMENTS:
 *   - jsdom + MemoryRouter + createRoot + act harness mounting ProjectDetailPage + Toaster
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom
 *   - react, react-dom/client, react-router
 *   - @/pages/app/ProjectDetailPage, @/components/ui/Toaster, @/types/storage
 *
 * DATA FLOW:
 *   Input: Mocked project/bookmark/evidence/storage hooks + DOM interactions
 *   Output: Verified navigation state, toast notifications, inline alerts, and DOM state
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial unit test suite covering wired project controls and
 *     removal of permanent verification stubs.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import type { SavedProject, useProjects } from '@/hooks/useProjects';
import type { Bookmark, useBookmarks } from '@/hooks/useBookmarks';
import type { useDrawings } from '@/hooks/useDrawings';
import type { useAnnotations } from '@/hooks/useAnnotations';
import type { ProjectEvidence, useProjectEvidence } from '@/hooks/useProjectEvidence';
import type { useStorage } from '@/hooks/useStorage';
import { MAX_UPLOAD_BYTES } from '@/types/storage';
import type { ProjectDetailPageProps } from '@/pages/app/ProjectDetailPage';

const BASE_PROJECT: SavedProject = {
  id: 'proj-1',
  ownerUid: 'user-1',
  tenantId: 'tenant-1',
  title: 'Sea Point Redevelopment',
  description: 'Mixed-use feasibility study',
  privacy: 'private',
  status: 'active',
  tags: [],
  linkedSavedMapIds: ['map-alpha', 'map-beta'],
  bookmarkIds: [],
  sourceRefs: [],
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-20T00:00:00Z',
};

const SAMPLE_BOOKMARKS: Bookmark[] = [
  {
    id: 'bk-parcel',
    ownerUid: 'user-1',
    label: 'Erf 1042 Sea Point',
    type: 'feature',
    projectId: 'proj-1',
    featureRef: { id: 'cct-erf-1042' },
    sourceRefs: [],
    notes: 'Live parcel feature',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  },
  {
    id: 'bk-coords',
    ownerUid: 'user-1',
    label: 'Clifton Viewpoint',
    type: 'map-state',
    projectId: 'proj-1',
    mapState: { lng: 18.3775, lat: -33.9401, zoom: 16 },
    sourceRefs: [],
    notes: 'Coordinate bookmark',
    createdAt: '2026-12-02T00:00:00Z',
    updatedAt: '2026-12-02T00:00:00Z',
  },
  {
    id: 'bk-empty',
    ownerUid: 'user-1',
    label: 'Unlocated Placeholder',
    type: 'placeholder',
    projectId: 'proj-1',
    sourceRefs: [],
    notes: 'No coordinates or parcel ID',
    createdAt: '2026-12-03T00:00:00Z',
    updatedAt: '2026-12-03T00:00:00Z',
  },
];

interface CapturedRoute {
  pathname: string;
  state: unknown;
}

interface DomHarness {
  dom: JSDOM;
  doc: Document;
  mountPage: (props: ProjectDetailPageProps) => Promise<void>;
  unmount: () => Promise<void>;
  getLastRoute: () => CapturedRoute | null;
  click: (el: Element | null) => Promise<void>;
  findButtonByText: (text: string) => HTMLButtonElement | null;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/projects/proj-1',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLButtonElement: g.HTMLButtonElement,
    NodeFilter: g.NodeFilter,
    Element: g.Element,
    Node: g.Node,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    PointerEvent: g.PointerEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    File: g.File,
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
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.File = dom.window.File;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = g.requestAnimationFrame as typeof window.requestAnimationFrame;
  dom.window.cancelAnimationFrame = g.cancelAnimationFrame as typeof window.cancelAnimationFrame;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  let root: ReturnType<typeof createRoot> | null = null;
  let lastRoute: CapturedRoute | null = null;

  const RouteCapture: React.FC = () => {
    const location = useLocation();
    lastRoute = { pathname: location.pathname, state: location.state };
    return React.createElement('div', { 'data-testid': 'captured-route' }, location.pathname);
  };

  const unmount = async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
  };

  const mountPage = async (props: ProjectDetailPageProps) => {
    const [{ ProjectDetailPage }, { Toaster }, { useToast }, { ConnectionHealthProvider }] = await Promise.all([
      import('@/pages/app/ProjectDetailPage'),
      import('@/components/ui/Toaster'),
      import('@/components/ui/useToast'),
      import('@/contexts/ConnectionHealthContext'),
    ]);
    let dismissAll: (() => void) | null = null;
    const ToastCleaner: React.FC = () => {
      const { dismiss } = useToast();
      dismissAll = () => dismiss();
      return null;
    };
    const container = dom.window.document.getElementById('app')!;
    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(
          ConnectionHealthProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/projects/proj-1'] },
            React.createElement(ToastCleaner),
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/app/projects/:projectId',
                element: React.createElement(ProjectDetailPage, props),
              }),
              React.createElement(Route, {
                path: '/app/map',
                element: React.createElement(RouteCapture),
              }),
              React.createElement(Route, {
                path: '/app/parcel/:parcelId',
                element: React.createElement(RouteCapture),
              }),
              React.createElement(Route, {
                path: '/app/projects',
                element: React.createElement(RouteCapture),
              }),
            ),
            React.createElement(Toaster),
          ),
        ),
      );
    });
    if (dismissAll) {
      await act(async () => {
        dismissAll!();
      });
    }
  };

  const click = async (el: Element | null) => {
    assert.ok(el, 'expected element to click');
    await act(async () => {
      (el as HTMLElement).click();
    });
  };

  const findButtonByText = (text: string): HTMLButtonElement | null => {
    const buttons = Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[];
    return buttons.find((b) => b.textContent?.trim().includes(text)) ?? null;
  };

  try {
    await fn({
      dom,
      doc: dom.window.document,
      mountPage,
      unmount,
      getLastRoute: () => lastRoute,
      click,
      findButtonByText,
    });
  } finally {
    await unmount();
    dom.window.close();
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLInputElement = prev.HTMLInputElement;
    g.HTMLButtonElement = prev.HTMLButtonElement;
    g.NodeFilter = prev.NodeFilter;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.PointerEvent = prev.PointerEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MutationObserver = prev.MutationObserver;
    g.File = prev.File;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.ResizeObserver = prev.ResizeObserver;
  }
}

function createEmptyHooks(overrides: Partial<ProjectDetailPageProps> = {}): ProjectDetailPageProps {
  const MOCK_UUID = '00000000-0000-0000-0000-000000000001' as `${string}-${string}-${string}-${string}-${string}`;

  const projectsHook: typeof useProjects = () => ({
    projects: [BASE_PROJECT],
    isLoading: false,
    error: null,
    fetchProjects: async () => {},
    createProject: async () => MOCK_UUID,
    updateProject: async () => {},
    deleteProject: async () => {},
    linkSavedMap: async () => {},
    unlinkSavedMap: async () => {},
  });

  const bookmarksHook: typeof useBookmarks = () => ({
    bookmarks: SAMPLE_BOOKMARKS,
    isLoading: false,
    error: null,
    fetchBookmarks: async () => {},
    createBookmark: async () => MOCK_UUID,
    createBookmarksBatch: async () => [],
    updateBookmark: async () => {},
    deleteBookmark: async () => {},
  });

  const drawingsHook: typeof useDrawings = () => ({
    drawings: [],
    isLoading: false,
    error: null,
    fetchDrawings: async () => {},
    createDrawing: async () => MOCK_UUID,
    updateDrawing: async () => {},
    deleteDrawing: async () => {},
    reorderDrawings: async () => {},
  });

  const annotationsHook: typeof useAnnotations = () => ({
    annotations: [],
    isLoading: false,
    error: null,
    fetchAnnotations: async () => {},
    createAnnotation: async () => MOCK_UUID,
    updateAnnotation: async () => {},
    deleteAnnotation: async () => {},
  });

  const evidenceHook: typeof useProjectEvidence = () => ({
    evidence: [],
    isLoading: false,
    error: null,
    fetchEvidence: async () => {},
    addEvidence: async () => MOCK_UUID,
    deleteEvidence: async () => {},
  });

  const storageHook: typeof useStorage = () => ({
    uploadImage: async () => 'https://storage.example/photo.jpg',
    getFileUrl: async () => null,
    deleteFile: async () => true,
    isUploading: false,
    uploadError: null,
    fallbackUsed: false,
    activeProvider: 'firebase',
  });

  return {
    projectsHook,
    bookmarksHook,
    drawingsHook,
    annotationsHook,
    evidenceHook,
    storageHook,
    listStatutoryDossiersFn: async () => [],
    ...overrides,
  };
}

describe('ProjectDetailPage', () => {
  it('removes permanently disabled verification stubs and preserves Evidence limitations provenance', async () => {
    await withDom(async (h) => {
      const sampleEvidence: ProjectEvidence[] = [
        {
          id: 'ev-1',
          projectId: 'proj-1',
          ownerUid: 'user-1',
          type: 'image',
          url: 'https://storage.example/site.jpg',
          caption: 'site-frontage.jpg',
          createdAt: '2026-12-20T00:00:00Z',
          updatedAt: '2026-12-20T00:00:00Z',
        },
      ];

      await h.mountPage(
        createEmptyHooks({
          evidenceHook: () => ({
            evidence: sampleEvidence,
            isLoading: false,
            error: null,
            fetchEvidence: async () => {},
            addEvidence: async () => '00000000-0000-0000-0000-000000000002',
            deleteEvidence: async () => {},
          }),
        }),
      );

      const bodyText = h.doc.body.textContent ?? '';
      assert.ok(!bodyText.includes('Agent Inspector'), 'Agent Inspector stub must be removed');
      assert.ok(!bodyText.includes('Preflight Gate'), 'Preflight Gate stub must be removed');
      assert.ok(!bodyText.includes('Spatial Findings'), 'Spatial Findings tab must be removed');
      assert.ok(!bodyText.includes('Reports & Preflight'), 'Reports & Preflight tab must be removed');
      assert.ok(!bodyText.includes('Compiled Findings'), 'Compiled Findings zero counter must be removed');
      assert.ok(!bodyText.includes('Project verification unavailable'), 'Always-on verification warning banner must be removed');

      // Provenance boundary preserved
      assert.ok(bodyText.includes('Evidence limitations'), 'Evidence limitations banner must remain visible');
      assert.ok(bodyText.includes('1 uploaded · not verified'), 'Unverified evidence count label must remain');

      // Tabs: only Overview & Assets and Evidence Workbench
      const tabs = Array.from(h.doc.querySelectorAll('[role="tab"]'));
      assert.equal(tabs.length, 2, 'Expected exactly 2 active tabs');
      assert.ok(tabs[0].textContent?.includes('Overview & Assets'));
      assert.ok(tabs[1].textContent?.includes('Evidence Workbench (1)'));
      for (const tab of tabs) {
        assert.equal((tab as HTMLButtonElement).disabled, false, 'No tab should be disabled');
      }
    });
  });

  it('wires Linked Maps Unlink to unlinkSavedMap, prevents duplicate clicks, removes card on success, and shows destructive toast on error', async () => {
    await withDom(async (h) => {
      const unlinkCalls: Array<{ projectId: string; mapId: string }> = [];
      let resolveFirstUnlink!: () => void;

      const useStatefulProjects: typeof useProjects = () => {
        const [projects, setProjects] = useState<SavedProject[]>([BASE_PROJECT]);
        return {
          projects,
          isLoading: false,
          error: null,
          fetchProjects: async () => {},
          createProject: async () => '00000000-0000-0000-0000-000000000003',
          updateProject: async () => {},
          deleteProject: async () => {},
          linkSavedMap: async () => {},
          unlinkSavedMap: async (projectId: string, mapId: string) => {
            unlinkCalls.push({ projectId, mapId });
            if (mapId === 'map-alpha') {
              await new Promise<void>((resolve) => {
                resolveFirstUnlink = resolve;
              });
              setProjects((prev) =>
                prev.map((p) =>
                  p.id === projectId
                    ? { ...p, linkedSavedMapIds: p.linkedSavedMapIds.filter((id) => id !== mapId) }
                    : p,
                ),
              );
            } else {
              throw new Error('Firestore permission denied');
            }
          },
        };
      };

      await h.mountPage(createEmptyHooks({ projectsHook: useStatefulProjects }));

      const getUnlinkButton = (mapId: string) =>
        Array.from(h.doc.querySelectorAll('button')).find(
          (b) => b.textContent?.includes('Unlink') && b.textContent?.includes(mapId),
        ) as HTMLButtonElement | undefined;

      const alphaBtn = getUnlinkButton('map-alpha');
      assert.ok(alphaBtn, 'expected Unlink button for map-alpha');

      // Start unlinking map-alpha; verify button disables and blocks duplicate click
      await act(async () => {
        alphaBtn.click();
      });
      assert.equal(unlinkCalls.length, 1);
      assert.deepEqual(unlinkCalls[0], { projectId: 'proj-1', mapId: 'map-alpha' });
      assert.equal(alphaBtn.disabled, true, 'Unlink button should disable while saving');

      await act(async () => {
        alphaBtn.click();
      });
      assert.equal(unlinkCalls.length, 1, 'Duplicate click while unlinking must be ignored');

      // Complete persistence and verify card is removed
      await act(async () => {
        resolveFirstUnlink();
      });
      assert.ok(!(h.doc.body.textContent ?? '').includes('map-alpha'), 'map-alpha card should be removed after unlink succeeds');

      // Failure path on map-beta: card remains and destructive toast is shown
      const betaBtn = getUnlinkButton('map-beta');
      assert.ok(betaBtn, 'expected Unlink button for map-beta');
      await h.click(betaBtn);

      assert.equal(unlinkCalls.length, 2);
      assert.deepEqual(unlinkCalls[1], { projectId: 'proj-1', mapId: 'map-beta' });
      assert.ok((h.doc.body.textContent ?? '').includes('map-beta'), 'map-beta card should stay visible after failure');
      assert.ok(
        (h.doc.body.textContent ?? '').includes('Failed to unlink saved map'),
        'Expected destructive toast title on unlink failure',
      );
      assert.ok(
        (h.doc.body.textContent ?? '').includes('Firestore permission denied'),
        'Expected error description in toast',
      );
    });
  });

  it('wires Linked Maps Open button to navigate to /app/map with { savedMapId }', async () => {
    await withDom(async (h) => {
      await h.mountPage(createEmptyHooks());

      const openBtn = Array.from(h.doc.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Open') && b.textContent?.includes('map-alpha'),
      );
      assert.ok(openBtn, 'expected Open button for map-alpha');

      await h.click(openBtn);
      assert.deepEqual(h.getLastRoute(), {
        pathname: '/app/map',
        state: { savedMapId: 'map-alpha' },
      });
    });
  });

  it('wires Project Bookmarks View for cct-* parcels, coordinate handoff, and disables when unnavigable', async () => {
    // 1. Live parcel feature bookmark -> /app/parcel/:id
    await withDom(async (h) => {
      await h.mountPage(createEmptyHooks());

      const findBookmarkView = (label: string) =>
        Array.from(h.doc.querySelectorAll('button')).find(
          (b) => b.textContent?.includes('View') && b.textContent?.includes(label),
        ) as HTMLButtonElement | undefined;

      const emptyViewBtn = findBookmarkView('Unlocated Placeholder');
      assert.ok(emptyViewBtn, 'expected View button for Unlocated Placeholder');
      assert.equal(emptyViewBtn.disabled, true, 'View button must be disabled when bookmark has neither parcel ID nor valid coordinates');

      const parcelViewBtn = findBookmarkView('Erf 1042 Sea Point');
      assert.ok(parcelViewBtn, 'expected View button for Erf 1042 Sea Point');
      assert.equal(parcelViewBtn.disabled, false);

      await h.click(parcelViewBtn);
      assert.equal(h.getLastRoute()?.pathname, '/app/parcel/cct-erf-1042');
    });

    // 2. Coordinate bookmark -> /app/map with buildCameraHandoff
    await withDom(async (h) => {
      await h.mountPage(createEmptyHooks());

      const coordViewBtn = Array.from(h.doc.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('View') && b.textContent?.includes('Clifton Viewpoint'),
      ) as HTMLButtonElement | undefined;
      assert.ok(coordViewBtn, 'expected View button for Clifton Viewpoint');
      assert.equal(coordViewBtn.disabled, false);

      await h.click(coordViewBtn);
      assert.deepEqual(h.getLastRoute(), {
        pathname: '/app/map',
        state: {
          mapHandoff: {
            mode: 'camera',
            center: [18.3775, -33.9401],
            zoom: 16,
          },
        },
      });
    });
  });

  it('handles oversized/failed photo uploads with toast, inline alert, and input value reset for immediate retry', async () => {
    await withDom(async (h) => {
      let uploadAttempts = 0;
      let shouldFailUpload = true;
      let shouldFailEvidence = false;
      const addedEvidence: Array<{ caption: string; url: string }> = [];

      const useMockStorage: typeof useStorage = () => {
        const [uploadError, setUploadError] = useState<string | null>(null);
        return {
          uploadImage: async (file: File) => {
            uploadAttempts += 1;
            if (file.size > MAX_UPLOAD_BYTES) {
              setUploadError('File exceeds the 100MB upload limit.');
              return null;
            }
            if (shouldFailUpload) {
              setUploadError('Network timeout during upload.');
              return null;
            }
            setUploadError(null);
            return `https://storage.example/${file.name}`;
          },
          getFileUrl: async () => null,
          deleteFile: async () => true,
          isUploading: false,
          uploadError,
          fallbackUsed: false,
          activeProvider: 'firebase',
        };
      };

      const useMockEvidence: typeof useProjectEvidence = () => ({
        evidence: [],
        isLoading: false,
        error: null,
        fetchEvidence: async () => {},
        addEvidence: async (data) => {
          if (shouldFailEvidence) {
            throw new Error('Firestore write failed');
          }
          addedEvidence.push({ caption: data.caption, url: data.url });
          return '00000000-0000-0000-0000-000000000004';
        },
        deleteEvidence: async () => {},
      });

      await h.mountPage(
        createEmptyHooks({
          storageHook: useMockStorage,
          evidenceHook: useMockEvidence,
        }),
      );

      const input = h.doc.getElementById('evidence-upload') as HTMLInputElement | null;
      assert.ok(input, 'expected hidden file input #evidence-upload');

      // Spy on input.value resets
      const valueAssignments: string[] = [];
      Object.defineProperty(input, 'value', {
        configurable: true,
        get: () => valueAssignments[valueAssignments.length - 1] ?? '',
        set: (val: string) => {
          valueAssignments.push(val);
        },
      });

      const selectFile = async (file: File) => {
        Object.defineProperty(input, 'files', {
          configurable: true,
          value: [file],
        });
        await act(async () => {
          input.dispatchEvent(new h.dom.window.Event('change', { bubbles: true }));
        });
      };

      // Case 1: File exceeding MAX_UPLOAD_BYTES
      const hugeFile = new h.dom.window.File(['x'], 'huge-drone.jpg', { type: 'image/jpeg' });
      Object.defineProperty(hugeFile, 'size', { value: MAX_UPLOAD_BYTES + 1 });
      await selectFile(hugeFile);

      assert.equal(uploadAttempts, 1);
      assert.equal(valueAssignments[valueAssignments.length - 1], '', 'input.value must reset after oversized file');
      const alertAfterHuge = h.doc.querySelector('[role="alert"]');
      assert.ok(alertAfterHuge, 'expected inline role="alert" for oversized file');
      assert.ok(alertAfterHuge.textContent?.includes('100MB upload limit'));
      assert.ok((h.doc.body.textContent ?? '').includes('Photo upload failed'));

      // Case 2: Storage upload failure, then immediate retry with the exact same File
      const siteFile = new h.dom.window.File(['img-bytes'], 'site-photo.jpg', { type: 'image/jpeg' });
      await selectFile(siteFile);
      assert.equal(uploadAttempts, 2);
      assert.equal(valueAssignments[valueAssignments.length - 1], '', 'input.value must reset after uploadImage failure');
      assert.ok(h.doc.querySelector('[role="alert"]')?.textContent?.includes('Network timeout during upload.'));

      // Retry same file when addEvidence fails
      shouldFailUpload = false;
      shouldFailEvidence = true;
      await selectFile(siteFile);
      assert.equal(uploadAttempts, 3, 'Re-selecting same file must trigger a fresh upload attempt');
      assert.equal(valueAssignments[valueAssignments.length - 1], '', 'input.value must reset after addEvidence failure');
      assert.ok(h.doc.querySelector('[role="alert"]')?.textContent?.includes('Firestore write failed'));
      assert.ok((h.doc.body.textContent ?? '').includes('Failed to save field photo'));

      // Retry same file and succeed
      shouldFailEvidence = false;
      await selectFile(siteFile);
      assert.equal(uploadAttempts, 4);
      assert.equal(addedEvidence.length, 1);
      assert.equal(addedEvidence[0].caption, 'site-photo.jpg');
      assert.equal(h.doc.querySelector('[role="alert"]'), null, 'Inline alert should clear after successful upload');
    });
  });

  it('allows triggering Upload Photo directly from Evidence Workbench tab without redirect copy', async () => {
    await withDom(async (h) => {
      const uploadedNames: string[] = [];

      await h.mountPage(
        createEmptyHooks({
          storageHook: () => ({
            uploadImage: async (file: File) => {
              uploadedNames.push(file.name);
              return `https://storage.example/${file.name}`;
            },
            getFileUrl: async () => null,
            deleteFile: async () => true,
            isUploading: false,
            uploadError: null,
            fallbackUsed: false,
            activeProvider: 'firebase',
          }),
        }),
      );

      // Switch to Evidence Workbench tab (Radix Tabs activates on mousedown/click)
      const evidenceTab = Array.from(h.doc.querySelectorAll('[role="tab"]')).find((t) =>
        t.textContent?.includes('Evidence Workbench'),
      ) as HTMLElement | undefined;
      assert.ok(evidenceTab, 'expected Evidence Workbench tab');

      await act(async () => {
        evidenceTab.dispatchEvent(new h.dom.window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
        evidenceTab.click();
      });

      const tabPanel = h.doc.querySelector('[role="tabpanel"][data-state="active"]');
      assert.ok(tabPanel, 'expected active Evidence Workbench tabpanel');
      assert.ok(
        !(tabPanel.textContent ?? '').includes('Use Upload Photo in Overview'),
        'Evidence Workbench must not redirect users back to Overview & Assets',
      );
      assert.ok(
        (tabPanel.textContent ?? '').includes('Uploading a file does not verify its contents.'),
        'Provenance disclaimer must remain in Evidence Workbench',
      );

      const uploadBtn = Array.from(tabPanel.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Upload Photo'),
      ) as HTMLButtonElement | undefined;
      assert.ok(uploadBtn, 'expected Upload Photo button inside Evidence Workbench');

      const input = h.doc.getElementById('evidence-upload') as HTMLInputElement | null;
      assert.ok(input, 'expected shared #evidence-upload input');

      let inputClicked = false;
      input.click = () => {
        inputClicked = true;
      };

      await h.click(uploadBtn);
      assert.equal(inputClicked, true, 'Evidence Workbench Upload Photo button must trigger file input');

      const file = new h.dom.window.File(['bytes'], 'workbench-photo.png', { type: 'image/png' });
      Object.defineProperty(input, 'files', { configurable: true, value: [file] });
      await act(async () => {
        input.dispatchEvent(new h.dom.window.Event('change', { bubbles: true }));
      });
      assert.deepEqual(uploadedNames, ['workbench-photo.png']);
    });
  });

  it('propagates Firestore write failures from useProjects.updateProject', () => {
    const src = fs.readFileSync(path.resolve('src/hooks/useProjects.ts'), 'utf8');
    const updateStart = src.indexOf('const updateProject = useCallback');
    const deleteStart = src.indexOf('const deleteProject = useCallback');
    assert.ok(updateStart > 0 && deleteStart > updateStart);
    const updateBody = src.slice(updateStart, deleteStart);
    assert.match(updateBody, /throw\s+err\s*;/, 'updateProject must rethrow write failures instead of swallowing them');
  });
});
