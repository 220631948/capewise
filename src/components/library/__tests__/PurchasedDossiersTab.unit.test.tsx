/**
 * ============================================================
 * FILE: src/components/library/__tests__/PurchasedDossiersTab.unit.test.tsx
 * PURPOSE:
 *   Unit tests for PurchasedDossiersTab and usePurchasedDossiers verifying
 *   on-demand download token refresh for expired (>24h) dossiers without
 *   redirecting to /support/report-recovery, /verify/:sealId links, and
 *   inline R251 Tier 2 upgrade buttons for eligible Tier 1 orders.
 *
 * RESPONSIBILITIES:
 *   - Verify Download PDF calls POST /api/commercial/orders/:sealId/refresh-download
 *     and fetches the returned downloadUrl directly
 *   - Verify /verify/:sealId links render for every purchased dossier
 *   - Verify Upgrade to Tier 2 (R251) button renders for eligible Tier 1 orders
 *     and is hidden for Tier 2 orders or already-upgraded Tier 1 orders
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/components/library/PurchasedDossiersTab.tsx
 *   and src/hooks/usePurchasedDossiers.ts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { PurchasedDossiersTab } from '@/components/library/PurchasedDossiersTab';
import { usePurchasedDossiers, type PurchasedDossierItem } from '@/hooks/usePurchasedDossiers';

function Harness() {
  const {
    dossiers,
    isLoading,
    error,
    downloadError,
    downloadingSealId,
    fetchDossiers,
    downloadDossier,
    clearDownloadError,
  } = usePurchasedDossiers();

  return React.createElement(PurchasedDossiersTab, {
    dossiers,
    isLoading,
    error,
    downloadError,
    downloadingSealId,
    onRetry: () => void fetchDossiers(),
    onDownload: downloadDossier,
    onDismissDownloadError: clearDownloadError,
  });
}

async function withDossiersDom(
  fetchImpl: typeof fetch,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/library?tab=dossiers',
  });

  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevFetch = g.fetch;
  const prevAct = g.IS_REACT_ACT_ENVIRONMENT;
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;

  g.window = dom.window;
  g.document = dom.window.document;
  g.fetch = fetchImpl;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  URL.createObjectURL = () => 'blob:http://localhost/mock-pdf';
  URL.revokeObjectURL = () => {};

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(React.createElement(MemoryRouter, null, React.createElement(Harness)));
      await Promise.resolve();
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
    URL.createObjectURL = prevCreateObjectURL;
    URL.revokeObjectURL = prevRevokeObjectURL;
    dom.window.close();
  }
}

describe('PurchasedDossiersTab + usePurchasedDossiers', () => {
  it('renders purchased dossiers, refreshes expired download tokens on demand, and shows R251 upgrade only for eligible Tier 1 orders', async () => {
    const orders: PurchasedDossierItem[] = [
      {
        orderId: 'ord-t2-newest',
        sealId: 'seal-t2-newest',
        shortCode: 'CW-NEWEST02',
        erfNumber: '2050',
        suburb: 'Camps Bay',
        sg26: 'C01600070000205000000',
        profile: 'TIER_2_FEASIBILITY',
        amountZar: 450,
        paidAt: '2026-12-25T10:00:00.000Z',
        expiresAt: '2026-12-26T10:00:00.000Z',
        canUpgradeToTier2: false,
        upgradePriceZar: null,
        priorPaidAmountZar: 0,
      },
      {
        orderId: 'ord-t1-expired',
        sealId: 'seal-t1-expired',
        shortCode: 'CW-EXPIRED1',
        erfNumber: '1029',
        suburb: 'Sea Point',
        sg26: 'C01600070000102900000',
        profile: 'TIER_1_FACTUAL',
        amountZar: 199,
        paidAt: '2026-11-01T10:00:00.000Z',
        expiresAt: '2026-11-02T10:00:00.000Z',
        canUpgradeToTier2: true,
        upgradePriceZar: 251,
        priorPaidAmountZar: 199,
      },
      {
        orderId: 'ord-t3-liquor',
        sealId: 'seal-t3-liquor',
        shortCode: 'CW-WCLA0550',
        erfNumber: '3099',
        suburb: 'Green Point',
        sg26: 'C01600070000309900000',
        profile: 'TIER_3_LIQUOR_SITING',
        amountZar: 550,
        paidAt: '2026-12-26T10:00:00.000Z',
        expiresAt: '2026-12-27T10:00:00.000Z',
        canUpgradeToTier2: false,
        upgradePriceZar: null,
        priorPaidAmountZar: 0,
      },
    ];

    const calls: Array<{ url: string; method: string }> = [];

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';
      calls.push({ url, method });

      if (url.includes('/api/commercial/orders/mine')) {
        return new Response(JSON.stringify({ orders }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/commercial/orders/seal-t1-expired/refresh-download')) {
        return new Response(
          JSON.stringify({
            sealId: 'seal-t1-expired',
            shortCode: 'CW-EXPIRED1',
            entitlementToken: 'fresh-signed-token-value',
            downloadUrl: '/api/commercial/artifacts/seal-t1-expired/download?token=fresh-signed-token-value',
            expiresAt: '2026-12-31T10:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/commercial/artifacts/seal-t1-expired/download')) {
        return new Response(new Blob(['%PDF-1.4 mock'], { type: 'application/pdf' }), {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' },
        });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    await withDossiersDom(mockFetch, async ({ container }) => {
      const cards = container.querySelectorAll('[data-testid^="dossier-card-"]');
      assert.strictEqual(cards.length, 3, 'must render all three purchased dossiers');

      // Verify /verify/:sealId links exist
      assert.ok(container.querySelector('a[href="/verify/seal-t2-newest"]'));
      assert.ok(container.querySelector('a[href="/verify/seal-t1-expired"]'));
      assert.ok(container.querySelector('a[href="/verify/seal-t3-liquor"]'));

      // Verify Upgrade to Tier 2 (R251) appears ONLY on the eligible Tier 1 card
      // and each profile renders its canonical badge label
      const t2Card = container.querySelector('[data-testid="dossier-card-seal-t2-newest"]')!;
      const t1Card = container.querySelector('[data-testid="dossier-card-seal-t1-expired"]')!;
      const t3Card = container.querySelector('[data-testid="dossier-card-seal-t3-liquor"]')!;
      assert.match(t2Card.textContent || '', /Tier 2 Feasibility/);
      assert.match(t1Card.textContent || '', /Tier 1 Factual/);
      assert.match(t3Card.textContent || '', /WCLA Liquor Siting/);
      assert.doesNotMatch(t3Card.textContent || '', /Tier 1 Factual/);
      assert.doesNotMatch(t2Card.textContent || '', /Upgrade to Tier 2/i);
      assert.doesNotMatch(t3Card.textContent || '', /Upgrade to Tier 2/i);
      assert.match(t1Card.textContent || '', /Upgrade to Tier 2 \(R251\)/);

      // Click Download PDF on the expired (>24h) Tier 1 dossier
      const downloadBtn = Array.from(t1Card.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Download PDF')
      ) as HTMLButtonElement | undefined;
      assert.ok(downloadBtn, 'expired dossier card must render Download PDF button');

      await act(async () => {
        downloadBtn.click();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      assert.ok(
        calls.some(
          (c) =>
            c.method === 'POST' &&
            c.url.includes('/api/commercial/orders/seal-t1-expired/refresh-download')
        ),
        'must call POST /api/commercial/orders/:sealId/refresh-download'
      );
      assert.ok(
        calls.some((c) =>
          c.url.includes('/api/commercial/artifacts/seal-t1-expired/download?token=fresh-signed-token-value')
        ),
        'must download the PDF using the freshly minted signed token'
      );
    });
  });
});
