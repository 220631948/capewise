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
 *   Expanded to cover both useDossierEntitlement and useEntitlement, plus
 *   slow-network sequential polling, unmount abort/resolution, and visibility pausing.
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

function createAbortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

test('useBillingEntitlementCore slow-network (2100ms) checkout confirms on attempt 1 with 0 discarded paid responses and 1 concurrent request', async () => {
  await auth.authStateReady();
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const savedFetch = globalThis.fetch;
  const savedSetTimeout = globalThis.setTimeout;
  const savedClearTimeout = globalThis.clearTimeout;
  const savedUser = auth.currentUser;

  Object.defineProperty(dom.window.document, 'hidden', { configurable: true, get: () => false });
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (auth as any).currentUser = { uid: 'slow-user', getIdToken: async () => 'test-id-token' };

  const popup = { closed: false, close() { this.closed = true; } };
  (dom.window as any).open = () => popup;

  let nextTimerId = 1;
  const pollTimers = new Map<number, { delay: number; cb: () => void }>();
  globalThis.setTimeout = ((cb: (...args: any[]) => void, delay?: number) => {
    if (delay === 2000) {
      const id = nextTimerId++;
      pollTimers.set(id, { delay, cb: () => cb() });
      return id as unknown as ReturnType<typeof setTimeout>;
    }
    return savedSetTimeout(cb, delay);
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
    if (pollTimers.has(id as unknown as number)) {
      pollTimers.delete(id as unknown as number);
      return;
    }
    savedClearTimeout(id);
  }) as typeof clearTimeout;

  let pollStatusCalls = 0;
  let inFlightStatus = 0;
  let maxConcurrentStatus = 0;
  let paidResponsesDelivered = 0;
  let checkoutStarted = false;
  let resolveSlowPaid!: (res: Response) => void;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/billing/create-checkout-session')) {
      checkoutStarted = true;
      return new Response(
        JSON.stringify({ isMock: false, checkoutUrl: 'https://payfast.example/checkout/123' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (!checkoutStarted) {
      return new Response(JSON.stringify({ entitled: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    pollStatusCalls += 1;
    inFlightStatus += 1;
    maxConcurrentStatus = Math.max(maxConcurrentStatus, inFlightStatus);
    return new Promise<Response>((resolve, reject) => {
      const signal = init?.signal;
      const onAbort = () => {
        inFlightStatus -= 1;
        reject(createAbortError());
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      resolveSlowPaid = (res) => {
        signal?.removeEventListener('abort', onAbort);
        inFlightStatus -= 1;
        paidResponsesDelivered += 1;
        resolve(res);
      };
    });
  }) as typeof fetch;

  let state!: DossierEntitlementState;
  function Probe() {
    state = useDossierEntitlement({ sg26: 'parcel-slow-2100', profile: 'TIER_1_FACTUAL' });
    return null;
  }

  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(Probe)));
    assert.equal(state.isEntitled, false);

    let checkoutPromise!: Promise<boolean>;
    await act(async () => {
      checkoutPromise = state.startCheckout();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(pollTimers.size, 1, 'checkout must schedule one sequential 2000ms timer');

    // Trigger attempt 1 at t=2000ms; response will take 2100ms (past the next 2000ms mark)
    const [[firstId, firstTimer]] = Array.from(pollTimers.entries());
    assert.equal(firstTimer.delay, 2000);
    pollTimers.delete(firstId);
    await act(async () => {
      firstTimer.cb();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(pollStatusCalls, 1);
    assert.equal(inFlightStatus, 1);
    assert.equal(pollTimers.size, 0, 'no second poll timer may be scheduled while 2100ms check is in flight');

    // Deliver paid response after 2100ms
    await act(async () => {
      resolveSlowPaid(
        new Response(
          JSON.stringify({ entitled: true, token: 'paid-claim-slow', expiresAt: '2099-01-01' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const checkoutResult = await checkoutPromise;
    assert.equal(checkoutResult, true, 'startCheckout must confirm entitlement on attempt 1');
    assert.equal(state.isEntitled, true);
    assert.equal(state.entitlementToken, 'paid-claim-slow');
    assert.equal(state.isCheckingOut, false);
    assert.equal(popup.closed, true, 'popup must close upon entitlement grant');
    assert.equal(pollStatusCalls, 1, 'only 1 paid status request should be sent');
    assert.equal(paidResponsesDelivered, 1);
    assert.equal(maxConcurrentStatus, 1, 'maximum concurrent status requests must be 1');
    assert.equal(pollTimers.size, 0);
  } finally {
    await act(async () => root.unmount());
    globalThis.setTimeout = savedSetTimeout;
    globalThis.clearTimeout = savedClearTimeout;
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

test('useBillingEntitlementCore unmount aborts active status fetch and resolves startCheckout promise to false', async () => {
  await auth.authStateReady();
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const savedFetch = globalThis.fetch;
  const savedSetTimeout = globalThis.setTimeout;
  const savedClearTimeout = globalThis.clearTimeout;
  const savedUser = auth.currentUser;

  Object.defineProperty(dom.window.document, 'hidden', { configurable: true, get: () => false });
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (auth as any).currentUser = { uid: 'unmount-user', getIdToken: async () => 'test-id-token' };

  const popup = { closed: false, close() { this.closed = true; } };
  (dom.window as any).open = () => popup;

  let nextTimerId = 1;
  const pollTimers = new Map<number, () => void>();
  globalThis.setTimeout = ((cb: (...args: any[]) => void, delay?: number) => {
    if (delay === 2000) {
      const id = nextTimerId++;
      pollTimers.set(id, () => cb());
      return id as unknown as ReturnType<typeof setTimeout>;
    }
    return savedSetTimeout(cb, delay);
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
    if (pollTimers.has(id as unknown as number)) {
      pollTimers.delete(id as unknown as number);
      return;
    }
    savedClearTimeout(id);
  }) as typeof clearTimeout;

  let checkoutStarted = false;
  let activePollSignal: AbortSignal | undefined;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/billing/create-checkout-session')) {
      checkoutStarted = true;
      return new Response(
        JSON.stringify({ isMock: false, checkoutUrl: 'https://payfast.example/checkout/456' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (!checkoutStarted) {
      return new Response(JSON.stringify({ entitled: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    activePollSignal = init?.signal;
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(createAbortError()), { once: true });
    });
  }) as typeof fetch;

  let state!: DossierEntitlementState;
  function Probe() {
    state = useDossierEntitlement({ sg26: 'parcel-unmount', profile: 'TIER_1_FACTUAL' });
    return null;
  }

  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(Probe)));

    let checkoutPromise!: Promise<boolean>;
    await act(async () => {
      checkoutPromise = state.startCheckout();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Fire attempt 1 so a status fetch is in flight
    const [[firstId, firstCb]] = Array.from(pollTimers.entries());
    pollTimers.delete(firstId);
    await act(async () => {
      firstCb();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.ok(activePollSignal, 'status fetch must receive an AbortSignal');
    assert.equal(activePollSignal.aborted, false);

    // Unmount while status fetch is in flight
    await act(async () => root.unmount());

    assert.equal(activePollSignal.aborted, true, 'unmount must abort the active status fetch');
    assert.equal(popup.closed, true, 'unmount must close open checkout popup');
    assert.equal(pollTimers.size, 0, 'unmount must clear polling timers');

    const checkoutResult = await checkoutPromise;
    assert.equal(checkoutResult, false, 'unmount must resolve startCheckout promise to false');
  } finally {
    globalThis.setTimeout = savedSetTimeout;
    globalThis.clearTimeout = savedClearTimeout;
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

test('useBillingEntitlementCore pauses checkout polling when document.hidden is true and resumes on visibilitychange', async () => {
  await auth.authStateReady();
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const savedFetch = globalThis.fetch;
  const savedSetTimeout = globalThis.setTimeout;
  const savedClearTimeout = globalThis.clearTimeout;
  const savedUser = auth.currentUser;

  let hiddenState = false;
  Object.defineProperty(dom.window.document, 'hidden', {
    configurable: true,
    get: () => hiddenState,
  });

  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (auth as any).currentUser = { uid: 'vis-user', getIdToken: async () => 'test-id-token' };

  const popup = { closed: false, close() { this.closed = true; } };
  (dom.window as any).open = () => popup;

  let nextTimerId = 1;
  const pollTimers = new Map<number, () => void>();
  globalThis.setTimeout = ((cb: (...args: any[]) => void, delay?: number) => {
    if (delay === 2000) {
      const id = nextTimerId++;
      pollTimers.set(id, () => cb());
      return id as unknown as ReturnType<typeof setTimeout>;
    }
    return savedSetTimeout(cb, delay);
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
    if (pollTimers.has(id as unknown as number)) {
      pollTimers.delete(id as unknown as number);
      return;
    }
    savedClearTimeout(id);
  }) as typeof clearTimeout;

  let checkoutStarted = false;
  let pollStatusCalls = 0;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/billing/create-checkout-session')) {
      checkoutStarted = true;
      return new Response(
        JSON.stringify({ isMock: false, checkoutUrl: 'https://payfast.example/checkout/789' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (!checkoutStarted) {
      return new Response(JSON.stringify({ entitled: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    pollStatusCalls += 1;
    return new Response(
      JSON.stringify({ entitled: true, token: 'visible-claim-granted', expiresAt: '2099-01-01' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  let state!: DossierEntitlementState;
  function Probe() {
    state = useDossierEntitlement({ sg26: 'parcel-vis', profile: 'TIER_1_FACTUAL' });
    return null;
  }

  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    await act(async () => root.render(createElement(Probe)));

    let checkoutPromise!: Promise<boolean>;
    await act(async () => {
      checkoutPromise = state.startCheckout();
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(pollTimers.size, 1, 'visible tab must schedule a polling timer');

    // Switch to hidden tab: timer must clear and 0 requests fire
    hiddenState = true;
    await act(async () => {
      dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
      await Promise.resolve();
    });
    assert.equal(pollTimers.size, 0, 'polling timer must pause while document.hidden is true');
    assert.equal(pollStatusCalls, 0, 'hidden tab must send 0 polling requests');

    // Return to visible tab: immediate status check fires and resolves checkout
    hiddenState = false;
    await act(async () => {
      dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
      await Promise.resolve();
      await Promise.resolve();
    });

    const checkoutResult = await checkoutPromise;
    assert.equal(checkoutResult, true);
    assert.equal(pollStatusCalls, 1, 'visibilitychange to visible must trigger immediate check');
    assert.equal(state.isEntitled, true);
    assert.equal(pollTimers.size, 0);
  } finally {
    await act(async () => root.unmount());
    globalThis.setTimeout = savedSetTimeout;
    globalThis.clearTimeout = savedClearTimeout;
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
