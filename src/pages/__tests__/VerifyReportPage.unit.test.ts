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
    assert.ok(text.includes('Evaluation against CapeWise SHA-256 integrity ledger'), 'Expected fallback integrity ledger copy');
    assert.ok(text.includes('Statutory Scheme Amendment Notice'), 'Expected clean scheme amendment notice heading');
    assert.ok(text.includes('Decoupled Ledger Integrity & Statutory Claims'), 'Expected clean decoupled claims heading');
    assert.ok(text.includes('2. Ledger Record Provenance'), 'Card 2 must be renamed to Ledger Record Provenance');
    assert.ok(!text.includes('2. Issuer Authenticity'), 'Must not render Issuer Authenticity heading');
    assert.ok(
      text.includes('SHA-256 Integrity Check Only') && text.includes('ECTA Section 13'),
      'Must display advisory badge clarifying SHA-256 integrity vs ECTA Section 13 electronic signature'
    );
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

test('6. Legacy unregistered artifact status renders Artifact Digest Unavailable rather than tampered', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-LEGACY01');
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    ({
      ok: true,
      status: 200,
      json: async () => ({
        status: 'unregistered',
        sealId: 'b'.repeat(64),
        shortCode: 'CW-LEGACY01',
        erfNumber: '1042',
        allotmentArea: 'Retreat',
        zoningCode: 'SR1',
        valuationZar: 3950000,
        verifiedAt: '2026-06-15T10:00:00.000Z',
        attestationText: 'Artifact byte verification unavailable — this legacy ledger record has no registered PDF SHA-256 digest.',
        profileType: 'TIER_2_FEASIBILITY',
        claims: {
          integrityClaim: 'No pdfBinarySha256 on record for this legacy seal — byte-level integrity cannot be evaluated',
          issuerAuthenticityClaim: 'Legacy record in the CapeWise SHA-256 integrity ledger without a registered PDF byte digest. Hash-based ledger lookup only — not a cryptographic signature or an ECTA Section 13 advanced electronic signature.',
          sourceTruthClaim: 'CoCT DMS 2015',
          professionalApprovalClaim: 'Advisory only',
        },
        statutoryCurrency: {
          schemeCurrent: true,
          statutoryEffectiveDate: '2026-03-01T00:00:00.000Z',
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
          { initialEntries: ['/verify/CW-LEGACY01'] },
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
    assert.ok(text.includes('Artifact Digest Unavailable'), 'Expected Artifact Digest Unavailable heading');
    assert.ok(text.includes('artifact-unregistered'), 'Expected artifact-unregistered status badge');
    assert.ok(!text.includes('Integrity Mismatch Detected'), 'Legacy unregistered seal must not show tampered heading');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});
