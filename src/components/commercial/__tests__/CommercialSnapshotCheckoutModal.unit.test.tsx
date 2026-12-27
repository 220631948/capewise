/**
 * ============================================================
 * FILE: src/components/commercial/__tests__/CommercialSnapshotCheckoutModal.unit.test.tsx
 * PURPOSE:
 *   Unit tests for CommercialSnapshotCheckoutModal verifying inline
 *   recovery from lookup errors (ERF_NOT_FOUND_IN_SUBURB with Clear suburb,
 *   ERF_NOT_FOUND, 503 cadastre outage), inline INVALID_BUYER_EMAIL rendering,
 *   profile-specific acknowledgement copy without UDZ tax disclaimer, and
 *   profile propagation in cancelUrl.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { DOSSIER_ACKNOWLEDGEMENT_COPY } from '@/shared/commercialCheckoutContract';

type FetchMock = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

async function withCheckoutModalDom(
  props: {
    erfNumber?: string;
    suburb?: string;
    initialProfile?: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
    user?: { email?: string | null } | null;
  },
  fetchMock: FetchMock,
  run: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const globalsToRestore: Array<[string, unknown]> = [];
  const setGlobal = (key: string, value: unknown) => {
    globalsToRestore.push([key, (globalThis as Record<string, unknown>)[key]]);
    (globalThis as Record<string, unknown>)[key] = value;
  };

  setGlobal('window', dom.window);
  setGlobal('document', dom.window.document);
  setGlobal('EventTarget', dom.window.EventTarget);
  setGlobal('Event', dom.window.Event);
  setGlobal('CustomEvent', dom.window.CustomEvent);
  setGlobal('NodeFilter', dom.window.NodeFilter);
  setGlobal('Node', dom.window.Node);
  setGlobal('Element', dom.window.Element);
  setGlobal('HTMLElement', dom.window.HTMLElement);
  setGlobal('HTMLFormElement', dom.window.HTMLFormElement);
  setGlobal('SVGElement', dom.window.SVGElement);
  setGlobal('getComputedStyle', dom.window.getComputedStyle.bind(dom.window));
  setGlobal('MutationObserver', dom.window.MutationObserver);
  setGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0));
  setGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  setGlobal('fetch', fetchMock);

  const { createRoot } = await import('react-dom/client');
  const { CommercialSnapshotCheckoutModal } = await import(
    '@/components/commercial/CommercialSnapshotCheckoutModal'
  );

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(CommercialSnapshotCheckoutModal, {
          isOpen: true,
          onClose: () => {},
          erfNumber: props.erfNumber ?? '',
          suburb: props.suburb ?? '',
          initialProfile: props.initialProfile ?? 'TIER_1_FACTUAL',
          user: props.user ?? null,
        })
      );
    });
    await run({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const [key, prev] of globalsToRestore.reverse()) {
      (globalThis as Record<string, unknown>)[key] = prev;
    }
    dom.window.close();
  }
}

function setInputValue(dom: JSDOM, input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

function findButtonByText(doc: Document, label: string): HTMLButtonElement | undefined {
  return Array.from(doc.querySelectorAll('button')).find((b) =>
    b.textContent?.trim().includes(label)
  ) as HTMLButtonElement | undefined;
}

describe('CommercialSnapshotCheckoutModal', () => {
  it('renders profile-specific acknowledgement copy without UDZ tax disclaimer and switches copy on tier change', async () => {
    await withCheckoutModalDom(
      { erfNumber: '', suburb: '', initialProfile: 'TIER_1_FACTUAL' },
      async () => new Response('{}', { status: 200 }),
      async ({ dom }) => {
        const bodyText1 = dom.window.document.body.textContent || '';
        assert.ok(bodyText1.includes(DOSSIER_ACKNOWLEDGEMENT_COPY.TIER_1_FACTUAL.label));
        assert.doesNotMatch(bodyText1, /UDZ zone polygons/i);
        assert.doesNotMatch(bodyText1, /not tax advice/i);

        const tier2Btn = findButtonByText(dom.window.document, 'Tier 2 — PermitWise');
        assert.ok(tier2Btn, 'Tier 2 selector button must be present');
        await act(async () => {
          tier2Btn.click();
        });

        const bodyText2 = dom.window.document.body.textContent || '';
        assert.ok(bodyText2.includes(DOSSIER_ACKNOWLEDGEMENT_COPY.TIER_2_FEASIBILITY.label));
        assert.doesNotMatch(bodyText2, /UDZ zone polygons/i);
      }
    );
  });

  it('keeps inputs visible on ERF_NOT_FOUND_IN_SUBURB and provides one-click Clear suburb recovery', async () => {
    const requestedUrls: string[] = [];
    await withCheckoutModalDom(
      { erfNumber: '', suburb: '', initialProfile: 'TIER_2_FEASIBILITY', user: { email: 'buyer@example.com' } },
      async (url) => {
        requestedUrls.push(String(url));
        return new Response(
          JSON.stringify({ error: 'ERF_NOT_FOUND_IN_SUBURB', code: 'ERF_NOT_FOUND_IN_SUBURB' }),
          { status: 404, headers: { 'Content-Type': 'application/json' } }
        );
      },
      async ({ dom }) => {
        const doc = dom.window.document;
        const erfInput = doc.getElementById('checkout-erf-number') as HTMLInputElement;
        const suburbInput = doc.getElementById('checkout-suburb') as HTMLInputElement;
        const ackCheckbox = doc.getElementById('checkout-acknowledge') as HTMLInputElement;
        assert.ok(erfInput && suburbInput && ackCheckbox);

        await act(async () => {
          setInputValue(dom, erfInput, '55443');
          setInputValue(dom, suburbInput, 'WrongSuburb');
          ackCheckbox.click();
        });

        const submitBtn = findButtonByText(doc, 'Create Checkout Session');
        assert.ok(submitBtn && !submitBtn.disabled);

        await act(async () => {
          submitBtn.click();
        });

        assert.equal(requestedUrls.length, 1);
        const alertEl = doc.querySelector('[role="alert"]');
        assert.ok(alertEl, 'Error alert must render');
        assert.match(alertEl.textContent || '', /not found in WrongSuburb/i);

        // Form inputs MUST remain visible and editable
        const erfAfter = doc.getElementById('checkout-erf-number') as HTMLInputElement | null;
        const suburbAfter = doc.getElementById('checkout-suburb') as HTMLInputElement | null;
        assert.ok(erfAfter && suburbAfter, 'Form inputs must stay visible after lookup error');
        assert.equal(erfAfter.value, '55443');
        assert.equal(suburbAfter.value, 'WrongSuburb');

        // One-click Clear suburb button clears suburb and dismisses the error
        const clearSuburbBtn = findButtonByText(doc, 'Clear suburb');
        assert.ok(clearSuburbBtn, 'Clear suburb button must be offered on ERF_NOT_FOUND_IN_SUBURB');
        await act(async () => {
          clearSuburbBtn.click();
        });

        assert.equal((doc.getElementById('checkout-suburb') as HTMLInputElement).value, '');
        assert.equal(doc.querySelector('[role="alert"]'), null);
      }
    );
  });

  it('keeps inputs visible on 503 cadastre outage and appends profile=TIER_2_FEASIBILITY to cancelUrl on checkout', async () => {
    let checkoutPayload: Record<string, unknown> | null = null;
    let lookupAttempts = 0;

    await withCheckoutModalDom(
      { erfNumber: '', suburb: '', initialProfile: 'TIER_2_FEASIBILITY', user: { email: 'buyer@example.com' } },
      async (url, init) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/commercial/lookup/erf')) {
          lookupAttempts += 1;
          if (lookupAttempts === 1) {
            return new Response(
              JSON.stringify({
                error: 'City of Cape Town cadastre service is temporarily unavailable.',
                code: 'COCT_CADASTRE_UNAVAILABLE',
              }),
              { status: 503, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(
            JSON.stringify({ erfNumber: '55443', suburb: 'Claremont', sg26Code: 'C01600000005544300000' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (urlStr.includes('/api/commercial/checkout/snapshot')) {
          checkoutPayload = JSON.parse(String(init?.body || '{}'));
          return new Response(
            JSON.stringify({
              sessionId: 'pf_ord_0123456789abcdef0123456789abcdef',
              checkoutUrl: '#redirect-stub',
              amountZar: 450,
              profile: 'TIER_2_FEASIBILITY',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('{}', { status: 404 });
      },
      async ({ dom }) => {
        const doc = dom.window.document;
        const erfInput = doc.getElementById('checkout-erf-number') as HTMLInputElement;
        const ackCheckbox = doc.getElementById('checkout-acknowledge') as HTMLInputElement;

        await act(async () => {
          setInputValue(dom, erfInput, '55443');
          ackCheckbox.click();
        });

        // First attempt hits 503 — form stays visible
        await act(async () => {
          findButtonByText(doc, 'Create Checkout Session')!.click();
        });
        assert.ok(doc.querySelector('[role="alert"]'));
        assert.ok(doc.getElementById('checkout-erf-number'));

        // Retry succeeds and sends profile=TIER_2_FEASIBILITY in cancelUrl
        await act(async () => {
          findButtonByText(doc, 'Try again')!.click();
        });
        assert.ok(checkoutPayload, 'Checkout POST must be sent on retry');
        const cancelUrl = new URL(String(checkoutPayload.cancelUrl));
        assert.equal(cancelUrl.pathname, '/commercial/cancel');
        assert.equal(cancelUrl.searchParams.get('erfNumber'), '55443');
        assert.equal(cancelUrl.searchParams.get('suburb'), 'Claremont');
        assert.equal(cancelUrl.searchParams.get('profile'), 'TIER_2_FEASIBILITY');
      }
    );
  });

  it('distinguishes ERF_NOT_FOUND from ERF_NOT_FOUND_IN_SUBURB and keeps form visible without Clear suburb button', async () => {
    await withCheckoutModalDom(
      { erfNumber: '', suburb: '', initialProfile: 'TIER_1_FACTUAL', user: { email: 'buyer@example.com' } },
      async () =>
        new Response(JSON.stringify({ error: 'ERF_NOT_FOUND', code: 'ERF_NOT_FOUND' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        }),
      async ({ dom }) => {
        const doc = dom.window.document;
        const erfInput = doc.getElementById('checkout-erf-number') as HTMLInputElement;
        const ackCheckbox = doc.getElementById('checkout-acknowledge') as HTMLInputElement;

        await act(async () => {
          setInputValue(dom, erfInput, '9999999');
          ackCheckbox.click();
        });

        await act(async () => {
          findButtonByText(doc, 'Create Checkout Session')!.click();
        });

        const alertEl = doc.querySelector('[role="alert"]');
        assert.ok(alertEl);
        assert.match(alertEl.textContent || '', /City of Cape Town cadastre/i);
        assert.equal(findButtonByText(doc, 'Clear suburb'), undefined);
        assert.ok(doc.getElementById('checkout-erf-number'), 'Erf input must remain editable');
      }
    );
  });
});
