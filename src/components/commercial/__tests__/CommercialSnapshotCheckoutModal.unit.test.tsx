/**
 * ============================================================
 * FILE: src/components/commercial/__tests__/CommercialSnapshotCheckoutModal.unit.test.tsx
 * PURPOSE:
 *   Runtime JSDOM tests for `CommercialSnapshotCheckoutModal` verifying
 *   signed-in account email prefill, buyer email validation gating on the
 *   checkout CTA, fresh closure state after typing a new email, and trimmed
 *   `buyerEmail` payload delivery to `POST /api/commercial/checkout/snapshot`.
 *
 * RESPONSIBILITIES:
 *   - Verify signed-in `user.email` prefills `#checkout-buyer-email`
 *   - Verify empty or invalid email keeps the checkout CTA disabled even
 *     after ticking the acknowledgement checkbox
 *   - Verify editing the email updates closure state and submits the trimmed
 *     email in `POST /api/commercial/checkout/snapshot`
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe JSDOM runtime test (`npm run test:discover`).
 *   Replaces client source checks formerly in
 *   `scripts/commercial-checkout-buyer-email.static.test.ts`.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { CommercialSnapshotCheckoutModal } from '@/components/commercial/CommercialSnapshotCheckoutModal';

function setupRadixDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'HTMLFormElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'fetch',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
  }

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, val] of saved.entries()) {
        g[key] = val;
      }
      dom.window.close();
    },
  };
}

function setNativeInputValue(dom: JSDOM, input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    dom.window.HTMLInputElement.prototype,
    'value',
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

function findCheckoutButton(doc: Document): HTMLButtonElement | null {
  const buttons = Array.from(doc.querySelectorAll('button'));
  return (
    buttons.find((btn) => /Create Checkout Session|Redirecting to payment/i.test(btn.textContent || '')) ??
    null
  );
}

test('CommercialSnapshotCheckoutModal prefills signed-in user email and gates CTA on acknowledgement + valid email', async () => {
  const { dom, container, cleanup } = setupRadixDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(CommercialSnapshotCheckoutModal, {
          isOpen: true,
          onClose: () => undefined,
          erfNumber: '1029',
          suburb: 'Camps Bay',
          user: { email: 'analyst@capewise.test' },
        }),
      );
    });

    const emailInput = dom.window.document.querySelector('#checkout-buyer-email') as HTMLInputElement | null;
    const ackCheckbox = dom.window.document.querySelector('#checkout-acknowledge') as HTMLInputElement | null;
    const submitBtn = findCheckoutButton(dom.window.document);

    assert.ok(emailInput, 'buyer email input must render');
    assert.ok(ackCheckbox, 'acknowledgement checkbox must render');
    assert.ok(submitBtn, 'checkout submit button must render');

    assert.equal(emailInput.value, 'analyst@capewise.test', 'signed-in user email must be prefilled');
    assert.equal(submitBtn.disabled, true, 'CTA must remain disabled until acknowledgement is ticked');

    await act(async () => {
      ackCheckbox.click();
    });
    assert.equal(submitBtn.disabled, false, 'CTA must enable once email is valid and acknowledgement is ticked');

    // Invalid email re-disables CTA and marks field aria-invalid
    await act(async () => {
      setNativeInputValue(dom, emailInput, 'not-an-email');
    });
    assert.equal(submitBtn.disabled, true, 'CTA must disable when email is invalid');
    assert.equal(emailInput.getAttribute('aria-invalid'), 'true');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('CommercialSnapshotCheckoutModal updates closure state after typing and sends trimmed buyerEmail on submit', async () => {
  const { dom, container, cleanup } = setupRadixDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  const fetchCalls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    fetchCalls.push({ url, method, body });

    if (url.includes('/api/commercial/lookup/erf')) {
      return new Response(
        JSON.stringify({ erfNumber: '1029', suburb: 'Camps Bay', sg26Code: 'C01600070000102900000' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('/api/commercial/checkout/snapshot')) {
      return new Response(
        JSON.stringify({
          sessionId: 'sess_test_1',
          checkoutUrl: 'http://localhost/commercial/success?session=sess_test_1',
          amountZar: 199,
          profile: 'TIER_1_FACTUAL',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ error: 'unexpected url' }), { status: 404 });
  }) as typeof fetch;

  try {
    // Open as guest (empty initial email) to verify typing updates closure state
    await act(async () => {
      root.render(
        React.createElement(CommercialSnapshotCheckoutModal, {
          isOpen: true,
          onClose: () => undefined,
          erfNumber: '1029',
          suburb: 'Camps Bay',
          user: null,
        }),
      );
    });

    const emailInput = dom.window.document.querySelector('#checkout-buyer-email') as HTMLInputElement;
    const ackCheckbox = dom.window.document.querySelector('#checkout-acknowledge') as HTMLInputElement;
    const submitBtn = findCheckoutButton(dom.window.document)!;

    assert.equal(emailInput.value, '', 'guest email must start empty');
    assert.equal(submitBtn.disabled, true, 'CTA must be disabled when email is empty');

    await act(async () => {
      ackCheckbox.click();
    });
    assert.equal(submitBtn.disabled, true, 'CTA must remain disabled when email is still empty');

    // Type an email with surrounding whitespace to test both fresh closure state and trimming
    await act(async () => {
      setNativeInputValue(dom, emailInput, '  guest.buyer@capewise.test  ');
    });
    assert.equal(submitBtn.disabled, false, 'CTA must enable once valid email is entered');

    await act(async () => {
      submitBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    const checkoutPost = fetchCalls.find((c) => c.url.includes('/api/commercial/checkout/snapshot'));
    assert.ok(checkoutPost, 'clicking CTA must POST to /api/commercial/checkout/snapshot');
    assert.equal(checkoutPost.method, 'POST');
    assert.equal(
      checkoutPost.body?.buyerEmail,
      'guest.buyer@capewise.test',
      'POST payload must carry the updated, trimmed buyerEmail rather than a stale empty string',
    );
    assert.equal(checkoutPost.body?.erfNumber, '1029');
    assert.equal(checkoutPost.body?.suburb, 'Camps Bay');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
