/**
 * ============================================================
 * FILE: src/components/commercial/__tests__/CommercialSnapshotCheckoutModal.unit.test.tsx
 * PURPOSE:
 *   Unit tests for CommercialSnapshotCheckoutModal verifying inline error
 *   editing on 404 lookup failures, INVALID_BUYER_EMAIL alert visibility,
 *   transient error retryability, profile-specific acknowledgement copy,
 *   and cancelUrl profile preservation.
 *
 * RESPONSIBILITIES:
 *   - Verify 404 ERF_NOT_FOUND and ERF_NOT_FOUND_IN_SUBURB keep inputs editable without a blind Try again loop
 *   - Verify editing inputs clears the error alert while preserving email and selected tier
 *   - Verify INVALID_BUYER_EMAIL renders visibly in role="alert" while form stays editable
 *   - Verify transient 503 lookup failures show Try again while keeping form editable
 *   - Verify acknowledgement copy and aria-label match the selected dossier profile with no UDZ/tax wording
 *   - Verify cancelUrl carries profile=TIER_2_FEASIBILITY when Tier 2 is selected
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
 *   - ../CommercialSnapshotCheckoutModal
 *
 * DATA FLOW:
 *   Input: simulated guest checkout interactions and HTTP status responses
 *   Output: assertions on DOM visibility, alert content, form inputs, and checkout payload
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Dynamically import CommercialSnapshotCheckoutModal after JSDOM globals are installed so @radix-ui/utils canUseDOM evaluates true.
 *   - 2026-12-26: Created unit test suite covering checkout error recovery, profile-specific
 *     acknowledgement copy, and cancelUrl profile round-trip.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { CommercialSnapshotCheckoutModalProps } from '@/components/commercial/CommercialSnapshotCheckoutModal';
import { PortalContainerProvider } from '@/contexts/PortalContainerContext';

interface ModalTestContext {
  dom: JSDOM;
  rootNode: HTMLElement;
}

async function withCheckoutModal(
  props: Partial<CommercialSnapshotCheckoutModalProps>,
  fetchImpl: typeof fetch,
  fn: (ctx: ModalTestContext) => Promise<void>,
  options?: { wrapInPublicEditorialPortal?: boolean }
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

  const [{ createRoot }, { CommercialSnapshotCheckoutModal }] = await Promise.all([
    import('react-dom/client'),
    import('@/components/commercial/CommercialSnapshotCheckoutModal'),
  ]);
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    let editorialPortalHost: HTMLDivElement | null = null;
    if (options?.wrapInPublicEditorialPortal) {
      const editorialRoot = dom.window.document.createElement('div');
      editorialRoot.className = 'dark public-editorial';
      editorialPortalHost = dom.window.document.createElement('div');
      editorialPortalHost.setAttribute('data-portal-host', 'public-editorial');
      editorialRoot.appendChild(editorialPortalHost);
      dom.window.document.body.appendChild(editorialRoot);
    }

    const modalEl = React.createElement(CommercialSnapshotCheckoutModal, {
      isOpen: true,
      onClose: () => {},
      erfNumber: '',
      suburb: '',
      initialProfile: 'TIER_1_FACTUAL',
      ...props,
    });

    await act(async () => {
      root.render(
        editorialPortalHost
          ? React.createElement(PortalContainerProvider, { value: editorialPortalHost }, modalEl)
          : modalEl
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

  it('keeps inputs editable on 404 ERF_NOT_FOUND without a blind Try again button', async () => {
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
      assert.ok(
        rootNode.querySelector('#checkout-erf-number'),
        'erf input must unlock and remain editable after 404 ERF_NOT_FOUND'
      );
    });
  });

  it('renders Try again button for transient 503 lookup errors while keeping inputs editable', async () => {
    const mockFetch = (async () =>
      new Response(JSON.stringify({ error: 'Cadastre temporarily unavailable' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    await withCheckoutModal({}, mockFetch, async ({ dom, rootNode }) => {
      const erfInput = rootNode.querySelector('#checkout-erf-number') as HTMLInputElement;
      const emailInput = rootNode.querySelector('#checkout-buyer-email') as HTMLInputElement;
      const ackCheckbox = rootNode.querySelector('#checkout-acknowledge') as HTMLInputElement;

      await act(async () => {
        setInputValue(dom, erfInput, '1029');
        setInputValue(dom, emailInput, 'buyer@example.com');
        ackCheckbox.click();
      });

      const submitBtn = findButtonByText(rootNode, 'Create Checkout Session')!;
      await act(async () => {
        submitBtn.click();
      });

      const alertEl = rootNode.querySelector('[role="alert"]');
      assert.ok(alertEl, 'transient 503 error alert must render');
      assert.ok(
        findButtonByText(rootNode, 'Try again'),
        'transient 503 failure must offer a Try again button'
      );
      assert.ok(
        rootNode.querySelector('#checkout-erf-number'),
        'form inputs must remain rendered during transient errors'
      );
    });
  });

  it('renders profile-specific acknowledgement copy and matching aria-label without UDZ or tax advice wording', async () => {
    const mockFetch = (async () => new Response('{}', { status: 200 })) as typeof fetch;

    await withCheckoutModal({}, mockFetch, async ({ rootNode }) => {
      const checkbox = rootNode.querySelector('#checkout-acknowledge') as HTMLInputElement;
      const label = rootNode.querySelector('label[for="checkout-acknowledge"]') as HTMLLabelElement;
      assert.ok(checkbox && label);

      const { getDossierAcknowledgementCopy } = await import(
        '@/components/commercial/CommercialSnapshotCheckoutModal'
      );
      const tier1Expected = getDossierAcknowledgementCopy('TIER_1_FACTUAL');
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
      assert.strictEqual(label.textContent?.trim(), tier2Expected);
      assert.strictEqual(checkbox.getAttribute('aria-label'), tier2Expected);
      assert.doesNotMatch(tier2Expected, /\bUDZ\b|tax advice|tax practitioner/i);
      assert.match(tier2Expected, /mathematical pre-feasibility screening/i);
      assert.match(tier2Expected, /independent verification/i);
    });
  });

  it('populates erfNumber and suburb via street-address autocomplete and supports manual erf fallback on 503', async () => {
    const requestedAddressUrls: string[] = [];
    let addressMode: 'matches' | 'empty' | 'unavailable' = 'matches';

    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/commercial/lookup/address')) {
        requestedAddressUrls.push(url);
        if (addressMode === 'unavailable') {
          return new Response(
            JSON.stringify({ code: 'COCT_CADASTRE_UNAVAILABLE', error: 'Unavailable' }),
            { status: 503, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (addressMode === 'empty') {
          return new Response(JSON.stringify({ results: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            results: [
              {
                sg26Code: 'C01600000000554430000',
                erfNumber: '55443',
                suburb: 'GARDENS',
                address: '12 KLOOF NEK ROAD, GARDENS',
                zoning: 'General Residential 4',
                extentM2: 480,
                coordinates: [18.409, -33.931],
                source: 'coct-property-featureserver',
              },
              {
                sg26Code: 'C01600000000554440000',
                erfNumber: '55444',
                suburb: 'TAMBOERSKLOOF',
                address: '14 KLOOF NEK ROAD, TAMBOERSKLOOF',
                zoning: 'General Residential 4',
                extentM2: 510,
                coordinates: [18.408, -33.932],
                source: 'coct-property-featureserver',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    await withCheckoutModal({}, mockFetch, async ({ dom, rootNode }) => {
      const addressInput = rootNode.querySelector('#checkout-street-address') as HTMLInputElement | null;
      const erfInput = rootNode.querySelector('#checkout-erf-number') as HTMLInputElement;
      const suburbInput = rootNode.querySelector('#checkout-suburb') as HTMLInputElement;
      assert.ok(addressInput, 'street-address autocomplete input must render when parcel is not locked');

      // Queries shorter than 3 characters must be ignored
      await act(async () => {
        setInputValue(dom, addressInput, '12');
        await new Promise((r) => setTimeout(r, 340));
      });
      assert.strictEqual(requestedAddressUrls.length, 0, 'queries shorter than 3 chars must not fetch');

      // Typing a valid street address fetches after debounce and opens listbox
      await act(async () => {
        setInputValue(dom, addressInput, '12 Kloof Nek');
        await new Promise((r) => setTimeout(r, 360));
      });
      assert.strictEqual(requestedAddressUrls.length, 1);
      assert.ok(requestedAddressUrls[0].includes('/api/commercial/lookup/address?q=12+Kloof+Nek'));

      const options = rootNode.querySelectorAll('[role="option"]');
      assert.strictEqual(options.length, 2, 'matching addresses must render in combobox listbox');

      // Select second option via keyboard ArrowDown + Enter
      await act(async () => {
        addressInput.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      });
      await act(async () => {
        addressInput.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });

      assert.strictEqual(erfInput.value, '55444', 'selecting match must auto-fill erfNumber');
      assert.strictEqual(suburbInput.value, 'TAMBOERSKLOOF', 'selecting match must auto-fill suburb');

      // 503 failure shows inline alert and keeps manual Erf entry usable
      addressMode = 'unavailable';
      await act(async () => {
        setInputValue(dom, addressInput, '88 Somerset Road');
        await new Promise((r) => setTimeout(r, 360));
      });
      const alertEl = rootNode.querySelector('[role="alert"]');
      assert.ok(alertEl, '503 address lookup must render an accessible alert');
      assert.match(alertEl.textContent || '', /temporarily unavailable/i);

      await act(async () => {
        setInputValue(dom, erfInput, '9999');
      });
      assert.strictEqual(erfInput.value, '9999', 'manual Erf entry must stay usable after 503');
    });

    // When parcel is locked (launched from a map parcel), autocomplete input must not render
    await withCheckoutModal({ erfNumber: '1029', suburb: 'SEA POINT' }, mockFetch, async ({ rootNode }) => {
      assert.strictEqual(
        rootNode.querySelector('#checkout-street-address'),
        null,
        'locked parcel checkout must not render street-address autocomplete'
      );
    });
  });

  it('portals inside .dark.public-editorial via PortalContainerProvider and uses semantic role tokens', async () => {
    const mockFetch = (async () => new Response('{}', { status: 200 })) as typeof fetch;

    await withCheckoutModal(
      {},
      mockFetch,
      async ({ rootNode }) => {
        const dialog = rootNode.querySelector('[role="dialog"]') as HTMLElement | null;
        assert.ok(dialog, 'dialog must render');
        assert.ok(
          dialog.closest('.dark.public-editorial'),
          'dialog must portal inside .dark.public-editorial when PortalContainerProvider is present'
        );
        assert.ok(
          dialog.className.includes('bg-elevated') &&
            dialog.className.includes('border-border-default') &&
            dialog.className.includes('text-fg-primary'),
          'dialog must use semantic role tokens (bg-elevated, border-border-default, text-fg-primary)'
        );
        assert.ok(
          !dialog.className.includes('bg-surface-100'),
          'dialog must not hardcode raw bg-surface-100'
        );
        assert.ok(
          !dialog.innerHTML.includes('text-surface-900/50'),
          'modal must not use low-contrast text-surface-900/50'
        );
      },
      { wrapInPublicEditorialPortal: true }
    );
  });

  it('aligns the Erf and Suburb input grid with items-end and pins the CTA and tier price to the sticky footer', async () => {
    const mockFetch = (async () => new Response('{}', { status: 200 })) as typeof fetch;

    await withCheckoutModal({}, mockFetch, async ({ rootNode }) => {
      const erfInput = rootNode.querySelector('#checkout-erf-number') as HTMLInputElement | null;
      const suburbInput = rootNode.querySelector('#checkout-suburb') as HTMLInputElement | null;
      assert.ok(erfInput && suburbInput, 'erf and suburb inputs must render');

      const inputGrid = erfInput.closest('.grid');
      assert.ok(inputGrid, 'erf and suburb inputs must share a grid container');
      assert.ok(
        inputGrid.className.includes('items-end'),
        'erf and suburb input grid must use items-end so inputs share the same vertical baseline'
      );

      const stickyFooter = rootNode.querySelector(
        '[data-testid="checkout-sticky-footer"]'
      ) as HTMLElement | null;
      assert.ok(stickyFooter, 'sticky footer must render');
      assert.ok(
        stickyFooter.className.includes('shrink-0'),
        'sticky footer must use shrink-0 so it stays pinned below the scrollable body'
      );

      const footerCta = findButtonByText(stickyFooter, 'Create Checkout Session');
      assert.ok(footerCta, 'Create Checkout Session button must live inside the sticky footer');

      const tierPriceLabel = stickyFooter.querySelector(
        '[data-testid="checkout-selected-tier-price"]'
      );
      assert.ok(tierPriceLabel, 'selected tier price label must render inside the sticky footer');
      assert.match(tierPriceLabel.textContent || '', /Tier 1 \(R199\)/);

      const disclaimer = Array.from(stickyFooter.querySelectorAll('p')).find((p) =>
        p.textContent?.includes('Payments processed through secure gateway')
      );
      assert.ok(disclaimer, 'legal disclaimer must render in sticky footer');
      assert.ok(
        disclaimer.className.includes('text-fg-secondary'),
        'sticky footer disclaimer must use AA text-fg-secondary token'
      );

      // Switching to Tier 2 updates the sticky footer price label
      const tier2Button = findButtonByText(rootNode, 'Tier 2')!;
      await act(async () => {
        tier2Button.click();
      });
      assert.match(tierPriceLabel.textContent || '', /Tier 2 \(R450\)/);
    });
  });
  it('suppresses Try again on 503 PSP_NOT_CONFIGURED and links to /pilot with erf, suburb, and source pre-filled', async () => {
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/commercial/lookup/erf')) {
        return new Response(
          JSON.stringify({
            found: true,
            erfNumber: '1029',
            suburb: 'Sea Point',
            sg26Code: 'C01600000000102900000',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/commercial/checkout/snapshot')) {
        return new Response(
          JSON.stringify({
            error: 'Payment gateway not configured',
            code: 'PSP_NOT_CONFIGURED',
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    await withCheckoutModal({}, mockFetch, async ({ dom, rootNode }) => {
      const erfInput = rootNode.querySelector('#checkout-erf-number') as HTMLInputElement;
      const emailInput = rootNode.querySelector('#checkout-buyer-email') as HTMLInputElement;
      const ackCheckbox = rootNode.querySelector('#checkout-acknowledge') as HTMLInputElement;

      await act(async () => {
        setInputValue(dom, erfInput, '1029');
        setInputValue(dom, emailInput, 'buyer@example.com');
        ackCheckbox.click();
      });

      const submitBtn = findButtonByText(rootNode, 'Create Checkout Session')!;
      await act(async () => {
        submitBtn.click();
      });

      const alertEl = rootNode.querySelector('[role="alert"]');
      assert.ok(alertEl, 'PSP_NOT_CONFIGURED must render an alert');
      assert.match(alertEl.textContent || '', /Online checkout is not active yet/i);
      assert.strictEqual(
        findButtonByText(rootNode, 'Try again'),
        undefined,
        'PSP_NOT_CONFIGURED must not render a Try again button'
      );

      const pilotLink = rootNode.querySelector(
        '[data-testid="checkout-psp-pilot-link"]'
      ) as HTMLAnchorElement | null;
      assert.ok(pilotLink, 'PSP_NOT_CONFIGURED must render a fallback link to /pilot');
      const parsed = new URL(pilotLink.getAttribute('href') || '', 'http://localhost');
      assert.strictEqual(parsed.pathname, '/pilot');
      assert.strictEqual(parsed.searchParams.get('intent'), 'single_dossier');
      assert.strictEqual(parsed.searchParams.get('erf'), '1029');
      assert.strictEqual(parsed.searchParams.get('suburb'), 'Sea Point');
      assert.strictEqual(parsed.searchParams.get('source'), 'commercial_checkout');
    });
  });

  it('displays and submits optional schemeNumber and sectionNumber for unit-level dossier checkout', async () => {
    let checkoutPayload: Record<string, unknown> | null = null;

    await withCheckoutModal(
      {
        erfNumber: '1029',
        suburb: 'Sea Point',
        schemeNumber: 'SS 124/2018',
        sectionNumber: '12',
        initialProfile: 'TIER_1_FACTUAL',
      },
      (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/commercial/lookup/erf')) {
          return new Response(
            JSON.stringify({
              erfNumber: '1029',
              suburb: 'Sea Point',
              sg26Code: 'C016000000000102900000',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/api/commercial/checkout/snapshot')) {
          checkoutPayload = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
          return new Response(
            JSON.stringify({
              sessionId: 'sess_unit_1234567890abcdef1234567890abcdef',
              checkoutUrl: 'http://localhost/commercial/success?session_id=sess_unit_1234567890abcdef1234567890abcdef',
              amountZar: 199,
              profile: 'TIER_1_FACTUAL',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('{}', { status: 404 });
      }) as typeof fetch,
      async ({ dom, rootNode }) => {
        const badge = rootNode.querySelector('[data-testid="checkout-unit-scope-badge"]');
        assert.ok(badge, 'Locked parcel banner must render unit scope badge');
        assert.match(badge.textContent || '', /SS 124\/2018/);
        assert.match(badge.textContent || '', /Section: 12/);

        const ackCheckbox = rootNode.querySelector('#checkout-acknowledge') as HTMLInputElement;
        const emailInput = rootNode.querySelector('#checkout-buyer-email') as HTMLInputElement;
        const submitBtn = findButtonByText(rootNode, 'Create Checkout Session')!;

        await act(async () => {
          ackCheckbox.click();
          setInputValue(dom, emailInput, 'buyer@example.com');
        });

        await act(async () => {
          submitBtn.click();
        });

        assert.ok(checkoutPayload, 'Checkout POST must be sent');
        assert.strictEqual(checkoutPayload.erfNumber, '1029');
        assert.strictEqual(checkoutPayload.suburb, 'Sea Point');
        assert.strictEqual(checkoutPayload.schemeNumber, 'SS 124/2018');
        assert.strictEqual(checkoutPayload.sectionNumber, '12');
        assert.strictEqual(checkoutPayload.profile, 'TIER_1_FACTUAL');
      }
    );
  });

  it('displays R251 upgrade delta price and prior-purchase credit badge without sending priorPaidAmountZar to server', async () => {
    let capturedCheckoutBody: Record<string, unknown> | null = null;

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/commercial/lookup/erf')) {
        return new Response(
          JSON.stringify({
            erfNumber: '1029',
            suburb: 'Sea Point',
            sg26Code: 'C01600070000102900000',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/commercial/checkout/snapshot')) {
        capturedCheckoutBody = JSON.parse(String(init?.body || '{}'));
        return new Response(
          JSON.stringify({
            sessionId: 'sess_upgrade_demo',
            checkoutUrl: 'http://localhost/commercial/success?session_id=sess_upgrade_demo',
            amountZar: 251,
            profile: 'TIER_2_FEASIBILITY',
            isUpgrade: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    await withCheckoutModal(
      {
        erfNumber: '1029',
        suburb: 'Sea Point',
        sg26: 'C01600070000102900000',
        initialProfile: 'TIER_2_FEASIBILITY',
        upgradeCreditZar: 199,
        user: { email: 'buyer@example.com' },
      },
      mockFetch,
      async ({ rootNode }) => {
        const badge = rootNode.querySelector('[data-testid="checkout-upgrade-credit-badge"]');
        assert.ok(badge, 'must render prior-purchase credit badge');
        assert.match(badge.textContent || '', /-R199/);
        assert.match(badge.textContent || '', /R251/);

        const footerPrice = rootNode.querySelector('[data-testid="checkout-selected-tier-price"]');
        assert.ok(footerPrice, 'must render sticky footer price');
        assert.match(footerPrice.textContent || '', /R251/);

        const ackCheckbox = rootNode.querySelector('#checkout-acknowledge') as HTMLInputElement;
        await act(async () => {
          ackCheckbox.click();
        });

        const submitBtn = findButtonByText(rootNode, 'Create Checkout Session')!;
        await act(async () => {
          submitBtn.click();
        });

        assert.ok(capturedCheckoutBody, 'checkout session request must be sent');
        assert.strictEqual(capturedCheckoutBody.profile, 'TIER_2_FEASIBILITY');
        assert.strictEqual(
          'priorPaidAmountZar' in capturedCheckoutBody,
          false,
          'client must never send priorPaidAmountZar to the server'
        );
      }
    );
  });
});
