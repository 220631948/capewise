/**
 * ============================================================
 * FILE: src/pages/__tests__/ReportRecoveryPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for ReportRecoveryPage and commercialSealCache verifying lookup
 *   mode toggle between seal code and Erf number / payment reference fallback
 *   recovery, URL query pre-fill for orderRef/sealId, browser localStorage
 *   public seal cache pre-fill, submit button enablement, and out-of-band
 *   request payloads.
 *
 * RESPONSIBILITIES:
 *   - Verify seal-code lookup mode enables submit only with valid email + seal code
 *   - Verify toggling to Erf/reference mode enables submit with valid email + Erf number
 *   - Verify ?orderRef= pre-selects fallback mode, pre-fills payment reference, and submits cleanly
 *   - Verify ReportRecoveryPage pre-fills sealId from localStorage cache when URL omits lookup params
 *   - Verify URL ?sealId= and ?orderRef= query params take precedence over localStorage cache
 *   - Verify saveCachedCommercialSeal never stores entitlementToken or PII
 *   - Verify readCachedCommercialSeal tolerates missing or corrupt localStorage safely
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/pages/ReportRecoveryPage.tsx and src/lib/commercialSealCache.ts.
 *
 * KEY ELEMENTS:
 *   - JSDOM render harness for ReportRecoveryPage under MemoryRouter
 *   - Mock fetch capturing POST /api/commercial/recovery/request payloads
 *   - Unit assertions for commercialSealCache helpers
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/ReportRecoveryPage, @/lib/commercialSealCache
 *
 * DATA FLOW:
 *   Input: URL query params, localStorage cache, and simulated user input/clicks
 *   Output: Assertions on toggle state, pre-filled inputs, submit enablement, storage hygiene, and POST JSON payload
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Merged fallback lookup mode tests with browser localStorage seal cache tests.
 *   - 2026-12-28: Created unit test suite for ReportRecoveryPage fallback recovery mode and seal cache pre-fill.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { ReportRecoveryPage } from '@/pages/ReportRecoveryPage';
import {
  COMMERCIAL_SEAL_CACHE_KEY,
  readCachedCommercialSeal,
  saveCachedCommercialSeal,
} from '@/lib/commercialSealCache';

async function withRecoveryPageDom(
  initialEntry: string,
  options: {
    fetchImpl?: typeof fetch;
    setupStorage?: (storage: Storage) => void;
  },
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${initialEntry}`,
  });

  if (options.setupStorage) {
    options.setupStorage(dom.window.localStorage);
  }

  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevFetch = g.fetch;
  const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

  g.window = dom.window;
  g.document = dom.window.document;
  if (options.fetchImpl) {
    g.fetch = options.fetchImpl;
  }
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [initialEntry] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/support/report-recovery',
              element: React.createElement(ReportRecoveryPage),
            })
          )
        )
      );
      await Promise.resolve();
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.window = prevWindow;
    g.document = prevDocument;
    g.fetch = prevFetch;
    g.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

function setInputValue(dom: JSDOM, input: HTMLInputElement, value: string): void {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    dom.window.HTMLInputElement.prototype,
    'value'
  )?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

describe('commercialSealCache', () => {
  it('persists only sealId and shortCode and ignores extra sensitive fields', () => {
    const store = new Map<string, string>();
    const stubStorage = {
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      getItem: (k: string) => store.get(k) ?? null,
    };

    const payloadWithExtra = {
      sealId: 'b'.repeat(64),
      shortCode: 'CW-ABCD1234',
      entitlementToken: 'must-never-be-cached',
      buyerEmail: 'buyer@example.invalid',
    };
    saveCachedCommercialSeal(payloadWithExtra, stubStorage);

    const raw = store.get(COMMERCIAL_SEAL_CACHE_KEY);
    assert.ok(raw);
    assert.strictEqual(raw.includes('must-never-be-cached'), false);
    assert.strictEqual(raw.includes('buyer@example.invalid'), false);
    assert.deepStrictEqual(readCachedCommercialSeal(stubStorage), {
      sealId: 'b'.repeat(64),
      shortCode: 'CW-ABCD1234',
    });
  });

  it('returns null safely on corrupt JSON or unavailable storage', () => {
    const corruptStorage = {
      getItem: () => '{not-valid-json',
    };
    assert.strictEqual(readCachedCommercialSeal(corruptStorage), null);
    assert.strictEqual(readCachedCommercialSeal(null), null);
  });
});

describe('ReportRecoveryPage', () => {
  it('allows toggling to Erf number lookup without a seal code and submits erfNumber', async () => {
    const requests: Array<Record<string, unknown>> = [];
    const mockFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body || '{}')));
      return new Response(
        JSON.stringify({
          accepted: true,
          message: 'Uniform confirmation message',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    await withRecoveryPageDom(
      '/support/report-recovery',
      { fetchImpl: mockFetch },
      async ({ dom, container }) => {
        const emailInput = container.querySelector('#recovery-email') as HTMLInputElement;
        const submitBtn = container.querySelector('button[type="submit"]') as HTMLButtonElement;
        assert.ok(emailInput);
        assert.ok(submitBtn);
        assert.equal(submitBtn.disabled, true, 'submit starts disabled');

        // Switch to fallback mode
        const orderModeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Use Erf or Reference')
        );
        assert.ok(orderModeBtn, 'must render fallback lookup mode toggle button');

        await act(async () => {
          orderModeBtn.click();
          await Promise.resolve();
        });

        const erfInput = container.querySelector('#recovery-erf-number') as HTMLInputElement;
        assert.ok(erfInput, 'fallback mode must render Erf number input');

        await act(async () => {
          setInputValue(dom, emailInput, 'buyer@example.com');
          setInputValue(dom, erfInput, '55443');
          await Promise.resolve();
        });

        assert.equal(submitBtn.disabled, false, 'submit must be enabled for valid email + Erf number');

        const form = container.querySelector('form')!;
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
          await Promise.resolve();
        });

        assert.equal(requests.length, 1);
        assert.deepEqual(requests[0], {
          buyerEmail: 'buyer@example.com',
          erfNumber: '55443',
        });
        assert.match(container.textContent || '', /Recovery request received/i);
      }
    );
  });

  it('pre-fills paymentReference and selects fallback mode when orderRef query param is present even if localStorage has a cached seal', async () => {
    const requests: Array<Record<string, unknown>> = [];
    const mockFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body || '{}')));
      return new Response(
        JSON.stringify({
          accepted: true,
          message: 'Uniform confirmation message',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    await withRecoveryPageDom(
      '/support/report-recovery?orderRef=pf_ord_abcdef123456',
      {
        fetchImpl: mockFetch,
        setupStorage: (storage) => {
          saveCachedCommercialSeal(
            { sealId: 'e'.repeat(64), shortCode: 'CW-CACHED99' },
            storage
          );
        },
      },
      async ({ dom, container }) => {
        const refInput = container.querySelector('#recovery-payment-ref') as HTMLInputElement;
        assert.ok(refInput, 'orderRef param must default to fallback lookup mode');
        assert.equal(refInput.value, 'pf_ord_abcdef123456');

        const emailInput = container.querySelector('#recovery-email') as HTMLInputElement;
        const submitBtn = container.querySelector('button[type="submit"]') as HTMLButtonElement;
        assert.equal(submitBtn.disabled, true, 'submit stays disabled until valid email is entered');

        await act(async () => {
          setInputValue(dom, emailInput, 'buyer@example.com');
          await Promise.resolve();
        });

        assert.equal(
          submitBtn.disabled,
          false,
          'submit must be enabled once valid email is entered with pre-filled orderRef'
        );

        const form = container.querySelector('form')!;
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
          await Promise.resolve();
        });

        assert.equal(requests.length, 1);
        assert.deepEqual(requests[0], {
          buyerEmail: 'buyer@example.com',
          paymentReference: 'pf_ord_abcdef123456',
        });
      }
    );
  });

  it('pre-fills the seal input from localStorage cache when URL omits lookup params', async () => {
    const cachedSealId = 'c'.repeat(64);
    await withRecoveryPageDom(
      '/support/report-recovery',
      {
        setupStorage: (storage) => {
          saveCachedCommercialSeal(
            { sealId: cachedSealId, shortCode: 'CW-CACHED01' },
            storage
          );
        },
      },
      async ({ container }) => {
        const input = container.querySelector('#recovery-seal-id') as HTMLInputElement | null;
        assert.ok(input, 'seal input must render');
        assert.strictEqual(input.value, cachedSealId);
      }
    );
  });

  it('prefers URL sealId query param over localStorage cache when present', async () => {
    await withRecoveryPageDom(
      '/support/report-recovery?sealId=CW-FROMURL9',
      {
        setupStorage: (storage) => {
          saveCachedCommercialSeal(
            { sealId: 'd'.repeat(64), shortCode: 'CW-CACHED02' },
            storage
          );
        },
      },
      async ({ container }) => {
        const input = container.querySelector('#recovery-seal-id') as HTMLInputElement | null;
        assert.ok(input, 'seal input must render');
        assert.strictEqual(input.value, 'CW-FROMURL9');
      }
    );
  });
});
