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

function createSyntheticPdfFile(win: Window & typeof globalThis, content = '%PDF-1.4\n1 0 obj\n'): File {
  const bytes = new TextEncoder().encode(content);
  const file = new win.File([bytes], 'dossier.pdf', { type: 'application/pdf' });
  Object.defineProperty(file, 'arrayBuffer', {
    value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    configurable: true,
  });
  return file;
}

test('6. Top-level PDF dropzone is visible on /verify without a seal code and verifies via POST /api/reports/verify/artifact', async () => {
  const env = installDomGlobals('http://localhost/verify');
  Object.defineProperty(env.dom.window, 'crypto', { value: globalThis.crypto, configurable: true });
  const prevFetch = globalThis.fetch;
  const fetchCalls: Array<{ url: string; method?: string; body?: string }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    fetchCalls.push({ url, method: init?.method, body: typeof init?.body === 'string' ? init.body : undefined });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        status: 'verified',
        sealId: 'b'.repeat(64),
        shortCode: 'CW-PDF12345',
        erfNumber: '2048',
        allotmentArea: 'Sea Point',
        zoningCode: 'GR4',
        valuationZar: null,
        verifiedAt: '2026-12-28T10:00:00.000Z',
        attestationText: 'Artefact digest matches sealed record — document intact',
        profileType: 'TIER_2_FEASIBILITY',
        artifactVerified: true,
        claims: {
          integrityClaim: 'SHA-256 of PDF bytes matches sealed record digest',
          issuerAuthenticityClaim: 'Seal issued by CapeWise ReportSealEngine',
          sourceTruthClaim: 'Data sourced from City of Cape Town DMS 2015 and GV2025 roll',
          professionalApprovalClaim: 'Advisory only',
        },
        statutoryCurrency: {
          schemeCurrent: true,
          statutoryEffectiveDate: '2026-03-01T00:00:00.000Z',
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

    const fileInput = container.querySelector('#file-upload-input') as HTMLInputElement;
    assert.ok(fileInput, 'PDF dropzone input must render at top level before any seal lookup');

    const pdfFile = createSyntheticPdfFile(env.dom.window as unknown as Window & typeof globalThis);
    Object.defineProperty(fileInput, 'files', { value: [pdfFile], configurable: true });

    await act(async () => {
      fileInput.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    assert.equal(fetchCalls.length, 1, 'Standalone PDF drop should call POST /api/reports/verify/artifact without redundant GET');
    assert.equal(fetchCalls[0].url, '/api/reports/verify/artifact');
    assert.equal(fetchCalls[0].method, 'POST');

    const text = container.textContent || '';
    assert.ok(text.includes('PDF Verified Intact'), 'Expected PDF Verified Intact badge');
    assert.ok(text.includes('CW-PDF12345'), 'Expected resolved shortcode in certificate');
    assert.ok(text.includes('Not recorded'), 'Expected missing/null valuationZar to render Not recorded');
    assert.ok(!text.includes('R 0'), 'Must not render falsy R 0 fallback');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('7. Dropping an unregistered PDF onto /verify shows unregistered notice with shortcode guidance and no Byte Mismatch', async () => {
  const env = installDomGlobals('http://localhost/verify');
  Object.defineProperty(env.dom.window, 'crypto', { value: globalThis.crypto, configurable: true });
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    ({
      ok: false,
      status: 404,
      json: async () => ({
        status: 'unregistered',
        code: 'SEAL_NOT_FOUND',
        attestationText: 'No registered seal matches this PDF file digest.',
        guidance: 'Enter the 8-character shortcode from the document footer above to compare against the registered seal.',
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
            React.createElement(Route, { path: '/verify', element: React.createElement(VerifyReportPage) })
          )
        )
      );
    });

    const fileInput = container.querySelector('#file-upload-input') as HTMLInputElement;
    const pdfFile = createSyntheticPdfFile(env.dom.window as unknown as Window & typeof globalThis, '%PDF-1.4\nmodified\n');
    Object.defineProperty(fileInput, 'files', { value: [pdfFile], configurable: true });

    await act(async () => {
      fileInput.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });

    const text = container.textContent || '';
    assert.ok(text.includes('PDF Digest Not Registered'), 'Expected unregistered file notice');
    assert.ok(text.includes('shortcode'), 'Expected guidance to enter shortcode');
    assert.ok(!text.includes('Byte Mismatch'), 'Unregistered standalone PDF must not show Byte Mismatch');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('8. HTTP 429/500/503 during artifact verification shows Verification Unavailable + Retry, never Byte Mismatch, and Retry reuses computed digest', async () => {
  for (const errorStatus of [429, 500, 503]) {
    const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
    Object.defineProperty(env.dom.window, 'crypto', { value: globalThis.crypto, configurable: true });
    const prevFetch = globalThis.fetch;
    let artifactCalls = 0;
    const sentDigests: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/artifact')) {
        artifactCalls += 1;
        if (typeof init?.body === 'string') {
          sentDigests.push(JSON.parse(init.body).artifactSha256);
        }
        if (artifactCalls === 1) {
          return {
            ok: false,
            status: errorStatus,
            json: async () => ({ error: `Simulated HTTP ${errorStatus}` }),
          } as unknown as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'verified',
            sealId: 'a'.repeat(64),
            shortCode: 'CW-A1B2C3D4',
            erfNumber: '1029',
            allotmentArea: 'Camps Bay',
            zoningCode: 'SR1',
            valuationZar: 9500000,
            verifiedAt: '2026-12-28T10:00:00.000Z',
            attestationText: 'Artefact digest matches sealed record — document intact',
            profileType: 'TIER_2_FEASIBILITY',
            artifactVerified: true,
            claims: {
              integrityClaim: 'SHA-256 matches',
              issuerAuthenticityClaim: 'Seal issued by CapeWise ReportSealEngine',
              sourceTruthClaim: 'CoCT DMS 2015',
              professionalApprovalClaim: 'Advisory only',
            },
            statutoryCurrency: {
              schemeCurrent: true,
              statutoryEffectiveDate: '2026-03-01T00:00:00.000Z',
            },
          }),
        } as unknown as Response;
      }

      // Initial GET /api/reports/verify/CW-A1B2C3D4
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: 'verified',
          sealId: 'a'.repeat(64),
          shortCode: 'CW-A1B2C3D4',
          erfNumber: '1029',
          allotmentArea: 'Camps Bay',
          zoningCode: 'SR1',
          valuationZar: 9500000,
          verifiedAt: '2026-12-28T10:00:00.000Z',
          attestationText: 'Registered',
          profileType: 'TIER_2_FEASIBILITY',
          claims: {
            integrityClaim: 'Submit document bytes',
            issuerAuthenticityClaim: 'Seal issued by CapeWise ReportSealEngine',
            sourceTruthClaim: 'CoCT DMS 2015',
            professionalApprovalClaim: 'Advisory only',
          },
          statutoryCurrency: {
            schemeCurrent: true,
            statutoryEffectiveDate: '2026-03-01T00:00:00.000Z',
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
        await new Promise((r) => setTimeout(r, 10));
      });

      const fileInput = container.querySelector('#file-upload-input') as HTMLInputElement;
      const pdfFile = createSyntheticPdfFile(env.dom.window as unknown as Window & typeof globalThis);
      Object.defineProperty(fileInput, 'files', { value: [pdfFile], configurable: true });

      await act(async () => {
        fileInput.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });

      const textOnError = container.textContent || '';
      assert.ok(textOnError.includes('Verification Unavailable'), `HTTP ${errorStatus} must show Verification Unavailable`);
      assert.ok(!textOnError.includes('Byte Mismatch'), `HTTP ${errorStatus} must NEVER show Byte Mismatch`);

      const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        ((b as HTMLButtonElement).textContent || '').includes('Retry')
      ) as HTMLButtonElement | undefined;
      assert.ok(retryBtn, `HTTP ${errorStatus} must render a Retry button`);

      await act(async () => {
        retryBtn.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });

      assert.equal(artifactCalls, 2, 'Clicking Retry must re-run artifact verification');
      assert.equal(sentDigests[0], sentDigests[1], 'Retry must reuse the already computed SHA-256 digest');
      assert.ok((container.textContent || '').includes('PDF Verified Intact'), 'Retry recovery must display PDF Verified Intact');
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      env.restore();
    }
  }
});

test('9. Submitting fewer than 6 characters shows inline validation error without calling fetch or navigating', async () => {
  const env = installDomGlobals('http://localhost/verify');
  const prevFetch = globalThis.fetch;
  let fetchCalled = false;

  globalThis.fetch = (async () => {
    fetchCalled = true;
    throw new Error('fetch should not be called for short input');
  }) as typeof fetch;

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

    await act(async () => {
      const nativeSetter = Object.getOwnPropertyDescriptor(env.dom.window.HTMLInputElement.prototype, 'value')?.set;
      nativeSetter?.call(input, 'CW-12');
      input.dispatchEvent(new env.dom.window.Event('input', { bubbles: true }));
    });

    await act(async () => {
      form.dispatchEvent(new env.dom.window.Event('submit', { bubbles: true, cancelable: true }));
    });

    assert.equal(fetchCalled, false, 'Must not call fetch for < 6 character identifier');
    const alert = container.querySelector('#seal-identifier-error');
    assert.ok(alert, 'Expected inline validation error element');
    assert.ok((alert.textContent || '').includes('at least 6 characters'), 'Expected clear length guidance');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});
