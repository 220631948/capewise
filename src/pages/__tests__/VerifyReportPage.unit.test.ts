/**
 * ============================================================
 * FILE: src/pages/__tests__/VerifyReportPage.unit.test.ts
 * PURPOSE:
 *   Unit and jsdom integration test suite for VerifyReportPage.
 *   Verifies component export, verifiedAt timestamp guard (never rendering
 *   "Invalid Date"), real ReportVerificationService responses (zero PBI-/ADR-/SPEC-
 *   leaks and expired seal rendering), safe non-JSON gateway error handling,
 *   and request timeout handling.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { VerifyReportPage, formatVerificationTimestamp } from '../VerifyReportPage';
import {
  handleReportVerification,
  handleArtifactVerification,
  type ReportVerificationDeps,
} from '@/services/reports/ReportVerificationService';
import type { ReportSealRecord } from '@/services/reports/types';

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

/**
 * Invokes the real Express verification route handlers in-process and wraps
 * their output in a standard Fetch Response with application/json Content-Type.
 */
function createServiceBackedFetch(deps: ReportVerificationDeps): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input.toString();
    const parsedUrl = new URL(rawUrl, 'http://localhost');
    const method = (init?.method || 'GET').toUpperCase();

    let statusCode = 200;
    let bodyPayload: unknown = null;

    const mockRes = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: unknown) {
        bodyPayload = payload;
        return this;
      },
    };

    const artifactMatch = parsedUrl.pathname.match(/^\/api\/reports\/verify\/([^/]+)\/artifact$/);
    const verifyMatch = parsedUrl.pathname.match(/^\/api\/reports\/verify\/([^/]+)$/);

    if (method === 'POST' && artifactMatch) {
      const parsedBody = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      const mockReq = {
        params: { sealId: decodeURIComponent(artifactMatch[1]) },
        query: Object.fromEntries(parsedUrl.searchParams.entries()),
        body: parsedBody,
      };
      await handleArtifactVerification(mockReq as never, mockRes as never, deps);
    } else if (method === 'GET' && verifyMatch) {
      const mockReq = {
        params: { sealId: decodeURIComponent(verifyMatch[1]) },
        query: Object.fromEntries(parsedUrl.searchParams.entries()),
      };
      await handleReportVerification(mockReq as never, mockRes as never, deps);
    } else {
      statusCode = 404;
      bodyPayload = { error: 'Not found' };
    }

    return new Response(JSON.stringify(bodyPayload), {
      status: statusCode,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }) as typeof fetch;
}

const SAMPLE_PDF_SHA256 = crypto.createHash('sha256').update('sample-pdf').digest('hex').toLowerCase();

const REAL_SEAL_RECORD: ReportSealRecord = {
  id: 'a'.repeat(64),
  shortCode: 'CW-A1B2C3D4',
  parcelId: 'C01600070000102900000',
  erfNumber: '1029',
  allotmentArea: 'Camps Bay',
  valuationZar: 9_500_000,
  monthlyRatesZar: 5_127,
  zoningCode: 'SR1',
  coordinates: [18.4241, -33.9249],
  tenantId: 'tenant-secret-id',
  generatedAt: '2025-11-15T10:00:00.000Z',
  expiresAt: null,
  reportType: 'feasibility_dossier',
  canonicalJson: JSON.stringify({ erfNumber: '1029', zoningCode: 'SR1' }),
  pdfBinarySha256: SAMPLE_PDF_SHA256,
};

const EXPIRED_SEAL_RECORD: ReportSealRecord = {
  ...REAL_SEAL_RECORD,
  id: 'b'.repeat(64),
  shortCode: 'CW-EE001122',
  expiresAt: '2025-06-01T00:00:00.000Z',
};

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

test('4. Submitting invalid seal against real handler renders error alert without Invalid Date or PBI-/ADR-/SPEC- leaks', async () => {
  const env = installDomGlobals('http://localhost/verify');
  const prevFetch = globalThis.fetch;

  globalThis.fetch = createServiceBackedFetch({
    getSeal: async () => null,
  });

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

test('5. Real ReportVerificationService response renders clean copy without PBI-042 or ADR-0022 leaks', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
  const prevFetch = globalThis.fetch;

  globalThis.fetch = createServiceBackedFetch({
    getSeal: async (id) => (id === REAL_SEAL_RECORD.shortCode ? REAL_SEAL_RECORD : null),
  });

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
    assert.ok(text.includes('Registered — Artifact Bytes Not Checked'), 'Expected metadata-only verification heading');
    assert.ok(text.includes('Statutory Scheme Amendment Notice'), 'Expected clean scheme amendment notice heading');
    assert.ok(text.includes('Decoupled Statutory & Authenticity Claims'), 'Expected clean decoupled claims heading');
    assert.ok(!text.includes('Invalid Date'), 'Must never render Invalid Date');
    assert.ok(!text.includes('ADR-0022'), 'Must not expose ADR-0022');
    assert.ok(!text.includes('PBI-042'), 'Must not expose PBI-042');
    assert.ok(!/\b(?:PBI|ADR|SPEC)-\d+/i.test(text), `Must not expose any PBI-/ADR-/SPEC- token: ${text}`);
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('6. Expired seal from real ReportVerificationService renders Seal Expired status cleanly', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-EE001122');
  const prevFetch = globalThis.fetch;

  globalThis.fetch = createServiceBackedFetch({
    getSeal: async (id) => (id === EXPIRED_SEAL_RECORD.shortCode ? EXPIRED_SEAL_RECORD : null),
  });

  const { createRoot } = await import('react-dom/client');
  const container = env.dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/verify/CW-EE001122'] },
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
    assert.ok(text.toLowerCase().includes('expired'), 'Expected expired status badge/copy');
    assert.ok(!text.includes('Cryptographically Verified'), 'Expired seal must not render as verified');
    assert.ok(!text.includes('PBI-042'), 'Expired seal UI must not expose PBI-042');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('7. Non-JSON 502 HTML gateway error renders friendly error without SyntaxError or HTML leakage', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    new Response('<html><body><h1>502 Bad Gateway</h1></body></html>', {
      status: 502,
      headers: { 'content-type': 'text/html; charset=utf-8' },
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
      text.includes('Verification service is temporarily unavailable'),
      `Expected friendly gateway error message, got: ${text}`
    );
    assert.ok(!text.includes('Unexpected token'), 'Must not surface raw JSON SyntaxError');
    assert.ok(!text.includes('502 Bad Gateway'), 'Must not surface raw gateway HTML');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('8. Fetch AbortError timeout renders friendly timeout error', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () => {
    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }) as typeof fetch;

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
      text.includes('Verification request timed out'),
      `Expected timeout error copy, got: ${text}`
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});
