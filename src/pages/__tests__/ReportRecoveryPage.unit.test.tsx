/**
 * ============================================================
 * FILE: src/pages/__tests__/ReportRecoveryPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for ReportRecoveryPage and commercialSealCache verifying that
 *   cached public seal codes stored in localStorage by CommercialSuccessPage
 *   pre-fill the seal input on /support/report-recovery when no sealId query
 *   param is provided, while URL query params always take precedence.
 *
 * RESPONSIBILITIES:
 *   - Verify ReportRecoveryPage pre-fills sealId from localStorage cache when URL omits sealId
 *   - Verify URL ?sealId= query param overrides localStorage cache
 *   - Verify saveCachedCommercialSeal never stores entitlementToken or PII
 *   - Verify readCachedCommercialSeal tolerates missing or corrupt localStorage safely
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/pages/ReportRecoveryPage.tsx and src/lib/commercialSealCache.ts.
 *
 * KEY ELEMENTS:
 *   - JSDOM render harness for ReportRecoveryPage under MemoryRouter
 *   - Unit assertions for commercialSealCache helpers
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/ReportRecoveryPage, @/lib/commercialSealCache
 *
 * DATA FLOW:
 *   Input: localStorage cache + /support/report-recovery route URL
 *   Output: assertions on pre-filled #recovery-seal-id input value and storage hygiene
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unit test suite for ReportRecoveryPage seal cache pre-fill.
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
  setupStorage: (storage: Storage) => void,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${initialEntry}`,
  });

  setupStorage(dom.window.localStorage);

  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

  g.window = dom.window;
  g.document = dom.window.document;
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
    g.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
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
  it('pre-fills the seal input from localStorage cache when URL omits sealId', async () => {
    const cachedSealId = 'c'.repeat(64);
    await withRecoveryPageDom(
      '/support/report-recovery',
      (storage) => {
        saveCachedCommercialSeal(
          { sealId: cachedSealId, shortCode: 'CW-CACHED01' },
          storage
        );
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
      (storage) => {
        saveCachedCommercialSeal(
          { sealId: 'd'.repeat(64), shortCode: 'CW-CACHED02' },
          storage
        );
      },
      async ({ container }) => {
        const input = container.querySelector('#recovery-seal-id') as HTMLInputElement | null;
        assert.ok(input, 'seal input must render');
        assert.strictEqual(input.value, 'CW-FROMURL9');
      }
    );
  });
});
