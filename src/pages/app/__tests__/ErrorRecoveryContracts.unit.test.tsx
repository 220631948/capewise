/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ErrorRecoveryContracts.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying shared error primitives and retry contracts
 *   across DashboardPage, ProjectsPage, BookmarksPage, SavedMapsPage,
 *   useProjects, BillingPlansTab, and ImportPage.
 *
 * RESPONSIBILITIES:
 *   - Verify DashboardPage, ProjectsPage, BookmarksPage, and SavedMapsPage
 *     render CollectionStateView ErrorState with working Retry callbacks
 *   - Verify DashboardPage and ProjectsPage project creation failures show
 *     destructive toasts and inline role="alert", preserve user input, and
 *     block duplicate submissions while pending
 *   - Verify useProjects.createProject propagates setDoc persistence errors
 *   - Verify BillingPlansTab isolates /api/billing/invoices errors from
 *     loaded subscription details and recovers on Retry
 *   - Verify ImportPage polling timeout and network errors show error badges
 *     and Resume status check without re-submitting POST /api/import/csv
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for workspace error recovery contracts.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot + act test harness
 *   - Mocked hook overrides and globalThis.fetch interceptors
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom
 *   - react, react-dom/client, react-router
 *   - DashboardPage, ProjectsPage, BookmarksPage, SavedMapsPage, BillingPlansTab, ImportPage
 *
 * DATA FLOW:
 *   Input: Mocked error states, failing mutations, non-OK HTTP responses
 *   Output: DOM assertions on role="alert", Retry/Resume buttons, toasts, and fetch calls
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Wrapped ImportPage in stub AuthContext.Provider in subtests 9 and 10.
 *   - 2026-12-24: Initial unit test suite for all six workspace error recovery surfaces.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/pages/app/__tests__/ErrorRecoveryContracts.unit.test.tsx`.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter } from 'react-router';
import { CompareProvider } from '@/contexts/CompareContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import { useToast } from '@/components/ui/useToast';
import type { useProjects } from '@/hooks/useProjects';
import type { useBookmarks } from '@/hooks/useBookmarks';
import type { useSavedMaps } from '@/hooks/useSavedMaps';

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(url = 'http://localhost/app/projects'): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    HTMLInputElement: g.HTMLInputElement,
    HTMLFormElement: g.HTMLFormElement,
    HTMLButtonElement: g.HTMLButtonElement,
    Node: g.Node,
    EventTarget: g.EventTarget,
    MutationObserver: g.MutationObserver,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    File: g.File,
    FileReader: g.FileReader,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    ResizeObserver: g.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.MutationObserver = dom.window.MutationObserver;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.File = dom.window.File;
  g.FileReader = dom.window.FileReader;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  g.ResizeObserver = class ResizeObserver {
    observe() {}
    unmount() {}
    unobserve() {}
    disconnect() {}
  };
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.localStorage = prev.localStorage;
      g.HTMLElement = prev.HTMLElement;
      g.Element = prev.Element;
      g.HTMLInputElement = prev.HTMLInputElement;
      g.HTMLFormElement = prev.HTMLFormElement;
      g.HTMLButtonElement = prev.HTMLButtonElement;
      g.Node = prev.Node;
      g.EventTarget = prev.EventTarget;
      g.MutationObserver = prev.MutationObserver;
      g.Event = prev.Event;
      g.CustomEvent = prev.CustomEvent;
      g.MouseEvent = prev.MouseEvent;
      g.KeyboardEvent = prev.KeyboardEvent;
      g.File = prev.File;
      g.FileReader = prev.FileReader;
      g.getComputedStyle = prev.getComputedStyle;
      g.requestAnimationFrame = prev.requestAnimationFrame;
      g.cancelAnimationFrame = prev.cancelAnimationFrame;
      g.ResizeObserver = prev.ResizeObserver;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

function setInputValue(dom: JSDOM, input: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!;
  nativeSetter.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

function makeMockProjectsHook(overrides: Partial<ReturnType<typeof useProjects>> = {}): typeof useProjects {
  return () => ({
    projects: [],
    isLoading: false,
    error: null,
    fetchProjects: async () => {},
    createProject: async () => '00000000-0000-0000-0000-000000000001' as `${string}-${string}-${string}-${string}-${string}`,
    updateProject: async () => {},
    deleteProject: async () => {},
    linkSavedMap: async () => {},
    unlinkSavedMap: async () => {},
    linkProjectParcel: async (_projectId, parcel) => ({
      ...parcel,
      linkedAt: parcel.linkedAt ?? '2026-12-26T00:00:00.000Z',
    }),
    unlinkProjectParcel: async () => {},
    ...overrides,
  });
}

function makeMockBookmarksHook(overrides: Partial<ReturnType<typeof useBookmarks>> = {}): typeof useBookmarks {
  return () => ({
    bookmarks: [],
    isLoading: false,
    error: null,
    fetchBookmarks: async () => {},
    createBookmark: async () => 'bm-1',
    createBookmarksBatch: async () => [],
    updateBookmark: async () => {},
    deleteBookmark: async () => {},
    ...overrides,
  });
}

function makeMockSavedMapsHook(overrides: Partial<ReturnType<typeof useSavedMaps>> = {}): typeof useSavedMaps {
  return () => ({
    savedMaps: [],
    isLoading: false,
    error: null,
    fetchSavedMaps: async () => {},
    createSavedMap: async () => '00000000-0000-0000-0000-000000000002' as `${string}-${string}-${string}-${string}-${string}`,
    updateSavedMap: async () => {},
    deleteSavedMap: async () => {},
    ...overrides,
  });
}

function ToastObserver({
  onToasts,
}: {
  onToasts: (toasts: Array<{ title?: React.ReactNode; description?: React.ReactNode; variant?: string }>) => void;
}) {
  const { toasts } = useToast();
  onToasts(toasts as Array<{ title?: React.ReactNode; description?: React.ReactNode; variant?: string }>);
  return null;
}

describe('Workspace error recovery contracts', () => {
  let env: DomEnv | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;
  let restoreFetch: (() => void) | null = null;

  afterEach(async () => {
    if (unmountRoot) {
      await unmountRoot();
      unmountRoot = null;
    }
    if (restoreFetch) {
      restoreFetch();
      restoreFetch = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }
  });

  it('DashboardPage renders CollectionStateView ErrorState with Retry wired to fetchProjects', async () => {
    env = setupDom('http://localhost/app/dashboard');
    const { DashboardPage } = await import('../DashboardPage');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let retried = 0;
    const mockHook = makeMockProjectsHook({
      error: 'Dashboard Firestore timeout',
      fetchProjects: async () => {
        retried += 1;
      },
    });

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/dashboard']}>
          <DashboardPage useProjectsHook={mockHook} />
        </MemoryRouter>,
      );
    });

    const alertEl = env.container.querySelector('[role="alert"]');
    assert.ok(alertEl, 'expected ErrorState role="alert"');
    assert.ok(alertEl.textContent?.includes('Dashboard Firestore timeout'));

    const retryBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry'),
    );
    assert.ok(retryBtn, 'expected Retry button on DashboardPage error state');

    await act(async () => {
      retryBtn.click();
    });

    assert.equal(retried, 1, 'clicking Retry should invoke fetchProjects');
  });

  it('ProjectsPage renders CollectionStateView ErrorState with Retry wired to fetchProjects', async () => {
    env = setupDom('http://localhost/app/projects');
    const { ProjectsPage } = await import('../ProjectsPage');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let retried = 0;
    const mockHook = makeMockProjectsHook({
      error: 'Projects index unavailable',
      fetchProjects: async () => {
        retried += 1;
      },
    });

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/projects']}>
          <ProjectsPage useProjectsHook={mockHook} />
        </MemoryRouter>,
      );
    });

    const alertEl = env.container.querySelector('[role="alert"]');
    assert.ok(alertEl, 'expected ErrorState role="alert"');
    assert.ok(alertEl.textContent?.includes('Projects index unavailable'));

    const retryBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry'),
    );
    assert.ok(retryBtn, 'expected Retry button on ProjectsPage error state');

    await act(async () => {
      retryBtn.click();
    });

    assert.equal(retried, 1, 'clicking Retry should invoke fetchProjects');
  });

  it('BookmarksPage renders CollectionStateView ErrorState with Retry wired to fetchBookmarks', async () => {
    env = setupDom('http://localhost/app/bookmarks');
    const { BookmarksPage } = await import('../BookmarksPage');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let retried = 0;
    const mockHook = makeMockBookmarksHook({
      error: 'Bookmarks query failed',
      fetchBookmarks: async () => {
        retried += 1;
      },
    });

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/bookmarks']}>
          <CompareProvider>
            <BookmarksPage useBookmarksHook={mockHook} />
          </CompareProvider>
        </MemoryRouter>,
      );
    });

    const alertEl = env.container.querySelector('[role="alert"]');
    assert.ok(alertEl, 'expected ErrorState role="alert"');
    assert.ok(alertEl.textContent?.includes('Bookmarks query failed'));

    const retryBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry'),
    );
    assert.ok(retryBtn, 'expected Retry button on BookmarksPage error state');

    await act(async () => {
      retryBtn.click();
    });

    assert.equal(retried, 1, 'clicking Retry should invoke fetchBookmarks');
  });

  it('SavedMapsPage renders CollectionStateView ErrorState with Retry wired to fetchSavedMaps', async () => {
    env = setupDom('http://localhost/app/saved-maps');
    const { SavedMapsPage } = await import('../SavedMapsPage');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let retried = 0;
    const mockHook = makeMockSavedMapsHook({
      error: 'Saved maps offline',
      fetchSavedMaps: async () => {
        retried += 1;
      },
    });

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/saved-maps']}>
          <ConnectionHealthProvider>
            <CompareProvider>
              <SavedMapsPage useSavedMapsHook={mockHook} />
            </CompareProvider>
          </ConnectionHealthProvider>
        </MemoryRouter>,
      );
    });

    const alertEl = env.container.querySelector('[role="alert"]');
    assert.ok(alertEl, 'expected ErrorState role="alert"');
    assert.ok(alertEl.textContent?.includes('Saved maps offline'));

    const retryBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry'),
    );
    assert.ok(retryBtn, 'expected Retry button on SavedMapsPage error state');

    await act(async () => {
      retryBtn.click();
    });

    assert.equal(retried, 1, 'clicking Retry should invoke fetchSavedMaps');
  });

  it('ProjectsPage surfaces destructive toast + inline alert on create failure, preserves title, and blocks duplicate submissions', async () => {
    env = setupDom('http://localhost/app/projects');
    const { ProjectsPage } = await import('../ProjectsPage');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let latestToasts: Array<{ title?: React.ReactNode; description?: React.ReactNode; variant?: string }> = [];
    let callCount = 0;
    let rejectPending!: (err: Error) => void;

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/projects']}>
          <ToastObserver
            onToasts={(t) => {
              latestToasts = t;
            }}
          />
          <ProjectsPage
            useProjectsHook={makeMockProjectsHook()}
            createProjectOverride={async () => {
              callCount += 1;
              return new Promise<string>((_resolve, reject) => {
                rejectPending = reject;
              });
            }}
          />
        </MemoryRouter>,
      );
    });

    const input = env.container.querySelector('#new-project-name-input') as HTMLInputElement;
    assert.ok(input, 'expected new project input');

    await act(async () => {
      setInputValue(env!.dom, input, 'Sea Point Rezoning');
    });

    const createBtn = env.container.querySelector('button[aria-label="Create Project"]') as HTMLButtonElement;
    assert.ok(createBtn, 'expected Create button');

    await act(async () => {
      // Simulate rapid double-click while pending
      createBtn.click();
      createBtn.click();
    });

    assert.equal(callCount, 1, 'duplicate clicks while pending must be blocked');
    assert.equal(createBtn.disabled, true, 'Create button must be disabled while pending');

    await act(async () => {
      rejectPending(new Error('Permission denied writing saved_projects'));
    });

    assert.equal(input.value, 'Sea Point Rezoning', 'entered title must be preserved on failure');
    const alertEl = env.container.querySelector('[role="alert"]');
    assert.ok(alertEl, 'expected inline role="alert" on creation failure');
    assert.ok(alertEl.textContent?.includes('Permission denied writing saved_projects'));

    const destructiveToast = latestToasts.find(
      (t) => t.title === 'Failed to create project' && t.variant === 'destructive',
    );
    assert.ok(destructiveToast, 'expected destructive toast on project creation failure');
    assert.equal(destructiveToast.description, 'Permission denied writing saved_projects');
  });

  it('DashboardPage surfaces destructive toast + inline alert in create modal, preserves title, and keeps modal open on failure', async () => {
    env = setupDom('http://localhost/app/dashboard');
    const { DashboardPage } = await import('../DashboardPage');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let latestToasts: Array<{ title?: React.ReactNode; description?: React.ReactNode; variant?: string }> = [];
    let callCount = 0;

    const mockHook = makeMockProjectsHook({
      createProject: async () => {
        callCount += 1;
        throw new Error('Quota exceeded');
      },
    });

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/dashboard']}>
          <ToastObserver
            onToasts={(t) => {
              latestToasts = t;
            }}
          />
          <DashboardPage useProjectsHook={mockHook} />
        </MemoryRouter>,
      );
    });

    const openModalBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      /new project/i.test(b.textContent ?? ''),
    );
    assert.ok(openModalBtn, 'expected New Project button on dashboard');

    await act(async () => {
      openModalBtn.click();
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const modalInput = env.dom.window.document.querySelector(
      'input[placeholder*="Due Diligence"]',
    ) as HTMLInputElement | null;
    assert.ok(modalInput, 'expected quick-create modal input');

    await act(async () => {
      setInputValue(env!.dom, modalInput, 'Clifton Erf 42');
    });

    const submitBtn = Array.from(
      env.dom.window.document.querySelectorAll('button'),
    ).find((b) => (b as HTMLButtonElement).textContent?.includes('Create & Open')) as HTMLButtonElement | undefined;
    assert.ok(submitBtn, 'expected Create & Open submit button');

    await act(async () => {
      submitBtn.click();
    });

    assert.equal(callCount, 1);
    assert.equal(modalInput.value, 'Clifton Erf 42', 'newTitle must remain intact on failure');

    const alertEl = env.dom.window.document.querySelector('[role="alert"]');
    assert.ok(alertEl, 'expected inline role="alert" inside modal');
    assert.ok(alertEl.textContent?.includes('Quota exceeded'));

    const destructiveToast = latestToasts.find(
      (t) => t.title === 'Failed to create project' && t.variant === 'destructive',
    );
    assert.ok(destructiveToast, 'expected destructive toast on dashboard project creation failure');
  });

  it('useProjects.createProject propagates setDoc rejections instead of swallowing them into local-only state', () => {
    const src = fs.readFileSync(path.resolve('src/hooks/useProjects.ts'), 'utf8');
    const createStart = src.indexOf('const createProject = useCallback');
    const updateStart = src.indexOf('const updateProject = useCallback');
    assert.ok(createStart > 0 && updateStart > createStart);
    const createBody = src.slice(createStart, updateStart);
    assert.match(createBody, /await\s+setDoc\s*\(/);
    assert.ok(
      !/catch\s*[({]/.test(createBody),
      'createProject must not catch and swallow setDoc rejections',
    );
  });

  it('BillingPlansTab isolates /api/billing/invoices errors from subscription details and recovers on Retry', async () => {
    env = setupDom('http://localhost/app/settings?tab=billing');
    const { BillingPlansTab } = await import('@/components/settings/BillingPlansTab');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let invoiceCalls = 0;
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/billing/subscription')) {
        return new Response(
          JSON.stringify({
            subscription: {
              tenantId: 'tenant-1',
              planId: 'pro',
              status: 'active',
              currentPeriodStart: '2026-12-01T00:00:00.000Z',
              currentPeriodEnd: '2027-01-01T00:00:00.000Z',
              exportQuota: 200,
              exportsUsed: 12,
              maxUsers: 10,
              monthlyPriceZar: 1499,
              cancelAtPeriodEnd: false,
            },
            seatUsage: { currentUsers: 3, maxUsers: 10 },
            pspConfigured: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/billing/invoices')) {
        invoiceCalls += 1;
        if (invoiceCalls === 1) {
          return new Response(
            JSON.stringify({ error: 'Invoice ledger temporarily unavailable' }),
            { status: 503, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            invoices: [
              {
                id: 'inv-1',
                gatewayPaymentId: 'pf-1',
                tenantId: 'tenant-1',
                amountZar: 1499,
                subtotalZar: 1303.48,
                vatZar: 195.52,
                currency: 'ZAR',
                status: 'succeeded',
                gatewayId: 'payfast',
                planId: 'pro',
                invoiceNumber: 'INV-2026-0001',
                description: 'Pro Plan Monthly',
                createdAt: '2026-12-01T00:00:00.000Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    restoreFetch = () => {
      globalThis.fetch = prevFetch;
    };

    await act(async () => {
      root.render(
        <BillingPlansTab
          tenantId="tenant-1"
          tenantName="Cape Planning Studio"
          canManageBilling={true}
          getIdTokenOverride={async () => 'test-token'}
        />,
      );
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    // Loaded subscription remains visible
    assert.ok(
      env.container.textContent?.includes('Billing & Subscription Plans'),
      'subscription summary must stay visible when invoice request fails',
    );
    assert.ok(
      !env.container.textContent?.includes('No invoices yet'),
      'must not show "No invoices yet" when /api/billing/invoices fails',
    );

    const alertEl = env.container.querySelector('[role="alert"]');
    assert.ok(alertEl, 'expected role="alert" in payment history section');
    assert.ok(alertEl.textContent?.includes('Invoice ledger temporarily unavailable'));

    const retryBtn = Array.from(alertEl.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry'),
    );
    assert.ok(retryBtn, 'expected Retry button in payment history error state');

    await act(async () => {
      retryBtn.click();
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.equal(invoiceCalls, 2, 'clicking Retry should re-fetch /api/billing/invoices');
    assert.ok(
      env.container.textContent?.includes('INV-2026-0001'),
      'recovered invoice should render after retry succeeds',
    );
  });

  it('ImportPage displays error badge and Resume status check on polling timeout without duplicate POST /api/import/csv', async () => {
    env = setupDom('http://localhost/app/import');
    const { ImportPage } = await import('../ImportPage');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let postCount = 0;
    let statusCalls = 0;
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/import/csv') && init?.method === 'POST') {
        postCount += 1;
        return new Response(
          JSON.stringify({
            jobId: 'job-timeout-1',
            status: 'processing',
            rowCount: 1,
            processedRows: 0,
            matchedCount: 0,
            ambiguousCount: 0,
            failedCount: 0,
            errorRows: [],
            enrichedRows: [],
            resultLayerId: null,
          }),
          { status: 202, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/import/job-timeout-1/status')) {
        statusCalls += 1;
        if (statusCalls === 1) {
          return new Response(
            JSON.stringify({
              status: 'processing',
              rowCount: 1,
              processedRows: 0,
              matchedCount: 0,
              ambiguousCount: 0,
              failedCount: 0,
              errorRows: [],
              enrichedRows: [],
              resultLayerId: null,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            status: 'completed',
            rowCount: 1,
            processedRows: 1,
            matchedCount: 1,
            ambiguousCount: 0,
            failedCount: 0,
            errorRows: [],
            enrichedRows: [],
            resultLayerId: 'layer-1',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    restoreFetch = () => {
      globalThis.fetch = prevFetch;
    };

    const { AuthContext } = await import('@/contexts/AuthContext');
    const stubAuthValue = {
      user: null,
      claims: null,
      loading: false,
      isAuthReady: true,
      googleAccessToken: null,
      signInWithGoogle: async () => ({} as never),
      signUpWithEmail: async () => {},
      signInWithEmail: async () => {},
      logout: async () => {},
      isSuperAdmin: () => false,
      hasPermission: () => false,
      role: 'guest',
      refreshCustomClaims: async () => {},
      logPermissionDeniedError: () => {},
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/import']}>
          <AuthContext.Provider value={stubAuthValue}>
            <ConnectionHealthProvider>
              <ImportPage pollIntervalMs={5} maxPollAttempts={1} />
            </ConnectionHealthProvider>
          </AuthContext.Provider>
        </MemoryRouter>,
      );
    });

    // Upload a minimal valid CSV via file input
    const fileInput = env.container.querySelector('input[type="file"]') as HTMLInputElement;
    assert.ok(fileInput, 'expected CSV file input');

    const csvFile = new env.dom.window.File(
      ['street_address\n42 Somerset Road, Green Point\n'],
      'parcels.csv',
      { type: 'text/csv' },
    );
    Object.defineProperty(fileInput, 'files', { value: [csvFile], configurable: true });

    await act(async () => {
      fileInput.dispatchEvent(new env!.dom.window.Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
    });

    const submitBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Import & Enrich CSV'),
    ) as HTMLButtonElement | undefined;
    assert.ok(submitBtn && !submitBtn.disabled, 'expected enabled Import & Enrich CSV button');

    await act(async () => {
      submitBtn.click();
      await new Promise((r) => setTimeout(r, 40));
    });

    assert.equal(postCount, 1, 'should submit POST /api/import/csv once');
    assert.equal(statusCalls, 1, 'should hit maxPollAttempts=1');
    assert.ok(
      env.container.textContent?.includes('Polling timed out'),
      'progress card must show "Polling timed out" badge on timeout',
    );
    assert.ok(
      !env.container.textContent?.includes('Completed'),
      'progress card must not display "Completed" badge when status === error',
    );

    const resumeBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Resume status check'),
    ) as HTMLButtonElement | undefined;
    assert.ok(resumeBtn, 'expected "Resume status check" button when polling errors');

    await act(async () => {
      resumeBtn.click();
      await new Promise((r) => setTimeout(r, 40));
    });

    assert.equal(postCount, 1, 'Resume status check must NOT re-submit POST /api/import/csv');
    assert.equal(statusCalls, 2, 'Resume status check must call GET /api/import/:jobId/status');
    assert.ok(
      env.container.textContent?.includes('Completed'),
      'progress card should transition to Completed once resumed poll succeeds',
    );
  });

  it('ImportPage displays "Status check failed" badge on polling HTTP/network error and resumes without duplicate POST', async () => {
    env = setupDom('http://localhost/app/import');
    const { ImportPage } = await import('../ImportPage');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let postCount = 0;
    let statusCalls = 0;
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/import/csv') && init?.method === 'POST') {
        postCount += 1;
        return new Response(
          JSON.stringify({
            jobId: 'job-err-1',
            status: 'processing',
            rowCount: 1,
            processedRows: 0,
            matchedCount: 0,
            ambiguousCount: 0,
            failedCount: 0,
            errorRows: [],
            enrichedRows: [],
            resultLayerId: null,
          }),
          { status: 202, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/import/job-err-1/status')) {
        statusCalls += 1;
        if (statusCalls === 1) {
          throw new Error('Network connection lost');
        }
        return new Response(
          JSON.stringify({
            status: 'completed',
            rowCount: 1,
            processedRows: 1,
            matchedCount: 1,
            ambiguousCount: 0,
            failedCount: 0,
            errorRows: [],
            enrichedRows: [],
            resultLayerId: 'layer-2',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    restoreFetch = () => {
      globalThis.fetch = prevFetch;
    };

    const { AuthContext } = await import('@/contexts/AuthContext');
    const stubAuthValue = {
      user: null,
      claims: null,
      loading: false,
      isAuthReady: true,
      googleAccessToken: null,
      signInWithGoogle: async () => ({} as never),
      signUpWithEmail: async () => {},
      signInWithEmail: async () => {},
      logout: async () => {},
      isSuperAdmin: () => false,
      hasPermission: () => false,
      role: 'guest',
      refreshCustomClaims: async () => {},
      logPermissionDeniedError: () => {},
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/import']}>
          <AuthContext.Provider value={stubAuthValue}>
            <ConnectionHealthProvider>
              <ImportPage pollIntervalMs={5} maxPollAttempts={3} />
            </ConnectionHealthProvider>
          </AuthContext.Provider>
        </MemoryRouter>,
      );
    });

    const fileInput = env.container.querySelector('input[type="file"]') as HTMLInputElement;
    const csvFile = new env.dom.window.File(
      ['street_address\n180 Albert Road, Woodstock\n'],
      'parcels.csv',
      { type: 'text/csv' },
    );
    Object.defineProperty(fileInput, 'files', { value: [csvFile], configurable: true });

    await act(async () => {
      fileInput.dispatchEvent(new env!.dom.window.Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
    });

    const submitBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Import & Enrich CSV'),
    ) as HTMLButtonElement | undefined;
    assert.ok(submitBtn && !submitBtn.disabled);

    await act(async () => {
      submitBtn.click();
      await new Promise((r) => setTimeout(r, 40));
    });

    assert.equal(postCount, 1);
    assert.equal(statusCalls, 1);
    assert.ok(
      env.container.textContent?.includes('Status check failed'),
      'progress card must show "Status check failed" badge on network error',
    );
    assert.ok(
      !env.container.textContent?.includes('Completed'),
      'progress card must not display "Completed" badge on network error',
    );

    const resumeBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Resume status check'),
    ) as HTMLButtonElement | undefined;
    assert.ok(resumeBtn, 'expected "Resume status check" button');

    await act(async () => {
      resumeBtn.click();
      await new Promise((r) => setTimeout(r, 40));
    });

    assert.equal(postCount, 1, 'Resume status check must NOT re-submit POST /api/import/csv');
    assert.equal(statusCalls, 2);
    assert.ok(env.container.textContent?.includes('Completed'));
  });
});
