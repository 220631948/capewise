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

test('useDossierEntitlement and useEntitlement support credit_pack grants, reject zero-credit grants, and clear creditBalance fail-closed', async () => {
  await auth.authStateReady();
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const savedFetch = globalThis.fetch;
  const savedUser = auth.currentUser;
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (auth as any).currentUser = { uid: 'credit-user', getIdToken: async () => 'credit-id-token' };

  let respond: () => Promise<Response> = async () =>
    new Response(
      JSON.stringify({
        entitled: true,
        entitlementSource: 'credit_pack',
        creditBalance: 5,
        planId: 'free',
        exportsUsed: 5,
        exportQuota: 5,
        quotaExhausted: true,
      })
    );
  globalThis.fetch = async () => respond();

  let dossierState!: DossierEntitlementState;
  let featureState!: EntitlementState;

  function Probe({ sg26 }: { sg26: string }) {
    dossierState = useDossierEntitlement({ sg26, profile: 'TIER_2_FEASIBILITY' });
    featureState = useEntitlement({ sg26, featureKey: 'sectional-units' });
    return null;
  }

  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    // 1. Positive credit_pack grant unlocks both hooks and propagates creditBalance
    await act(async () => root.render(createElement(Probe, { sg26: 'parcel-credit-1' })));
    assert.equal(dossierState.isEntitled, true);
    assert.equal(dossierState.entitlementSource, 'credit_pack');
    assert.equal(dossierState.creditBalance, 5);
    assert.equal(dossierState.quotaExhausted, false);

    assert.equal(featureState.isEntitled, true);
    assert.equal(featureState.entitlementSource, 'credit_pack');
    assert.equal(featureState.creditBalance, 5);
    assert.equal(featureState.quotaExhausted, false);

    // 2. Balance decrement updates in place on checkStatus()
    respond = async () =>
      new Response(
        JSON.stringify({
          entitled: true,
          entitlementSource: 'credit_pack',
          creditBalance: 4,
          planId: 'free',
          exportsUsed: 5,
          exportQuota: 5,
          quotaExhausted: true,
        })
      );
    await act(async () => {
      assert.equal(await dossierState.checkStatus(), true);
    });
    assert.equal(dossierState.isEntitled, true);
    assert.equal(dossierState.entitlementSource, 'credit_pack');
    assert.equal(dossierState.creditBalance, 4);

    // 3. Zero-credit credit_pack response is rejected fail-closed on the client
    respond = async () =>
      new Response(
        JSON.stringify({
          entitled: true,
          entitlementSource: 'credit_pack',
          creditBalance: 0,
        })
      );
    await act(async () => {
      assert.equal(await dossierState.checkStatus(), false);
      assert.equal(await featureState.checkStatus(), false);
    });
    assert.equal(dossierState.isEntitled, false);
    assert.equal(dossierState.entitlementSource, null);
    assert.equal(dossierState.creditBalance, null);
    assert.equal(featureState.isEntitled, false);
    assert.equal(featureState.entitlementSource, null);
    assert.equal(featureState.creditBalance, null);

    // 4. Server exhaustion response with creditBalance: 0 transitions to quotaExhausted
    respond = async () =>
      new Response(
        JSON.stringify({
          entitled: false,
          entitlementSource: 'subscription',
          reason: 'QUOTA_EXHAUSTED',
          planId: 'free',
          exportsUsed: 5,
          exportQuota: 5,
          quotaExhausted: true,
          creditBalance: 0,
        })
      );
    await act(async () => {
      assert.equal(await dossierState.checkStatus(), false);
    });
    assert.equal(dossierState.isEntitled, false);
    assert.equal(dossierState.entitlementSource, 'subscription');
    assert.equal(dossierState.quotaExhausted, true);
    assert.equal(dossierState.creditBalance, 0);

    // 5. PBI-039 fail-closed: 503, network error, parcel switch, and sign-out clear creditBalance to null
    respond = async () =>
      new Response(
        JSON.stringify({
          entitled: true,
          entitlementSource: 'credit_pack',
          creditBalance: 3,
        })
      );
    await act(async () => {
      assert.equal(await dossierState.checkStatus(), true);
    });
    assert.equal(dossierState.creditBalance, 3);

    respond = async () => new Response('{}', { status: 503 });
    await act(async () => {
      assert.equal(await dossierState.checkStatus(), false);
    });
    assert.equal(dossierState.isEntitled, false);
    assert.equal(dossierState.entitlementSource, null);
    assert.equal(dossierState.creditBalance, null);

    respond = async () =>
      new Response(
        JSON.stringify({
          entitled: true,
          entitlementSource: 'credit_pack',
          creditBalance: 2,
        })
      );
    await act(async () => {
      assert.equal(await dossierState.checkStatus(), true);
    });
    assert.equal(dossierState.creditBalance, 2);

    respond = async () => {
      throw new Error('synthetic offline');
    };
    await act(async () => {
      assert.equal(await dossierState.checkStatus(), false);
    });
    assert.equal(dossierState.isEntitled, false);
    assert.equal(dossierState.entitlementSource, null);
    assert.equal(dossierState.creditBalance, null);

    // Mid-flight sign-out clears creditBalance to null
    respond = async () =>
      new Response(
        JSON.stringify({
          entitled: true,
          entitlementSource: 'credit_pack',
          creditBalance: 2,
        })
      );
    await act(async () => root.render(createElement(Probe, { sg26: 'parcel-credit-2' })));
    assert.equal(dossierState.creditBalance, 2);

    let resolveInFlight!: (resp: Response) => void;
    respond = () => new Promise<Response>((resolve) => { resolveInFlight = resolve; });
    let pendingCheck!: Promise<boolean>;
    await act(async () => {
      pendingCheck = dossierState.checkStatus();
    });
    (auth as any).currentUser = null;
    await act(async () => {
      resolveInFlight(
        new Response(
          JSON.stringify({
            entitled: true,
            entitlementSource: 'credit_pack',
            creditBalance: 2,
          })
        )
      );
      await pendingCheck;
    });
    assert.equal(dossierState.isEntitled, false);
    assert.equal(dossierState.entitlementSource, null);
    assert.equal(dossierState.creditBalance, null);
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
