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
 * AI AGENT NOTES: Synthetic auth is not proof of Firebase or browser acceptance.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { auth } from '../src/lib/firebase.ts';
import {
  useDossierEntitlement,
  type DossierEntitlementState,
} from '../src/hooks/useDossierEntitlement.ts';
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
  const granted = () =>
    new Response(
      JSON.stringify({ entitled: true, token: 'test-entitlement', expiresAt: '2099-01-01' })
    );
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
    await act(async () => {
      assert.equal(await state.checkStatus(), false);
    });
    expectDenied();
    respond = async () => granted();
    await act(async () => {
      await state.checkStatus();
    });
    respond = async () => {
      throw new Error('synthetic offline');
    };
    await act(async () => {
      await state.checkStatus();
    });
    expectDenied();
    let resolveOld!: (response: Response) => void;
    const oldCheckStatus = state.checkStatus;
    respond = () =>
      new Promise<Response>((resolve) => {
        resolveOld = resolve;
      });
    let oldRequest!: Promise<boolean>;
    await act(async () => {
      oldRequest = state.checkStatus();
    });
    respond = async () => new Response('{}', { status: 503 });
    await act(async () => root.render(createElement(Probe, { sg26: 'parcel-b' })));
    await act(async () => {
      resolveOld(granted());
      await oldRequest;
    });
    expectDenied();
    respond = async () => granted();
    await act(async () => {
      await state.checkStatus();
    });
    await act(async () => {
      assert.equal(await oldCheckStatus(), false);
    });
    assert.equal(state.isEntitled, true, 'an old parcel poll must not clear a new grant');
    respond = async () => new Response('{}', { status: 503 });
    await act(async () =>
      root.render(createElement(Probe, { sg26: 'parcel-b', profile: 'TIER_2_FEASIBILITY' }))
    );
    expectDenied();
    respond = async () => granted();
    await act(async () => {
      await state.checkStatus();
    });
    await act(async () => root.render(createElement(Probe, { sg26: '' })));
    expectDenied();
    respond = async () => granted();
    await act(async () => root.render(createElement(Probe, { sg26: 'parcel-c' })));
    respond = () =>
      new Promise<Response>((resolve) => {
        resolveOld = resolve;
      });
    await act(async () => {
      oldRequest = state.checkStatus();
    });
    (auth as any).currentUser = null;
    await act(async () => {
      resolveOld(granted());
      await oldRequest;
    });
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
