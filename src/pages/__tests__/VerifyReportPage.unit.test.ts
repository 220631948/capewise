/**
 * ============================================================
 * FILE: src/pages/__tests__/VerifyReportPage.unit.test.ts
 * PURPOSE:
 *   Unit and jsdom integration test suite for VerifyReportPage and its
 *   typed verification state machine. Verifies component export, verifiedAt
 *   timestamp guard, client-side seal validation, URL encoding, strict
 *   artifact POST classification (HTTP 429/500/non-JSON/network vs genuine
 *   tampered), retry behavior, non-PDF/WebCrypto error headings, missing
 *   valuation N/A formatting, and governance marker hygiene.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { VerifyReportPage, formatVerificationTimestamp } from '../VerifyReportPage';
import {
  isValidClientSealIdentifier,
  buildVerifyPath,
  formatMunicipalValuation,
} from '@/utils/verifyReportState';

const SAMPLE_VERIFIED_RECORD = {
  status: 'verified',
  sealId: 'b'.repeat(64),
  shortCode: 'CW-A1B2C3D4',
  erfNumber: '1029',
  allotmentArea: 'Camps Bay',
  zoningCode: 'SR1',
  valuationZar: 9500000,
  verifiedAt: '2026-06-15T10:00:00.000Z',
  attestationText: 'Cryptographically registered and verified in CapeWise Trust Ledger',
  profileType: 'TIER_2_FEASIBILITY',
  claims: {
    integrityClaim: 'Sealed artefact digest on record',
    issuerAuthenticityClaim: 'Seal issued by CapeWise ReportSealEngine',
    sourceTruthClaim: 'Data sourced from City of Cape Town DMS 2015 and GV2025 roll',
    professionalApprovalClaim: 'Not a substitute for SACPLAN-registered professional advice',
  },
  statutoryCurrency: {
    schemeCurrent: true,
    statutoryEffectiveDate: '2026-03-01T00:00:00.000Z',
  },
};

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

  // Provide deterministic WebCrypto digest in JSDOM
  const fakeDigest = new Uint8Array(32).fill(0xab).buffer;
  Object.defineProperty(dom.window, 'crypto', {
    value: {
      subtle: {
        digest: async () => fakeDigest,
      },
    },
    configurable: true,
  });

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

function createFakeFile(name: string, type: string, content = '%PDF-1.4 test'): File {
  const bytes = new TextEncoder().encode(content);
  return {
    name,
    type,
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  } as unknown as File;
}

async function flushMicrotasks(rounds = 4) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function triggerFileSelect(
  dom: JSDOM,
  container: HTMLElement,
  file: File
) {
  const fileInput = container.querySelector('#file-upload-input') as HTMLInputElement;
  assert.ok(fileInput, 'Expected #file-upload-input element');
  Object.defineProperty(fileInput, 'files', {
    value: [file],
    configurable: true,
  });
  await act(async () => {
    fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  });
  await flushMicrotasks();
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

test('4. Pure helpers validate seal identifiers, encode paths, and format municipal valuations', () => {
  assert.strictEqual(isValidClientSealIdentifier('CW-A1B2C3D4'), true);
  assert.strictEqual(isValidClientSealIdentifier('cw-a1b2c3d4'), true);
  assert.strictEqual(isValidClientSealIdentifier('A1B2C3D4'), true);
  assert.strictEqual(isValidClientSealIdentifier('a'.repeat(64)), true);
  assert.strictEqual(isValidClientSealIdentifier('CW-12'), false);
  assert.strictEqual(isValidClientSealIdentifier('abc'), false);
  assert.strictEqual(isValidClientSealIdentifier('SEAL-INVALID-999999'), false);
  assert.strictEqual(isValidClientSealIdentifier('CW-123/456'), false);
  assert.strictEqual(isValidClientSealIdentifier('CW-123#456'), false);

  assert.strictEqual(buildVerifyPath('  CW-A1B2C3D4  '), '/verify/CW-A1B2C3D4');
  assert.strictEqual(buildVerifyPath('CW-123/456#78'), '/verify/CW-123%2F456%2378');

  assert.strictEqual(formatMunicipalValuation(undefined), 'N/A');
  assert.strictEqual(formatMunicipalValuation(null), 'N/A');
  assert.strictEqual(formatMunicipalValuation(0), 'R 0');
  assert.strictEqual(formatMunicipalValuation(9500000), `R ${(9500000).toLocaleString()}`);
});

test('5. Submitting short or malformed seal code shows inline validation without changing route or calling fetch', async () => {
  const env = installDomGlobals('http://localhost/verify');
  const prevFetch = globalThis.fetch;
  let fetchCalls = 0;
  let latestPathname = '';

  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error('fetch should not be called for invalid seal identifiers');
  }) as typeof fetch;

  const LocationSpy: React.FC = () => {
    const loc = useLocation();
    latestPathname = loc.pathname;
    return null;
  };

  const { createRoot } = await import('react-dom/client');
  const container = env.dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/verify'] },
          React.createElement(LocationSpy),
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

    for (const invalidCode of ['CW-1', 'abc', 'SEAL-INVALID-999999', 'CW-123/456#78']) {
      await act(async () => {
        const nativeSetter = Object.getOwnPropertyDescriptor(env.dom.window.HTMLInputElement.prototype, 'value')?.set;
        nativeSetter?.call(input, invalidCode);
        input.dispatchEvent(new env.dom.window.Event('input', { bubbles: true }));
      });

      await act(async () => {
        form.dispatchEvent(new env.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });

      await flushMicrotasks();

      const text = container.textContent || '';
      assert.strictEqual(fetchCalls, 0, `Expected zero fetch calls for invalid code "${invalidCode}"`);
      assert.strictEqual(latestPathname, '/verify', `Expected URL to remain /verify for "${invalidCode}"`);
      assert.ok(text.includes('Invalid Seal Identifier'), `Expected inline validation heading for "${invalidCode}"`);
      assert.ok(!text.includes('Seal Not Registered'), 'Must not show hardcoded Seal Not Registered for format errors');
      assert.ok(!text.includes('Unregistered Digest'), 'Invalid input must not populate verification card');
      assert.ok(!text.includes('Invalid Date'), 'Must never render Invalid Date');
      assert.ok(!/\b(?:PBI|ADR|SPEC)-\d+/i.test(text), `Must not expose governance markers in UI text: ${text}`);
    }
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('6. Verification card with missing/invalid verifiedAt, scheme warning, and missing valuation renders N/A and clean copy', async () => {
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

    await flushMicrotasks();

    const text = container.textContent || '';
    assert.ok(text.includes('Municipal ValuationN/A'), 'Expected N/A for missing valuationZar instead of R 0');
    assert.ok(!text.includes('R 0'), 'Must not render R 0 when valuationZar is absent');
    assert.ok(text.includes('Evaluation against CapeWise immutable trust ledger'), 'Expected fallback trust ledger copy');
    assert.ok(text.includes('Statutory Scheme Amendment Notice'), 'Expected clean scheme amendment notice heading');
    assert.ok(text.includes('Decoupled Statutory & Authenticity Claims'), 'Expected clean decoupled claims heading');
    assert.ok(!text.includes('Invalid Date'), 'Must never render Invalid Date');
    assert.ok(!/\b(?:PBI|ADR|SPEC)-\d+/i.test(text), 'Must not expose any PBI-/ADR-/SPEC- token');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('7. HTTP 429, HTTP 500, network rejection, and non-JSON responses during artifact upload show warning + Retry, preserve certificate, and never show Byte Mismatch', async () => {
  const scenarios = [
    {
      name: 'HTTP 429 rate limit',
      postHandler: async () =>
        ({
          ok: false,
          status: 429,
          json: async () => ({ success: false, code: 'RATE_LIMITED', error: 'Rate limit exceeded' }),
        }) as unknown as Response,
      expectedHeading: 'Verification Rate Limit Reached',
    },
    {
      name: 'HTTP 500 server error',
      postHandler: async () =>
        ({
          ok: false,
          status: 500,
          json: async () => ({ status: 'error', code: 'VERIFICATION_ERROR', error: 'Internal server error' }),
        }) as unknown as Response,
      expectedHeading: 'PDF Verification Temporarily Unavailable',
    },
    {
      name: 'HTML 502 non-JSON proxy response',
      postHandler: async () =>
        ({
          ok: false,
          status: 502,
          json: async () => {
            throw new SyntaxError('Unexpected token < in JSON at position 0');
          },
        }) as unknown as Response,
      expectedHeading: 'PDF Verification Temporarily Unavailable',
    },
    {
      name: 'Network rejection',
      postHandler: async () => {
        throw new TypeError('Failed to fetch');
      },
      expectedHeading: 'PDF Verification Temporarily Unavailable',
    },
  ];

  for (const scenario of scenarios) {
    const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
    const prevFetch = globalThis.fetch;
    let postAttempt = 0;

    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        postAttempt += 1;
        if (postAttempt === 1) {
          return scenario.postHandler();
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ...SAMPLE_VERIFIED_RECORD,
            artifactVerified: true,
          }),
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => SAMPLE_VERIFIED_RECORD,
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
      await flushMicrotasks();

      await triggerFileSelect(env.dom, container, createFakeFile('dossier.pdf', 'application/pdf'));

      const textAfterFailure = container.textContent || '';
      assert.ok(
        textAfterFailure.includes(scenario.expectedHeading),
        `[${scenario.name}] Expected heading "${scenario.expectedHeading}", got: ${textAfterFailure}`
      );
      assert.ok(
        textAfterFailure.includes('Check Unavailable'),
        `[${scenario.name}] Expected warning badge "Check Unavailable"`
      );
      assert.ok(
        textAfterFailure.includes('Camps Bay'),
        `[${scenario.name}] Expected loaded verification certificate to remain intact`
      );
      assert.ok(
        !textAfterFailure.includes('Byte Mismatch'),
        `[${scenario.name}] Must NEVER display Byte Mismatch on transient failure`
      );
      assert.ok(
        !textAfterFailure.includes('Could Not Compute PDF Fingerprint'),
        `[${scenario.name}] Must NOT throw fake WebCrypto digest error on proxy/network failure`
      );

      // Verify Retry button recovers cleanly
      const retryButton = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        b.textContent?.includes('Retry')
      );
      assert.ok(retryButton, `[${scenario.name}] Expected Retry button`);

      await act(async () => {
        retryButton.click();
      });
      await flushMicrotasks();

      const textAfterRetry = container.textContent || '';
      assert.strictEqual(postAttempt, 2, `[${scenario.name}] Expected Retry to re-run POST artifact check`);
      assert.ok(textAfterRetry.includes('PDF Verified Intact'), `[${scenario.name}] Expected PDF Verified Intact after Retry`);
      assert.ok(textAfterRetry.includes('Cryptographically Verified'), `[${scenario.name}] Expected Cryptographically Verified after Retry`);
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      env.restore();
    }
  }
});

test('8. Genuine HTTP 200 status=tampered artifact response renders Byte Mismatch badge and Integrity Mismatch Detected', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ...SAMPLE_VERIFIED_RECORD,
          status: 'tampered',
          artifactVerified: false,
        }),
      } as unknown as Response;
    }
    return {
      ok: true,
      status: 200,
      json: async () => SAMPLE_VERIFIED_RECORD,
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
    await flushMicrotasks();

    await triggerFileSelect(env.dom, container, createFakeFile('altered.pdf', 'application/pdf'));

    const text = container.textContent || '';
    assert.ok(text.includes('Byte Mismatch'), 'Expected solid destructive Byte Mismatch badge');
    assert.ok(text.includes('Integrity Mismatch Detected'), 'Expected Integrity Mismatch Detected heading');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('9. Non-PDF upload and WebCrypto failure render accurate error headings instead of Seal Not Registered', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    ({
      ok: true,
      status: 200,
      json: async () => SAMPLE_VERIFIED_RECORD,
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
    await flushMicrotasks();

    // Non-PDF file
    await triggerFileSelect(env.dom, container, createFakeFile('notes.txt', 'text/plain', 'hello'));
    let text = container.textContent || '';
    assert.ok(text.includes('Unsupported File Type'), 'Expected Unsupported File Type heading');
    assert.ok(!text.includes('Seal Not Registered'), 'Must not show Seal Not Registered for non-PDF upload');
    assert.ok(!text.includes('Byte Mismatch'), 'Must not show Byte Mismatch for non-PDF upload');

    // WebCrypto digest failure
    Object.defineProperty(env.dom.window, 'crypto', {
      value: {
        subtle: {
          digest: async () => {
            throw new Error('SubtleCrypto unavailable');
          },
        },
      },
      configurable: true,
    });

    await triggerFileSelect(env.dom, container, createFakeFile('broken.pdf', 'application/pdf'));
    text = container.textContent || '';
    assert.ok(text.includes('Could Not Compute PDF Fingerprint'), 'Expected Could Not Compute PDF Fingerprint heading');
    assert.ok(!text.includes('Seal Not Registered'), 'Must not show Seal Not Registered for WebCrypto failure');
    assert.ok(!text.includes('Byte Mismatch'), 'Must not show Byte Mismatch for WebCrypto failure');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('10. Lookup failure with non-JSON 502 response shows warning + Retry and recovers on retry', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
  const prevFetch = globalThis.fetch;
  let lookupAttempts = 0;

  globalThis.fetch = (async () => {
    lookupAttempts += 1;
    if (lookupAttempts === 1) {
      return {
        ok: false,
        status: 502,
        json: async () => {
          throw new SyntaxError('Unexpected token <');
        },
      } as unknown as Response;
    }
    return {
      ok: true,
      status: 200,
      json: async () => SAMPLE_VERIFIED_RECORD,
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
    await flushMicrotasks();

    const textBeforeRetry = container.textContent || '';
    assert.ok(
      textBeforeRetry.includes('Verification Service Temporarily Unavailable'),
      'Expected Verification Service Temporarily Unavailable heading on 502 HTML'
    );
    const retryButton = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      b.textContent?.includes('Retry')
    );
    assert.ok(retryButton, 'Expected Retry button on lookup 502 failure');

    await act(async () => {
      retryButton.click();
    });
    await flushMicrotasks();

    const textAfterRetry = container.textContent || '';
    assert.strictEqual(lookupAttempts, 2, 'Expected Retry to re-run lookup');
    assert.ok(textAfterRetry.includes('Camps Bay'), 'Expected certificate to load after Retry');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});
