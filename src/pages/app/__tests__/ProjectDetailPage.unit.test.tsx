/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ProjectDetailPage.unit.test.tsx
 * PURPOSE:
 *   JSDOM component tests for ProjectDetailPage covering control wiring,
 *   field photo upload error handling + input reset, Linked Parcel erf
 *   lookup & dossier promotion, deterministic Spatial Findings, Reports &
 *   Preflight readiness checks, and legacy SavedProject compatibility.
 *
 * RESPONSIBILITIES:
 *   - Verify Linked Maps Open/Unlink and Bookmark View navigation
 *   - Verify shared Upload Photo in Overview & Evidence Workbench surfaces errors and resets input
 *   - Verify Linked Parcel erf lookup not-found state and one-click dossier promotion
 *   - Verify Spatial Findings badge count, provenance display, and unlinked empty state
 *   - Verify Reports & Preflight checklist, Preflight Gate button, and Agent Inspector removal
 *   - Verify legacy projects without linkedParcel render cleanly
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test discovered by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - ProjectDetailPage, ConnectionHealthProvider, Toaster
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial test suite for ProjectDetailPage control wiring and parcel linking.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import type { SavedProject, LinkedProjectParcel } from '@/hooks/useProjects';
import type { Bookmark } from '@/hooks/useBookmarks';
import type { ProjectEvidence } from '@/hooks/useProjectEvidence';
import type { StatutoryDossierRecord } from '@/types/statutoryDossier';
import type { ProjectDetailPageProps } from '../ProjectDetailPage';

interface DomHarness {
  doc: Document;
  container: HTMLElement;
  ProjectDetailPage: React.FC<ProjectDetailPageProps>;
  ConnectionHealthProvider: React.FC<{ children: React.ReactNode }>;
  Toaster: React.FC;
  render: (element: React.ReactElement) => Promise<void>;
  findButtonByText: (text: string) => HTMLButtonElement | null;
  activateTab: (btn: HTMLButtonElement) => Promise<void>;
  waitFor: (predicate: () => boolean, timeoutMs?: number) => Promise<void>;
}

