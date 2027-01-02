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
import {
  VerifyReportPage,
  formatVerificationTimestamp,
  getVerificationStatusTone,
  getComputedDigestToneClass,
} from '../VerifyReportPage';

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

    // Tampered seals must style claims 1-3 and metadata accents with error tone, never green success
    for (const testId of ['verification-claim-integrity', 'verification-claim-issuer', 'verification-claim-source']) {
      const claimEl = container.querySelector(`[data-testid="${testId}"]`);
      assert.ok(claimEl, `Expected ${testId} element`);
      assert.strictEqual(claimEl.getAttribute('data-verification-tone'), 'error');
      assert.ok(claimEl.className.includes('text-state-error'), `${testId} must use text-state-error on tampered`);
      assert.ok(!claimEl.className.includes('text-state-success'), `${testId} must not use text-state-success on tampered`);
      const iconSvg = claimEl.querySelector('svg');
      assert.ok(iconSvg, `${testId} must render an icon`);
      assert.ok(
        (iconSvg.getAttribute('class') || '').includes('lucide-shield-x'),
        `${testId} must render ShieldX icon on tampered, got: ${iconSvg.getAttribute('class')}`
      );
    }
    for (const metaId of [
      'verification-profile-classification',
      'verification-erf-icon',
      'verification-zoning-code',
      'verification-claims-icon',
    ]) {
      const metaEl = container.querySelector(`[data-testid="${metaId}"]`);
      assert.ok(metaEl, `Expected ${metaId} element`);
      const cls = metaEl.getAttribute('class') || '';
      assert.ok(cls.includes('text-state-error'), `${metaId} must use text-state-error on tampered, got: ${cls}`);
      assert.ok(!cls.includes('text-state-success'), `${metaId} must not use text-state-success on tampered`);
    }
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

function buildSampleVerification(overrides: Record<string, unknown> = {}) {
  return {
    status: 'verified',
    sealId: 'b'.repeat(64),
    shortCode: 'CW-A1B2C3D4',
    erfNumber: '2048',
    allotmentArea: 'Sea Point',
    zoningCode: 'GR4',
    valuationZar: 12500000,
    verifiedAt: '2026-06-15T10:00:00.000Z',
    attestationText: 'Seal registered in CapeWise ledger',
    profileType: 'TIER_2_FEASIBILITY',
    artifactVerified: false,
    claims: {
      integrityClaim: 'Seal hash registered in ledger',
      issuerAuthenticityClaim: 'Seal issued by CapeWise ReportSealEngine',
      sourceTruthClaim: 'CoCT DMS 2015',
      professionalApprovalClaim: 'Advisory only',
    },
    statutoryCurrency: {
      schemeCurrent: true,
      statutoryEffectiveDate: '2026-03-01T00:00:00.000Z',
      advisoryNotice: '',
    },
    ...overrides,
  };
}

function installCryptoSubtle(dom: JSDOM) {
  const subtle = globalThis.crypto.subtle;
  Object.defineProperty(dom.window, 'crypto', {
    value: { subtle },
    configurable: true,
  });
}

function createMockFile(name: string, type: string, content = '%PDF-1.4 sample') {
  const bytes = new TextEncoder().encode(content);
  const file = new File([bytes], name, { type });
  if (typeof file.arrayBuffer !== 'function') {
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    });
  }
  return file;
}

