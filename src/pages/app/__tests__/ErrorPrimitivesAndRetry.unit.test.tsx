/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ErrorPrimitivesAndRetry.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying shared error primitives, retry contracts,
 *   mutation error visibility, invoice error isolation, and CSV import
 *   polling recovery across the six workspace surfaces.
 *
 * RESPONSIBILITIES:
 *   - Verify DashboardPage, ProjectsPage, BookmarksPage, and SavedMapsPage
 *     render ErrorState with working Retry buttons via CollectionStateView
 *   - Verify DashboardPage and ProjectsPage surface destructive toast and
 *     inline role="alert" on project creation failure, preserve user input,
 *     and block duplicate in-flight submissions
 *   - Verify useProjects.createProject propagates persistence errors
 *   - Verify BillingPlansTab isolates /api/billing/invoices failures from
 *     subscription state and supports retrying invoices via CollectionStateView
 *   - Verify ImportPage displays error icon + error badge and "Resume status
 *     check" on polling timeout/network failure without re-submitting POST
 *
 * ARCHITECTURE ROLE:
 *   Regression suite for shared error recovery contracts across workspace pages.
 *
 * KEY ELEMENTS:
 *   - JSDOM React 19 behavioral tests for all six surfaces
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom, react, react-dom/client, react-router
 *   - DashboardPage, ProjectsPage, BookmarksPage, SavedMapsPage, BillingPlansTab, ImportPage
 *
 * DATA FLOW:
 *   Input: simulated hook/fetch error states and user interactions
 *   Output: DOM and callback assertions verifying recovery behavior
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial unit test suite covering all six error recovery surfaces.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/pages/app/__tests__/ErrorPrimitivesAndRetry.unit.test.tsx`.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter } from 'react-router';
import type { User } from 'firebase/auth';
import { AuthContext } from '@/contexts/AuthContext';
import { CompareProvider } from '@/contexts/CompareContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import { useToast } from '@/components/ui/useToast';
import { auth } from '@/lib/firebase';

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(url = 'http://localhost/app/dashboard'): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    SVGElement: g.SVGElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLFormElement: g.HTMLFormElement,
    Node: g.Node,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    getComputedStyle: g.getComputedStyle,
    FileReader: g.FileReader,
    File: g.File,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.SVGElement = dom.window.SVGElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.FileReader = dom.window.FileReader;
  g.File = dom.window.File;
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
      g.SVGElement = prev.SVGElement;
      g.HTMLInputElement = prev.HTMLInputElement;
      g.HTMLFormElement = prev.HTMLFormElement;
      g.Node = prev.Node;
      g.EventTarget = prev.EventTarget;
      g.Event = prev.Event;
      g.CustomEvent = prev.CustomEvent;
      g.MouseEvent = prev.MouseEvent;
      g.KeyboardEvent = prev.KeyboardEvent;
      g.MutationObserver = prev.MutationObserver;
      g.getComputedStyle = prev.getComputedStyle;
      g.FileReader = prev.FileReader;
      g.File = prev.File;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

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

function setInputValue(env: DomEnv, input: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(env.dom.window.HTMLInputElement.prototype, 'value')!.set!;
  nativeSetter.call(input, value);
  input.dispatchEvent(new env.dom.window.Event('input', { bubbles: true }));
}

describe('Shared error primitives and retry contracts across workspace surfaces', () => {
  let env: DomEnv | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (unmountRoot) {
      await unmountRoot();
      unmountRoot = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }
  });

  it('DashboardPage renders ErrorState via CollectionStateView and invokes fetchProjects on Retry', async () => {
    env = setupDom('http://localhost/app/dashboard');
    const { createRoot } = await import('react-dom/client');
    const { DashboardPage } = await import('../DashboardPage');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let retryCalls = 0;
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/dashboard']}>
          <AuthContext.Provider value={makeAuthValue()}>
            <DashboardPage
              projectsStateOverride={{
                projects: [],
                isLoading: false,
                error: 'Firestore unavailable',
                fetchProjects: async () => {
                  retryCalls += 1;
                },
              }}
            />
          </AuthContext.Provider>
        </MemoryRouter>,
      );
    });

    const alertEl = env.container.querySelector('[role="alert"]');
    assert.ok(alertEl, 'expected role="alert" on DashboardPage load failure');
    assert.ok(alertEl.textContent?.includes('Failed to load dashboard'));
    assert.ok(alertEl.textContent?.includes('Firestore unavailable'));

    const retryBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry'),
    );
    assert.ok(retryBtn, 'expected Retry button on DashboardPage error state');

    await act(async () => {
      retryBtn.click();
    });

    assert.equal(retryCalls, 1, 'clicking Retry must invoke fetchProjects');
  });

  it('ProjectsPage renders ErrorState via CollectionStateView and invokes fetchProjects on Retry', async () => {
    env = setupDom('http://localhost/app/projects');
    const { createRoot } = await import('react-dom/client');
    const { ProjectsPage } = await import('../ProjectsPage');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let retryCalls = 0;
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/projects']}>
          <AuthContext.Provider value={makeAuthValue()}>
            <ProjectsPage
              projectsStateOverride={{
                projects: [],
                isLoading: false,
                error: 'Projects query timed out',
                fetchProjects: async () => {
                  retryCalls += 1;
                },
              }}
            />
          </AuthContext.Provider>
        </MemoryRouter>,
      );
    });

    const alertEl = env.container.querySelector('[role="alert"]');
    assert.ok(alertEl, 'expected role="alert" on ProjectsPage load failure');
    assert.ok(alertEl.textContent?.includes('Failed to load projects'));
    assert.ok(alertEl.textContent?.includes('Projects query timed out'));

    const retryBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry'),
    );
    assert.ok(retryBtn, 'expected Retry button on ProjectsPage error state');

    await act(async () => {
      retryBtn.click();
    });

    assert.equal(retryCalls, 1, 'clicking Retry must invoke fetchProjects');
  });

  it('BookmarksPage renders ErrorState via CollectionStateView and invokes fetchBookmarks on Retry', async () => {
    env = setupDom('http://localhost/app/bookmarks');
    const { createRoot } = await import('react-dom/client');
    const { BookmarksPage } = await import('../BookmarksPage');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let retryCalls = 0;
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/bookmarks']}>
          <AuthContext.Provider value={makeAuthValue()}>
            <CompareProvider>
              <BookmarksPage
                bookmarksStateOverride={{
                  bookmarks: [],
                  isLoading: false,
                  error: 'Bookmarks fetch failed',
                  fetchBookmarks: async () => {
                    retryCalls += 1;
                  },
                }}
              />
            </CompareProvider>
          </AuthContext.Provider>
        </MemoryRouter>,
      );
    });

    const alertEl = env.container.querySelector('[role="alert"]');
    assert.ok(alertEl, 'expected role="alert" on BookmarksPage load failure');
    assert.ok(alertEl.textContent?.includes('Failed to load bookmarks'));
    assert.ok(alertEl.textContent?.includes('Bookmarks fetch failed'));

    const retryBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry'),
    );
    assert.ok(retryBtn, 'expected Retry button on BookmarksPage error state');

    await act(async () => {
      retryBtn.click();
    });

    assert.equal(retryCalls, 1, 'clicking Retry must invoke fetchBookmarks');
  });

  it('SavedMapsPage renders ErrorState via CollectionStateView and invokes fetchSavedMaps on Retry', async () => {
    env = setupDom('http://localhost/app/saved-maps');
    const { createRoot } = await import('react-dom/client');
    const { SavedMapsPage } = await import('../SavedMapsPage');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let retryCalls = 0;
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/saved-maps']}>
          <AuthContext.Provider value={makeAuthValue()}>
            <ConnectionHealthProvider>
              <CompareProvider>
                <SavedMapsPage
                  savedMapsStateOverride={{
                    savedMaps: [],
                    isLoading: false,
                    error: 'Saved maps fetch failed',
                    fetchSavedMaps: async () => {
                      retryCalls += 1;
                    },
                  }}
                />
              </CompareProvider>
            </ConnectionHealthProvider>
          </AuthContext.Provider>
        </MemoryRouter>,
      );
    });

    const alertEl = env.container.querySelector('[role="alert"]');
    assert.ok(alertEl, 'expected role="alert" on SavedMapsPage load failure');
    assert.ok(alertEl.textContent?.includes("Couldn't load saved maps"));
    assert.ok(alertEl.textContent?.includes('Saved maps fetch failed'));

    const retryBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry'),
    );
    assert.ok(retryBtn, 'expected Retry button on SavedMapsPage error state');

    await act(async () => {
      retryBtn.click();
    });

    assert.equal(retryCalls, 1, 'clicking Retry must invoke fetchSavedMaps');
  });

  it('ProjectsPage creation failure shows destructive toast + inline alert, preserves input, and blocks duplicates', async () => {
    env = setupDom('http://localhost/app/projects');
    const { createRoot } = await import('react-dom/client');
    const { ProjectsPage } = await import('../ProjectsPage');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let callCount = 0;
    let rejectCreate!: (err: Error) => void;
    let latestToasts: Array<{ title?: React.ReactNode; description?: React.ReactNode; variant?: string }> = [];

    function ToastObserver() {
      const { toasts } = useToast();
      latestToasts = toasts as typeof latestToasts;
      return null;
    }

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/projects']}>
          <AuthContext.Provider value={makeAuthValue()}>
            <ToastObserver />
            <ProjectsPage
              createProjectOverride={async () => {
                callCount += 1;
                return new Promise<string>((_resolve, reject) => {
                  rejectCreate = reject;
                });
              }}
            />
          </AuthContext.Provider>
        </MemoryRouter>,
      );
    });

    const titleInput = env.container.querySelector('#new-project-name-input') as HTMLInputElement;
    assert.ok(titleInput);

    await act(async () => {
      setInputValue(env!, titleInput, 'Sea Point Parcel Study');
    });

    const createBtn = env.container.querySelector('button[aria-label="Create Project"]') as HTMLButtonElement;
    assert.ok(createBtn);

    // Rapid double-click should only invoke createProject once
    await act(async () => {
      createBtn.click();
      createBtn.click();
    });

    assert.equal(callCount, 1, 'useAsyncAction must block duplicate submissions while pending');
    assert.equal(createBtn.disabled, true, 'Create button should be disabled while pending');

    await act(async () => {
      rejectCreate(new Error('Permission denied writing project'));
    });

    assert.equal(titleInput.value, 'Sea Point Parcel Study', 'entered title must be preserved on failure');
    const inlineAlert = env.container.querySelector('[role="alert"]');
    assert.ok(inlineAlert, 'expected inline role="alert" on project creation failure');
    assert.ok(inlineAlert.textContent?.includes('Permission denied writing project'));

    const destructiveToast = latestToasts.find(
      (t) => t.title === 'Failed to create project' && t.variant === 'destructive',
    );
    assert.ok(destructiveToast, 'expected destructive toast on project creation failure');
    assert.equal(destructiveToast?.description, 'Permission denied writing project');
  });

  it('DashboardPage quick-create failure shows destructive toast + inline alert, preserves title, keeps modal open, and blocks duplicates', async () => {
    env = setupDom('http://localhost/app/dashboard');
    const { createRoot } = await import('react-dom/client');
    const { DashboardPage } = await import('../DashboardPage');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let callCount = 0;
    let rejectCreate!: (err: Error) => void;
    let latestToasts: Array<{ title?: React.ReactNode; description?: React.ReactNode; variant?: string }> = [];

    function ToastObserver() {
      const { toasts } = useToast();
      latestToasts = toasts as typeof latestToasts;
      return null;
    }

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/dashboard']}>
          <AuthContext.Provider value={makeAuthValue()}>
            <ConnectionHealthProvider>
              <ToastObserver />
              <DashboardPage
                projectsStateOverride={{
                  projects: [],
                  isLoading: false,
                  error: null,
                  createProject: async () => {
                    callCount += 1;
                    return new Promise<string>((_resolve, reject) => {
                      rejectCreate = reject;
                    });
                  },
                }}
              />
            </ConnectionHealthProvider>
          </AuthContext.Provider>
        </MemoryRouter>,
      );
    });

    const openModalBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('New Project'),
    ) as HTMLButtonElement | undefined;
    assert.ok(openModalBtn, 'expected button to open quick-create modal on DashboardPage');

    await act(async () => {
      openModalBtn.click();
    });

    const titleInput = env.dom.window.document.querySelector('#dashboard-project-title-input') as HTMLInputElement | null;
    assert.ok(titleInput, 'expected quick-create modal input to be mounted');

    await act(async () => {
      setInputValue(env!, titleInput, 'Woodstock Rezoning Study');
    });

    const form = titleInput.closest('form') as HTMLFormElement;
    const submitBtn = Array.from(form.querySelectorAll('button')).find(
      (b) => b.type === 'submit',
    ) as HTMLButtonElement;
    assert.ok(submitBtn, 'expected submit button in quick-create modal');

    await act(async () => {
      submitBtn.click();
      submitBtn.click();
    });

    assert.equal(callCount, 1, 'DashboardPage useAsyncAction must block duplicate submissions');
    assert.equal(submitBtn.disabled, true, 'Submit button should be disabled while pending');

    await act(async () => {
      rejectCreate(new Error('Quota exceeded creating project'));
    });

    const stillOpenInput = env.dom.window.document.querySelector('#dashboard-project-title-input') as HTMLInputElement | null;
    assert.ok(stillOpenInput, 'modal must stay open when project creation fails');
    assert.equal(stillOpenInput.value, 'Woodstock Rezoning Study', 'entered title must be preserved on failure');

    const inlineAlert = form.querySelector('[role="alert"]');
    assert.ok(inlineAlert, 'expected inline role="alert" inside dashboard modal');
    assert.ok(inlineAlert.textContent?.includes('Quota exceeded creating project'));

    const destructiveToast = latestToasts.find(
      (t) => t.title === 'Failed to create project' && t.variant === 'destructive',
    );
    assert.ok(destructiveToast, 'expected destructive toast on dashboard project creation failure');
    assert.equal(destructiveToast?.description, 'Quota exceeded creating project');
  });

  it('useProjects.createProject propagates setDoc failures without swallowing into local state', () => {
    const src = fs.readFileSync(path.resolve('src/hooks/useProjects.ts'), 'utf8');
    const fnStart = src.indexOf('const createProject = useCallback');
    const fnEnd = src.indexOf('const updateProject = useCallback', fnStart);
    assert.ok(fnStart > 0 && fnEnd > fnStart);
    const body = src.slice(fnStart, fnEnd);
    assert.match(body, /await\s+setDoc\s*\(/);
    assert.ok(!/\bcatch\b/.test(body), 'createProject must not swallow setDoc rejections');
  });

  it('BillingPlansTab isolates invoice fetch failures from subscription details and retries /api/billing/invoices', async () => {
    env = setupDom('http://localhost/app/settings?tab=billing');
    const { createRoot } = await import('react-dom/client');
    const { BillingPlansTab } = await import('@/components/settings/BillingPlansTab');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const prevFetch = globalThis.fetch;
    const prevCurrentUserDescriptor = Object.getOwnPropertyDescriptor(auth, 'currentUser');
    Object.defineProperty(auth, 'currentUser', {
      configurable: true,
      get: () => ({ getIdToken: async () => 'test-token' }),
    });

    let invoiceAttempts = 0;
    let subscriptionCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/billing/subscription')) {
        subscriptionCalls += 1;
        return new Response(
          JSON.stringify({
            subscription: {
              tenantId: 'tenant-1',
              planId: 'pro',
              status: 'active',
              currentPeriodStart: '2026-12-01T00:00:00.000Z',
              currentPeriodEnd: '2027-01-01T00:00:00.000Z',
              exportQuota: 50,
              exportsUsed: 5,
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
        invoiceAttempts += 1;
        if (invoiceAttempts === 1) {
          return new Response(JSON.stringify({ error: 'Ledger service temporarily unavailable' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          });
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
                description: 'Pro Plan Monthly',
                invoiceNumber: 'CW-2026-0001',
                createdAt: '2026-12-01T00:00:00.000Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          <BillingPlansTab
            tenantId="tenant-1"
            tenantName="Cape Test Studio"
            canManageBilling={true}
          />,
        );
      });

      // Subscription summary stays visible while payment history shows ErrorState
      assert.ok(
        env.container.textContent?.includes('Billing & Subscription Plans'),
        'subscription details must stay visible when invoices fail',
      );
      assert.ok(
        !env.container.textContent?.includes('No invoices yet'),
        'must not show "No invoices yet" when invoice request fails',
      );

      const alertEl = env.container.querySelector('[role="alert"]');
      assert.ok(alertEl, 'expected role="alert" in payment history section');
      assert.ok(alertEl.textContent?.includes('Failed to load payment history'));
      assert.ok(alertEl.textContent?.includes('Ledger service temporarily unavailable'));

      const retryBtn = Array.from(alertEl.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Retry'),
      );
      assert.ok(retryBtn, 'expected Retry button in payment history error state');

      await act(async () => {
        retryBtn.click();
      });

      assert.equal(invoiceAttempts, 2, 'clicking Retry must re-fetch /api/billing/invoices');
      assert.equal(subscriptionCalls, 1, 'invoice retry should not need to wipe subscription state');
      assert.ok(
        env.container.textContent?.includes('CW-2026-0001'),
        'retried invoice table should render loaded invoice',
      );
    } finally {
      globalThis.fetch = prevFetch;
      if (prevCurrentUserDescriptor) {
        Object.defineProperty(auth, 'currentUser', prevCurrentUserDescriptor);
      } else {
        delete (auth as unknown as Record<string, unknown>).currentUser;
      }
    }
  });

  it('ImportPage shows error state on polling timeout and resumes polling without re-submitting POST /api/import/csv', async () => {
    env = setupDom('http://localhost/app/import');
    const { createRoot } = await import('react-dom/client');
    const { ImportPage } = await import('../ImportPage');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const prevFetch = globalThis.fetch;
    let postCalls = 0;
    let statusCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/import/csv') && init?.method === 'POST') {
        postCalls += 1;
        return new Response(
          JSON.stringify({
            jobId: 'job-42',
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

      if (url.includes('/api/import/job-42/status')) {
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
            resultLayerId: 'layer-99',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/app/import']}>
            <AuthContext.Provider value={makeAuthValue()}>
              <ConnectionHealthProvider>
                <ImportPage pollIntervalMs={1} maxPollAttempts={1} />
              </ConnectionHealthProvider>
            </AuthContext.Provider>
          </MemoryRouter>,
        );
      });

      // Upload a minimal valid CSV file
      const fileInput = env.container.querySelector('input[type="file"]') as HTMLInputElement;
      assert.ok(fileInput, 'expected CSV file input');
      const csvFile = new env.dom.window.File(
        ['street_address,suburb\n42 Somerset Road,Green Point\n'],
        'parcels.csv',
        { type: 'text/csv' },
      );

      Object.defineProperty(fileInput, 'files', {
        configurable: true,
        value: [csvFile],
      });

      await act(async () => {
        fileInput.dispatchEvent(new env!.dom.window.Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 25));
      });

      const importBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Import & Enrich CSV'),
      ) as HTMLButtonElement | undefined;
      assert.ok(importBtn, 'expected Import & Enrich CSV button');
      assert.equal(importBtn.disabled, false, 'Import button should be enabled after CSV parse');

      await act(async () => {
        importBtn.click();
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.equal(postCalls, 1, 'should submit POST /api/import/csv once');
      assert.equal(statusCalls, 1, 'should poll status until maxPollAttempts');
      assert.ok(
        env.container.textContent?.includes('Polling timed out'),
        'progress card must show "Polling timed out" badge on timeout',
      );
      assert.ok(
        !env.container.textContent?.includes('Completed'),
        'progress card must never show "Completed" on polling error',
      );

      const resumeBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Resume status check'),
      ) as HTMLButtonElement | undefined;
      assert.ok(resumeBtn, 'expected "Resume status check" button when polling errors');

      await act(async () => {
        resumeBtn.click();
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.equal(postCalls, 1, 'resuming status check must NOT re-submit POST /api/import/csv');
      assert.equal(statusCalls, 2, 'resuming status check must call GET /api/import/job-42/status');
      assert.ok(
        env.container.textContent?.includes('Completed'),
        'progress card should transition to Completed once resumed poll succeeds',
      );
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('ImportPage shows "Status check failed" badge on network error and recovers via "Resume status check"', async () => {
    env = setupDom('http://localhost/app/import');
    const { createRoot } = await import('react-dom/client');
    const { ImportPage } = await import('../ImportPage');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const prevFetch = globalThis.fetch;
    let postCalls = 0;
    let statusCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/import/csv') && init?.method === 'POST') {
        postCalls += 1;
        return new Response(
          JSON.stringify({
            jobId: 'job-99',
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

      if (url.includes('/api/import/job-99/status')) {
        statusCalls += 1;
        if (statusCalls === 1) {
          throw new Error('Network connection dropped');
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
            resultLayerId: 'layer-100',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/app/import']}>
            <AuthContext.Provider value={makeAuthValue()}>
              <ConnectionHealthProvider>
                <ImportPage pollIntervalMs={1} maxPollAttempts={5} />
              </ConnectionHealthProvider>
            </AuthContext.Provider>
          </MemoryRouter>,
        );
      });

      const fileInput = env.container.querySelector('input[type="file"]') as HTMLInputElement;
      const csvFile = new env.dom.window.File(
        ['street_address,suburb\n42 Somerset Road,Green Point\n'],
        'parcels.csv',
        { type: 'text/csv' },
      );
      Object.defineProperty(fileInput, 'files', {
        configurable: true,
        value: [csvFile],
      });

      await act(async () => {
        fileInput.dispatchEvent(new env!.dom.window.Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 25));
      });

      const importBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Import & Enrich CSV'),
      ) as HTMLButtonElement;

      await act(async () => {
        importBtn.click();
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.equal(postCalls, 1);
      assert.equal(statusCalls, 1);
      assert.ok(
        env.container.textContent?.includes('Status check failed'),
        'progress card must show "Status check failed" badge on network error',
      );
      assert.ok(
        !env.container.textContent?.includes('Completed'),
        'progress card must not show "Completed" on network error',
      );

      const resumeBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Resume status check'),
      ) as HTMLButtonElement;
      assert.ok(resumeBtn, 'expected "Resume status check" button');

      await act(async () => {
        resumeBtn.click();
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.equal(postCalls, 1, 'must not re-submit POST /api/import/csv');
      assert.equal(statusCalls, 2, 'must resume polling /api/import/job-99/status');
      assert.ok(env.container.textContent?.includes('Completed'));
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
