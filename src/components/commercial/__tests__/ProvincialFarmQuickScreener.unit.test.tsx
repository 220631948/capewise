/**
 * ============================================================
 * FILE: src/components/commercial/__tests__/ProvincialFarmQuickScreener.unit.test.tsx
 * PURPOSE:
 *   Unit and integration tests for ProvincialFarmQuickScreener,
 *   CommercialSnapshotCheckoutModal PROVINCIAL_FARM mode, and
 *   server-side PROVINCIAL_FARM sealed PDF fulfillment & CW-FARM-*
 *   verification lookup.
 *
 * RESPONSIBILITIES:
 *   - Verify ProvincialFarmQuickScreener searches seeded Western Cape farm parcels,
 *     renders fail-closed SALA (Act 70 of 1970) and DWS WARMS (NWA Section 21)
 *     screening previews, displays getPopiaWarrantyNotice(), and invokes onBuyDossier
 *     with prefilled farm metadata.
 *   - Verify CommercialSnapshotCheckoutModal in PROVINCIAL_FARM mode skips CoCT erf
 *     lookup, renders farm identity summary + SALA/WARMS acknowledgement copy, and
 *     submits profile='PROVINCIAL_FARM' with provincialFarm metadata.
 *   - Verify fulfillAndStoreSealedDossier with profile='PROVINCIAL_FARM' generates a
 *     sealed CW-FARM-* PDF resolvable via ReportSealStore.getSealByShortCode and
 *     verifiable via fetchVerifiedSealedPdf.
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for the PROVINCIAL_FARM commercial SKU and screener flow.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created comprehensive tests for ProvincialFarmQuickScreener,
 *     PROVINCIAL_FARM checkout modal mode, and CW-FARM-* fulfillment pipeline.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { ProvincialFarmQuickScreener } from '@/components/commercial/ProvincialFarmQuickScreener';
import {
  CommercialSnapshotCheckoutModal,
  getDossierAcknowledgementCopy,
  type ProvincialFarmCheckoutMetadata,
} from '@/components/commercial/CommercialSnapshotCheckoutModal';
import { getPopiaWarrantyNotice } from '@/components/commercial/DossierTierComparisonTable';
import {
  fulfillAndStoreSealedDossier,
  fetchVerifiedSealedPdf,
  type ArtifactBlobStore,
  type ArtifactBlobMetadata,
} from '@/server/commercial/commercialArtifactService';
import { ReportSealStore, type ReportSealStoreDeps } from '@/services/reports/ReportSealStore';

interface DomHarnessContext {
  dom: JSDOM;
  rootNode: HTMLElement;
}

async function withDomHarness(
  element: React.ReactElement,
  fetchImpl: typeof fetch,
  fn: (ctx: DomHarnessContext) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/rates',
  });

  const keys = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLFormElement',
    'SVGElement',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
    'fetch',
  ] as const;

  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, unknown>();
  for (const key of keys) {
    saved.set(key, g[key]);
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.fetch = fetchImpl;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(element);
    });
    await fn({ dom, rootNode: dom.window.document.body });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of keys) {
      g[key] = saved.get(key);
    }
    dom.window.close();
  }
}

function setInputValue(dom: JSDOM, input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

function findButtonByText(root: HTMLElement, text: string): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll('button')).find((b) =>
    b.textContent?.includes(text)
  ) as HTMLButtonElement | undefined;
}

describe('ProvincialFarmQuickScreener & PROVINCIAL_FARM commercial flow', () => {
  it('searches seeded Western Cape farms, renders fail-closed SALA + WARMS preview + POPIA notice, and emits farm metadata on CTA click', async () => {
    let capturedSelection: ProvincialFarmCheckoutMetadata | null = null;
    const noopFetch = (async () => new Response('{}', { status: 404 })) as typeof fetch;

    await withDomHarness(
      React.createElement(ProvincialFarmQuickScreener, {
        variant: 'editorial',
        onBuyDossier: (payload) => {
          capturedSelection = payload;
        },
      }),
      noopFetch,
      async ({ dom, rootNode }) => {
        // POPIA notice is rendered unconditionally
        assert.ok(
          rootNode.textContent?.includes(getPopiaWarrantyNotice()),
          'POPIA warranty notice must be visible in ProvincialFarmQuickScreener'
        );

        // Click the Stellenbosch preset button to run a deterministic search
        const stellenboschPreset = findButtonByText(rootNode, 'Stellenbosch');
        assert.ok(stellenboschPreset, 'Stellenbosch quick district preset should render');

        await act(async () => {
          stellenboschPreset.click();
        });
        // Flush async dynamic JSON import of wcg_provincial_cadastre_seed.json
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 60));
        });

        const bodyText = rootNode.textContent || '';
        assert.ok(
          bodyText.includes('SALA Act 70 of 1970'),
          'Fail-closed SALA Act 70 of 1970 screening card must render'
        );
        assert.ok(
          bodyText.includes('DWS WARMS'),
          'Fail-closed DWS WARMS Section 21 screening card must render'
        );

        const buyButton = findButtonByText(rootNode, 'Buy Provincial Farm Dossier (R399)');
        assert.ok(buyButton, 'Buy Provincial Farm Dossier (R399) CTA should render');

        await act(async () => {
          buyButton.click();
        });

        assert.ok(capturedSelection, 'onBuyDossier callback must be invoked');
        const sel = capturedSelection as ProvincialFarmCheckoutMetadata;
        assert.ok((sel.prclKey || '').length > 0, 'prclKey must be populated');
        assert.ok((sel.farmName || '').length > 0, 'farmName must be populated');
        assert.ok((sel.district || '').length > 0, 'district must be populated');
        assert.ok((sel.municipality || '').length > 0, 'municipality must be populated');
      }
    );
  });

  it('CommercialSnapshotCheckoutModal in PROVINCIAL_FARM mode skips CoCT erf lookup and posts provincialFarm payload', async () => {
    let lookupCalls = 0;
    let capturedCheckoutBody: Record<string, unknown> | null = null;

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/commercial/lookup/erf')) {
        lookupCalls += 1;
        return new Response('{}', { status: 500 });
      }
      if (url.includes('/api/commercial/checkout/snapshot')) {
        capturedCheckoutBody = JSON.parse(String(init?.body ?? '{}'));
        return new Response(
          JSON.stringify({
            sessionId: 'sess-farm-test-1',
            checkoutUrl: '#farm-payment-redirect',
            amountZar: 399,
            profile: 'PROVINCIAL_FARM',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const farmMetadata = {
      prclKey: 'W053C009000000000162000440',
      farmName: 'Rustenberg',
      portionNo: 'RE/162',
      district: 'Cape Winelands',
      municipality: 'Stellenbosch',
    };

    await withDomHarness(
      React.createElement(CommercialSnapshotCheckoutModal, {
        isOpen: true,
        onClose: () => {},
        erfNumber: farmMetadata.portionNo,
        suburb: farmMetadata.municipality,
        initialProfile: 'PROVINCIAL_FARM',
        provincialFarm: farmMetadata,
      }),
      mockFetch,
      async ({ dom, rootNode }) => {
        const bodyText = rootNode.textContent || '';
        assert.ok(bodyText.includes('Western Cape Provincial Farm'));
        assert.ok(bodyText.includes('Rustenberg'));
        assert.ok(bodyText.includes(farmMetadata.prclKey));
        assert.ok(bodyText.includes('Provincial Farm (R399)'));

        const ackCopy = getDossierAcknowledgementCopy('PROVINCIAL_FARM');
        assert.ok(ackCopy.includes('Act 70 of 1970 (SALA)'));
        assert.ok(ackCopy.includes('DWS WARMS'));

        const emailInput = rootNode.querySelector('#checkout-buyer-email') as HTMLInputElement;
        const ackCheckbox = rootNode.querySelector('#checkout-acknowledge') as HTMLInputElement;
        assert.ok(emailInput && ackCheckbox);

        await act(async () => {
          setInputValue(dom, emailInput, 'farmer@example.com');
          ackCheckbox.click();
        });

        const submitBtn = findButtonByText(rootNode, 'Create Checkout Session');
        assert.ok(submitBtn && !submitBtn.disabled, 'Submit button should be enabled for valid farm + email + ack');

        await act(async () => {
          submitBtn.click();
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });

        assert.equal(lookupCalls, 0, 'CoCT /api/commercial/lookup/erf must be skipped for PROVINCIAL_FARM');
        assert.ok(capturedCheckoutBody, 'Checkout POST must be sent');
        assert.equal(capturedCheckoutBody['profile'], 'PROVINCIAL_FARM');
        assert.equal(capturedCheckoutBody['buyerEmail'], 'farmer@example.com');
        assert.equal(capturedCheckoutBody['sg26'], farmMetadata.prclKey);
        const sentFarm = capturedCheckoutBody['provincialFarm'] as Record<string, unknown>;
        assert.equal(sentFarm['prclKey'], farmMetadata.prclKey);
        assert.equal(sentFarm['farmName'], 'Rustenberg');
        assert.equal(sentFarm['municipality'], 'Stellenbosch');
      }
    );
  });

  it('fulfillAndStoreSealedDossier fulfills a sealed CW-FARM-* PDF resolvable via ReportSealStore and verifiable on download', async () => {
    const sealsById = new Map<string, Record<string, unknown>>();
    const mockDb: ReportSealStoreDeps['db'] = {
      collection: () => ({
        doc: (docId: string) => ({
          set: async (data: Record<string, unknown>) => {
            sealsById.set(docId, data);
          },
          get: async () => {
            const data = sealsById.get(docId);
            return {
              exists: Boolean(data),
              data: () => data,
            };
          },
        }),
        where: (field: string, _op: string, value: unknown) => ({
          limit: () => ({
            get: async () => {
              const docs = Array.from(sealsById.values())
                .filter((record) => record[field] === value)
                .map((record) => ({ data: () => record }));
              return { empty: docs.length === 0, docs };
            },
          }),
        }),
      }),
    };

    const uploadedBlobs = new Map<string, { bytes: Buffer; metadata: ArtifactBlobMetadata }>();
    const mockBlobStore: ArtifactBlobStore = {
      async uploadPdf(sealId, pdfBytes, metadata) {
        uploadedBlobs.set(sealId, { bytes: Buffer.from(pdfBytes), metadata });
        return `commercial-dossiers/${sealId}.pdf`;
      },
      async downloadPdf(sealId) {
        return uploadedBlobs.get(sealId)?.bytes ?? null;
      },
    };

    const sealStore = new ReportSealStore({ db: mockDb });

    const result = await fulfillAndStoreSealedDossier(
      {
        erfNumber: 'RE/162',
        suburb: 'Stellenbosch',
        profile: 'PROVINCIAL_FARM',
        sg26Code: 'W053C009000000000162000440',
        provincialFarm: {
          prclKey: 'W053C009000000000162000440',
          farmName: 'Rustenberg',
          portionNo: 'RE/162',
          district: 'Cape Winelands',
          municipality: 'Stellenbosch',
        },
        fixedTimestamp: '2026-12-29T12:00:00.000Z',
      },
      { sealStore, blobStore: mockBlobStore }
    );

    assert.ok(result.pdfBytes.byteLength > 1000, 'Sealed provincial farm PDF must be non-empty');
    assert.ok(result.dossierId?.startsWith('CW-FARM-'), `Expected CW-FARM-* dossierId, got ${result.dossierId}`);
    assert.match(result.sealRecord.shortCode, /^CW-[A-F0-9]{8}$/);
    assert.equal(result.sealRecord.pdfBinarySha256, result.pdfBinarySha256);

    // ReportSealStore must resolve both CW-FARM-* and CW-* codes for /verify/:sealId
    const byFarmCode = await sealStore.getSealByShortCode(result.dossierId!);
    assert.ok(byFarmCode, 'getSealByShortCode must resolve CW-FARM-* code');
    assert.equal(byFarmCode.id, result.sealRecord.id);

    const byShortCode = await sealStore.getSealByShortCode(result.sealRecord.shortCode);
    assert.ok(byShortCode, 'getSealByShortCode must still resolve CW-* code');
    assert.equal(byShortCode.id, result.sealRecord.id);

    // fetchVerifiedSealedPdf must verify the uploaded bytes against pdfBinarySha256
    const verified = await fetchVerifiedSealedPdf(result.sealRecord, mockBlobStore);
    assert.equal(verified.ok, true);
    if (verified.ok) {
      assert.equal(verified.pdfBytes.byteLength, result.pdfBytes.byteLength);
      assert.equal(verified.sha256, result.pdfBinarySha256);
    }
  });
});