test('6. Submitting a short code (< 6 chars) shows inline error without fetching or changing route URL', async () => {
  const env = installDomGlobals('http://localhost/verify');
  const prevFetch = globalThis.fetch;
  let fetchCalled = false;

  globalThis.fetch = (async () => {
    fetchCalled = true;
    throw new Error('fetch should not be called for short codes');
  }) as typeof fetch;

  const { createRoot } = await import('react-dom/client');
  const { useLocation } = await import('react-router');
  let latestPath = '';
  const LocationProbe: React.FC = () => {
    const loc = useLocation();
    latestPath = loc.pathname;
    return null;
  };

  const container = env.dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/verify'] },
          React.createElement(LocationProbe),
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
      nativeSetter?.call(input, 'CW1');
      input.dispatchEvent(new env.dom.window.Event('input', { bubbles: true }));
    });

    await act(async () => {
      form.dispatchEvent(new env.dom.window.Event('submit', { bubbles: true, cancelable: true }));
    });

    const text = container.textContent || '';
    assert.strictEqual(fetchCalled, false, 'Short code must not call fetch');
    assert.strictEqual(latestPath, '/verify', 'Short code must not change route URL');
    assert.ok(text.includes('Invalid Seal Identifier'), 'Expected Invalid Seal Identifier alert heading');
    assert.ok(!text.includes('Seal Not Registered'), 'Short code must not show Seal Not Registered heading');
    assert.ok(text.includes('8-character shortcode'), 'Expected guidance mentioning 8-character shortcode');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('7. Submitting a valid identifier URL-encodes the route segment with encodeURIComponent', async () => {
  const env = installDomGlobals('http://localhost/verify');
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    ({
      ok: true,
      status: 200,
      json: async () => buildSampleVerification(),
    }) as unknown as Response) as typeof fetch;

  const { createRoot } = await import('react-dom/client');
  const { useLocation } = await import('react-router');
  let latestPath = '';
  const LocationProbe: React.FC = () => {
    const loc = useLocation();
    latestPath = loc.pathname;
    return null;
  };

  const container = env.dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/verify'] },
          React.createElement(LocationProbe),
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
    const rawId = 'CW-A1B2/34';

    await act(async () => {
      const nativeSetter = Object.getOwnPropertyDescriptor(env.dom.window.HTMLInputElement.prototype, 'value')?.set;
      nativeSetter?.call(input, rawId);
      input.dispatchEvent(new env.dom.window.Event('input', { bubbles: true }));
    });

    await act(async () => {
      form.dispatchEvent(new env.dom.window.Event('submit', { bubbles: true, cancelable: true }));
    });

    await act(async () => {
      await Promise.resolve();
    });

    assert.strictEqual(latestPath, `/verify/${encodeURIComponent(rawId)}`, 'Route segment must be URL-encoded');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('8. Artifact POST HTTP 429, HTTP 500, and non-JSON responses show Verification Unavailable without Byte Mismatch and keep certificate intact', async () => {
  const cases: Array<{
    name: string;
    postResponse: () => Promise<Response>;
    expectedHeading: string;
  }> = [
    {
      name: 'HTTP 429 rate limited',
      postResponse: async () =>
        ({
          ok: false,
          status: 429,
          json: async () => ({ success: false, code: 'RATE_LIMITED', error: 'Rate limit exceeded' }),
        }) as unknown as Response,
      expectedHeading: 'Too Many Verification Requests',
    },
    {
      name: 'HTTP 500 internal error',
      postResponse: async () =>
        ({
          ok: false,
          status: 500,
          json: async () => ({
            status: 'error',
            code: 'VERIFICATION_ERROR',
            error: 'An internal error occurred during artifact verification',
          }),
        }) as unknown as Response,
      expectedHeading: 'Verification Service Unavailable',
    },
    {
      name: 'Non-JSON gateway error',
      postResponse: async () =>
        ({
          ok: false,
          status: 502,
          json: async () => {
            throw new SyntaxError('Unexpected token < in JSON');
          },
        }) as unknown as Response,
      expectedHeading: 'Verification Service Unavailable',
    },
  ];

  for (const tc of cases) {
    const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
    installCryptoSubtle(env.dom);
    const prevFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST' || String(input).endsWith('/artifact')) {
        return tc.postResponse();
      }
      return {
        ok: true,
        status: 200,
        json: async () => buildSampleVerification({ erfNumber: '7788' }),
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
        await Promise.resolve();
      });

      const fileInput = container.querySelector('#file-upload-input') as HTMLInputElement;
      assert.ok(fileInput, `${tc.name}: expected file input`);

      const pdfFile = createMockFile('dossier.pdf', 'application/pdf');
      Object.defineProperty(fileInput, 'files', {
        value: [pdfFile],
        configurable: true,
      });

      await act(async () => {
        fileInput.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 20));
      });

      const text = container.textContent || '';
      assert.ok(text.includes('Verification Unavailable'), `${tc.name}: expected Verification Unavailable badge`);
      assert.ok(text.includes(tc.expectedHeading), `${tc.name}: expected heading "${tc.expectedHeading}"`);
      assert.ok(!text.includes('Byte Mismatch'), `${tc.name}: must never render Byte Mismatch`);
      assert.ok(!text.includes('Seal Not Registered'), `${tc.name}: must not hardcode Seal Not Registered`);
      assert.ok(text.includes('7788'), `${tc.name}: loaded verification certificate must remain intact`);
      assert.ok(
        text.includes('Registered — Artifact Bytes Not Checked'),
        `${tc.name}: loaded certificate status must not be overwritten`
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      env.restore();
    }
  }
});

