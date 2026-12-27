/**
 * ============================================================
 * FILE: src/components/commercial/__tests__/CommercialSnapshotCheckoutModal.unit.test.tsx
 * PURPOSE:
 *   Unit tests for CommercialSnapshotCheckoutModal verifying inline error
 *   editing on 404 lookup failures (including one-click Clear suburb on
 *   ERF_NOT_FOUND_IN_SUBURB), INVALID_BUYER_EMAIL alert visibility,
 *   transient 503 error retryability, profile-specific acknowledgement copy
 *   without UDZ tax disclaimer, and cancelUrl profile preservation.
 *
 * RESPONSIBILITIES:
 *   - Verify 404 ERF_NOT_FOUND and ERF_NOT_FOUND_IN_SUBURB keep inputs editable without a blind Try again loop
 *   - Verify ERF_NOT_FOUND_IN_SUBURB offers one-click Clear suburb recovery while ERF_NOT_FOUND does not
 *   - Verify editing inputs clears the error alert while preserving email and selected tier
 *   - Verify INVALID_BUYER_EMAIL renders visibly in role="alert" while form stays editable
 *   - Verify transient 503 lookup failures show Try again while keeping form editable and propagate profile in cancelUrl
 *   - Verify acknowledgement copy and aria-label match the selected dossier profile with no UDZ/tax wording
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/components/commercial/CommercialSnapshotCheckoutModal.tsx.
 *
 * KEY ELEMENTS:
 *   - JSDOM harness with Radix Dialog globals
 *   - Fetch stubbing for /api/commercial/lookup/erf and /api/commercial/checkout/snapshot
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/commercial/CommercialSnapshotCheckoutModal
 *   - @/shared/commercialCheckoutContract
 *
 * DATA FLOW:
 *   Input: simulated guest checkout interactions and HTTP status responses
 *   Output: assertions on DOM visibility, alert content, form inputs, and checkout payload
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Unified master and checkout-resilience unit tests covering Clear suburb,
 *     parcel unlock on 404, INVALID_BUYER_EMAIL, 503 retry, acknowledgement copy, and cancelUrl profile.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  CommercialSnapshotCheckoutModal,
  getDossierAcknowledgementCopy,
} from '@/components/commercial/CommercialSnapshotCheckoutModal';
import { DOSSIER_ACKNOWLEDGEMENT_COPY } from '@/shared/commercialCheckoutContract';

interface ModalTestContext {
  dom: JSDOM;
  rootNode: HTMLElement;
}

async function withCheckoutModal(
  props: Partial<React.ComponentProps<typeof CommercialSnapshotCheckoutModal>>,
  fetchImpl: typeof fetch,
  fn: (ctx: ModalTestContext) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/pricing',
  });

  const keys = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLFormElement',
    'SVGElement',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
    'fetch',
  ] as const;

  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, unknown>();
  for (const key of keys) {
    saved.set(key, g[key]);
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.fetch = fetchImpl;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(CommercialSnapshotCheckoutModal, {
          isOpen: true,
          onClose: () => {},
          erfNumber: '',
          suburb: '',
          initialProfile: 'TIER_1_FACTUAL',
          ...props,
        })
      );
    });

    await fn({ dom, rootNode: dom.window.document.body });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of keys) {
      g[key] = saved.get(key);
    }
    dom.window.close();
  }
}

function setInputValue(dom: JSDOM, input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

function findButtonByText(root: HTMLElement, text: string): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll('button')).find((b) =>
    b.textContent?.includes(text)
  ) as HTMLButtonElement | undefined;
}

describe('CommercialSnapshotCheckoutModal', () => {
  it('keeps form inputs editable on 404 ERF_NOT_FOUND_IN_SUBURB, clears error on edit, and preserves email and tier', async () => {
    let lookupAttempts = 0;
    let capturedCheckoutBody: Record<string, unknown> | null = null;

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/commercial/lookup/erf')) {
        lookupAttempts += 1;
        if (lookupAttempts === 1) {
          return new Response(
            JSON.stringify({ code: 'ERF_NOT_FOUND_IN_SUBURB', error: 'Not found in suburb' }),
            { status: 404, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({ found: true, erfNumber: '1029', suburb: 'Sea Point', sg26Code: 'C01600000000102900000' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/commercial/checkout/snapshot')) {
        capturedCheckoutBody = JSON.parse(String(init?.body ?? '{}'));
        return new Response(
          JSON.stringify({
            sessionId: 'sess-test-1',
            checkoutUrl: '#payment-redirect',
            amountZar: 450,
            profile: 'TIER_2_FEASIBILITY',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    await withCheckoutModal({}, mockFetch, async ({ dom, rootNode }) => {
      const erfInput = rootNode.querySelector('#checkout-erf-number') as HTMLInputElement;
      const suburbInput = rootNode.querySelector('#checkout-suburb') as HTMLInputElement;
      const emailInput = rootNode.querySelector('#checkout-buyer-email') as HTMLInputElement;
      const ackCheckbox = rootNode.querySelector('#checkout-acknowledge') as HTMLInputElement;
      const tier2Button = findButtonByText(rootNode, 'Tier 2')!;

      assert.ok(erfInput && suburbInput && emailInput && ackCheckbox && tier2Button);

      await act(async () => {
        setInputValue(dom, erfInput, '1029');
        setInputValue(dom, suburbInput, 'Wrong Suburb');
        setInputValue(dom, emailInput, 'buyer@example.com');
        tier2Button.click();
        ackCheckbox.click();
      });

      const submitBtn = findButtonByText(rootNode, 'Create Checkout Session')!;
      assert.strictEqual(submitBtn.disabled, false);

      await act(async () => {
        submitBtn.click();
      });

      const alertEl = rootNode.querySelector('[role="alert"]');
      assert.ok(alertEl, 'inline error alert must render after 404 lookup');
      assert.match(alertEl.textContent || '', /was not found in Wrong Suburb/i);
      assert.strictEqual(
        findButtonByText(rootNode, 'Try again'),
        undefined,
        '404 lookup error must not render a blind Try again button'
      );
      assert.ok(
        findButtonByText(rootNode, 'Clear suburb'),
        'ERF_NOT_FOUND_IN_SUBURB must offer a one-click Clear suburb button'
      );

      // Inputs must remain visible and editable with email and Tier 2 preserved
      const erfAfter = rootNode.querySelector('#checkout-erf-number') as HTMLInputElement | null;
      const suburbAfter = rootNode.querySelector('#checkout-suburb') as HTMLInputElement | null;
      const emailAfter = rootNode.querySelector('#checkout-buyer-email') as HTMLInputElement | null;
      const tier2After = findButtonByText(rootNode, 'Tier 2');
      assert.ok(erfAfter && suburbAfter && emailAfter && tier2After, 'form controls must stay rendered');
      assert.strictEqual(emailAfter.value, 'buyer@example.com');
      assert.strictEqual(tier2After.getAttribute('aria-pressed'), 'true');

      // Editing suburb clears the inline alert
      await act(async () => {
        setInputValue(dom, suburbAfter, 'Sea Point');
      });
      assert.strictEqual(rootNode.querySelector('[role="alert"]'), null, 'editing input must clear error banner');

      // Resubmitting succeeds and includes profile=TIER_2_FEASIBILITY in cancelUrl
      const retrySubmit = findButtonByText(rootNode, 'Create Checkout Session')!;
      await act(async () => {
        retrySubmit.click();
      });

      assert.strictEqual(lookupAttempts, 2);
      assert.ok(capturedCheckoutBody, 'checkout snapshot request must have been sent');
      assert.strictEqual(capturedCheckoutBody.profile, 'TIER_2_FEASIBILITY');
      assert.strictEqual(capturedCheckoutBody.buyerEmail, 'buyer@example.com');
      const cancelUrl = new URL(String(capturedCheckoutBody.cancelUrl));
      assert.strictEqual(cancelUrl.pathname, '/commercial/cancel');
      assert.strictEqual(cancelUrl.searchParams.get('profile'), 'TIER_2_FEASIBILITY');
      assert.strictEqual(cancelUrl.searchParams.get('erfNumber'), '1029');
      assert.strictEqual(cancelUrl.searchParams.get('suburb'), 'Sea Point');
    });
  });

  it('clears suburb and dismisses alert on one-click Clear suburb recovery', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({ code: 'ERF_NOT_FOUND_IN_SUBURB', error: 'ERF_NOT_FOUND_IN_SUBURB' }),
        { status: 404, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await withCheckoutModal(
      { initialProfile: 'TIER_2_FEASIBILITY', user: { email: 'buyer@example.com' } },
      mockFetch,
      async ({ dom, rootNode }) => {
        const erfInput = rootNode.querySelector('#checkout-erf-number') as HTMLInputElement;
        const suburbInput = rootNode.querySelector('#checkout-suburb') as HTMLInputElement;
        const ackCheckbox = rootNode.querySelector('#checkout-acknowledge') as HTMLInputElement;

        await act(async () => {
          setInputValue(dom, erfInput, '55443');
          setInputValue(dom, suburbInput, 'WrongSuburb');
          ackCheckbox.click();
        });

        await act(async () => {
          findButtonByText(rootNode, 'Create Checkout Session')!.click();
        });

        const clearSuburbBtn = findButtonByText(rootNode, 'Clear suburb');
        assert.ok(clearSuburbBtn, 'Clear suburb button must be offered on ERF_NOT_FOUND_IN_SUBURB');
        await act(async () => {
          clearSuburbBtn.click();
        });

        assert.strictEqual((rootNode.querySelector('#checkout-suburb') as HTMLInputElement).value, '');
        assert.strictEqual(rootNode.querySelector('[role="alert"]'), null);
      }
    );
  });

  it('renders INVALID_BUYER_EMAIL visibly in role="alert" while keeping the form editable', async () => {
    const mockFetch = (async () =>
      new Response(JSON.stringify({ found: true, erfNumber: '1029', suburb: 'Sea Point' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    await withCheckoutModal({}, mockFetch, async ({ dom, rootNode }) => {
      const erfInput = rootNode.querySelector('#checkout-erf-number') as HTMLInputElement;
      const emailInput = rootNode.querySelector('#checkout-buyer-email') as HTMLInputElement;
      const ackCheckbox = rootNode.querySelector('#checkout-acknowledge') as HTMLInputElement;

      await act(async () => {
        setInputValue(dom, erfInput, '1029');
        setInputValue(dom, emailInput, 'not-an-email');
        ackCheckbox.click();
      });

      const submitBtn = findButtonByText(rootNode, 'Create Checkout Session')!;
      assert.strictEqual(submitBtn.disabled, true, 'CTA must remain disabled for invalid email');

      // Simulate programmatic invocation of handleLookup while buyerEmail is invalid
      const reactPropsKey = Object.keys(submitBtn).find((k) => k.startsWith('__reactProps$'));
      assert.ok(reactPropsKey, 'React props handle must be attached to submit button');
      const reactProps = (submitBtn as unknown as Record<string, { onClick?: () => void }>)[reactPropsKey];
      await act(async () => {
        reactProps.onClick?.();
        await Promise.resolve();
      });

      const alertEl = rootNode.querySelector('[role="alert"]');
      assert.ok(alertEl, 'INVALID_BUYER_EMAIL alert must render visibly even while state is idle');
      assert.match(alertEl.textContent || '', /Enter a valid email address/i);
      assert.strictEqual(
        findButtonByText(rootNode, 'Try again'),
        undefined,
        'INVALID_BUYER_EMAIL must not render a Try again button'
      );
      const emailAfter = rootNode.querySelector('#checkout-buyer-email') as HTMLInputElement | null;
      assert.ok(emailAfter, 'email input must remain visible and editable');
      assert.strictEqual(emailAfter.getAttribute('aria-invalid'), 'true');
      assert.strictEqual(
        dom.window.document.activeElement,
        emailAfter,
        'email input should receive focus on INVALID_BUYER_EMAIL'
      );
    });
  });

  it('keeps inputs editable on 404 ERF_NOT_FOUND without a blind Try again or Clear suburb button', async () => {
    const mockFetch = (async () =>
      new Response(JSON.stringify({ code: 'ERF_NOT_FOUND', error: 'Erf not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    await withCheckoutModal({ erfNumber: '999999', suburb: '' }, mockFetch, async ({ dom, rootNode }) => {
      const emailInput = rootNode.querySelector('#checkout-buyer-email') as HTMLInputElement;
      const ackCheckbox = rootNode.querySelector('#checkout-acknowledge') as HTMLInputElement;

      await act(async () => {
        setInputValue(dom, emailInput, 'buyer@example.com');
        ackCheckbox.click();
      });

      const submitBtn = findButtonByText(rootNode, 'Create Checkout Session')!;
      await act(async () => {
        submitBtn.click();
      });

      const alertEl = rootNode.querySelector('[role="alert"]');
      assert.ok(alertEl, '404 ERF_NOT_FOUND must render inline error alert');
      assert.match(alertEl.textContent || '', /was not found in the City of Cape Town cadastre/i);
      assert.strictEqual(findButtonByText(rootNode, 'Try again'), undefined);
      assert.strictEqual(findButtonByText(rootNode, 'Clear suburb'), undefined);
      assert.ok(
        rootNode.querySelector('#checkout-erf-number'),
        'erf input must unlock and remain editable after 404 ERF_NOT_FOUND'
      );
    });
  });

  it('renders Try again button for transient 503 lookup errors while keeping inputs editable and propagates profile on retry', async () => {
    let lookupAttempts = 0;
    let capturedCheckoutBody: Record<string, unknown> | null = null;

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/commercial/lookup/erf')) {
        lookupAttempts += 1;
        if (lookupAttempts === 1) {
          return new Response(
            JSON.stringify({
              error: 'Cadastre temporarily unavailable',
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
      if (url.includes('/api/commercial/checkout/snapshot')) {
        capturedCheckoutBody = JSON.parse(String(init?.body ?? '{}'));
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
    }) as typeof fetch;

    await withCheckoutModal(
      { initialProfile: 'TIER_2_FEASIBILITY', user: { email: 'buyer@example.com' } },
      mockFetch,
      async ({ dom, rootNode }) => {
        const erfInput = rootNode.querySelector('#checkout-erf-number') as HTMLInputElement;
        const ackCheckbox = rootNode.querySelector('#checkout-acknowledge') as HTMLInputElement;

        await act(async () => {
          setInputValue(dom, erfInput, '55443');
          ackCheckbox.click();
        });

        const submitBtn = findButtonByText(rootNode, 'Create Checkout Session')!;
        await act(async () => {
          submitBtn.click();
        });

        const alertEl = rootNode.querySelector('[role="alert"]');
        assert.ok(alertEl, 'transient 503 error alert must render');
        const tryAgainBtn = findButtonByText(rootNode, 'Try again');
        assert.ok(tryAgainBtn, 'transient 503 failure must offer a Try again button');
        assert.ok(
          rootNode.querySelector('#checkout-erf-number'),
          'form inputs must remain rendered during transient errors'
        );

        await act(async () => {
          tryAgainBtn.click();
        });

        assert.ok(capturedCheckoutBody, 'checkout POST must be sent on retry');
        const cancelUrl = new URL(String(capturedCheckoutBody.cancelUrl));
        assert.strictEqual(cancelUrl.pathname, '/commercial/cancel');
        assert.strictEqual(cancelUrl.searchParams.get('erfNumber'), '55443');
        assert.strictEqual(cancelUrl.searchParams.get('suburb'), 'Claremont');
        assert.strictEqual(cancelUrl.searchParams.get('profile'), 'TIER_2_FEASIBILITY');
      }
    );
  });

  it('renders profile-specific acknowledgement copy and matching aria-label without UDZ or tax advice wording', async () => {
    const mockFetch = (async () => new Response('{}', { status: 200 })) as typeof fetch;

    await withCheckoutModal({}, mockFetch, async ({ rootNode }) => {
      const checkbox = rootNode.querySelector('#checkout-acknowledge') as HTMLInputElement;
      const label = rootNode.querySelector('label[for="checkout-acknowledge"]') as HTMLLabelElement;
      assert.ok(checkbox && label);

      const tier1Expected = getDossierAcknowledgementCopy('TIER_1_FACTUAL');
      assert.strictEqual(tier1Expected, DOSSIER_ACKNOWLEDGEMENT_COPY.TIER_1_FACTUAL.label);
      assert.strictEqual(label.textContent?.trim(), tier1Expected);
      assert.strictEqual(checkbox.getAttribute('aria-label'), tier1Expected);
      assert.doesNotMatch(tier1Expected, /\bUDZ\b|tax advice|tax practitioner/i);
      assert.match(tier1Expected, /indicative cadastral and municipal valuation record/i);

      // Switch to Tier 2 and verify copy and aria-label update
      const tier2Button = findButtonByText(rootNode, 'Tier 2')!;
      await act(async () => {
        tier2Button.click();
      });

      const tier2Expected = getDossierAcknowledgementCopy('TIER_2_FEASIBILITY');
      assert.strictEqual(tier2Expected, DOSSIER_ACKNOWLEDGEMENT_COPY.TIER_2_FEASIBILITY.label);
      assert.strictEqual(label.textContent?.trim(), tier2Expected);
      assert.strictEqual(checkbox.getAttribute('aria-label'), tier2Expected);
      assert.doesNotMatch(tier2Expected, /\bUDZ\b|tax advice|tax practitioner/i);
      assert.match(tier2Expected, /mathematical pre-feasibility screening/i);
      assert.match(tier2Expected, /independent verification/i);
    });
  });
});
