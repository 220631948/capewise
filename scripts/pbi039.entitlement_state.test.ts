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

test('useDossierEntitlement resolves guest_cookie entitlement with credentials included when auth.currentUser is null and scopes by (sg26, profile)', async () => {
  await auth.authStateReady();
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const savedFetch = globalThis.fetch;
  const savedUser = auth.currentUser;
  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (auth as any).currentUser = null;

  const seenRequests: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    seenRequests.push({ url, init });
    if (url.includes('sg26=parcel-guest-1') && url.includes('profile=TIER_2_FEASIBILITY')) {
      return new Response(
        JSON.stringify({
          entitled: true,
          isEntitled: true,
          entitlementSource: 'guest_cookie',
          sealId: 'seal_guest_001',
          shortCode: 'CW-GUEST001',
          downloadUrl: '/api/commercial/artifacts/seal_guest_001/download',
          expiresAt: '2099-01-01T00:00:00.000Z',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        entitled: false,
        isEntitled: false,
        entitlementSource: null,
        sealId: null,
        shortCode: null,
        downloadUrl: null,
        expiresAt: null,
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as typeof fetch;

  let state!: DossierEntitlementState;
  function Probe({ sg26, profile }: { sg26: string; profile: DossierProfile }) {
    state = useDossierEntitlement({ sg26, profile });
    return null;
  }

  const root = createRoot(dom.window.document.getElementById('root')!);
  try {
    // 1. Paid (parcel-guest-1, TIER_2_FEASIBILITY) resolves via signed cookie with credentials: 'include'
    await act(async () =>
      root.render(createElement(Probe, { sg26: 'parcel-guest-1', profile: 'TIER_2_FEASIBILITY' }))
    );
    assert.equal(state.isEntitled, true);
    assert.equal(state.entitlementSource, 'guest_cookie');
    assert.equal(state.sealId, 'seal_guest_001');
    assert.equal(state.shortCode, 'CW-GUEST001');
    assert.equal(state.downloadUrl, '/api/commercial/artifacts/seal_guest_001/download');
    assert.equal(seenRequests[0]?.init?.credentials, 'include');
    assert.equal(seenRequests[0]?.init?.headers, undefined, 'guest request must not send Authorization header');

    // 2. Switching to unpaid tier fails closed
    await act(async () =>
      root.render(createElement(Probe, { sg26: 'parcel-guest-1', profile: 'TIER_1_FACTUAL' }))
    );
    assert.equal(state.isEntitled, false);
    assert.equal(state.sealId, null);
    assert.equal(state.downloadUrl, null);

    // 3. Switching to different parcel fails closed
    await act(async () =>
      root.render(createElement(Probe, { sg26: 'parcel-guest-2', profile: 'TIER_2_FEASIBILITY' }))
    );
    assert.equal(state.isEntitled, false);

    // 4. Switching back to paid (parcel-guest-1, TIER_2_FEASIBILITY) re-validates
    await act(async () =>
      root.render(createElement(Probe, { sg26: 'parcel-guest-1', profile: 'TIER_2_FEASIBILITY' }))
    );
    assert.equal(state.isEntitled, true);
    assert.equal(state.entitlementSource, 'guest_cookie');
    assert.equal(state.sealId, 'seal_guest_001');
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
