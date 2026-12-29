/**
 * ============================================================
 * FILE: src/pages/__tests__/VerifyReportPage.unit.test.ts
 * PURPOSE:
 *   Unit and jsdom integration test suite for VerifyReportPage.
 *   Verifies component export, verifiedAt timestamp guard (never rendering
 *   "Invalid Date"), removal of internal governance markers (ADR-*, PBI-*, SPEC-*),
 *   and safe 400/404 error handling without phantom verification cards.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { VerifyReportPage, formatVerificationTimestamp } from '../VerifyReportPage';

function installDomGlobals(url = 'http://localhost/verify') {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevFormData = globalThis.FormData;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  if (!dom.window.matchMedia) {
    (dom.window as unknown as Record<string, unknown>).matchMedia = () => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });
  }

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).FormData = dom.window.FormData;
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    restore() {
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).FormData = prevFormData;
      Object.defineProperty(globalThis, 'navigator', { value: prevNavigator, configurable: true });
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    },
  };
}

test('1. VerifyReportPage exports valid React functional component', () => {
  assert.strictEqual(
    typeof VerifyReportPage,
    'function',
    'VerifyReportPage must be a valid React functional component'
  );
});

test('2. VerifyReportPage React element creates without errors', () => {
  const element = React.createElement(VerifyReportPage);
  assert.ok(element);
  assert.strictEqual(element.type, VerifyReportPage);
});

test('3. formatVerificationTimestamp guards missing and invalid timestamps', () => {
  assert.strictEqual(formatVerificationTimestamp(undefined), null);
  assert.strictEqual(formatVerificationTimestamp(null), null);
  assert.strictEqual(formatVerificationTimestamp(''), null);
  assert.strictEqual(formatVerificationTimestamp('not-a-valid-date'), null);
  const formatted = formatVerificationTimestamp('2026-06-15T10:00:00.000Z');
  assert.ok(formatted && !formatted.includes('Invalid Date'));
});

test('4. Submitting invalid seal renders error alert without Invalid Date or PBI-/ADR-/SPEC- leaks', async () => {
  const env = installDomGlobals('http://localhost/verify');
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    ({
      ok: false,
      status: 400,
      json: async () => ({
        status: 'unregistered',
        error: 'A valid SHA-256 digest (64 hex characters) or CW-XXXXXXXX shortcode is required',
        code: 'INVALID_SEAL_IDENTIFIER',
      }),
    }) as unknown as Response) as typeof fetch;

  const { createRoot } = await import('react-dom/client');
  const container = env.dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/verify'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: '/verify', element: React.createElement(VerifyReportPage) }),
            React.createElement(Route, { path: '/verify/:sealId', element: React.createElement(VerifyReportPage) })
          )
        )
      );
    });

    const input = container.querySelector('#seal-identifier') as HTMLInputElement;
    const form = container.querySelector('form') as HTMLFormElement;
    assert.ok(input && form);

    await act(async () => {
      const nativeSetter = Object.getOwnPropertyDescriptor(env.dom.window.HTMLInputElement.prototype, 'value')?.set;
      nativeSetter?.call(input, 'SEAL-INVALID-999999');
      input.dispatchEvent(new env.dom.window.Event('input', { bubbles: true }));
    });

    await act(async () => {
      form.dispatchEvent(new env.dom.window.Event('submit', { bubbles: true, cancelable: true }));
    });

    await act(async () => {
      await Promise.resolve();
    });

    const text = container.textContent || '';
    assert.ok(text.includes('Seal Not Registered'), 'Expected Seal Not Registered error banner');
    assert.ok(!text.includes('Unregistered Digest'), '400 error should not populate verification card');
    assert.ok(!text.includes('Invalid Date'), 'Must never render Invalid Date');
    assert.ok(!/\b(?:PBI|ADR|SPEC)-\d+/i.test(text), `Must not expose governance markers in UI text: ${text}`);
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('5. Verification card with missing/invalid verifiedAt and scheme warning renders clean copy without Invalid Date or PBI-/ADR-', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    ({
      ok: true,
      status: 200,
      json: async () => ({
        status: 'tampered',
        sealId: 'a'.repeat(64),
        shortCode: 'CW-A1B2C3D4',
        erfNumber: '1029',
        allotmentArea: 'Camps Bay',
        zoningCode: 'SR1',
        valuationZar: 9500000,
        verifiedAt: 'invalid-timestamp',
        attestationText: 'Integrity mismatch',
        profileType: 'TIER_2_FEASIBILITY',
        artifactVerified: false,
        claims: {
          integrityClaim: 'Hash mismatch',
          issuerAuthenticityClaim: 'Seal issued by CapeWise ReportSealEngine',
          sourceTruthClaim: 'CoCT DMS 2015',
          professionalApprovalClaim: 'Advisory only',
        },
        statutoryCurrency: {
          schemeCurrent: false,
          statutoryEffectiveDate: '2026-03-01T00:00:00.000Z',
          advisoryNotice: 'City of Cape Town Municipal Planning By-Law amended since report generation.',
        },
      }),
    }) as unknown as Response) as typeof fetch;

  const { createRoot } = await import('react-dom/client');
  const container = env.dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/verify/CW-A1B2C3D4'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: '/verify/:sealId', element: React.createElement(VerifyReportPage) })
          )
        )
      );
    });

    await act(async () => {
      await Promise.resolve();
    });

    const text = container.textContent || '';
    assert.ok(text.includes('Evaluation against CapeWise immutable trust ledger'), 'Expected fallback trust ledger copy');
    assert.ok(text.includes('Statutory Scheme Amendment Notice'), 'Expected clean scheme amendment notice heading');
    assert.ok(text.includes('Decoupled Statutory & Authenticity Claims'), 'Expected clean decoupled claims heading');
    assert.ok(!text.includes('Invalid Date'), 'Must never render Invalid Date');
    assert.ok(!text.includes('ADR-0022'), 'Must not expose ADR-0022');
    assert.ok(!text.includes('PBI-042'), 'Must not expose PBI-042');
    assert.ok(!/\b(?:PBI|ADR|SPEC)-\d+/i.test(text), 'Must not expose any PBI-/ADR-/SPEC- token');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('6. Stale seal displays amendment details, Refresh dossier for R99 CTA, and opens email checkout modal', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-STALE001');
  const prevFetch = globalThis.fetch;
  const g = globalThis as Record<string, unknown>;
  const prevEventTarget = g.EventTarget;
  const prevCustomEvent = g.CustomEvent;
  const prevNodeFilter = g.NodeFilter;
  const prevHTMLElement = g.HTMLElement;
  const prevHTMLInputElement = g.HTMLInputElement;
  const prevHTMLFormElement = g.HTMLFormElement;
  const prevElement = g.Element;
  const prevDocument = g.Document;
  const prevDocumentFragment = g.DocumentFragment;
  const prevText = g.Text;
  const prevNode = g.Node;
  const prevEvent = g.Event;
  const prevKeyboardEvent = g.KeyboardEvent;
  const prevMouseEvent = g.MouseEvent;
  const prevSVGElement = g.SVGElement;
  const prevGetComputedStyle = g.getComputedStyle;
  const prevMutationObserver = g.MutationObserver;
  const prevResizeObserver = g.ResizeObserver;
  const prevRAF = g.requestAnimationFrame;
  const prevCAF = g.cancelAnimationFrame;

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  g.EventTarget = env.dom.window.EventTarget;
  g.CustomEvent = env.dom.window.CustomEvent;
  g.NodeFilter = env.dom.window.NodeFilter;
  g.HTMLElement = env.dom.window.HTMLElement;
  g.HTMLInputElement = env.dom.window.HTMLInputElement;
  g.HTMLFormElement = env.dom.window.HTMLFormElement;
  g.Element = env.dom.window.Element;
  g.Document = env.dom.window.Document;
  g.DocumentFragment = env.dom.window.DocumentFragment;
  g.Text = env.dom.window.Text;
  g.Node = env.dom.window.Node;
  g.Event = env.dom.window.Event;
  g.KeyboardEvent = env.dom.window.KeyboardEvent;
  g.MouseEvent = env.dom.window.MouseEvent;
  g.SVGElement = env.dom.window.SVGElement;
  g.getComputedStyle = env.dom.window.getComputedStyle.bind(env.dom.window);
  g.MutationObserver = env.dom.window.MutationObserver;
  g.ResizeObserver = MockResizeObserver;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  (env.dom.window as unknown as Record<string, unknown>).ResizeObserver = MockResizeObserver;
  (env.dom.window as unknown as Record<string, unknown>).requestAnimationFrame = g.requestAnimationFrame;
  (env.dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = g.cancelAnimationFrame;

  let checkoutRequestBody: Record<string, unknown> | null = null;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/commercial/checkout/reassessment')) {
      checkoutRequestBody = JSON.parse(String(init?.body || '{}'));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          sessionId: 'pf_ord_1234567890abcdef1234567890abcdef',
          checkoutUrl: 'https://sandbox.payfast.co.za/eng/process?amount=99.00',
          amountZar: 99,
          profile: 'TIER_REASSESSMENT',
        }),
      } as unknown as Response;
    }

    return {
      ok: true,
      status: 200,
      json: async () => ({
        status: 'verified',
        sealId: 'b'.repeat(64),
        shortCode: 'CW-STALE001',
        erfNumber: '1029',
        allotmentArea: 'Camps Bay',
        zoningCode: 'SR1',
        valuationZar: 9500000,
        verifiedAt: '2026-06-15T10:00:00.000Z',
        attestationText: 'Cryptographically registered',
        profileType: 'TIER_2_FEASIBILITY',
        claims: {
          integrityClaim: 'Digest registered',
          issuerAuthenticityClaim: 'Seal issued by CapeWise ReportSealEngine',
          sourceTruthClaim: 'CoCT DMS 2015',
          professionalApprovalClaim: 'Advisory only',
        },
        statutoryCurrency: {
          schemeCurrent: false,
          statutoryEffectiveDate: '2024-06-01T00:00:00.000Z',
          discountedReassessmentAvailable: true,
          discountedPriceZar: 99,
          amendmentTitle: 'City of Cape Town Municipal Planning Amendment By-Law 2024',
          amendmentDate: '2024-06-01T00:00:00.000Z',
          summaryOfChanges: 'Second dwelling parking exemption in PT1/PT2 areas.',
          affectedFields: ['secondDwellingParking', 'wallHeightMeasuringPoints'],
        },
      }),
    } as unknown as Response;
  }) as typeof fetch;

  const { createRoot } = await import('react-dom/client');
  const container = env.dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/verify/CW-STALE001'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/verify/:sealId',
              element: React.createElement(VerifyReportPage),
            })
          )
        )
      );
    });

    await act(async () => {
      await Promise.resolve();
    });

    const pageText = container.textContent || '';
    assert.ok(
      pageText.includes('City of Cape Town Municipal Planning Amendment By-Law 2024'),
      'Expected amendment title on stale seal'
    );
    assert.ok(
      pageText.includes('Second dwelling parking'),
      'Expected human-readable affected zoning rule label'
    );
    const ctaButton = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
      (b) => b.textContent?.includes('Refresh dossier for R99')
    );
    assert.ok(ctaButton, 'Expected Refresh dossier for R99 CTA button');

    await act(async () => {
      ctaButton.click();
      await new Promise((r) => setTimeout(r, 50));
    });

    const emailInput = env.dom.window.document.getElementById(
      'reassessment-buyer-email'
    ) as HTMLInputElement | null;
    const ackCheckbox = env.dom.window.document.getElementById(
      'reassessment-statutory-ack'
    ) as HTMLInputElement | null;
    assert.ok(emailInput, 'Expected buyer email input in reassessment checkout dialog');
    assert.ok(ackCheckbox, 'Expected statutory disclaimer checkbox in dialog');

    const dialogForm = emailInput.closest('form') as HTMLFormElement;
    const submitBtn = dialogForm.querySelector('button[type="submit"]') as HTMLButtonElement;
    assert.equal(submitBtn.disabled, true, 'Submit button must stay disabled until email and disclaimer are completed');

    await act(async () => {
      const nativeSetter = Object.getOwnPropertyDescriptor(
        env.dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      nativeSetter?.call(emailInput, 'buyer@conveyancer.co.za');
      emailInput.dispatchEvent(new env.dom.window.Event('input', { bubbles: true }));
    });

    await act(async () => {
      ackCheckbox.click();
    });

    assert.equal(submitBtn.disabled, false, 'Submit button should enable once email and disclaimer are valid');

    await act(async () => {
      dialogForm.dispatchEvent(new env.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.ok(checkoutRequestBody, 'Expected reassessment checkout API request');
    assert.equal(checkoutRequestBody.sealId, 'b'.repeat(64));
    assert.equal(checkoutRequestBody.buyerEmail, 'buyer@conveyancer.co.za');
    assert.equal('amountZar' in checkoutRequestBody, false, 'Client must never submit amountZar');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    g.EventTarget = prevEventTarget;
    g.CustomEvent = prevCustomEvent;
    g.NodeFilter = prevNodeFilter;
    g.HTMLElement = prevHTMLElement;
    g.HTMLInputElement = prevHTMLInputElement;
    g.HTMLFormElement = prevHTMLFormElement;
    g.Element = prevElement;
    g.Document = prevDocument;
    g.DocumentFragment = prevDocumentFragment;
    g.Text = prevText;
    g.Node = prevNode;
    g.Event = prevEvent;
    g.KeyboardEvent = prevKeyboardEvent;
    g.MouseEvent = prevMouseEvent;
    g.SVGElement = prevSVGElement;
    g.getComputedStyle = prevGetComputedStyle;
    g.MutationObserver = prevMutationObserver;
    g.ResizeObserver = prevResizeObserver;
    g.requestAnimationFrame = prevRAF;
    g.cancelAnimationFrame = prevCAF;
    env.restore();
  }
});

test('7. Superseded seal hides R99 upsell CTA and renders direct link to /verify/:supersededBySealId', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-OLD00001');
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    ({
      ok: true,
      status: 200,
      json: async () => ({
        status: 'verified',
        sealId: 'c'.repeat(64),
        shortCode: 'CW-OLD00001',
        supersededBySealId: 'CW-NEW99999',
        erfNumber: '1029',
        allotmentArea: 'Camps Bay',
        zoningCode: 'SR1',
        valuationZar: 9500000,
        verifiedAt: '2026-06-15T10:00:00.000Z',
        attestationText: 'Cryptographically registered',
        profileType: 'TIER_2_FEASIBILITY',
        claims: {
          integrityClaim: 'Digest registered',
          issuerAuthenticityClaim: 'Seal issued by CapeWise ReportSealEngine',
          sourceTruthClaim: 'CoCT DMS 2015',
          professionalApprovalClaim: 'Advisory only',
        },
        statutoryCurrency: {
          schemeCurrent: false,
          statutoryEffectiveDate: '2024-06-01T00:00:00.000Z',
          discountedReassessmentAvailable: false,
          discountedPriceZar: 99,
          supersededBySealId: 'CW-NEW99999',
        },
      }),
    }) as unknown as Response) as typeof fetch;

  const { createRoot } = await import('react-dom/client');
  const container = env.dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/verify/CW-OLD00001'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/verify/:sealId',
              element: React.createElement(VerifyReportPage),
            })
          )
        )
      );
    });

    await act(async () => {
      await Promise.resolve();
    });

    const text = container.textContent || '';
    assert.ok(text.includes('Superseded by Newer Verified Dossier'), 'Expected supersession heading');
    assert.ok(text.includes('CW-NEW99999'), 'Expected superseding seal ID');
    assert.equal(text.includes('Refresh dossier for R99'), false, 'Must hide R99 upsell CTA on superseded seal');

    const link = container.querySelector('a[href="/verify/CW-NEW99999"]');
    assert.ok(link, 'Expected direct link to /verify/CW-NEW99999');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});
