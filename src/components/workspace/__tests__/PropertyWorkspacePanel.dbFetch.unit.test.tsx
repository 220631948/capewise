/**
 * ============================================================
 * FILE: src/components/workspace/__tests__/PropertyWorkspacePanel.dbFetch.unit.test.tsx
 * PURPOSE:
 *   Regression tests for PropertyWorkspacePanel relational DB fetch lifecycle:
 *   - Initial mount dispatches all three /api/db/* GET requests concurrently
 *     before any response resolves, using a single shared getIdToken() call
 *   - Clears isLoadingDbData once requests settle so list items render
 *   - Handles partial failures without blocking sibling slices or stuck spinners
 *   - Skips /api/db/* reads and clears prior slices on sign-out or missing token
 *   - Reloads and clears prior slices on in-place claims.tenantId switches with
 *     the same user reference
 *   - Clears failing slices on 401/403/500 or rejected fetches after populated
 *     state while preserving healthy sibling slices and ignoring aborted errors
 *   - Aborts stale requests on propId change, ignores AbortError warnings, and
 *     prevents aborted finally blocks from clearing newer parcel loading state
 *   - Skips refetching on same-propId parcel object re-renders
 *   - Scopes post-write refreshes to the single affected slice across all five
 *     mutation handlers (add note, delete note, add observation, add lead,
 *     and Google Meet room creation)
 *
 * RESPONSIBILITIES:
 *   - Exercise PropertyWorkspacePanel in JSDOM with controlled deferred fetch()
 *   - Verify concurrency, cancellation, loading state, and mutation refresh scope
 *
 * ARCHITECTURE ROLE:
 *   Unit regression suite for src/components/workspace/PropertyWorkspacePanel.tsx.
 *
 * KEY ELEMENTS:
 *   - setupDom() — JSDOM + Radix/React 19 global bindings
 *   - createDeferredResponse() — controllable fetch promises to prove concurrency
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/contexts/AuthContext (AuthContext.Provider)
 *   - @/components/workspace/PropertyWorkspacePanel
 *
 * DATA FLOW:
 *   Input:
 *     Mocked AuthContext value, parcel props, and stubbed globalThis.fetch
 *   Output:
 *     Rendered DOM assertions and recorded fetch call traces
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to lock in parallel DB fetches, AbortController
 *     cancellation, isLoadingDbData cleanup, and slice-scoped write refreshes.
 *   - 2026-12-28: Replaced unauthenticated fallback test with sign-out/no-token
 *     guard assertions; added in-place claims.tenantId switch and non-ok/error
 *     slice reset regressions.
 *
 * AI AGENT NOTES:
 *   - Run with: npx tsx --test src/components/workspace/__tests__/PropertyWorkspacePanel.dbFetch.unit.test.tsx
 * ============================================================
 */

