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
import { sanitizePublicVerification } from '../../services/reports/ReportVerificationService';
import { verifyArtifactIntegrity } from '../../services/reports/ReportSealStore';
import type { ReportSealRecord } from '../../services/reports/types';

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

test('6. Expired seal renders Seal Expired state and never displays verified heading', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-EE99DD88');
  const prevFetch = globalThis.fetch;

  const expiredRecord: ReportSealRecord = {
    id: 'b'.repeat(64),
    shortCode: 'CW-EE99DD88',
    parcelId: 'C01600070000102900000',
    erfNumber: '1029',
    allotmentArea: 'Camps Bay',
    valuationZar: 9_500_000,
    monthlyRatesZar: 5_127,
    zoningCode: 'SR1',
    coordinates: [18.4241, -33.9249],
    tenantId: 'tenant-secret-expired',
    generatedByUserId: 'uid-secret-expired',
    generatedAt: '2025-01-10T08:00:00.000Z',
    expiresAt: '2025-02-10T08:00:00.000Z',
    reportType: 'feasibility_dossier',
    canonicalJson: JSON.stringify({ erfNumber: '1029' }),
    pdfBinarySha256: 'c'.repeat(64),
  };

  const sanitizedExpired = sanitizePublicVerification(expiredRecord, {
    status: 'expired',
    sealId: expiredRecord.id,
    shortCode: expiredRecord.shortCode,
    expiresAt: expiredRecord.expiresAt,
    verifiedAt: '2026-06-15T10:00:00.000Z',
    attestationText: 'Cryptographic seal has expired — request an updated report from the issuer',
  });

  globalThis.fetch = (async () =>
    new Response(JSON.stringify(sanitizedExpired), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  const { createRoot } = await import('react-dom/client');
  const container = env.dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/verify/CW-EE99DD88'] },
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
    assert.ok(text.includes('Seal Expired'), 'Expected Seal Expired heading');
    assert.ok(text.includes('expired'), 'Expected expired badge');
    assert.ok(!text.includes('Cryptographically Verified'), 'Expired seal must never show verified heading');
    assert.ok(!text.includes('Registered — Artifact Bytes Not Checked'), 'Expired seal must never show registered heading');
    assert.ok(!text.includes('Invalid Date'), 'Must never render Invalid Date');
    assert.ok(!text.includes('tenant-secret-expired'), 'Must never leak tenantId');
    assert.ok(!/\b(?:PBI|ADR|SPEC)-\d+/i.test(text), `Must not leak governance tokens: ${text}`);
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('7. Non-JSON HTML 502 and 503 gateway responses render safe error banner without SyntaxError', async () => {
  for (const status of [502, 503] as const) {
    const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
    const prevFetch = globalThis.fetch;

    globalThis.fetch = (async () =>
      new Response(`<html><body><h1>${status} Gateway Error</h1></body></html>`, {
        status,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      })) as typeof fetch;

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
      assert.ok(
        text.includes('temporarily unavailable'),
        `Expected safe unavailable message for HTTP ${status}, got: ${text}`
      );
      assert.ok(!text.includes('SyntaxError'), `Must not surface SyntaxError on HTTP ${status}`);
      assert.ok(!text.includes('Unexpected token'), `Must not surface JSON parser error on HTTP ${status}`);
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      env.restore();
    }
  }
});

test('8. Hanging verification request times out cleanly with user-facing message', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
  const prevFetch = globalThis.fetch;

  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        const abortErr = new Error('The operation was aborted');
        abortErr.name = 'AbortError';
        reject(abortErr);
      });
    })) as typeof fetch;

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
            React.createElement(Route, {
              path: '/verify/:sealId',
              element: React.createElement(VerifyReportPage, { fetchTimeoutMs: 25 }),
            })
          )
        )
      );
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });

    const text = container.textContent || '';
    assert.ok(text.includes('timed out'), `Expected timeout message in UI, got: ${text}`);
    assert.ok(!text.includes('SyntaxError'), 'Timeout must not surface SyntaxError');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('9. Real sanitizePublicVerification + verifyArtifactIntegrity output renders cleanly with zero PBI-042 leaks', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
  const prevFetch = globalThis.fetch;

  const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
  const crypto = await import('node:crypto');
  const pdfSha = crypto.createHash('sha256').update(pdfBytes).digest('hex').toLowerCase();

  const realRecord: ReportSealRecord = {
    id: 'd'.repeat(64),
    shortCode: 'CW-A1B2C3D4',
    parcelId: 'C01600070000102900000',
    erfNumber: '1029',
    allotmentArea: 'Camps Bay',
    valuationZar: 9_500_000,
    monthlyRatesZar: 5_127,
    zoningCode: 'SR1',
    coordinates: [18.4241, -33.9249],
    tenantId: 'tenant-secret-real-output',
    generatedByUserId: 'uid-secret-real-output',
    generatedAt: '2026-06-15T10:00:00.000Z',
    expiresAt: '2099-12-31T23:59:59.000Z',
    reportType: 'feasibility_dossier',
    canonicalJson: JSON.stringify({ erfNumber: '1029', ownerName: 'Real Owner PII' }),
    pdfBinarySha256: pdfSha,
  };

  const artifactVerification = verifyArtifactIntegrity(realRecord, pdfBytes);
  const realSanitized = sanitizePublicVerification(realRecord, artifactVerification, {
    artifactSha256: pdfSha,
    artifactMatches: true,
  });

  globalThis.fetch = (async () =>
    new Response(JSON.stringify(realSanitized), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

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
    assert.ok(text.includes('Cryptographically Verified'), 'Expected Cryptographically Verified heading');
    assert.ok(text.includes('Seal issued by CapeWise ReportSealEngine'), 'Expected clean issuer claim');
    assert.ok(!text.includes('PBI-042'), 'Real backend sanitized output must never contain PBI-042');
    assert.ok(!/\b(?:PBI|ADR|SPEC)-\d+/i.test(text), 'Must never contain any governance token');
    assert.ok(!text.includes('tenant-secret-real-output'), 'Must never leak tenantId');
    assert.ok(!text.includes('Real Owner PII'), 'Must never leak owner PII');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});
