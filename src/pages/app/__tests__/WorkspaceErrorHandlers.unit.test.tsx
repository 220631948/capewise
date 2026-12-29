/**
 * ============================================================
 * FILE: src/pages/app/__tests__/WorkspaceErrorHandlers.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying in-place retry handlers on workspace pages
 *   (ProjectsPage, DashboardPage, BookmarksPage, SavedMapsPage),
 *   retryTick refetching on ParcelDetailPage, and failed badge +
 *   Run Validations toast feedback on DataStatusDashboard.
 *
 * RESPONSIBILITIES:
 *   - Verify ProjectsPage ErrorState Retry invokes fetchProjects
 *   - Verify DashboardPage ErrorState Retry invokes fetchProjects
 *   - Verify BookmarksPage ErrorState Retry invokes fetchBookmarks
 *   - Verify SavedMapsPage ErrorState Retry invokes fetchSavedMaps
 *   - Verify ParcelDetailPage ErrorState Retry triggers in-place refetch via retryTick
 *   - Verify DataStatusDashboard renders Failed badge and wires Run Validations toast
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - withDom JSDOM + React 19 createRoot + act test harness
 *   - MemoryRouter / AuthContext / CompareContext / Toaster wrappers
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - ProjectsPage, DashboardPage, BookmarksPage, SavedMapsPage,
 *     ParcelDetailPage, DataStatusDashboard, Toaster, useToast
 *
 * DATA FLOW:
 *   Input:  Injected failing hooks / fetchers + DOM clicks on Retry / Run Validations
 *   Output: Verified refetch calls, status badge rendering, and toast notifications
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created to cover workspace error handlers and DataStatusDashboard fixes.
 *   - 2026-12-24: Bind JSDOM EventTarget, pre-import lazy Toast module, stub globalThis.fetch,
 *     and add bounded waitFor polling for deterministic CI execution.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { User } from 'firebase/auth';
import type { useProjects } from '@/hooks/useProjects';
import type { useBookmarks } from '@/hooks/useBookmarks';
import type { useSavedMaps } from '@/hooks/useSavedMaps';
import { AuthContext } from '@/contexts/AuthContext';
import { CompareProvider } from '@/contexts/CompareContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import { EnvironmentalProvider } from '@/contexts/EnvironmentalContext';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { Toaster } from '@/components/ui/Toaster';
import { useToast } from '@/components/ui/useToast';
import type { getLiveErfRecordById } from '@/source_connectors/cctOpenDataClient';
import { ProjectsPage } from '../ProjectsPage';
import { DashboardPage } from '../DashboardPage';
import { BookmarksPage } from '../BookmarksPage';
import { SavedMapsPage } from '../SavedMapsPage';
import { ParcelDetailPage } from '../ParcelDetailPage';
import { DataStatusDashboard } from '../DataStatusDashboard';

function makeAuthValue() {
  return {
    user: null,
    claims: null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({} as User),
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

interface DomHarness {
  doc: Document;
  container: HTMLElement;
  render: (element: React.ReactElement) => Promise<void>;
  findButtonByText: (text: string) => HTMLButtonElement | null;
  waitFor: (predicate: () => boolean, timeoutMs?: number) => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>, url = 'http://localhost/app/projects'): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    ResizeObserver: g.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: g.fetch,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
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
  g.IS_REACT_ACT_ENVIRONMENT = true;
  // Prevent background hooks (e.g. GeminiService inside ParcelDetailPage) from making real HTTP requests.
  g.fetch = async () =>
    new Response(JSON.stringify({ error: 'stubbed in unit test' }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    });

  // Pre-load the lazy Toast module used by Toaster so Suspense resolves deterministically under CI load.
  await import('@/components/ui/Toast');

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  let clearToasts: (() => void) | null = null;
  function ToastCleaner() {
    const { dismiss } = useToast();
    clearToasts = () => dismiss();
    return null;
  }

  const h: DomHarness = {
    doc: dom.window.document,
    container,
    render: async (element) => {
      await act(async () => {
        root.render(
          <AuthContext.Provider value={makeAuthValue()}>
            <ConnectionHealthProvider>
              <EnvironmentalProvider>
                <WorkspaceProvider>
                  <CompareProvider>
                    <ToastCleaner />
                    {element}
                    <Toaster />
                  </CompareProvider>
                </WorkspaceProvider>
              </EnvironmentalProvider>
            </ConnectionHealthProvider>
          </AuthContext.Provider>
        );
      });
    },
    findButtonByText: (text) => {
      const buttons = Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[];
      return buttons.find((b) => b.textContent?.includes(text)) ?? null;
    },
    waitFor: async (predicate, timeoutMs = 2000) => {
      const deadline = Date.now() + timeoutMs;
      while (!predicate() && Date.now() < deadline) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });
      }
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
    await act(async () => {
      root.unmount();
    });
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.HTMLElement = prev.HTMLElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MutationObserver = prev.MutationObserver;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.ResizeObserver = prev.ResizeObserver;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    g.fetch = prev.fetch;
    dom.window.close();
  }
}

describe('Workspace page ErrorState onRetry handlers', () => {
  it('ProjectsPage invokes fetchProjects when Retry is clicked', async () => {
    let fetchCalls = 0;
    const failingProjectsHook: typeof useProjects = () => ({
      projects: [],
      isLoading: false,
      error: 'Firestore projects unavailable',
      fetchProjects: async () => {
        fetchCalls += 1;
      },
      createProject: async () => '00000000-0000-0000-0000-000000000001' as const,
      updateProject: async () => {},
      deleteProject: async () => {},
      linkSavedMap: async () => {},
      unlinkSavedMap: async () => {},
      linkProjectParcel: async (_projectId, parcel) => ({
        ...parcel,
        linkedAt: parcel.linkedAt ?? '2026-12-26T00:00:00.000Z',
      }),
      unlinkProjectParcel: async () => {},
    });

    await withDom(async (h) => {
      await h.render(
        <MemoryRouter initialEntries={['/app/projects']}>
          <ProjectsPage projectsHook={failingProjectsHook} />
        </MemoryRouter>
      );

      assert.ok(h.container.textContent?.includes('Failed to load projects'));
      const retryBtn = h.findButtonByText('Retry');
      assert.ok(retryBtn, 'ProjectsPage ErrorState should render Retry button');

      await act(async () => {
        retryBtn.click();
      });
      assert.equal(fetchCalls, 1);
    });
  });

  it('DashboardPage invokes fetchProjects when Retry is clicked', async () => {
    let fetchCalls = 0;
    const failingProjectsHook: typeof useProjects = () => ({
      projects: [],
      isLoading: false,
      error: 'Dashboard data failed to load',
      fetchProjects: async () => {
        fetchCalls += 1;
      },
      createProject: async () => '00000000-0000-0000-0000-000000000002' as const,
      updateProject: async () => {},
      deleteProject: async () => {},
      linkSavedMap: async () => {},
      unlinkSavedMap: async () => {},
      linkProjectParcel: async (_projectId, parcel) => ({
        ...parcel,
        linkedAt: parcel.linkedAt ?? '2026-12-26T00:00:00.000Z',
      }),
      unlinkProjectParcel: async () => {},
    });

    await withDom(async (h) => {
      await h.render(
        <MemoryRouter initialEntries={['/app/dashboard']}>
          <DashboardPage projectsHook={failingProjectsHook} />
        </MemoryRouter>
      );

      assert.ok(h.container.textContent?.includes('Failed to load dashboard'));
      const retryBtn = h.findButtonByText('Retry');
      assert.ok(retryBtn, 'DashboardPage ErrorState should render Retry button');

      await act(async () => {
        retryBtn.click();
      });
      assert.equal(fetchCalls, 1);
    });
  });

  it('BookmarksPage invokes fetchBookmarks when Retry is clicked', async () => {
    let fetchCalls = 0;
    const failingBookmarksHook: typeof useBookmarks = () => ({
      bookmarks: [],
      isLoading: false,
      error: 'Bookmarks query timed out',
      fetchBookmarks: async () => {
        fetchCalls += 1;
      },
      createBookmark: async () => 'b-1',
      createBookmarksBatch: async () => [],
      updateBookmark: async () => {},
      deleteBookmark: async () => {},
    });

    await withDom(async (h) => {
      await h.render(
        <MemoryRouter initialEntries={['/app/bookmarks']}>
          <BookmarksPage bookmarksHook={failingBookmarksHook} />
        </MemoryRouter>
      );

      assert.ok(h.container.textContent?.includes('Failed to load bookmarks'));
      const retryBtn = h.findButtonByText('Retry');
      assert.ok(retryBtn, 'BookmarksPage ErrorState should render Retry button');

      await act(async () => {
        retryBtn.click();
      });
      assert.equal(fetchCalls, 1);
    });
  });

  it('SavedMapsPage invokes fetchSavedMaps when Retry is clicked', async () => {
    let fetchCalls = 0;
    const failingSavedMapsHook: typeof useSavedMaps = () => ({
      savedMaps: [],
      isLoading: false,
      error: 'Saved maps collection unreachable',
      fetchSavedMaps: async () => {
        fetchCalls += 1;
      },
      createSavedMap: async () => '00000000-0000-0000-0000-000000000003' as const,
      updateSavedMap: async () => {},
      deleteSavedMap: async () => {},
    });

    await withDom(async (h) => {
      await h.render(
        <MemoryRouter initialEntries={['/app/saved-maps']}>
          <SavedMapsPage savedMapsHook={failingSavedMapsHook} />
        </MemoryRouter>
      );

      assert.ok(h.container.textContent?.includes("Couldn't load saved maps"));
      const retryBtn = h.findButtonByText('Retry');
      assert.ok(retryBtn, 'SavedMapsPage ErrorState should render Retry button');

      await act(async () => {
        retryBtn.click();
      });
      assert.equal(fetchCalls, 1);
    });
  });
});

describe('ParcelDetailPage retryTick refetch', () => {
  it('re-invokes parcel lookup in place via retryTick without reloading the page', async () => {
    let attempts = 0;
    const mockFetchParcelById: typeof getLiveErfRecordById = async (id: string) => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('Upstream 503');
      }
      return {
        id: `cct-${id}`,
        erfNumber: '104958',
        address: '123 Main Rd, Sea Point',
        allotmentArea: 'Cape Town',
        zoning: 'GR2',
        properties: { SHAPE_Area: 450, OFFICIAL_VALUE: 4500000 },
        provenance: {
          sourceName: 'City of Cape Town',
          verificationStatus: 'verified-source-record',
        },
      } as unknown as Awaited<ReturnType<typeof getLiveErfRecordById>>;
    };

    await withDom(async (h) => {
      await h.render(
        <MemoryRouter initialEntries={['/app/parcel/cct-104958']}>
          <Routes>
            <Route
              path="/app/parcel/:parcelId"
              element={<ParcelDetailPage fetchParcelById={mockFetchParcelById} />}
            />
          </Routes>
        </MemoryRouter>
      );

      await h.waitFor(() => Boolean(h.container.textContent?.includes('Data Acquisition Failed')));
      assert.equal(attempts, 1);
      assert.ok(h.container.textContent?.includes('Data Acquisition Failed'));

      const retryBtn = h.findButtonByText('Retry');
      assert.ok(retryBtn, 'ParcelDetailPage ErrorState should render Retry button');

      await act(async () => {
        retryBtn.click();
      });

      await h.waitFor(() => attempts === 2 && Boolean(h.container.textContent?.includes('104958')));
      assert.equal(attempts, 2, 'clicking Retry should re-run parcel lookup via retryTick');
      assert.ok(
        h.container.textContent?.includes('104958'),
        'successful retry should render loaded parcel details'
      );
    }, 'http://localhost/app/parcel/cct-104958');
  });
});

describe('DataStatusDashboard live health probes and tile recomputation', () => {
  it('runs live /api/health and /api/admin/source-health probes, renders Failed badge, and shows error banner with retry on failure', async () => {
    const requestedUrls: string[] = [];
    const seenHeaders: Record<string, string | null> = {};
    let probeShouldFail = true;

    await withDom(async (h) => {
      const g = globalThis as Record<string, unknown>;
      g.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        requestedUrls.push(url);
        const headers = new Headers(init?.headers);
        seenHeaders[url] = headers.get('Authorization');

        if (url === '/api/health') {
          return new Response(
            JSON.stringify({ status: 'ok', timestamp: '2026-12-29T12:00:00.000Z', mode: 'test', hasAdmin: true }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }

        if (url === '/api/admin/source-health') {
          if (probeShouldFail) {
            return new Response(
              JSON.stringify({ error: 'Upstream probe worker unavailable' }),
              { status: 503, headers: { 'content-type': 'application/json' } }
            );
          }
          return new Response(
            JSON.stringify({
              checkedAt: '2026-12-29T12:00:05.000Z',
              sources: [
                {
                  id: 'cct_land_parcels',
                  name: 'City of Cape Town Land Parcels',
                  type: 'live',
                  status: 'healthy',
                  httpStatus: 200,
                  latencyMs: 42,
                  lastValidation: '2026-12-29T12:00:05.000Z',
                  message: 'HTTP 200 (42ms)',
                },
                {
                  id: 'openaerialmap',
                  name: 'OpenAerialMap Community Index',
                  type: 'live',
                  status: 'failed',
                  httpStatus: 503,
                  latencyMs: 120,
                  lastValidation: '2026-12-29T12:00:05.000Z',
                  message: 'Upstream returned HTTP 503',
                },
                {
                  id: 'deeds_registration',
                  name: 'Deeds Office Registration',
                  type: 'metadata-only',
                  status: 'unprobed',
                  httpStatus: null,
                  latencyMs: null,
                  lastValidation: null,
                  message: 'Integration pending — not probed.',
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }

        if (url === '/api/recompute-tiles') {
          return new Response(
            JSON.stringify({
              success: false,
              code: 'TILE_PIPELINE_NOT_IMPLEMENTED',
              message: 'Vector tile recomputation pipeline is not yet implemented on this server.',
            }),
            { status: 501, headers: { 'content-type': 'application/json' } }
          );
        }

        return new Response(JSON.stringify({ error: 'unexpected route' }), { status: 404 });
      };

      const adminAuth = {
        ...makeAuthValue(),
        user: { uid: 'admin-1', getIdToken: async () => 'admin-jwt-token' } as unknown as User,
        claims: { role: 'tenant_admin', tenantId: 'tenant-verified-1' },
      };

      await h.render(
        <AuthContext.Provider value={adminAuth}>
          <MemoryRouter initialEntries={['/app/data-status']}>
            <DataStatusDashboard />
          </MemoryRouter>
        </AuthContext.Provider>
      );

      // Initially unprobed, not fabricated healthy/failed
      assert.ok(h.container.textContent?.includes('Not probed'));

      // 1. Failing probe shows error alert with Retry and does not mutate timestamps
      const runBtn = h.findButtonByText('Run Validations');
      assert.ok(runBtn, 'expected Run Validations button');

      await act(async () => {
        runBtn.click();
      });

      await h.waitFor(() => Boolean(h.container.querySelector('[role="alert"]')));
      assert.ok(h.container.textContent?.includes('Live source health probe failed'));
      assert.equal(seenHeaders['/api/admin/source-health'], 'Bearer admin-jwt-token');
      assert.ok(h.container.textContent?.includes('Not probed'));

      // 2. Retry succeeds and updates live sources + renders Failed badge for openaerialmap
      probeShouldFail = false;
      const retryBtn = h.findButtonByText('Retry');
      assert.ok(retryBtn, 'expected Retry button in error banner');

      await act(async () => {
        retryBtn.click();
      });

      await h.waitFor(() =>
        Array.from(h.doc.querySelectorAll('span')).some(
          (el) => el.textContent?.trim() === 'Failed' && el.className.includes('text-state-error')
        )
      );

      const failedBadge = Array.from(h.doc.querySelectorAll('span')).find(
        (el) => el.textContent?.trim() === 'Failed' && el.className.includes('text-state-error')
      );
      assert.ok(failedBadge, 'expected Failed badge with text-state-error class for failed live source');
      assert.ok(failedBadge.querySelector('svg'), 'expected AlertCircle icon inside Failed badge');
      assert.ok(requestedUrls.includes('/api/health'), 'expected live GET /api/health call');
      assert.ok(requestedUrls.includes('/api/admin/source-health'), 'expected live GET /api/admin/source-health call');

      // 3. Tile recomputation sends Bearer token and reflects HTTP 501 honestly
      const recomputeBtn = h.findButtonByText('Recompute wcgp_cadastre tiles');
      assert.ok(recomputeBtn, 'expected Recompute tiles button');

      await act(async () => {
        recomputeBtn.click();
      });

      await h.waitFor(() => Boolean(h.container.textContent?.includes('Tile recomputation pipeline not implemented')));
      assert.equal(seenHeaders['/api/recompute-tiles'], 'Bearer admin-jwt-token');
    }, 'http://localhost/app/data-status');
  });
});