test('9. Artifact POST HTTP 200 with status tampered still renders Byte Mismatch and updates verification card', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
  installCryptoSubtle(env.dom);
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST' || String(input).endsWith('/artifact')) {
      return {
        ok: true,
        status: 200,
        json: async () =>
          buildSampleVerification({
            status: 'tampered',
            artifactVerified: false,
            attestationText: 'Artefact digest does NOT match sealed record',
          }),
      } as unknown as Response;
    }
    return {
      ok: true,
      status: 200,
      json: async () => buildSampleVerification(),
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
      await Promise.resolve();
    });

    const fileInput = container.querySelector('#file-upload-input') as HTMLInputElement;
    const pdfFile = createMockFile('altered.pdf', 'application/pdf', '%PDF-1.4 altered');
    Object.defineProperty(fileInput, 'files', {
      value: [pdfFile],
      configurable: true,
    });

    await act(async () => {
      fileInput.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 20));
    });

    const text = container.textContent || '';
    assert.ok(text.includes('Byte Mismatch'), 'HTTP 200 tampered must render Byte Mismatch badge');
    assert.ok(text.includes('Integrity Mismatch Detected'), 'HTTP 200 tampered must update verification card status');
    assert.ok(!text.includes('Verification Unavailable'), 'HTTP 200 tampered must not render Verification Unavailable');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('10. Non-PDF upload shows Invalid File Type heading and missing valuationZar renders N/A instead of R 0', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () => {
    const payload: Record<string, unknown> = buildSampleVerification();
    delete payload.valuationZar;
    return {
      ok: true,
      status: 200,
      json: async () => payload,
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
      await Promise.resolve();
    });

    const initialText = container.textContent || '';
    assert.ok(!initialText.includes('R 0'), 'Missing valuationZar must not render R 0');
    assert.ok(initialText.includes('Municipal ValuationN/A'), 'Missing valuationZar must render N/A');

    const fileInput = container.querySelector('#file-upload-input') as HTMLInputElement;
    const txtFile = createMockFile('notes.txt', 'text/plain', 'not a pdf');
    Object.defineProperty(fileInput, 'files', {
      value: [txtFile],
      configurable: true,
    });

    await act(async () => {
      fileInput.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
      await Promise.resolve();
    });

    const text = container.textContent || '';
    assert.ok(text.includes('Invalid File Type'), 'Non-PDF upload must show Invalid File Type heading');
    assert.ok(!text.includes('Seal Not Registered'), 'Non-PDF upload must not show Seal Not Registered heading');
    assert.ok(!text.includes('Byte Mismatch'), 'Non-PDF upload must not render Byte Mismatch');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('11. Initial /verify load displays both seal search bar and PDF dropzone immediately', async () => {
  const env = installDomGlobals('http://localhost/verify');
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

    const searchInput = container.querySelector('#seal-identifier') as HTMLInputElement | null;
    const fileInput = container.querySelector('#file-upload-input') as HTMLInputElement | null;
    const text = container.textContent || '';

    assert.ok(searchInput, 'Expected seal search input on initial /verify load');
    assert.ok(fileInput, 'Expected PDF file input (#file-upload-input) on initial /verify load');
    assert.ok(text.includes('Verify Physical PDF Document'), 'Expected PDF dropzone heading on initial /verify load');
  } finally {
    await act(async () => {
      root.unmount();
    });
    env.restore();
  }
});