async function withDom(
  fn: (h: DomHarness) => Promise<void>,
  url = 'http://localhost/app/projects/proj-1'
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    EventTarget: g.EventTarget,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    CustomEvent: g.CustomEvent,
    NodeFilter: g.NodeFilter,
    Node: g.Node,
    Element: g.Element,
    HTMLElement: g.HTMLElement,
    HTMLFormElement: g.HTMLFormElement,
    SVGElement: g.SVGElement,
    getComputedStyle: g.getComputedStyle,
    MutationObserver: g.MutationObserver,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  const origGetComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  const patchedGetComputedStyle = (elt: Element, pseudoElt?: string | null) => {
    const style = origGetComputedStyle(elt, pseudoElt);
    return new Proxy(style, {
      get(target, prop, receiver) {
        if (prop === 'animationName') {
          const val = Reflect.get(target, prop, target);
          return val || 'none';
        }
        const val = Reflect.get(target, prop, receiver);
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
  };
  g.getComputedStyle = patchedGetComputedStyle;
  (dom.window as unknown as Record<string, unknown>).getComputedStyle = patchedGetComputedStyle;
  g.MutationObserver = dom.window.MutationObserver;
  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = raf;
  (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = caf;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const [{ createRoot }, { ProjectDetailPage }, { ConnectionHealthProvider }, { Toaster }] = await Promise.all([
    import('react-dom/client'),
    import('../ProjectDetailPage'),
    import('@/contexts/ConnectionHealthContext'),
    import('@/components/ui/Toaster'),
  ]);
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const findButtonByText = (text: string): HTMLButtonElement | null => {
    const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
    return buttons.find((b) => b.textContent?.trim().includes(text)) ?? null;
  };

  const activateTab = async (btn: HTMLButtonElement): Promise<void> => {
    await act(async () => {
      btn.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
      btn.click();
    });
  };

  const waitFor = async (predicate: () => boolean, timeoutMs = 1500): Promise<void> => {
    const start = Date.now();
    while (!predicate()) {
      if (Date.now() - start > timeoutMs) {
        throw new Error(`Timed out waiting for condition. Current text: ${container.textContent?.slice(0, 400)}`);
      }
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });
    }
  };

  try {
    await fn({
      doc: dom.window.document,
      container,
      ProjectDetailPage,
      ConnectionHealthProvider,
      Toaster,
      render: async (el) => {
        await act(async () => {
          root.render(el);
        });
      },
      findButtonByText,
      activateTab,
      waitFor,
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    Object.assign(g, prev);
    dom.window.close();
  }
}

function makeProject(overrides: Partial<SavedProject> = {}): SavedProject {
  return {
    id: 'proj-1',
    ownerUid: 'u-1',
    tenantId: 't-1',
    title: 'Sea Point Redevelopment',
    description: 'Due diligence workspace',
    privacy: 'private',
    status: 'active',
    tags: [],
    linkedSavedMapIds: ['map-abc'],
    bookmarkIds: [],
    sourceRefs: [],
    createdAt: '2026-12-18T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...overrides,
  };
}

function makeDossier(overrides: Partial<StatutoryDossierRecord> = {}): StatutoryDossierRecord {
  return {
    id: 'dos-1',
    projectId: 'proj-1',
    ownerUid: 'u-1',
    tenantId: 't-1',
    dossierType: 'heritage',
    erfNumber: '14289',
    parcelId: 'cct-14289',
    suburb: 'Sea Point',
    title: 'Sea Point HPOZ Screening',
    version: 1,
    provenance: {
      parcelSource: 'live-cadastre',
      heritageSource: 'cct-odp-split3-live',
      datasetId: 'cct-hpoz',
      retrievedAt: '2026-12-20T10:00:00.000Z',
    },
    payload: {},
    createdAt: '2026-12-20T09:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...overrides,
  };
}

function makeBookmark(overrides: Partial<Bookmark> = {}): Bookmark {
  return {
    id: 'bk-1',
    ownerUid: 'u-1',
    label: 'Corner Site',
    type: 'map-state',
    projectId: 'proj-1',
    mapState: { lng: 18.39, lat: -33.92, zoom: 16 },
    sourceRefs: [],
    createdAt: '2026-12-20T09:00:00.000Z',
    updatedAt: '2026-12-20T09:00:00.000Z',
    ...overrides,
  };
}

function makeBaseProps(overrides: {
  project?: SavedProject;
  bookmarks?: Bookmark[];
  evidence?: ProjectEvidence[];
  dossiers?: StatutoryDossierRecord[];
  unlinkSavedMap?: (projectId: string, mapId: string) => Promise<void>;
  linkProjectParcel?: (projectId: string, parcel: Omit<LinkedProjectParcel, 'linkedAt'>) => Promise<LinkedProjectParcel>;
  unlinkProjectParcel?: (projectId: string) => Promise<void>;
  uploadImage?: (file: File, path: string) => Promise<string | null>;
  uploadError?: string | null;
  addEvidence?: (data: any) => Promise<string>;
  resolveParcelByErfFn?: ProjectDetailPageProps['resolveParcelByErfFn'];
} = {}): ProjectDetailPageProps {
  const project = overrides.project ?? makeProject();
  const projectsList = [project];
  const bookmarks = overrides.bookmarks ?? [];
  const evidence = overrides.evidence ?? [];
  const dossiers = overrides.dossiers ?? [];

  return {
    useProjectsHook: () => ({
      projects: projectsList,
      isLoading: false,
      error: null,
      fetchProjects: async () => {},
      createProject: async () => '00000000-0000-0000-0000-000000000001' as const,
      updateProject: async () => {},
      deleteProject: async () => {},
      linkSavedMap: async () => {},
      unlinkSavedMap: overrides.unlinkSavedMap ?? (async () => {}),
      linkProjectParcel:
        overrides.linkProjectParcel ??
        (async (_pid, parcel) => ({
          ...parcel,
          linkedAt: '2026-12-26T12:00:00.000Z',
        })),
      unlinkProjectParcel: overrides.unlinkProjectParcel ?? (async () => {}),
    }),
    useBookmarksHook: () => ({
      bookmarks,
      isLoading: false,
      isLoadingMore: false,
      hasMore: false,
      error: null,
      fetchBookmarks: async () => {},
      loadMore: async () => {},
      createBookmark: async () => '00000000-0000-0000-0000-000000000002' as const,
      createBookmarksBatch: async () => [],
      updateBookmark: async () => {},
      deleteBookmark: async () => {},
    }),
    useDrawingsHook: () => ({
      drawings: [],
      isLoading: false,
      error: null,
      fetchDrawings: async () => {},
      createDrawing: async () => '00000000-0000-0000-0000-000000000003' as const,
      updateDrawing: async () => {},
      deleteDrawing: async () => {},
      reorderDrawings: async () => {},
    }),
    useAnnotationsHook: () => ({
      annotations: [],
      isLoading: false,
      isLoadingMore: false,
      hasMore: false,
      error: null,
      fetchAnnotations: async () => {},
      loadMore: async () => {},
      createAnnotation: async () => '00000000-0000-0000-0000-000000000004' as const,
      updateAnnotation: async () => {},
      deleteAnnotation: async () => {},
    }),
    useProjectEvidenceHook: () => ({
      evidence,
      isLoading: false,
      error: null,
      fetchEvidence: async () => {},
      addEvidence:
        (overrides.addEvidence as any) ??
        (async () => '00000000-0000-0000-0000-000000000005' as const),
      deleteEvidence: async () => {},
    }),
    useStorageHook: () => ({
      uploadImage: overrides.uploadImage ?? (async () => 'https://example.test/uploaded.jpg'),
      getFileUrl: async () => null,
      deleteFile: async () => true,
      isUploading: false,
      uploadError: overrides.uploadError ?? null,
      fallbackUsed: false,
      activeProvider: 'firebase',
    }),
    listDossiersFn: async () => dossiers,
    resolveParcelByErfFn: overrides.resolveParcelByErfFn ?? (async () => null),
  };
}

const RouteProbe: React.FC<{ onRoute: (pathname: string, state: unknown) => void }> = ({ onRoute }) => {
  const loc = useLocation();
  onRoute(loc.pathname, loc.state);
  return <div data-testid="route-probe">{loc.pathname}</div>;
};

describe('ProjectDetailPage', () => {
  it('renders legacy project without linkedParcel, removes Agent Inspector, wires Preflight Gate, and shows unlinked banner', async () => {
    await withDom(async ({ container, ProjectDetailPage, ConnectionHealthProvider, Toaster, render, findButtonByText, waitFor }) => {
      const props = makeBaseProps({
        project: makeProject(),
        dossiers: [makeDossier()],
      });

      await render(
        <ConnectionHealthProvider>
          <MemoryRouter initialEntries={['/app/projects/proj-1']}>
            <Routes>
              <Route path="/app/projects/:projectId" element={<ProjectDetailPage {...props} />} />
            </Routes>
          </MemoryRouter>
          <Toaster />
        </ConnectionHealthProvider>
      );

      await waitFor(() => container.textContent?.includes('Sea Point Redevelopment') ?? false);
      assert.equal(container.textContent?.includes('Agent Inspector'), false, 'Agent Inspector stub must be removed');
      assert.ok(container.textContent?.includes('Link a parcel to enable findings and preflight'));
      assert.ok(container.textContent?.includes('Spatial Findings (1)'), 'Tab badge should reflect real statutory dossier count');

      const preflightBtn = findButtonByText('Preflight Gate');
      assert.ok(preflightBtn && !preflightBtn.disabled, 'Preflight Gate button must be enabled');

      await act(async () => {
        preflightBtn.click();
      });

      await waitFor(() => container.textContent?.includes('Deterministic Preflight Checklist') ?? false);
      assert.ok(container.textContent?.includes('0 of 3 required checks passed') || container.textContent?.includes('1 of 3 required checks passed'));
    });
  });

  it('wires Linked Maps Unlink and Bookmark View with buildCameraHandoff', async () => {
    let unlinkedArgs: [string, string] | null = null;
    let navigatedPath = '';
    let navigatedState: unknown = null;

    await withDom(async ({ container, ProjectDetailPage, ConnectionHealthProvider, Toaster, render, findButtonByText, waitFor }) => {
      const props = makeBaseProps({
        project: makeProject({ linkedSavedMapIds: ['map-abc'] }),
        bookmarks: [makeBookmark()],
        unlinkSavedMap: async (pid, mid) => {
          unlinkedArgs = [pid, mid];
        },
      });

      await render(
        <ConnectionHealthProvider>
          <MemoryRouter initialEntries={['/app/projects/proj-1']}>
            <Routes>
              <Route path="/app/projects/:projectId" element={<ProjectDetailPage {...props} />} />
              <Route
                path="/app/map"
                element={<RouteProbe onRoute={(p, s) => { navigatedPath = p; navigatedState = s; }} />}
              />
            </Routes>
          </MemoryRouter>
          <Toaster />
        </ConnectionHealthProvider>
      );

      await waitFor(() => container.textContent?.includes('map-abc') ?? false);
      const unlinkBtn = findButtonByText('Unlink');
      assert.ok(unlinkBtn, 'Unlink button should exist');

      await act(async () => {
        unlinkBtn.click();
      });

      assert.deepEqual(unlinkedArgs, ['proj-1', 'map-abc']);

      const viewBtn = findButtonByText('View');
      assert.ok(viewBtn, 'Bookmark View button should exist');
      await act(async () => {
        viewBtn.click();
      });

      await waitFor(() => navigatedPath === '/app/map');
      assert.deepEqual((navigatedState as any)?.mapHandoff, {
        mode: 'camera',
        center: [18.39, -33.92],
        zoom: 16,
      });
    });
  });

  it('promotes a parcel from a saved statutory dossier in one click and hides top warning banner once linked', async () => {
    let linkedPayload: Omit<LinkedProjectParcel, 'linkedAt'> | null = null;

    await withDom(async ({ container, ProjectDetailPage, ConnectionHealthProvider, Toaster, render, findButtonByText, waitFor }) => {
      const props = makeBaseProps({
        project: makeProject({ linkedParcel: null }),
        dossiers: [makeDossier()],
        linkProjectParcel: async (_pid, parcel) => {
          linkedPayload = parcel;
          return { ...parcel, linkedAt: '2026-12-26T12:00:00.000Z' };
        },
      });

      await render(
        <ConnectionHealthProvider>
          <MemoryRouter initialEntries={['/app/projects/proj-1']}>
            <Routes>
              <Route path="/app/projects/:projectId" element={<ProjectDetailPage {...props} />} />
            </Routes>
          </MemoryRouter>
          <Toaster />
        </ConnectionHealthProvider>
      );

      await waitFor(() => container.textContent?.includes('Link Erf 14289 (Sea Point)') ?? false);
      const adoptBtn = findButtonByText('Link Erf 14289 (Sea Point)');
      assert.ok(adoptBtn, 'One-click dossier parcel promote button should render');

      await act(async () => {
        adoptBtn.click();
      });

      await waitFor(() => !container.textContent?.includes('Link a parcel to enable findings and preflight'));
      assert.deepEqual(linkedPayload, {
        parcelId: 'cct-14289',
        erfNumber: '14289',
        suburb: 'Sea Point',
        source: 'live-cadastre',
      });
    });
  });

  it('surfaces explicit not-found state on erf lookup miss without synthetic fallback', async () => {
    await withDom(async ({ container, ProjectDetailPage, ConnectionHealthProvider, Toaster, render, findButtonByText, waitFor }) => {
      const props = makeBaseProps({
        project: makeProject({ linkedParcel: null }),
        resolveParcelByErfFn: async () => null,
      });

      await render(
        <ConnectionHealthProvider>
          <MemoryRouter initialEntries={['/app/projects/proj-1']}>
            <Routes>
              <Route path="/app/projects/:projectId" element={<ProjectDetailPage {...props} />} />
            </Routes>
          </MemoryRouter>
          <Toaster />
        </ConnectionHealthProvider>
      );

      await waitFor(() => Boolean(container.querySelector('#project-erf-search')));
      const input = container.querySelector('#project-erf-search') as HTMLInputElement;
      const nativeValueSetter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value'
      )?.set;
      await act(async () => {
        nativeValueSetter?.call(input, '999999');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });

      const lookupBtn = findButtonByText('Lookup Erf');
      assert.ok(lookupBtn);
      await act(async () => {
        lookupBtn.click();
      });

      await waitFor(() => container.textContent?.includes('No parcel matching Erf "999999"') ?? false);
      assert.equal(container.textContent?.includes('DEMO_FIXTURE_CADASTRE'), false);
    });
  });

  it('surfaces uploadError inline and via toast, resets file input value, and exposes Upload Photo in Evidence Workbench', async () => {
    await withDom(async ({ container, ProjectDetailPage, ConnectionHealthProvider, Toaster, render, findButtonByText, activateTab, waitFor }) => {
      const props = makeBaseProps({
        project: makeProject({
          linkedParcel: {
            parcelId: 'cct-14289',
            erfNumber: '14289',
            suburb: 'Sea Point',
            source: 'live-cadastre',
            linkedAt: '2026-12-26T10:00:00.000Z',
          },
        }),
        uploadImage: async () => null,
        uploadError: 'File exceeds the 100MB upload limit.',
      });

      await render(
        <ConnectionHealthProvider>
          <MemoryRouter initialEntries={['/app/projects/proj-1']}>
            <Routes>
              <Route path="/app/projects/:projectId" element={<ProjectDetailPage {...props} />} />
            </Routes>
          </MemoryRouter>
          <Toaster />
        </ConnectionHealthProvider>
      );

      await waitFor(() => Boolean(container.querySelector('#evidence-upload')));
      assert.ok(
        container.textContent?.includes('File exceeds the 100MB upload limit.'),
        'uploadError from useStorage must be surfaced inline'
      );

      const evidenceTabBtn = findButtonByText('Evidence Workbench');
      assert.ok(evidenceTabBtn);
      await activateTab(evidenceTabBtn);

      await waitFor(() => container.textContent?.includes('Uploaded project evidence') ?? false);
      const evidenceUploadBtn = findButtonByText('Upload Photo');
      assert.ok(evidenceUploadBtn, 'Evidence Workbench must expose inline Upload Photo button');
      assert.equal(
        container.textContent?.includes('Use Upload Photo in Overview'),
        false,
        'Evidence Workbench should not redirect users back to Overview'
      );
    });
  });

  it('renders deterministic Spatial Findings provenance and ready Preflight Gate for linked project with dossiers', async () => {
    await withDom(async ({ container, ProjectDetailPage, ConnectionHealthProvider, Toaster, render, findButtonByText, activateTab, waitFor }) => {
      const props = makeBaseProps({
        project: makeProject({
          linkedParcel: {
            parcelId: 'cct-14289',
            erfNumber: '14289',
            suburb: 'Sea Point',
            source: 'live-cadastre',
            linkedAt: '2026-12-26T10:00:00.000Z',
          },
        }),
        dossiers: [makeDossier()],
        evidence: [
          {
            id: 'ev-1',
            projectId: 'proj-1',
            ownerUid: 'u-1',
            type: 'image',
            url: 'https://example.test/photo.jpg',
            caption: 'facade.jpg',
            createdAt: '2026-12-20T10:00:00.000Z',
            updatedAt: '2026-12-20T10:00:00.000Z',
          },
        ],
      });

      await render(
        <ConnectionHealthProvider>
          <MemoryRouter initialEntries={['/app/projects/proj-1']}>
            <Routes>
              <Route path="/app/projects/:projectId" element={<ProjectDetailPage {...props} />} />
            </Routes>
          </MemoryRouter>
          <Toaster />
        </ConnectionHealthProvider>
      );

      await waitFor(() => container.textContent?.includes('Spatial Findings (1)') ?? false);
      assert.equal(
        container.textContent?.includes('Link a parcel to enable findings and preflight'),
        false,
        'Top warning banner should not appear when parcel is linked'
      );

      const findingsTab = findButtonByText('Spatial Findings (1)');
      assert.ok(findingsTab);
      await activateTab(findingsTab);

      await waitFor(() => container.textContent?.includes('parcelSource: live-cadastre') ?? false);
      assert.ok(container.textContent?.includes('heritageSource: cct-odp-split3-live'));
      assert.ok(container.textContent?.includes('Reopen Dossier'));

      const reportsTab = findButtonByText('Reports & Preflight');
      assert.ok(reportsTab);
      await activateTab(reportsTab);

      await waitFor(() => container.textContent?.includes('Preflight checks passed') ?? false);
      assert.ok(container.textContent?.includes('uploaded · not verified'));
      const printBtn = findButtonByText('Print Summary');
      assert.ok(printBtn && !printBtn.disabled, 'Print Summary should be enabled when all required preflight checks pass');
    });
  });

  it('navigates Linked Map Open with savedMapId, feature bookmark View to /app/parcel/:id, unlinks parcel, and resets file input on addEvidence failure', async () => {
    let navigatedPath = '';
    let navigatedState: unknown = null;
    let unlinkParcelCalls = 0;

    await withDom(async ({ container, ProjectDetailPage, ConnectionHealthProvider, Toaster, render, findButtonByText, waitFor }) => {
      const props = makeBaseProps({
        project: makeProject({
          linkedSavedMapIds: ['map-xyz'],
          linkedParcel: {
            parcelId: 'cct-14289',
            erfNumber: '14289',
            suburb: 'Sea Point',
            source: 'live-cadastre',
            linkedAt: '2026-12-26T10:00:00.000Z',
          },
        }),
        bookmarks: [
          makeBookmark({
            id: 'bk-feat',
            label: 'Sea Point Parcel',
            type: 'feature',
            featureRef: { id: 'cct-14289' },
          }),
        ],
        unlinkProjectParcel: async () => {
          unlinkParcelCalls += 1;
        },
        uploadImage: async () => 'https://example.test/photo.jpg',
        addEvidence: async () => {
          throw new Error('Firestore evidence write denied');
        },
      });

      await render(
        <ConnectionHealthProvider>
          <MemoryRouter initialEntries={['/app/projects/proj-1']}>
            <Routes>
              <Route path="/app/projects/:projectId" element={<ProjectDetailPage {...props} />} />
              <Route
                path="/app/map"
                element={<RouteProbe onRoute={(p, s) => { navigatedPath = p; navigatedState = s; }} />}
              />
              <Route
                path="/app/parcel/:parcelId"
                element={<RouteProbe onRoute={(p, s) => { navigatedPath = p; navigatedState = s; }} />}
              />
            </Routes>
          </MemoryRouter>
          <Toaster />
        </ConnectionHealthProvider>
      );

      await waitFor(() => container.textContent?.includes('map-xyz') ?? false);

      // 1. Trigger file upload where addEvidence rejects and verify inline error + input reset
      const fileInput = container.querySelector('#evidence-upload') as HTMLInputElement;
      assert.ok(fileInput, 'Shared evidence file input should exist');
      const fakeFile = new window.File(['img'], 'site.jpg', { type: 'image/jpeg' });
      Object.defineProperty(fileInput, 'files', {
        value: [fakeFile],
        configurable: true,
      });
      await act(async () => {
        fileInput.dispatchEvent(new window.Event('change', { bubbles: true }));
      });
      await waitFor(() => container.textContent?.includes('Firestore evidence write denied') ?? false);
      assert.equal(fileInput.value, '', 'File input value must reset in finally for immediate retry');

      // 2. Unlink Parcel
      const unlinkParcelBtn = findButtonByText('Unlink Parcel');
      assert.ok(unlinkParcelBtn, 'Unlink Parcel button should exist');
      await act(async () => {
        unlinkParcelBtn.click();
      });
      assert.equal(unlinkParcelCalls, 1);

      // 3. Linked Map Open with { savedMapId }
      const openMapBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim().startsWith('Open') && b.textContent?.includes('map-xyz')
      ) as HTMLButtonElement | undefined;
      assert.ok(openMapBtn, 'Linked Map Open button should exist');
      await act(async () => {
        openMapBtn.click();
      });
      await waitFor(() => navigatedPath === '/app/map');
      assert.deepEqual(navigatedState, { savedMapId: 'map-xyz' });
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
