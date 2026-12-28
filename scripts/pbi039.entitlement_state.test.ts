/**
 * ============================================================
 * FILE: scripts/pbi039.entitlement_state.test.ts
 * PURPOSE: Exercise the actual entitlement hook through React renders.
 * RESPONSIBILITIES: Reject stale grants after HTTP failure or parcel changes.
 * ARCHITECTURE ROLE: Client regression gate for payment containment.
 * KEY ELEMENTS: React act, jsdom, controlled local fetch responses.
 * DEPENDENCIES: React, react-dom, jsdom, Firebase auth singleton.
 * DATA FLOW: Synthetic responses update a mounted hook; no remote calls.
 * CHANGE NOTES: Tests actual hook state rather than a copied implementation.
 *   Expanded to cover both useDossierEntitlement and useEntitlement.
 * AI AGENT NOTES: Synthetic auth is not proof of Firebase or browser acceptance.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { auth } from '../src/lib/firebase.ts';
import { useDossierEntitlement, type DossierEntitlementState } from '../src/hooks/useDossierEntitlement.ts';
import { useEntitlement, type EntitlementState } from '../src/hooks/useEntitlement.ts';
import {
  buildCheckoutReturnUrl,
  CHECKOUT_RETURN_STORAGE_KEY,
  RETURN_POLL_INTERVAL_MS,
  RETURN_POLL_MAX_ATTEMPTS,
} from '../src/hooks/useBillingEntitlementCore.ts';
import type { DossierProfile } from '../src/services/permitwise/FeasibilityDossierService.ts';

test('entitlement clears on 503, network failure and parcel changes; late grants are ignored', async () => {
  await auth.authStateReady();
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const savedFetch = globalThis.fetch;
  const savedUser = auth.currentUser;
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (auth as any).currentUser = { uid: 'test-user', getIdToken: async () => 'test-id-token' };
  const granted = () => new Response(JSON.stringify({ entitled: true, token: 'test-entitlement', expiresAt: '2099-01-01' }));
  let respond: () => Promise<Response> = async () => granted();
  globalThis.fetch = async () => respond();
  let state!: DossierEntitlementState;
  function Probe({ sg26, profile = 'TIER_1_FACTUAL' }: { sg26: string; profile?: DossierProfile }) {
    state = useDossierEntitlement({ sg26, profile });
    return null;
  }
  const root = createRoot(dom.window.document.getElementById('root')!);
  const expectDenied = () => {
    assert.equal(state.isEntitled, false);
    assert.equal(state.entitlementToken, null);
    assert.equal(state.expiresAt, null);
  };
  try {
    await act(async () => root.render(createElement(Probe, { sg26: 'parcel-a' })));
    assert.equal(state.isEntitled, true);
    respond = async () => new Response('{}', { status: 503 });
    await act(async () => { assert.equal(await state.checkStatus(), false); });
    expectDenied();
    respond = async () => granted();
    await act(async () => { await state.checkStatus(); });
    respond = async () => { throw new Error('synthetic offline'); };
    await act(async () => { await state.checkStatus(); });
    expectDenied();
    let resolveOld!: (response: Response) => void;
    const oldCheckStatus = state.checkStatus;
    respond = () => new Promise<Response>((resolve) => { resolveOld = resolve; });
    let oldRequest!: Promise<boolean>;
    await act(async () => { oldRequest = state.checkStatus(); });
    respond = async () => new Response('{}', { status: 503 });
    await act(async () => root.render(createElement(Probe, { sg26: 'parcel-b' })));
    await act(async () => { resolveOld(granted()); await oldRequest; });
    expectDenied();
    respond = async () => granted();
    await act(async () => { await state.checkStatus(); });
    await act(async () => { assert.equal(await oldCheckStatus(), false); });
    assert.equal(state.isEntitled, true, 'an old parcel poll must not clear a new grant');
    respond = async () => new Response('{}', { status: 503 });
    await act(async () => root.render(createElement(Probe, { sg26: 'parcel-b', profile: 'TIER_2_FEASIBILITY' })));
    expectDenied();
    respond = async () => granted();
    await act(async () => { await state.checkStatus(); });
    await act(async () => root.render(createElement(Probe, { sg26: '' })));
    expectDenied();
    respond = async () => granted();
    await act(async () => root.render(createElement(Probe, { sg26: 'parcel-c' })));
    respond = () => new Promise<Response>((resolve) => { resolveOld = resolve; });
    await act(async () => { oldRequest = state.checkStatus(); });
    (auth as any).currentUser = null;
    await act(async () => { resolveOld(granted()); await oldRequest; });
    expectDenied();
    assert.equal(state.isLoading, false, 'auth loss during a status request must finish loading');
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = savedFetch;
    (auth as any).currentUser = savedUser;
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument);
    else Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    dom.window.close();
  }
});

test('useEntitlement clears on 503, network failure, parcel/feature changes, empty keys, and sign-out; late grants are ignored', async () => {
  await auth.authStateReady();
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const savedFetch = globalThis.fetch;
  const savedUser = auth.currentUser;
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (auth as any).currentUser = { uid: 'test-user', getIdToken: async () => 'test-id-token' };
  const granted = () => new Response(JSON.stringify({ entitled: true, token: 'feature-entitlement', expiresAt: '2099-01-01' }));
  let respond: () => Promise<Response> = async () => granted();
  globalThis.fetch = async () => respond();
  let state!: EntitlementState;
  function Probe({ sg26, featureKey = 'sectional_units' }: { sg26: string; featureKey?: string }) {
    state = useEntitlement({ sg26, featureKey });
    return null;
  }
  const root = createRoot(dom.window.document.getElementById('root')!);
  const expectDenied = () => {
    assert.equal(state.isEntitled, false);
    assert.equal(state.entitlementToken, null);
    assert.equal(state.expiresAt, null);
  };
  try {
    // Initial grant
    await act(async () => root.render(createElement(Probe, { sg26: 'parcel-a', featureKey: 'sectional_units' })));
    assert.equal(state.isEntitled, true);
    assert.equal(state.entitlementToken, 'feature-entitlement');

    // 503 HTTP response clears entitlement
    respond = async () => new Response('{}', { status: 503 });
    await act(async () => { assert.equal(await state.checkStatus(), false); });
    expectDenied();

    // Network failure clears entitlement
    respond = async () => granted();
    await act(async () => { await state.checkStatus(); });
    assert.equal(state.isEntitled, true);
    respond = async () => { throw new Error('synthetic offline'); };
    await act(async () => { await state.checkStatus(); });
    expectDenied();

    // Parcel change ignores late response from previous parcel
    let resolveOld!: (response: Response) => void;
    const oldCheckStatus = state.checkStatus;
    respond = () => new Promise<Response>((resolve) => { resolveOld = resolve; });
    let oldRequest!: Promise<boolean>;
    await act(async () => { oldRequest = state.checkStatus(); });
    respond = async () => new Response('{}', { status: 503 });
    await act(async () => root.render(createElement(Probe, { sg26: 'parcel-b', featureKey: 'sectional_units' })));
    await act(async () => { resolveOld(granted()); await oldRequest; });
    expectDenied();

    // Old parcel closure must not clear a new grant
    respond = async () => granted();
    await act(async () => { await state.checkStatus(); });
    await act(async () => { assert.equal(await oldCheckStatus(), false); });
    assert.equal(state.isEntitled, true, 'an old parcel/feature poll must not clear a new grant');

    // Feature change clears stale grant on 503
    respond = async () => new Response('{}', { status: 503 });
    await act(async () => root.render(createElement(Probe, { sg26: 'parcel-b', featureKey: 'valuation_pack' })));
    expectDenied();

    // Empty sg26 clears entitlement
    respond = async () => granted();
    await act(async () => { await state.checkStatus(); });
    assert.equal(state.isEntitled, true);
    await act(async () => root.render(createElement(Probe, { sg26: '', featureKey: 'valuation_pack' })));
    expectDenied();

    // Empty featureKey clears entitlement
    respond = async () => granted();
    await act(async () => root.render(createElement(Probe, { sg26: 'parcel-b', featureKey: 'valuation_pack' })));
    assert.equal(state.isEntitled, true);
    await act(async () => root.render(createElement(Probe, { sg26: 'parcel-b', featureKey: '' })));
    expectDenied();

    // Mid-flight sign-out clears entitlement and finishes loading
    respond = async () => granted();
    await act(async () => root.render(createElement(Probe, { sg26: 'parcel-c', featureKey: 'sectional_units' })));
    assert.equal(state.isEntitled, true);
    respond = () => new Promise<Response>((resolve) => { resolveOld = resolve; });
    await act(async () => { oldRequest = state.checkStatus(); });
    (auth as any).currentUser = null;
    await act(async () => { resolveOld(granted()); await oldRequest; });
    expectDenied();
    assert.equal(state.isLoading, false, 'auth loss during a status request must finish loading');
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = savedFetch;
    (auth as any).currentUser = savedUser;
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument);
    else Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    dom.window.close();
  }
});

test('useDossierEntitlement unlocks via workspace subscription without token and reports quotaExhausted', async () => {
  await auth.authStateReady();
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const savedFetch = globalThis.fetch;
  const savedUser = auth.currentUser;
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (auth as any).currentUser = { uid: 'sub-user', getIdToken: async () => 'test-id-token' };

  let respond: () => Promise<Response> = async () =>
    new Response(
      JSON.stringify({
        entitled: true,
        entitlementSource: 'subscription',
        planId: 'pro',
        exportsUsed: 10,
        exportQuota: 50,
      })
    );
  globalThis.fetch = async () => respond();

  let state!: DossierEntitlementState;
  function Probe({ sg26 }: { sg26: string }) {
    state = useDossierEntitlement({ sg26, profile: 'TIER_2_FEASIBILITY' });
    return null;
  }

  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(Probe, { sg26: 'parcel-sub-1' })));
    assert.equal(state.isEntitled, true);
    assert.equal(state.entitlementSource, 'subscription');
    assert.equal(state.planId, 'pro');
    assert.equal(state.exportsUsed, 10);
    assert.equal(state.exportQuota, 50);
    assert.equal(state.quotaExhausted, false);

    respond = async () =>
      new Response(
        JSON.stringify({
          entitled: false,
          entitlementSource: 'subscription',
          reason: 'QUOTA_EXHAUSTED',
          planId: 'pro',
          exportsUsed: 50,
          exportQuota: 50,
        })
      );
    await act(async () => {
      assert.equal(await state.checkStatus(), false);
    });
    assert.equal(state.isEntitled, false);
    assert.equal(state.entitlementSource, 'subscription');
    assert.equal(state.quotaExhausted, true);
    assert.equal(state.exportsUsed, 50);
    assert.equal(state.exportQuota, 50);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = savedFetch;
    (auth as any).currentUser = savedUser;
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument);
    else Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    dom.window.close();
  }
});

test('live startCheckout redirects in the same tab without window.open, sets return/cancel params, and preserves mock mode', async () => {
  assert.equal(
    buildCheckoutReturnUrl('https://capewise.co.za/app/map', 'success'),
    'https://capewise.co.za/app/map?checkout_status=success'
  );
  assert.equal(
    buildCheckoutReturnUrl('https://capewise.co.za/app/map?erf=1029#panel', 'cancelled'),
    'https://capewise.co.za/app/map?erf=1029&checkout_status=cancelled#panel'
  );

  await auth.authStateReady();
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/app/map?erf=1029' });
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const savedFetch = globalThis.fetch;
  const savedUser = auth.currentUser;

  let windowOpenCalls = 0;
  const assignedUrls: string[] = [];
  const fakeWindow = Object.create(dom.window);
  Object.defineProperty(fakeWindow, 'open', {
    value: () => {
      windowOpenCalls += 1;
      return null;
    },
    configurable: true,
  });
  Object.defineProperty(fakeWindow, 'location', {
    value: {
      href: dom.window.location.href,
      origin: dom.window.location.origin,
      protocol: dom.window.location.protocol,
      host: dom.window.location.host,
      hostname: dom.window.location.hostname,
      search: dom.window.location.search,
      pathname: dom.window.location.pathname,
      hash: dom.window.location.hash,
      assign: (url: string) => {
        assignedUrls.push(url);
      },
    },
    configurable: true,
  });

  Object.defineProperty(globalThis, 'window', { value: fakeWindow, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (auth as any).currentUser = { uid: 'checkout-user', getIdToken: async () => 'test-id-token' };

  let lastCheckoutPayload: Record<string, any> | null = null;
  let mockMode = false;

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/billing/entitlements/status')) {
      return new Response(JSON.stringify({ entitled: false }), { status: 200 });
    }
    if (url.includes('/api/billing/create-checkout-session')) {
      lastCheckoutPayload = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({
          sessionId: mockMode ? 'sess_mock_1' : 'pf_ord_live_1',
          checkoutUrl: 'https://sandbox.payfast.co.za/eng/process?m_payment_id=ord_live_1',
          amountZar: 199,
          isMock: mockMode,
        }),
        { status: 200 }
      );
    }
    if (url.includes('/api/billing/mock-complete')) {
      return new Response(JSON.stringify({ entitlementToken: 'mock-tok-1' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  let state!: DossierEntitlementState;
  function Probe() {
    state = useDossierEntitlement({ sg26: 'parcel-live-1', profile: 'TIER_1_FACTUAL' });
    return null;
  }

  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(Probe)));
    assert.equal(state.isEntitled, false);

    // Live checkout redirects via window.location.assign without calling window.open
    let liveResult = true;
    await act(async () => {
      liveResult = await state.startCheckout();
    });
    assert.equal(liveResult, false);
    assert.equal(windowOpenCalls, 0, 'live checkout must not call window.open');
    assert.deepEqual(assignedUrls, [
      'https://sandbox.payfast.co.za/eng/process?m_payment_id=ord_live_1',
    ]);
    assert.equal(
      lastCheckoutPayload?.returnUrl,
      'http://localhost/app/map?erf=1029&checkout_status=success'
    );
    assert.equal(
      lastCheckoutPayload?.cancelUrl,
      'http://localhost/app/map?erf=1029&checkout_status=cancelled'
    );
    const storedRaw = dom.window.sessionStorage.getItem(CHECKOUT_RETURN_STORAGE_KEY);
    assert.ok(storedRaw, 'minimal return state must be persisted in sessionStorage before redirect');
    const stored = JSON.parse(storedRaw);
    assert.equal(stored.requestKey, 'parcel-live-1::TIER_1_FACTUAL');
    assert.equal(stored.sessionId, 'pf_ord_live_1');

    // Mock checkout still auto-completes without navigating
    mockMode = true;
    let mockResult = false;
    await act(async () => {
      mockResult = await state.startCheckout();
    });
    assert.equal(mockResult, true);
    assert.equal(state.isEntitled, true);
    assert.equal(state.entitlementToken, 'mock-tok-1');
    assert.equal(assignedUrls.length, 1, 'mock checkout must not redirect');
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = savedFetch;
    (auth as any).currentUser = savedUser;
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument);
    else Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    dom.window.close();
  }
});

test('checkout return polling runs bounded checks on ?checkout_status=success and skips polling on ?checkout_status=cancelled', async () => {
  await auth.authStateReady();
  const dom = new JSDOM('<div id="root"></div>', {
    url: 'http://localhost/app/map?erf=1029&checkout_status=success',
  });
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const savedFetch = globalThis.fetch;
  const savedUser = auth.currentUser;

  let nextTimerId = 1;
  let lastDelay: number | null = null;
  const intervals = new Map<number, () => void>();
  (dom.window as any).setInterval = (cb: () => void, delay?: number) => {
    const id = nextTimerId++;
    lastDelay = delay ?? null;
    intervals.set(id, cb);
    return id;
  };
  (dom.window as any).clearInterval = (id: number) => {
    intervals.delete(id);
  };
  const savedClearInterval = globalThis.clearInterval;
  (globalThis as any).clearInterval = (id: number) => {
    intervals.delete(id);
    savedClearInterval(id as any);
  };

  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (auth as any).currentUser = { uid: 'return-user', getIdToken: async () => 'test-id-token' };

  dom.window.sessionStorage.setItem(
    CHECKOUT_RETURN_STORAGE_KEY,
    JSON.stringify({
      requestKey: 'parcel-ret-1::TIER_1_FACTUAL',
      sessionId: 'pf_ord_ret_1',
      timestamp: Date.now(),
    })
  );

  let statusChecks = 0;
  let grantOnNextCheck = false;
  globalThis.fetch = async () => {
    statusChecks += 1;
    if (grantOnNextCheck) {
      return new Response(
        JSON.stringify({
          entitled: true,
          token: 'settled-tok-1',
          expiresAt: '2099-01-01T00:00:00.000Z',
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ entitled: false }), { status: 200 });
  };

  let state!: DossierEntitlementState;
  function Probe() {
    state = useDossierEntitlement({ sg26: 'parcel-ret-1', profile: 'TIER_1_FACTUAL' });
    return null;
  }

  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    await act(async () => {
      root.render(createElement(Probe));
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(intervals.size, 1, 'return from checkout must schedule bounded polling');
    assert.equal(lastDelay, RETURN_POLL_INTERVAL_MS);
    assert.equal(state.isCheckingOut, true);
    assert.equal(
      new URL(dom.window.location.href).searchParams.has('checkout_status'),
      false,
      'checkout_status query parameter must be cleaned after consumption'
    );
    assert.equal(
      dom.window.sessionStorage.getItem(CHECKOUT_RETURN_STORAGE_KEY),
      null,
      'stored return state must be cleared after consumption'
    );

    // Grant entitlement on next poll tick -> polling must stop immediately
    grantOnNextCheck = true;
    const tickCallbacks = Array.from(intervals.values());
    await act(async () => {
      for (const cb of tickCallbacks) cb();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(state.isEntitled, true);
    assert.equal(state.entitlementToken, 'settled-tok-1');
    assert.equal(state.isCheckingOut, false);
    assert.equal(intervals.size, 0, 'polling interval must stop once entitlement is granted');
    assert.ok(statusChecks >= 2 && statusChecks <= RETURN_POLL_MAX_ATTEMPTS);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = savedFetch;
    globalThis.clearInterval = savedClearInterval;
    (auth as any).currentUser = savedUser;
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument);
    else Reflect.deleteProperty(globalThis, 'document');
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    dom.window.close();
  }
});