test('12. Sequential lookup of dossier B after verifying dossier A PDF clears prior badge, filename, digest, and file input', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-11111111');
  installCryptoSubtle(env.dom);
  const prevFetch = globalThis.fetch;

  const dossierA = buildSampleVerification({
    sealId: '1'.repeat(64),
    shortCode: 'CW-11111111',
    erfNumber: '1111',
    allotmentArea: 'Clifton',
  });
  const dossierB = buildSampleVerification({
    sealId: '2'.repeat(64),
    shortCode: 'CW-22222222',
    erfNumber: '2222',
    allotmentArea: 'Newlands',
  });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST' && url.includes('CW-11111111/artifact')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ...dossierA, status: 'verified', artifactVerified: true }),
      } as unknown as Response;
    }
    if (url.includes('CW-22222222')) {
      return {
        ok: true,
        status: 200,
        json: async () => dossierB,
      } as unknown as Response;
    }
    return {
      ok: true,
      status: 200,
      json: async () => dossierA,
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
          { initialEntries: ['/verify/CW-11111111'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: '/verify', element: React.createElement(VerifyReportPage) }),
            React.createElement(Route, { path: '/verify/:sealId', element: React.createElement(VerifyReportPage) })
          )
        )
      );
    });

    await act(async () => {
      await Promise.resolve();
    });

    // Verify PDF for dossier A
    const fileInput = container.querySelector('#file-upload-input') as HTMLInputElement;
    const pdfA = createMockFile('dossier-a.pdf', 'application/pdf', '%PDF-1.4 dossier A');
    Object.defineProperty(fileInput, 'files', { value: [pdfA], configurable: true });

    await act(async () => {
      fileInput.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 20));
    });

    const textAfterA = container.textContent || '';
    assert.ok(textAfterA.includes('PDF Verified Intact'), 'Dossier A PDF must show PDF Verified Intact');
    assert.ok(textAfterA.includes('dossier-a.pdf'), 'Dossier A filename must be visible');
    assert.ok(textAfterA.includes('Client Computed SHA-256 Digest:'), 'Dossier A digest must be visible');

    // Now search dossier B
    const searchInput = container.querySelector('#seal-identifier') as HTMLInputElement;
    const form = container.querySelector('form') as HTMLFormElement;
    await act(async () => {
      const nativeSetter = Object.getOwnPropertyDescriptor(env.dom.window.HTMLInputElement.prototype, 'value')?.set;
      nativeSetter?.call(searchInput, 'CW-22222222');
      searchInput.dispatchEvent(new env.dom.window.Event('input', { bubbles: true }));
    });

    await act(async () => {
      form.dispatchEvent(new env.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
    });

    const textAfterB = container.textContent || '';
    assert.ok(textAfterB.includes('2222'), 'Dossier B erf number must be displayed');
    assert.ok(textAfterB.includes('registered-not-checked'), 'Dossier B must show registered-not-checked badge');
    assert.ok(!textAfterB.includes('PDF Verified Intact'), 'Prior PDF Verified Intact badge must be cleared');
    assert.ok(!textAfterB.includes('dossier-a.pdf'), 'Prior filename must be cleared');
    assert.ok(!textAfterB.includes('Client Computed SHA-256 Digest:'), 'Prior computed SHA-256 digest must be cleared');
    assert.strictEqual(fileInput.value, '', 'File input value must be reset');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('13. Submitting an invalid short code after a valid lookup clears prior certificate card and file state', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
  installCryptoSubtle(env.dom);
  const prevFetch = globalThis.fetch;

  const validSeal = buildSampleVerification({
    shortCode: 'CW-A1B2C3D4',
    erfNumber: '4455',
  });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST' || String(input).endsWith('/artifact')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ...validSeal, status: 'verified', artifactVerified: true }),
      } as unknown as Response;
    }
    return {
      ok: true,
      status: 200,
      json: async () => validSeal,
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
            React.createElement(Route, { path: '/verify', element: React.createElement(VerifyReportPage) }),
            React.createElement(Route, { path: '/verify/:sealId', element: React.createElement(VerifyReportPage) })
          )
        )
      );
    });

    await act(async () => {
      await Promise.resolve();
    });

    // Verify PDF first
    const fileInput = container.querySelector('#file-upload-input') as HTMLInputElement;
    const pdfFile = createMockFile('valid.pdf', 'application/pdf', '%PDF-1.4 valid');
    Object.defineProperty(fileInput, 'files', { value: [pdfFile], configurable: true });
    await act(async () => {
      fileInput.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.ok((container.textContent || '').includes('4455'));
    assert.ok((container.textContent || '').includes('PDF Verified Intact'));

    // Submit short invalid code (< 6 chars)
    const searchInput = container.querySelector('#seal-identifier') as HTMLInputElement;
    const form = container.querySelector('form') as HTMLFormElement;
    await act(async () => {
      const nativeSetter = Object.getOwnPropertyDescriptor(env.dom.window.HTMLInputElement.prototype, 'value')?.set;
      nativeSetter?.call(searchInput, 'CW-1');
      searchInput.dispatchEvent(new env.dom.window.Event('input', { bubbles: true }));
    });
    await act(async () => {
      form.dispatchEvent(new env.dom.window.Event('submit', { bubbles: true, cancelable: true }));
    });

    const text = container.textContent || '';
    assert.ok(text.includes('Invalid Seal Identifier'), 'Expected Invalid Seal Identifier alert');
    assert.ok(!text.includes('4455'), 'Prior certificate erf number must be cleared');
    assert.ok(!text.includes('Cryptographically Verified'), 'Prior certificate banner must be cleared');
    assert.ok(!text.includes('PDF Verified Intact'), 'Prior PDF badge must be cleared');
    assert.ok(!text.includes('valid.pdf'), 'Prior filename must be cleared');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('14. Direct PDF drop on /verify resolves seal via POST /api/reports/verify/artifact and updates URL to /verify/:shortCode', async () => {
  const env = installDomGlobals('http://localhost/verify');
  installCryptoSubtle(env.dom);
  const prevFetch = globalThis.fetch;
  const fetchCalls: Array<{ url: string; method: string; body?: string }> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    fetchCalls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });

    if (method === 'POST' && url === '/api/reports/verify/artifact') {
      return {
        ok: true,
        status: 200,
        json: async () =>
          buildSampleVerification({
            shortCode: 'CW-DIRECT01',
            erfNumber: '9090',
            status: 'verified',
            artifactVerified: true,
          }),
      } as unknown as Response;
    }

    throw new Error(`Unexpected fetch: ${method} ${url}`);
  }) as typeof fetch;

  const { createRoot } = await import('react-dom/client');
  const { useLocation } = await import('react-router');
  let latestPath = '';
  const LocationProbe: React.FC = () => {
    const loc = useLocation();
    latestPath = loc.pathname;
    return null;
  };

  const container = env.dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/verify'] },
          React.createElement(LocationProbe),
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
    const pdfFile = createMockFile('direct-dossier.pdf', 'application/pdf', '%PDF-1.4 direct match');
    Object.defineProperty(fileInput, 'files', { value: [pdfFile], configurable: true });

    await act(async () => {
      fileInput.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
    });

    assert.strictEqual(fetchCalls.length, 1, 'Must only call POST /api/reports/verify/artifact without redundant GET');
    assert.strictEqual(fetchCalls[0].method, 'POST');
    assert.strictEqual(fetchCalls[0].url, '/api/reports/verify/artifact');
    const parsedBody = JSON.parse(fetchCalls[0].body || '{}');
    assert.ok(/^[0-9a-f]{64}$/.test(parsedBody.artifactSha256), 'Must send 64-char SHA-256 hex digest');

    assert.strictEqual(latestPath, '/verify/CW-DIRECT01', 'URL must update to /verify/:shortCode');
    const text = container.textContent || '';
    assert.ok(text.includes('Cryptographically Verified'), 'Must display Cryptographically Verified banner');
    assert.ok(text.includes('byte-verified'), 'Must display byte-verified badge');
    assert.ok(text.includes('PDF Verified Intact'), 'Must display PDF Verified Intact badge');
    assert.ok(text.includes('9090'), 'Must render resolved dossier metadata');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('15. Dropping an altered or unregistered PDF on /verify shows actionable not-found alert and supports same-file re-selection', async () => {
  const env = installDomGlobals('http://localhost/verify');
  installCryptoSubtle(env.dom);
  const prevFetch = globalThis.fetch;
  let postCount = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST' && String(input) === '/api/reports/verify/artifact') {
      postCount += 1;
      return {
        ok: false,
        status: 404,
        json: async () => ({
          status: 'unregistered',
          code: 'ARTIFACT_NOT_FOUND',
          attestationText:
            'This PDF digest was not found in the CapeWise cryptographic registry. Enter the printed shortcode above to confirm whether the document was altered.',
        }),
      } as unknown as Response;
    }
    throw new Error(`Unexpected fetch: ${String(input)}`);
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
    const sameNameFile = createMockFile('report.pdf', 'application/pdf', '%PDF-1.4 altered');
    Object.defineProperty(fileInput, 'files', { value: [sameNameFile], configurable: true });

    await act(async () => {
      fileInput.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.strictEqual(postCount, 1);
    assert.strictEqual(fileInput.value, '', 'File input value must reset after selection');

    const text = container.textContent || '';
    assert.ok(text.includes('PDF Digest Not Registered'), 'Expected PDF Digest Not Registered alert');
    assert.ok(text.includes('Digest Not Found'), 'Expected Digest Not Found badge');
    assert.ok(text.toLowerCase().includes('shortcode'), 'Expected guidance prompting user to enter printed shortcode');

    // Re-select the exact same file name; change event must run verification again
    await act(async () => {
      fileInput.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.strictEqual(postCount, 2, 'Re-selecting the same filename must recompute verification');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('16. Out-of-order slow seal lookup response does not overwrite newer seal state', async () => {
  const env = installDomGlobals('http://localhost/verify');
  const prevFetch = globalThis.fetch;

  let resolveSlowA!: (res: Response) => void;
  const slowAPromise = new Promise<Response>((resolve) => {
    resolveSlowA = resolve;
  });

  globalThis.fetch = ((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('CW-SLOWAAAA')) {
      return slowAPromise;
    }
    if (url.includes('CW-FASTBBBB')) {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () =>
          buildSampleVerification({
            shortCode: 'CW-FASTBBBB',
            erfNumber: '8888',
            allotmentArea: 'Constantia',
          }),
      } as unknown as Response);
    }
    throw new Error(`Unexpected fetch: ${url}`);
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

    const searchInput = container.querySelector('#seal-identifier') as HTMLInputElement;
    const form = container.querySelector('form') as HTMLFormElement;
    const nativeSetter = Object.getOwnPropertyDescriptor(env.dom.window.HTMLInputElement.prototype, 'value')?.set;

    // Trigger slow lookup A
    await act(async () => {
      nativeSetter?.call(searchInput, 'CW-SLOWAAAA');
      searchInput.dispatchEvent(new env.dom.window.Event('input', { bubbles: true }));
    });
    await act(async () => {
      form.dispatchEvent(new env.dom.window.Event('submit', { bubbles: true, cancelable: true }));
    });

    // Trigger fast lookup B while A is still pending
    await act(async () => {
      nativeSetter?.call(searchInput, 'CW-FASTBBBB');
      searchInput.dispatchEvent(new env.dom.window.Event('input', { bubbles: true }));
    });
    await act(async () => {
      form.dispatchEvent(new env.dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.ok((container.textContent || '').includes('8888'), 'Fast lookup B must render');

    // Now resolve slow lookup A late
    await act(async () => {
      resolveSlowA({
        ok: true,
        status: 200,
        json: async () =>
          buildSampleVerification({
            shortCode: 'CW-SLOWAAAA',
            erfNumber: '1234',
            allotmentArea: 'Obs',
          }),
      } as unknown as Response);
      await new Promise((r) => setTimeout(r, 20));
    });

    const finalText = container.textContent || '';
    assert.ok(finalText.includes('8888'), 'Newer lookup B must remain displayed');
    assert.ok(!finalText.includes('1234'), 'Stale slow lookup A must not overwrite newer state');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('17. /verify?code=CW-EPC12345 query parameter resolves seal automatically', async () => {
  const env = installDomGlobals('http://localhost/verify?code=CW-EPC12345');
  const prevFetch = globalThis.fetch;
  const fetchedUrls: string[] = [];

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    fetchedUrls.push(url);
    return {
      ok: true,
      status: 200,
      json: async () =>
        buildSampleVerification({
          shortCode: 'CW-EPC12345',
          erfNumber: '104958',
          allotmentArea: 'Cape Town',
          zoningCode: 'GB5',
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
          { initialEntries: ['/verify?code=CW-EPC12345'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: '/verify', element: React.createElement(VerifyReportPage) }),
            React.createElement(Route, { path: '/verify/:sealId', element: React.createElement(VerifyReportPage) })
          )
        )
      );
    });

    await act(async () => {
      await Promise.resolve();
    });

    assert.ok(
      fetchedUrls.some((url) => url.includes('/api/reports/verify/CW-EPC12345')),
      `Expected /api/reports/verify/CW-EPC12345 lookup, got: ${fetchedUrls.join(', ')}`
    );
    const searchInput = container.querySelector('#seal-identifier') as HTMLInputElement;
    assert.strictEqual(searchInput?.value, 'CW-EPC12345');
    const text = container.textContent || '';
    assert.ok(text.includes('104958'), 'Verified certificate ERF should render for ?code= query');
    assert.ok(text.includes('CW-EPC12345'), 'Verified shortcode should render for ?code= query');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('18. getVerificationStatusTone and getComputedDigestToneClass map all states cleanly', () => {
  assert.strictEqual(getVerificationStatusTone({ status: 'verified', artifactVerified: true }).tone, 'success');
  assert.strictEqual(getVerificationStatusTone({ status: 'verified', artifactVerified: true }).textClass, 'text-state-success');
  assert.strictEqual(getVerificationStatusTone({ status: 'verified', artifactVerified: false }).tone, 'warning');
  assert.strictEqual(getVerificationStatusTone({ status: 'verified' }).tone, 'warning');
  assert.strictEqual(getVerificationStatusTone({ status: 'unregistered', artifactVerified: false }).tone, 'warning');
  assert.strictEqual(getVerificationStatusTone({ status: 'tampered', artifactVerified: false }).tone, 'error');
  assert.strictEqual(getVerificationStatusTone({ status: 'tampered', artifactVerified: false }).textClass, 'text-state-error');

  assert.strictEqual(getComputedDigestToneClass('match'), 'text-state-success');
  assert.strictEqual(getComputedDigestToneClass('tampered'), 'text-state-error');
  assert.strictEqual(getComputedDigestToneClass('not_found'), 'text-state-warning');
  assert.strictEqual(getComputedDigestToneClass('error'), 'text-state-warning');
  assert.strictEqual(getComputedDigestToneClass('idle'), 'text-fg-secondary');
});

test('19. Metadata-only (artifactVerified: false and undefined) seals render warning tone and AlertTriangle on claims 1-3', async () => {
  for (const artifactVerified of [false, undefined] as const) {
    const env = installDomGlobals('http://localhost/verify/CW-META1234');
    const prevFetch = globalThis.fetch;

    globalThis.fetch = (async () =>
      ({
        ok: true,
        status: 200,
        json: async () =>
          buildSampleVerification({
            status: 'verified',
            shortCode: 'CW-META1234',
            artifactVerified,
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
            { initialEntries: ['/verify/CW-META1234'] },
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

      for (const testId of ['verification-claim-integrity', 'verification-claim-issuer', 'verification-claim-source']) {
        const claimEl = container.querySelector(`[data-testid="${testId}"]`);
        assert.ok(claimEl, `Expected ${testId} for artifactVerified=${String(artifactVerified)}`);
        assert.strictEqual(claimEl.getAttribute('data-verification-tone'), 'warning');
        assert.ok(claimEl.className.includes('text-state-warning'));
        assert.ok(!claimEl.className.includes('text-state-success'));
        const iconSvg = claimEl.querySelector('svg');
        assert.ok(
          iconSvg && (iconSvg.getAttribute('class') || '').includes('lucide-triangle-alert'),
          `${testId} must render AlertTriangle icon for metadata-only seal, got: ${iconSvg?.getAttribute('class')}`
        );
      }
      for (const metaId of [
        'verification-profile-classification',
        'verification-erf-icon',
        'verification-zoning-code',
        'verification-claims-icon',
      ]) {
        const metaEl = container.querySelector(`[data-testid="${metaId}"]`);
        const cls = metaEl?.getAttribute('class') || '';
        assert.ok(cls.includes('text-state-warning'), `${metaId} must use text-state-warning, got: ${cls}`);
        assert.ok(!cls.includes('text-state-success'), `${metaId} must not use text-state-success`);
      }
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      env.restore();
    }
  }
});

test('20. Byte-verified (artifactVerified: true) seals render green success tone and CheckCircle2 on claims 1-3', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-BYTE1234');
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    ({
      ok: true,
      status: 200,
      json: async () =>
        buildSampleVerification({
          status: 'verified',
          shortCode: 'CW-BYTE1234',
          artifactVerified: true,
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
          { initialEntries: ['/verify/CW-BYTE1234'] },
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

    for (const testId of ['verification-claim-integrity', 'verification-claim-issuer', 'verification-claim-source']) {
      const claimEl = container.querySelector(`[data-testid="${testId}"]`);
      assert.ok(claimEl, `Expected ${testId}`);
      assert.strictEqual(claimEl.getAttribute('data-verification-tone'), 'success');
      assert.ok(claimEl.className.includes('text-state-success'));
      const iconSvg = claimEl.querySelector('svg');
      assert.ok(
        iconSvg && (iconSvg.getAttribute('class') || '').includes('lucide-circle-check'),
        `${testId} must render CheckCircle2 icon for byte-verified seal, got: ${iconSvg?.getAttribute('class')}`
      );
    }
    for (const metaId of [
      'verification-profile-classification',
      'verification-erf-icon',
      'verification-zoning-code',
      'verification-claims-icon',
    ]) {
      const metaEl = container.querySelector(`[data-testid="${metaId}"]`);
      const cls = metaEl?.getAttribute('class') || '';
      assert.ok(cls.includes('text-state-success'), `${metaId} must use text-state-success, got: ${cls}`);
    }
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});

test('21. Tampered PDF dropzone digest styles computed SHA-256 with text-state-error instead of text-state-success', async () => {
  const env = installDomGlobals('http://localhost/verify/CW-A1B2C3D4');
  installCryptoSubtle(env.dom);
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (init?.method === 'POST' && url.includes('/artifact')) {
      return {
        ok: true,
        status: 200,
        json: async () =>
          buildSampleVerification({
            status: 'tampered',
            shortCode: 'CW-A1B2C3D4',
            artifactVerified: false,
            claims: {
              integrityClaim: 'SHA-256 of submitted bytes does NOT match sealed record digest',
              issuerAuthenticityClaim: 'Seal issued by CapeWise ReportSealEngine',
              sourceTruthClaim: 'Cannot confirm source truth — artefact bytes have been modified post-seal',
              professionalApprovalClaim: 'Not applicable — artefact integrity failed',
            },
          }),
      } as unknown as Response;
    }
    return {
      ok: true,
      status: 200,
      json: async () => buildSampleVerification({ status: 'verified', artifactVerified: false }),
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
      await Promise.resolve();
    });

    const fileInput = container.querySelector('#file-upload-input') as HTMLInputElement;
    assert.ok(fileInput, 'Expected PDF file upload input');
    const tamperedPdf = createMockFile('tampered-dossier.pdf', 'application/pdf', '%PDF-1.4 tampered');
    Object.defineProperty(fileInput, 'files', { value: [tamperedPdf], configurable: true });

    await act(async () => {
      fileInput.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 30));
    });

    const digestEl = container.querySelector('[data-testid="computed-file-sha"]');
    assert.ok(digestEl, 'Expected computed-file-sha digest element');
    assert.ok(
      digestEl.className.includes('text-state-error'),
      `Tampered digest must use text-state-error, got: ${digestEl.className}`
    );
    assert.ok(
      !digestEl.className.includes('text-state-success'),
      'Tampered digest must not use text-state-success'
    );
    assert.strictEqual(
      container.querySelector('[data-testid="verification-claim-integrity"]')?.getAttribute('data-verification-tone'),
      'error'
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    env.restore();
  }
});