import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { User } from 'firebase/auth';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function makeAbortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:5173/app/parcel/101',
  });
  const g = globalThis as unknown as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    PointerEvent: g.PointerEvent,
    KeyboardEvent: g.KeyboardEvent,
    FocusEvent: g.FocusEvent,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    Element: g.Element,
    HTMLElement: g.HTMLElement,
    HTMLFormElement: g.HTMLFormElement,
    HTMLSelectElement: g.HTMLSelectElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLTextAreaElement: g.HTMLTextAreaElement,
    HTMLButtonElement: g.HTMLButtonElement,
    SVGElement: g.SVGElement,
    DocumentFragment: g.DocumentFragment,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.FocusEvent = dom.window.FocusEvent;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.SVGElement = dom.window.SVGElement;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const rAF = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const cAF = (id: number) => clearTimeout(id);
  g.requestAnimationFrame = rAF;
  g.cancelAnimationFrame = cAF;
  (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = rAF;
  (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = cAF;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

function setReactInputValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
  dom: JSDOM
) {
  const proto =
    element instanceof dom.window.HTMLTextAreaElement
      ? dom.window.HTMLTextAreaElement.prototype
      : dom.window.HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  element.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

function makeAuthValue(options: {
  user: User | null;
  claims?: Record<string, unknown> | null;
  googleAccessToken?: string | null;
  requestGoogleMeetAccess?: () => Promise<string | null>;
}) {
  return {
    user: options.user,
    claims: options.claims ?? null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: options.googleAccessToken === undefined ? 'workspace-oauth-session' : options.googleAccessToken,
    signInWithGoogle: async () => ({} as never),
    requestGoogleMeetAccess: options.requestGoogleMeetAccess ?? (async () => null),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => true,
    role: 'standard_user' as const,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

function makeMockUser(getIdTokenImpl: () => Promise<string | undefined>): User {
  return {
    uid: 'user-1',
    email: 'analyst@capewise.test',
    displayName: 'Analyst',
    getIdToken: getIdTokenImpl,
  } as unknown as User;
}

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  signal: AbortSignal | null;
}

function extractHeaders(init?: RequestInit): Record<string, string> {
  if (!init?.headers) return {};
  if (init.headers instanceof Headers) {
    const out: Record<string, string> = {};
    init.headers.forEach((v, k) => {
      out[k] = v;
    });
    return out;
  }
  if (Array.isArray(init.headers)) {
    return Object.fromEntries(init.headers);
  }
  return { ...(init.headers as Record<string, string>) };
}

function getButtons(root: ParentNode): HTMLButtonElement[] {
  return Array.from(root.querySelectorAll('button')) as HTMLButtonElement[];
}

async function flushMicrotasks(turns = 6) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

describe('PropertyWorkspacePanel DB fetch lifecycle', () => {
  it('dispatches all three /api/db/* GET requests concurrently on mount with one token lookup and clears loading state', async () => {
    const { dom, container, cleanup } = setupDom();
    const originalFetch = globalThis.fetch;
    let tokenCalls = 0;
    const dbGetCalls: RecordedCall[] = [];
    const deferredByPath = new Map<string, Deferred<Response>>();

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (
        method === 'GET' &&
        (url.startsWith('/api/db/property-notes/') ||
          url.startsWith('/api/db/field-observations/') ||
          url.startsWith('/api/db/property-leads/'))
      ) {
        dbGetCalls.push({
          url,
          method,
          headers: extractHeaders(init),
          signal: init?.signal ?? null,
        });
        const deferred = createDeferred<Response>();
        deferredByPath.set(url, deferred);
        return deferred.promise;
      }
      return Promise.resolve(makeJsonResponse({ connections: [], spaces: [] }));
    }) as typeof fetch;

    try {
      const { createRoot } = await import('react-dom/client');
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { PropertyWorkspacePanel } = await import('@/components/workspace/PropertyWorkspacePanel');

      const mockUser = makeMockUser(async () => {
        tokenCalls += 1;
        return 'firebase-session-credential';
      });
      const authValue = makeAuthValue({ user: mockUser });
      const root = createRoot(container);

      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: authValue },
            React.createElement(PropertyWorkspacePanel, {
              parcel: { id: 'p-101', erfNumber: 'ERF-101', suburb: 'Sea Point', lat: -33.91, lng: 18.39 },
              valuation: { marketValue: 2500000 },
              risk: { floodRisk: 'Low' },
              insights: null,
            })
          )
        );
        await flushMicrotasks();
      });

      // All 3 GET requests must be dispatched concurrently before ANY response resolves
      assert.equal(dbGetCalls.length, 3, 'All 3 /api/db/* GET requests must fire concurrently');
      assert.deepEqual(
        dbGetCalls.map((c) => c.url),
        [
          '/api/db/property-notes/ERF-101',
          '/api/db/field-observations/ERF-101',
          '/api/db/property-leads/ERF-101',
        ]
      );
      for (const call of dbGetCalls) {
        assert.equal(call.headers.Authorization, 'Bearer firebase-session-credential');
        assert.ok(call.signal, 'Each /api/db/* GET request must receive an AbortSignal');
      }
      // One getIdToken() for sync-user effect + one shared getIdToken() for fetchDbData
      assert.equal(tokenCalls, 2, 'fetchDbData must perform only one shared getIdToken() lookup');

      // Spinner should be visible while requests are in flight
      assert.match(container.textContent ?? '', /Loading property dossier/);

      // Resolve all three responses
      await act(async () => {
        deferredByPath.get('/api/db/property-notes/ERF-101')!.resolve(
          makeJsonResponse([
            {
              id: 'note-1',
              title: 'Coastal Zoning Brief',
              content: 'GR4 height limit verified.',
              color: 'white',
              isPinned: false,
              userEmail: 'analyst@capewise.test',
            },
          ])
        );
        deferredByPath.get('/api/db/field-observations/ERF-101')!.resolve(
          makeJsonResponse([
            {
              id: 'obs-1',
              observationText: 'Boundary wall intact',
              riskRating: 'low',
              createdAt: '2026-12-20T00:00:00Z',
              userEmail: 'analyst@capewise.test',
            },
          ])
        );
        deferredByPath.get('/api/db/property-leads/ERF-101')!.resolve(
          makeJsonResponse([
            {
              id: 'lead-1',
              clientName: 'Atlantic Developments',
              clientContact: 'deals@atlantic.test',
              interestLevel: 'hot',
              budgetZar: 12000000,
              notes: 'Ready for feasibility',
            },
          ])
        );
        await flushMicrotasks();
      });

      // Spinner must be gone and notes must render
      assert.doesNotMatch(container.textContent ?? '', /Loading property dossier/);
      assert.match(container.textContent ?? '', /Coastal Zoning Brief/);

      // Switch to Field Obs tab and confirm observations rendered without spinner
      const obsTabBtn = getButtons(container).find((b) =>
        b.textContent?.includes('Field Obs')
      );
      assert.ok(obsTabBtn, 'Field Obs tab button should exist');
      await act(async () => {
        obsTabBtn.click();
        await flushMicrotasks();
      });
      assert.doesNotMatch(container.textContent ?? '', /Querying SQL Assessment records/);
      assert.match(container.textContent ?? '', /Boundary wall intact/);

      // Switch to CRM Leads tab and confirm leads rendered without spinner
      const leadsTabBtn = getButtons(container).find((b) =>
        b.textContent?.includes('CRM Leads')
      );
      assert.ok(leadsTabBtn, 'CRM Leads tab button should exist');
      await act(async () => {
        leadsTabBtn.click();
        await flushMicrotasks();
      });
      assert.doesNotMatch(container.textContent ?? '', /Pulling relational pipeline Leads/);
      assert.match(container.textContent ?? '', /Atlantic Developments/);

      await act(async () => {
        root.unmount();
      });
    } finally {
      globalThis.fetch = originalFetch;
      cleanup();
      void dom;
    }
  });

  it('populates remaining slices and clears loading state when one endpoint fails', async () => {
    const { container, cleanup } = setupDom();
    const originalFetch = globalThis.fetch;
    const originalWarn = console.warn;
    console.warn = () => {};

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url === '/api/db/property-notes/ERF-202') {
        return Promise.resolve(
          makeJsonResponse([
            { id: 'n-1', title: 'Surviving Note', content: 'Loaded ok', color: 'white', isPinned: false },
          ])
        );
      }
      if (method === 'GET' && url === '/api/db/field-observations/ERF-202') {
        return Promise.reject(new Error('Simulated network outage'));
      }
      if (method === 'GET' && url === '/api/db/property-leads/ERF-202') {
        return Promise.resolve(makeJsonResponse({ error: 'Server error' }, 500));
      }
      return Promise.resolve(makeJsonResponse({ connections: [], spaces: [] }));
    }) as typeof fetch;

    try {
      const { createRoot } = await import('react-dom/client');
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { PropertyWorkspacePanel } = await import('@/components/workspace/PropertyWorkspacePanel');

      const authValue = makeAuthValue({
        user: makeMockUser(async () => 'firebase-session-credential'),
      });
      const root = createRoot(container);

      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: authValue },
            React.createElement(PropertyWorkspacePanel, {
              parcel: { id: 'p-202', erfNumber: 'ERF-202', suburb: 'Green Point' },
              valuation: null,
              risk: null,
            })
          )
        );
        await flushMicrotasks();
      });

      assert.doesNotMatch(container.textContent ?? '', /Loading property dossier/);
      assert.match(container.textContent ?? '', /Surviving Note/);

      await act(async () => {
        root.unmount();
      });
    } finally {
      console.warn = originalWarn;
      globalThis.fetch = originalFetch;
      cleanup();
    }
  });

  it('skips /api/db/* reads and immediately clears notes, observations, and leads on sign-out or missing token', async () => {
    const { container, cleanup } = setupDom();
    const originalFetch = globalThis.fetch;
    const dbGetCalls: RecordedCall[] = [];

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (
        method === 'GET' &&
        (url.startsWith('/api/db/property-notes/') ||
          url.startsWith('/api/db/field-observations/') ||
          url.startsWith('/api/db/property-leads/'))
      ) {
        dbGetCalls.push({
          url,
          method,
          headers: extractHeaders(init),
          signal: init?.signal ?? null,
        });
        if (url.startsWith('/api/db/property-notes/')) {
          return Promise.resolve(
            makeJsonResponse([
              { id: 'n-auth', title: 'Signed-In Secret Note', content: 'Confidential note', color: 'white', isPinned: false },
            ])
          );
        }
        if (url.startsWith('/api/db/field-observations/')) {
          return Promise.resolve(
            makeJsonResponse([
              { id: 'o-auth', observationText: 'Signed-In Field Observation', riskRating: 'low', createdAt: '2026-12-20T00:00:00Z' },
            ])
          );
        }
        return Promise.resolve(
          makeJsonResponse([
            { id: 'l-auth', clientName: 'Signed-In Private Lead', clientContact: 'lead@tenant.test', interestLevel: 'hot' },
          ])
        );
      }
      return Promise.resolve(makeJsonResponse({ connections: [], spaces: [] }));
    }) as typeof fetch;

    try {
      const { createRoot } = await import('react-dom/client');
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { PropertyWorkspacePanel } = await import('@/components/workspace/PropertyWorkspacePanel');

      const root = createRoot(container);
      const parcel = { id: 'p-303', erfNumber: 'ERF-303' };

      // 1. Mount signed out -> zero /api/db/* GET requests and no spinner
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ user: null }) },
            React.createElement(PropertyWorkspacePanel, { parcel, valuation: null, risk: null })
          )
        );
        await flushMicrotasks();
      });

      assert.equal(dbGetCalls.length, 0, 'Signed-out mount must dispatch zero /api/db/* GET requests');
      assert.doesNotMatch(container.textContent ?? '', /Loading property dossier/);

      // 2. Sign in -> all three slices populate
      const signedInUser = makeMockUser(async () => 'firebase-session-credential');
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ user: signedInUser, claims: { tenantId: 'tenant-1' } }) },
            React.createElement(PropertyWorkspacePanel, { parcel, valuation: null, risk: null })
          )
        );
        await flushMicrotasks();
      });

      assert.equal(dbGetCalls.length, 3);
      assert.match(container.textContent ?? '', /Signed-In Secret Note/);

      // 3. Sign out (user -> null) -> zero new /api/db/* GETs and all three slices cleared immediately
      dbGetCalls.length = 0;
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ user: null, claims: null }) },
            React.createElement(PropertyWorkspacePanel, { parcel, valuation: null, risk: null })
          )
        );
        await flushMicrotasks();
      });

      assert.equal(dbGetCalls.length, 0, 'Sign-out must not dispatch unauthenticated /api/db/* GET requests');
      assert.doesNotMatch(container.textContent ?? '', /Loading property dossier/);
      assert.doesNotMatch(container.textContent ?? '', /Signed-In Secret Note/);

      const obsTabBtn = getButtons(container).find((b) => b.textContent?.includes('Field Obs'));
      assert.ok(obsTabBtn);
      await act(async () => {
        obsTabBtn.click();
        await flushMicrotasks();
      });
      assert.doesNotMatch(container.textContent ?? '', /Signed-In Field Observation/);

      const leadsTabBtn = getButtons(container).find((b) => b.textContent?.includes('CRM Leads'));
      assert.ok(leadsTabBtn);
      await act(async () => {
        leadsTabBtn.click();
        await flushMicrotasks();
      });
      assert.doesNotMatch(container.textContent ?? '', /Signed-In Private Lead/);

      // 4. Signed-in user whose getIdToken() returns undefined -> fetchDbData clears slices & skips GETs
      const emptyTokenUser = makeMockUser(async () => undefined);
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ user: emptyTokenUser, claims: { tenantId: 'tenant-1' } }) },
            React.createElement(PropertyWorkspacePanel, { parcel, valuation: null, risk: null })
          )
        );
        await flushMicrotasks();
      });

      assert.equal(dbGetCalls.length, 0, 'Missing Authorization header must skip /api/db/* GET requests');
      assert.doesNotMatch(container.textContent ?? '', /Pulling relational pipeline Leads/);

      await act(async () => {
        root.unmount();
      });
    } finally {
      globalThis.fetch = originalFetch;
      cleanup();
    }
  });

  it('clears prior tenant slices and refetches on in-place claims.tenantId switch with the same user reference', async () => {
    const { container, cleanup } = setupDom();
    const originalFetch = globalThis.fetch;
    let activeTenantFetchBatch = 0;
    const deferredByBatchAndPath = new Map<string, Deferred<Response>>();
    const dbGetUrls: string[] = [];

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (
        method === 'GET' &&
        (url.startsWith('/api/db/property-notes/') ||
          url.startsWith('/api/db/field-observations/') ||
          url.startsWith('/api/db/property-leads/'))
      ) {
        dbGetUrls.push(url);
        const key = `${activeTenantFetchBatch}:${url}`;
        const deferred = createDeferred<Response>();
        deferredByBatchAndPath.set(key, deferred);
        return deferred.promise;
      }
      return Promise.resolve(makeJsonResponse({ connections: [], spaces: [] }));
    }) as typeof fetch;

    try {
      const { createRoot } = await import('react-dom/client');
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { PropertyWorkspacePanel } = await import('@/components/workspace/PropertyWorkspacePanel');

      // Reuse the exact same user object reference across the tenant switch
      const sameUserRef = makeMockUser(async () => 'firebase-session-credential');
      const parcel = { id: 'p-404', erfNumber: 'ERF-404', suburb: 'Claremont' };
      const root = createRoot(container);

      activeTenantFetchBatch = 1;
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ user: sameUserRef, claims: { tenantId: 'tenant-alpha' } }) },
            React.createElement(PropertyWorkspacePanel, { parcel, valuation: null, risk: null })
          )
        );
        await flushMicrotasks();
      });

      assert.equal(dbGetUrls.length, 3);
      await act(async () => {
        deferredByBatchAndPath.get('1:/api/db/property-notes/ERF-404')!.resolve(
          makeJsonResponse([
            { id: 'ta-note', title: 'Tenant Alpha Note', content: 'Alpha only', color: 'white', isPinned: false },
          ])
        );
        deferredByBatchAndPath.get('1:/api/db/field-observations/ERF-404')!.resolve(
          makeJsonResponse([
            { id: 'ta-obs', observationText: 'Tenant Alpha Observation', riskRating: 'low', createdAt: '2026-12-20T00:00:00Z' },
          ])
        );
        deferredByBatchAndPath.get('1:/api/db/property-leads/ERF-404')!.resolve(
          makeJsonResponse([
            { id: 'ta-lead', clientName: 'Tenant Alpha Lead', clientContact: 'alpha@tenant.test', interestLevel: 'warm' },
          ])
        );
        await flushMicrotasks();
      });

      assert.match(container.textContent ?? '', /Tenant Alpha Note/);

      // Switch claims.tenantId in place while keeping the same user reference and parcel
      dbGetUrls.length = 0;
      activeTenantFetchBatch = 2;
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ user: sameUserRef, claims: { tenantId: 'tenant-beta' } }) },
            React.createElement(PropertyWorkspacePanel, { parcel, valuation: null, risk: null })
          )
        );
        await flushMicrotasks();
      });

      assert.equal(dbGetUrls.length, 3, 'In-place tenantId switch must trigger a fresh 3-slice fetch');
      assert.doesNotMatch(container.textContent ?? '', /Tenant Alpha Note/);
      assert.match(container.textContent ?? '', /Loading property dossier/);

      await act(async () => {
        deferredByBatchAndPath.get('2:/api/db/property-notes/ERF-404')!.resolve(
          makeJsonResponse([
            { id: 'tb-note', title: 'Tenant Beta Note', content: 'Beta only', color: 'white', isPinned: false },
          ])
        );
        deferredByBatchAndPath.get('2:/api/db/field-observations/ERF-404')!.resolve(
          makeJsonResponse([
            { id: 'tb-obs', observationText: 'Tenant Beta Observation', riskRating: 'medium', createdAt: '2026-12-21T00:00:00Z' },
          ])
        );
        deferredByBatchAndPath.get('2:/api/db/property-leads/ERF-404')!.resolve(
          makeJsonResponse([
            { id: 'tb-lead', clientName: 'Tenant Beta Lead', clientContact: 'beta@tenant.test', interestLevel: 'hot' },
          ])
        );
        await flushMicrotasks();
      });

      assert.doesNotMatch(container.textContent ?? '', /Tenant Alpha Note/);
      assert.match(container.textContent ?? '', /Tenant Beta Note/);

      const obsTabBtn = getButtons(container).find((b) => b.textContent?.includes('Field Obs'));
      assert.ok(obsTabBtn);
      await act(async () => {
        obsTabBtn.click();
        await flushMicrotasks();
      });
      assert.doesNotMatch(container.textContent ?? '', /Tenant Alpha Observation/);
      assert.match(container.textContent ?? '', /Tenant Beta Observation/);

      const leadsTabBtn = getButtons(container).find((b) => b.textContent?.includes('CRM Leads'));
      assert.ok(leadsTabBtn);
      await act(async () => {
        leadsTabBtn.click();
        await flushMicrotasks();
      });
      assert.doesNotMatch(container.textContent ?? '', /Tenant Alpha Lead/);
      assert.match(container.textContent ?? '', /Tenant Beta Lead/);

      // Switch to tenant-gamma (leaves requests pending), then immediately to tenant-delta
      const notesTabBtn = getButtons(container).find((b) => b.textContent?.includes('Notes'));
      assert.ok(notesTabBtn);
      await act(async () => {
        notesTabBtn.click();
        await flushMicrotasks();
      });

      activeTenantFetchBatch = 3;
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ user: sameUserRef, claims: { tenantId: 'tenant-gamma' } }) },
            React.createElement(PropertyWorkspacePanel, { parcel, valuation: null, risk: null })
          )
        );
        await flushMicrotasks();
      });

      activeTenantFetchBatch = 4;
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ user: sameUserRef, claims: { tenantId: 'tenant-delta' } }) },
            React.createElement(PropertyWorkspacePanel, { parcel, valuation: null, risk: null })
          )
        );
        await flushMicrotasks();
      });

      // Populate tenant-delta first
      await act(async () => {
        deferredByBatchAndPath.get('4:/api/db/property-notes/ERF-404')!.resolve(
          makeJsonResponse([
            { id: 'td-note', title: 'Tenant Delta Surviving Note', content: 'Must survive', color: 'white', isPinned: false },
          ])
        );
        deferredByBatchAndPath.get('4:/api/db/field-observations/ERF-404')!.resolve(makeJsonResponse([]));
        deferredByBatchAndPath.get('4:/api/db/property-leads/ERF-404')!.resolve(makeJsonResponse([]));
        await flushMicrotasks();
      });
      assert.match(container.textContent ?? '', /Tenant Delta Surviving Note/);

      // Now settle the aborted tenant-gamma requests with 500 and error -> must NOT wipe tenant-delta state
      await act(async () => {
        deferredByBatchAndPath.get('3:/api/db/property-notes/ERF-404')!.resolve(
          makeJsonResponse({ error: 'Server error' }, 500)
        );
        deferredByBatchAndPath.get('3:/api/db/field-observations/ERF-404')!.reject(new Error('Late failure'));
        deferredByBatchAndPath.get('3:/api/db/property-leads/ERF-404')!.resolve(
          makeJsonResponse({ error: 'Unauthorized' }, 401)
        );
        await flushMicrotasks();
      });
      assert.match(
        container.textContent ?? '',
        /Tenant Delta Surviving Note/,
        'Aborted in-flight non-ok/rejected fetches must not clear newer tenant state'
      );

      await act(async () => {
        root.unmount();
      });
    } finally {
      globalThis.fetch = originalFetch;
      cleanup();
    }
  });

  it('clears failing slices on 401/403/500 or rejected fetches after populated state while preserving healthy sibling slices', async () => {
    const { dom, container, cleanup } = setupDom();
    const originalFetch = globalThis.fetch;
    const originalWarn = console.warn;
    console.warn = () => {};

    let notesResponseFactory: () => Promise<Response> = () =>
      Promise.resolve(
        makeJsonResponse([
          { id: 'n-pop', title: 'Populated Note', content: 'Initial note body', color: 'white', isPinned: false },
        ])
      );
    let obsResponseFactory: () => Promise<Response> = () =>
      Promise.resolve(
        makeJsonResponse([
          { id: 'o-pop', observationText: 'Populated Observation', riskRating: 'low', createdAt: '2026-12-20T00:00:00Z' },
        ])
      );
    let leadsResponseFactory: () => Promise<Response> = () =>
      Promise.resolve(
        makeJsonResponse([
          { id: 'l-pop', clientName: 'Populated Lead', clientContact: 'pop@tenant.test', interestLevel: 'warm' },
        ])
      );

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.startsWith('/api/db/property-notes/')) {
        return notesResponseFactory();
      }
      if (method === 'GET' && url.startsWith('/api/db/field-observations/')) {
        return obsResponseFactory();
      }
      if (method === 'GET' && url.startsWith('/api/db/property-leads/')) {
        return leadsResponseFactory();
      }
      if (method === 'POST' && url.startsWith('/api/db/property-notes/')) {
        return Promise.resolve(makeJsonResponse({ id: 'n-new' }, 201));
      }
      return Promise.resolve(makeJsonResponse({ connections: [], spaces: [] }));
    }) as typeof fetch;

    try {
      const { createRoot } = await import('react-dom/client');
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { PropertyWorkspacePanel } = await import('@/components/workspace/PropertyWorkspacePanel');

      const mockUser = makeMockUser(async () => 'firebase-session-credential');
      const parcel = { id: 'p-600', erfNumber: 'ERF-600', suburb: 'Newlands' };
      const root = createRoot(container);

      // 1. Initial mount populates all three slices
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ user: mockUser, claims: { tenantId: 'tenant-1' } }) },
            React.createElement(PropertyWorkspacePanel, { parcel, valuation: null, risk: null })
          )
        );
        await flushMicrotasks();
      });

      assert.match(container.textContent ?? '', /Populated Note/);

      // 2. Post-write notes refresh returns 401 -> clears ONLY dbNotes while observations & leads stay intact
      notesResponseFactory = () => Promise.resolve(makeJsonResponse({ error: 'Unauthorized' }, 401));
      const noteTitleInput = container.querySelector('input[placeholder="Note Title"]') as HTMLInputElement;
      const noteBodyInput = container.querySelector(
        'textarea[placeholder="Notes body, site characteristics..."]'
      ) as HTMLTextAreaElement;
      const saveNoteBtn = getButtons(container).find((b) => b.textContent?.includes('Save Note'));
      assert.ok(noteTitleInput && noteBodyInput && saveNoteBtn);

      await act(async () => {
        setReactInputValue(noteTitleInput, 'Trigger Refresh', dom);
        setReactInputValue(noteBodyInput, 'Body', dom);
      });
      await act(async () => {
        saveNoteBtn.closest('form')!.dispatchEvent(
          new dom.window.Event('submit', { bubbles: true, cancelable: true })
        );
        await flushMicrotasks(10);
      });

      assert.doesNotMatch(container.textContent ?? '', /Populated Note/, '401 on notes refresh must clear stale dbNotes');

      // Sibling slices must still hold their populated data
      const obsTabBtn = getButtons(container).find((b) => b.textContent?.includes('Field Obs'));
      assert.ok(obsTabBtn);
      await act(async () => {
        obsTabBtn.click();
        await flushMicrotasks();
      });
      assert.match(container.textContent ?? '', /Populated Observation/);

      const leadsTabBtn = getButtons(container).find((b) => b.textContent?.includes('CRM Leads'));
      assert.ok(leadsTabBtn);
      await act(async () => {
        leadsTabBtn.click();
        await flushMicrotasks();
      });
      assert.match(container.textContent ?? '', /Populated Lead/);

      // 3. Tenant switch where notes -> 403, observations -> rejected, leads -> 200 fresh data
      notesResponseFactory = () => Promise.resolve(makeJsonResponse({ error: 'Forbidden' }, 403));
      obsResponseFactory = () => Promise.reject(new Error('Network down'));
      leadsResponseFactory = () =>
        Promise.resolve(
          makeJsonResponse([
            { id: 'l-fresh', clientName: 'Fresh Tenant 2 Lead', clientContact: 't2@tenant.test', interestLevel: 'hot' },
          ])
        );

      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ user: mockUser, claims: { tenantId: 'tenant-2' } }) },
            React.createElement(PropertyWorkspacePanel, { parcel, valuation: null, risk: null })
          )
        );
        await flushMicrotasks();
      });

      assert.match(container.textContent ?? '', /Fresh Tenant 2 Lead/);
      assert.doesNotMatch(container.textContent ?? '', /Populated Lead/);

      await act(async () => {
        obsTabBtn.click();
        await flushMicrotasks();
      });
      assert.doesNotMatch(container.textContent ?? '', /Populated Observation/);

      const notesTabBtn = getButtons(container).find((b) => b.textContent?.includes('Notes'));
      assert.ok(notesTabBtn);
      await act(async () => {
        notesTabBtn.click();
        await flushMicrotasks();
      });
      assert.doesNotMatch(container.textContent ?? '', /Populated Note/);

      // 4. Tenant switch where leads -> 500 while notes & observations succeed
      notesResponseFactory = () =>
        Promise.resolve(
          makeJsonResponse([
            { id: 'n-t3', title: 'Tenant 3 Healthy Note', content: 'Ok', color: 'white', isPinned: false },
          ])
        );
      obsResponseFactory = () =>
        Promise.resolve(
          makeJsonResponse([
            { id: 'o-t3', observationText: 'Tenant 3 Healthy Obs', riskRating: 'low', createdAt: '2026-12-22T00:00:00Z' },
          ])
        );
      leadsResponseFactory = () => Promise.resolve(makeJsonResponse({ error: 'Server error' }, 500));

      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ user: mockUser, claims: { tenantId: 'tenant-3' } }) },
            React.createElement(PropertyWorkspacePanel, { parcel, valuation: null, risk: null })
          )
        );
        await flushMicrotasks();
      });

      assert.match(container.textContent ?? '', /Tenant 3 Healthy Note/);
      await act(async () => {
        leadsTabBtn.click();
        await flushMicrotasks();
      });
      assert.doesNotMatch(container.textContent ?? '', /Fresh Tenant 2 Lead/, '500 on leads fetch must clear stale dbLeads');

      await act(async () => {
        root.unmount();
      });
    } finally {
      console.warn = originalWarn;
      globalThis.fetch = originalFetch;
      cleanup();
    }
  });

  it('aborts stale requests on propId change, ignores AbortError warnings, and skips refetch on same-propId parcel re-render', async () => {
    const { container, cleanup } = setupDom();
    const originalFetch = globalThis.fetch;
    const originalWarn = console.warn;
    const warnMessages: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      warnMessages.push(args);
    };

    const signalsByProp = new Map<string, AbortSignal[]>();
    const deferredByUrl = new Map<string, Deferred<Response>>();
    let dbGetCount = 0;

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (
        method === 'GET' &&
        (url.startsWith('/api/db/property-notes/') ||
          url.startsWith('/api/db/field-observations/') ||
          url.startsWith('/api/db/property-leads/'))
      ) {
        dbGetCount += 1;
        const propKey = url.split('/').pop() ?? '';
        const list = signalsByProp.get(propKey) ?? [];
        if (init?.signal) list.push(init.signal);
        signalsByProp.set(propKey, list);

        const deferred = createDeferred<Response>();
        deferredByUrl.set(url, deferred);
        return deferred.promise;
      }
      return Promise.resolve(makeJsonResponse({ connections: [], spaces: [] }));
    }) as typeof fetch;

    try {
      const { createRoot } = await import('react-dom/client');
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { PropertyWorkspacePanel } = await import('@/components/workspace/PropertyWorkspacePanel');

      const authValue = makeAuthValue({
        user: makeMockUser(async () => 'firebase-session-credential'),
      });
      const root = createRoot(container);

      // 1. Mount with ERF-A
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: authValue },
            React.createElement(PropertyWorkspacePanel, {
              parcel: { id: 'a', erfNumber: 'ERF-A', suburb: 'Camps Bay' },
              valuation: { marketValue: 1 },
              risk: null,
            })
          )
        );
        await flushMicrotasks();
      });
      assert.equal(dbGetCount, 3);

      // 2. Re-render with a new parcel object reference but the SAME propId ('ERF-A')
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: authValue },
            React.createElement(PropertyWorkspacePanel, {
              parcel: { id: 'a', erfNumber: 'ERF-A', suburb: 'Camps Bay', extraFlag: true },
              valuation: { marketValue: 2 },
              risk: null,
            })
          )
        );
        await flushMicrotasks();
      });
      assert.equal(dbGetCount, 3, 'Same-propId parcel object re-render must not refetch');

      // 3. Switch to ERF-B while ERF-A requests are still in flight
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: authValue },
            React.createElement(PropertyWorkspacePanel, {
              parcel: { id: 'b', erfNumber: 'ERF-B', suburb: 'Clifton' },
              valuation: null,
              risk: null,
            })
          )
        );
        await flushMicrotasks();
      });

      assert.equal(dbGetCount, 6, 'Switching propId must dispatch 3 new concurrent requests');
      const erfASignals = signalsByProp.get('ERF-A') ?? [];
      assert.equal(erfASignals.length, 3);
      for (const sig of erfASignals) {
        assert.equal(sig.aborted, true, 'All in-flight ERF-A signals must be aborted on switch');
      }

      // 4. Settle ERF-A: reject one with AbortError and resolve two with stale data
      await act(async () => {
        deferredByUrl.get('/api/db/property-notes/ERF-A')!.resolve(
          makeJsonResponse([
            { id: 'stale-note', title: 'STALE PARCEL A NOTE', content: 'Must not appear', color: 'white' },
          ])
        );
        deferredByUrl.get('/api/db/field-observations/ERF-A')!.reject(makeAbortError());
        deferredByUrl.get('/api/db/property-leads/ERF-A')!.resolve(makeJsonResponse([]));
        await flushMicrotasks();
      });

      // Aborted ERF-A finally must NOT prematurely clear loading spinner while ERF-B is still pending
      assert.match(container.textContent ?? '', /Loading property dossier/);
      // Stale ERF-A note must NOT overwrite state
      assert.doesNotMatch(container.textContent ?? '', /STALE PARCEL A NOTE/);
      // AbortError must NOT log spurious DB-FETCH-WARN warnings
      const dbWarnings = warnMessages.filter((args) => String(args[0] ?? '').includes('[DB-FETCH-WARN]'));
      assert.equal(dbWarnings.length, 0, 'AbortError rejections must not log DB-FETCH-WARN');

      // 5. Resolve ERF-B requests
      await act(async () => {
        deferredByUrl.get('/api/db/property-notes/ERF-B')!.resolve(
          makeJsonResponse([
            { id: 'fresh-note', title: 'FRESH PARCEL B NOTE', content: 'Current parcel data', color: 'white' },
          ])
        );
        deferredByUrl.get('/api/db/field-observations/ERF-B')!.resolve(makeJsonResponse([]));
        deferredByUrl.get('/api/db/property-leads/ERF-B')!.resolve(makeJsonResponse([]));
        await flushMicrotasks();
      });

      assert.doesNotMatch(container.textContent ?? '', /Loading property dossier/);
      assert.match(container.textContent ?? '', /FRESH PARCEL B NOTE/);

      await act(async () => {
        root.unmount();
      });
    } finally {
      console.warn = originalWarn;
      globalThis.fetch = originalFetch;
      cleanup();
    }
  });

  it('refreshes only the affected domain slice after each of the five write handlers', async () => {
    const { dom, container, cleanup } = setupDom();
    const originalFetch = globalThis.fetch;
    const dbGetUrls: string[] = [];

    let notesData = [
      {
        id: 'note-initial',
        title: 'Initial Note',
        content: 'Existing content',
        color: 'white',
        isPinned: false,
        userEmail: 'analyst@capewise.test',
      },
    ];
    let obsData: Array<Record<string, unknown>> = [];
    let leadsData: Array<Record<string, unknown>> = [];

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (method === 'GET' && url === '/api/db/property-notes/ERF-500') {
        dbGetUrls.push(url);
        return Promise.resolve(makeJsonResponse(notesData));
      }
      if (method === 'GET' && url === '/api/db/field-observations/ERF-500') {
        dbGetUrls.push(url);
        return Promise.resolve(makeJsonResponse(obsData));
      }
      if (method === 'GET' && url === '/api/db/property-leads/ERF-500') {
        dbGetUrls.push(url);
        return Promise.resolve(makeJsonResponse(leadsData));
      }
      if (method === 'POST' && url === '/api/db/property-notes/ERF-500') {
        notesData = [
          ...notesData,
          {
            id: 'note-added',
            title: 'Added Note',
            content: 'New body',
            color: 'white',
            isPinned: false,
            userEmail: 'analyst@capewise.test',
          },
        ];
        return Promise.resolve(makeJsonResponse({ id: 'note-added' }, 201));
      }
      if (method === 'DELETE' && url === '/api/db/property-notes/note-initial') {
        notesData = notesData.filter((n) => n.id !== 'note-initial');
        return Promise.resolve(makeJsonResponse({ deleted: true }, 200));
      }
      if (method === 'POST' && url === '/api/db/field-observations/ERF-500') {
        obsData = [
          ...obsData,
          {
            id: `obs-${obsData.length + 1}`,
            observationText: 'Recorded field observation',
            riskRating: 'low',
            createdAt: '2026-12-27T00:00:00Z',
            userEmail: 'analyst@capewise.test',
          },
        ];
        return Promise.resolve(makeJsonResponse({ id: `obs-${obsData.length}` }, 201));
      }
      if (method === 'POST' && url === '/api/db/property-leads/ERF-500') {
        leadsData = [
          ...leadsData,
          {
            id: 'lead-added',
            clientName: 'Redefine Properties',
            clientContact: 'deals@redefine.test',
            interestLevel: 'cold',
          },
        ];
        return Promise.resolve(makeJsonResponse({ id: 'lead-added' }, 201));
      }
      if (method === 'POST' && url === 'https://meet.googleapis.com/v2/spaces') {
        return Promise.resolve(
          makeJsonResponse({
            name: 'spaces/test-space',
            meetingUri: 'https://meet.google.com/abc-defg-hij',
            meetingCode: 'abc-defg-hij',
          })
        );
      }
      return Promise.resolve(makeJsonResponse({ connections: [], spaces: [] }));
    }) as typeof fetch;

    try {
      const { createRoot } = await import('react-dom/client');
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { PropertyWorkspacePanel } = await import('@/components/workspace/PropertyWorkspacePanel');

      const authValue = makeAuthValue({
        user: makeMockUser(async () => 'firebase-session-credential'),
      });
      const root = createRoot(container);

      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: authValue },
            React.createElement(PropertyWorkspacePanel, {
              parcel: { id: 'p-500', erfNumber: 'ERF-500', suburb: 'Observatory', lat: -33.93, lng: 18.47 },
              valuation: null,
              risk: null,
            })
          )
        );
        await flushMicrotasks();
      });

      assert.equal(dbGetUrls.length, 3, 'Initial mount fires 3 GETs');

      // --- 1. handleAddNote -> only /api/db/property-notes/ERF-500 ---
      dbGetUrls.length = 0;
      const noteTitleInput = container.querySelector('input[placeholder="Note Title"]') as HTMLInputElement;
      const noteBodyInput = container.querySelector(
        'textarea[placeholder="Notes body, site characteristics..."]'
      ) as HTMLTextAreaElement;
      const saveNoteBtn = getButtons(container).find((b) =>
        b.textContent?.includes('Save Note')
      );
      assert.ok(noteTitleInput && noteBodyInput && saveNoteBtn);

      await act(async () => {
        setReactInputValue(noteTitleInput, 'Added Note', dom);
        setReactInputValue(noteBodyInput, 'New body', dom);
      });
      await act(async () => {
        saveNoteBtn.closest('form')!.dispatchEvent(
          new dom.window.Event('submit', { bubbles: true, cancelable: true })
        );
        await flushMicrotasks(10);
      });
      assert.deepEqual(dbGetUrls, ['/api/db/property-notes/ERF-500']);

      // --- 2. handleDeleteNote -> only /api/db/property-notes/ERF-500 ---
      dbGetUrls.length = 0;
      const deleteNoteBtn = container.querySelector(
        'button[aria-label=\'Delete note "Initial Note"\']'
      ) as HTMLButtonElement | null;
      assert.ok(deleteNoteBtn, 'Delete note button should render');
      await act(async () => {
        deleteNoteBtn.click();
        await flushMicrotasks();
      });
      const confirmDeleteBtn = getButtons(dom.window.document).find(
        (b) => b.textContent?.trim() === 'Delete'
      );
      assert.ok(confirmDeleteBtn, 'Confirm Delete button should appear in dialog');
      await act(async () => {
        confirmDeleteBtn.click();
        await flushMicrotasks(10);
      });
      assert.deepEqual(dbGetUrls, ['/api/db/property-notes/ERF-500']);

      // --- 3. handleAddObservation -> only /api/db/field-observations/ERF-500 ---
      dbGetUrls.length = 0;
      const obsTabBtn = getButtons(container).find((b) =>
        b.textContent?.includes('Field Obs')
      );
      assert.ok(obsTabBtn);
      await act(async () => {
        obsTabBtn.click();
        await flushMicrotasks();
      });
      const obsTextarea = container.querySelector(
        'textarea[placeholder*="Detail land uses"]'
      ) as HTMLTextAreaElement | null;
      const saveObsBtn = getButtons(container).find((b) =>
        b.textContent?.includes('Save Observation')
      );
      assert.ok(obsTextarea && saveObsBtn);
      await act(async () => {
        setReactInputValue(obsTextarea, 'Recorded field observation', dom);
      });
      await act(async () => {
        saveObsBtn.closest('form')!.dispatchEvent(
          new dom.window.Event('submit', { bubbles: true, cancelable: true })
        );
        await flushMicrotasks(10);
      });
      assert.deepEqual(dbGetUrls, ['/api/db/field-observations/ERF-500']);

      // --- 4. handleAddLead -> only /api/db/property-leads/ERF-500 ---
      dbGetUrls.length = 0;
      const leadsTabBtn = getButtons(container).find((b) =>
        b.textContent?.includes('CRM Leads')
      );
      assert.ok(leadsTabBtn);
      await act(async () => {
        leadsTabBtn.click();
        await flushMicrotasks();
      });
      const leadNameInput = container.querySelector(
        'input[placeholder="e.g. Redefine Properties Ltd"]'
      ) as HTMLInputElement | null;
      const leadContactInput = container.querySelector(
        'input[placeholder="e.g. projects@redefine.co.za / +27..."]'
      ) as HTMLInputElement | null;
      const saveLeadBtn = getButtons(container).find((b) =>
        b.textContent?.includes('Record CRM Lead')
      );
      assert.ok(leadNameInput && leadContactInput && saveLeadBtn);
      await act(async () => {
        setReactInputValue(leadNameInput, 'Redefine Properties', dom);
        setReactInputValue(leadContactInput, 'deals@redefine.test', dom);
      });
      await act(async () => {
        saveLeadBtn.closest('form')!.dispatchEvent(
          new dom.window.Event('submit', { bubbles: true, cancelable: true })
        );
        await flushMicrotasks(10);
      });
      assert.deepEqual(dbGetUrls, ['/api/db/property-leads/ERF-500']);

      // --- 5. handleCreateInstantMeet -> only /api/db/field-observations/ERF-500 ---
      dbGetUrls.length = 0;
      const launchMeetBtn = getButtons(container).find((b) =>
        b.textContent?.includes('Launch Live Inspection Room')
      );
      assert.ok(launchMeetBtn, 'Launch Live Inspection Room button should exist');
      await act(async () => {
        launchMeetBtn.click();
        await flushMicrotasks();
      });
      const confirmMeetBtn = getButtons(dom.window.document).find(
        (b) => b.textContent?.trim() === 'Create Room'
      );
      assert.ok(confirmMeetBtn, 'Confirm Create Room button should appear in dialog');
      await act(async () => {
        confirmMeetBtn.click();
        await flushMicrotasks(12);
      });
      assert.deepEqual(dbGetUrls, ['/api/db/field-observations/ERF-500']);

      await act(async () => {
        root.unmount();
      });
    } finally {
      globalThis.fetch = originalFetch;
      cleanup();
    }
  });

  it('triggers zero external Google Workspace calls on mount or property note save and uses incremental Meet-only consent', async () => {
    const { dom, container, cleanup } = setupDom();
    const originalFetch = globalThis.fetch;
    const allRequests: Array<{ method: string; url: string }> = [];
    let meetAuthHeader = '';
    let incrementalConsentCalls = 0;

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      allRequests.push({ method, url });

      if (method === 'POST' && url === '/api/db/property-notes/ERF-700') {
        return Promise.resolve(makeJsonResponse({ id: 'note-new' }, 201));
      }
      if (method === 'POST' && url === 'https://meet.googleapis.com/v2/spaces') {
        meetAuthHeader = extractHeaders(init).Authorization ?? '';
        return Promise.resolve(
          makeJsonResponse({
            name: 'spaces/inc-700',
            meetingUri: 'https://meet.google.com/inc-700-abc',
            meetingCode: 'inc-700-abc',
          })
        );
      }
      return Promise.resolve(makeJsonResponse([]));
    }) as typeof fetch;

    try {
      const { createRoot } = await import('react-dom/client');
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { PropertyWorkspacePanel } = await import('@/components/workspace/PropertyWorkspacePanel');

      const authValue = makeAuthValue({
        user: makeMockUser(async () => 'firebase-session-credential'),
        googleAccessToken: null,
        requestGoogleMeetAccess: async () => {
          incrementalConsentCalls += 1;
          return 'incremental-meet-credential';
        },
      });
      const root = createRoot(container);

      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: authValue },
            React.createElement(PropertyWorkspacePanel, {
              parcel: { id: 'p-700', erfNumber: 'ERF-700', suburb: 'Green Point', lat: -33.9, lng: 18.4 },
              valuation: null,
              risk: null,
            })
          )
        );
        await flushMicrotasks();
      });

      // Save a property note with no Google Workspace token present
      const noteTitleInput = container.querySelector('input[placeholder="Note Title"]') as HTMLInputElement;
      const noteBodyInput = container.querySelector(
        'textarea[placeholder="Notes body, site characteristics..."]'
      ) as HTMLTextAreaElement;
      const saveNoteBtn = getButtons(container).find((b) =>
        b.textContent?.includes('Save Note')
      );
      assert.ok(noteTitleInput && noteBodyInput && saveNoteBtn);

      await act(async () => {
        setReactInputValue(noteTitleInput, 'Local Only Note', dom);
        setReactInputValue(noteBodyInput, 'Must never hit Keep or People APIs', dom);
      });
      await act(async () => {
        saveNoteBtn.closest('form')!.dispatchEvent(
          new dom.window.Event('submit', { bubbles: true, cancelable: true })
        );
        await flushMicrotasks(10);
      });

      const externalCallsBeforeMeet = allRequests.filter(({ url }) => {
        const { hostname } = new URL(url, 'http://localhost');
        return hostname !== 'localhost';
      });
      assert.deepEqual(
        externalCallsBeforeMeet,
        [],
        'Opening PropertyWorkspacePanel and saving a note must trigger zero external API calls'
      );

      // Launch Meet room without a pre-existing token -> prompts incremental Meet-only consent
      const launchMeetBtn = getButtons(container).find((b) =>
        b.textContent?.includes('Launch Live Inspection Room')
      );
      assert.ok(launchMeetBtn);
      await act(async () => {
        launchMeetBtn.click();
        await flushMicrotasks();
      });
      const confirmMeetBtn = getButtons(dom.window.document).find(
        (b) => b.textContent?.trim() === 'Create Room'
      );
      assert.ok(confirmMeetBtn);
      await act(async () => {
        confirmMeetBtn.click();
        await flushMicrotasks(12);
      });

      assert.equal(incrementalConsentCalls, 1, 'Should invoke incremental Meet-only consent once');
      assert.equal(meetAuthHeader, 'Bearer incremental-meet-credential');
      assert.match(container.textContent ?? '', /inc-700-abc/);

      await act(async () => {
        root.unmount();
      });
    } finally {
      globalThis.fetch = originalFetch;
      cleanup();
    }
  });
});
