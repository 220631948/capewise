/**
 * ============================================================
 * FILE: scripts/priority1ab.samplePdfAndTruthHygiene.test.ts
 * PURPOSE:
 *   Fail-First (Red -> Green) TDD regression suite for Priority 1A
 *   (PBI-NEXT-1 static redacted Sea Point SAMPLE PDF, unified
 *   R199/R450 tier comparison table, WD-STAT-01 POPIA warranty gate)
 *   and Priority 1B (rentalService & riskService truth hygiene).
 *
 * RESPONSIBILITIES:
 *   - TC-1A-1: Verify WD_STAT_01_NO_PI_CLEARED === false and bounded POPIA notice
 *   - TC-1A-2: Verify static Sea Point SAMPLE PDF binary & decompressed Flate streams
 *   - TC-1A-3: Verify DossierTierComparisonTable & CommercialSnapshotCheckoutModal
 *     SSR + jsdom interaction, token hygiene, zero §N markers, and mount wiring
 *   - TC-1B-1: Verify rentalService returns 'Estimate not available' without 7% guess
 *   - TC-1B-2: Verify riskService returns Services Risk Unknown/null and honest score
 *   - TC-1B-3: Verify formatRiskSubScoreDisplay, PropertyRiskPanel, & ParcelDetailPage
 *
 * ARCHITECTURE ROLE:
 *   Verification gate wired into package.json test:quality.
 *
 * CHANGE NOTES:
 *   - 2026-11-29: TC-1A-3 now also supplies a buyer email and asserts the CTA
 *     stays disabled until BOTH the acknowledgement and a valid email are
 *     present. The server rejects a falsy buyerEmail with 400, so the email
 *     gate is a real requirement, not test noise.
 *   - 2026-11-11: TC-1A-3 now ticks the new acknowledgement checkbox (zone
 *     polygons indicative / not tax advice) and asserts checkout stays disabled
 *     until it is ticked.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { PDFDocument, PDFRawStream } from 'pdf-lib';

import * as complianceFlags from '../src/config/complianceFlags';
import { calculateRentalEstimate } from '../src/services/rentalService';
import {
  calculatePropertyRisk,
  evaluateFloodAndWaterTableRisk,
} from '../src/services/riskService';
import * as riskPanelModule from '../src/components/risk/PropertyRiskPanel';
import { CommercialSnapshotCheckoutModal } from '../src/components/commercial/CommercialSnapshotCheckoutModal';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function extractDecompressedPdfText(loadedDoc: PDFDocument): string {
  const chunks: string[] = [];
  for (const [, obj] of loadedDoc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      const rawBytes = obj.contents;
      let decoded = '';
      try {
        decoded = zlib.inflateSync(rawBytes).toString('latin1');
      } catch {
        decoded = Buffer.from(rawBytes).toString('latin1');
      }
      chunks.push(decoded);
      // pdf-lib standard fonts emit hex strings (<...>) before Tj/TJ operators
      const hexMatches = decoded.matchAll(/<([0-9A-Fa-f]+)>/g);
      for (const m of hexMatches) {
        if (m[1].length >= 2 && m[1].length % 2 === 0) {
          chunks.push(Buffer.from(m[1], 'hex').toString('latin1'));
        }
      }
    }
  }
  return chunks.join('\n');
}

describe('Priority 1A + 1B: Static SAMPLE PDF, Tier Clarity & Truth Hygiene', () => {
  it('TC-1A-1: WD_STAT_01_NO_PI_CLEARED is false and getPopiaWarrantyNotice forbids unqualified POPIA warranty', async () => {
    const flags = complianceFlags as Record<string, unknown>;
    assert.strictEqual(flags.WD_STAT_01_NO_PI_CLEARED, false);

    const tierMod = await import('../src/components/commercial/DossierTierComparisonTable');
    assert.strictEqual(typeof tierMod.getPopiaWarrantyNotice, 'function');

    const notice = tierMod.getPopiaWarrantyNotice();
    assert.ok(notice.includes('WD-STAT-01'));
    assert.ok(!/NO PI\s*[—-]\s*POPIA Safe/i.test(notice));
    assert.ok(!/Safe to Share with Banks/i.test(notice));

    const clearedNotice = tierMod.getPopiaWarrantyNotice(true);
    assert.ok(clearedNotice.includes('clearance verified'));
    assert.ok(!clearedNotice.includes('pending legal counsel'));
  });

  it('TC-1A-2: Static Sea Point SAMPLE PDF is valid multi-page PDF with decompressed redaction & 2026_27_POST_SAPOA rates', async () => {
    const samplePdfPath = path.join(REPO_ROOT, 'public/samples/capewise-sample-sea-point.pdf');
    assert.ok(fs.existsSync(samplePdfPath), 'public/samples/capewise-sample-sea-point.pdf must exist');

    const pdfBytes = fs.readFileSync(samplePdfPath);
    assert.ok(pdfBytes.length >= 3000 && pdfBytes.length <= 250000);
    assert.strictEqual(pdfBytes.subarray(0, 5).toString('utf-8'), '%PDF-');

    const loadedDoc = await PDFDocument.load(pdfBytes);
    assert.ok(loadedDoc.getPageCount() >= 2, 'Sample PDF must preview both Tier 1 & Tier 2 across >= 2 pages');

    const metaText = `${loadedDoc.getTitle() ?? ''} ${loadedDoc.getSubject() ?? ''} ${loadedDoc.getKeywords() ?? ''}`;
    assert.ok(metaText.includes('SAMPLE'), 'Metadata must clearly label SAMPLE');
    assert.ok(metaText.includes('2026_27_POST_SAPOA'), 'Metadata must stamp 2026_27_POST_SAPOA');

    const decodedStreams = extractDecompressedPdfText(loadedDoc);
    assert.ok(decodedStreams.includes('ERF 0000-SAMPLE'), 'Decoded stream must display synthetic ERF 0000-SAMPLE');
    assert.ok(decodedStreams.includes('REDACTED'), 'Decoded stream must mark owner identity REDACTED');
    assert.ok(decodedStreams.includes('0.00701'), 'Decoded stream must include verified residential factor 0.00701');
    assert.ok(decodedStreams.includes('620,000') || decodedStreams.includes('620000'), 'Decoded stream must include R620,000 reduction');
    assert.ok(!/NO PI\s*[—-]\s*POPIA Safe/i.test(decodedStreams));
    assert.ok(!/Safe to Share with Banks/i.test(decodedStreams));
  });

  it('TC-1A-3: DossierTierComparisonTable & CommercialSnapshotCheckoutModal render Tier 1/2 comparison, sample PDF link, and sync interactive selection', async () => {
    const tierMod = await import('../src/components/commercial/DossierTierComparisonTable');
    const DossierTierComparisonTable = tierMod.DossierTierComparisonTable;

    const ssrTable = renderToStaticMarkup(
      React.createElement(DossierTierComparisonTable, {
        selectedProfile: 'TIER_1_FACTUAL',
        variant: 'full',
      })
    );
    assert.ok(ssrTable.includes('R199'));
    assert.ok(ssrTable.includes('R450'));
    assert.ok(ssrTable.includes('/samples/capewise-sample-sea-point.pdf'));
    assert.ok(ssrTable.includes('View Sample PDF (Sea Point Example)'));
    assert.ok(!ssrTable.includes('§'), 'User-facing copy must spell out Section instead of §');
    assert.ok(!/\b(bg-white|bg-black|slate-|zinc-|indigo-)\b/.test(ssrTable));

    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/app/map',
    });
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
    const prevEventTarget = globalThis.EventTarget;
    const prevMutationObserver = (globalThis as Record<string, unknown>).MutationObserver;
    const prevNodeFilter = (globalThis as Record<string, unknown>).NodeFilter;
    const prevCustomEvent = (globalThis as Record<string, unknown>).CustomEvent;
    const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
    const prevNode = (globalThis as Record<string, unknown>).Node;
    const prevElement = (globalThis as Record<string, unknown>).Element;
    const prevEvent = (globalThis as Record<string, unknown>).Event;
    const prevGetComputedStyle = (globalThis as Record<string, unknown>).getComputedStyle;

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as Record<string, unknown>).EventTarget = dom.window.EventTarget;
    (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
    (globalThis as Record<string, unknown>).NodeFilter = dom.window.NodeFilter;
    (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
    (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
    (globalThis as Record<string, unknown>).Node = dom.window.Node;
    (globalThis as Record<string, unknown>).Element = dom.window.Element;
    (globalThis as Record<string, unknown>).Event = dom.window.Event;
    (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(CommercialSnapshotCheckoutModal, {
            isOpen: true,
            onClose: () => {},
            erfNumber: '1029',
            suburb: 'Sea Point',
            initialProfile: 'TIER_1_FACTUAL',
          })
        );
      });

      const portalRoot = dom.window.document.body;
      const modalHtml = portalRoot.innerHTML;
      assert.ok(modalHtml.includes('/samples/capewise-sample-sea-point.pdf'));
      assert.ok(modalHtml.includes('R199') && modalHtml.includes('R450'));
      assert.ok(modalHtml.includes('dark:text-primary-'), 'Primary text tokens must include dark contrast overrides');
      assert.ok(!modalHtml.includes('§'), 'Modal copy must not emit § markers');
      assert.ok(!/\b(bg-white|bg-black|slate-|zinc-|indigo-)\b/.test(modalHtml));

      const tier2Button = Array.from(portalRoot.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Tier 2') || b.textContent?.includes('R450')
      );
      assert.ok(tier2Button, 'Tier 2 selection button must exist inside checkout modal table');

      await act(async () => {
        tier2Button.click();
      });

      assert.strictEqual(tier2Button.getAttribute('aria-pressed'), 'true');

      // Submit checkout after selecting Tier 2 and verify fresh closure submits TIER_2_FEASIBILITY
      const prevFetch = globalThis.fetch;
      let capturedCheckoutBody: Record<string, unknown> | null = null;
      (globalThis as unknown as { fetch: typeof fetch }).fetch = (async (
        input: RequestInfo | URL,
        init?: RequestInit
      ) => {
        const url = String(input);
        if (url.includes('/api/commercial/lookup/erf')) {
          return new Response(JSON.stringify({ found: true }), { status: 200 });
        }
        if (url.includes('/api/commercial/checkout/snapshot')) {
          capturedCheckoutBody = JSON.parse(String(init?.body ?? '{}'));
          return new Response(
            JSON.stringify({
              sessionId: 'sess-tier2-test',
              checkoutUrl: 'http://localhost/app/map',
              amountZar: 450,
              profile: 'TIER_2_FEASIBILITY',
            }),
            { status: 200 }
          );
        }
        return new Response('{}', { status: 404 });
      }) as typeof fetch;

      try {
        const reviewButton = Array.from(portalRoot.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Review Order & Continue to Payment')
        );
        assert.ok(reviewButton, 'Review Order & Continue to Payment button must exist');
        assert.strictEqual(
          (reviewButton as HTMLButtonElement).disabled,
          true,
          'Checkout must stay disabled until the acknowledgement is ticked'
        );

        const ackCheckbox = portalRoot.querySelector('#checkout-acknowledge') as HTMLInputElement | null;
        assert.ok(ackCheckbox, 'Acknowledgement checkbox must render before payment');
        await act(async () => {
          ackCheckbox.click();
        });
        // The server rejects a falsy buyerEmail with 400 MISSING_CHECKOUT_FIELDS,
        // so the CTA is gated on a valid email as well as the acknowledgement.
        assert.strictEqual(
          (reviewButton as HTMLButtonElement).disabled,
          true,
          'Checkout must stay disabled until a valid buyer email is present'
        );

        const emailInput = portalRoot.querySelector('#checkout-buyer-email') as HTMLInputElement | null;
        assert.ok(emailInput, 'Buyer email input must render before payment');
        const setNativeValue = Object.getOwnPropertyDescriptor(
          dom.window.HTMLInputElement.prototype,
          'value'
        )!.set!;
        await act(async () => {
          setNativeValue.call(emailInput, 'buyer@example.com');
          emailInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        });
        assert.strictEqual(
          (reviewButton as HTMLButtonElement).disabled,
          false,
          'Checkout must enable after the acknowledgement is ticked and a valid email is entered'
        );

        await act(async () => {
          reviewButton.click();
          await Promise.resolve();
        });
        assert.strictEqual(
          capturedCheckoutBody,
          null,
          'ECTA Section 43(2) review step must render before issuing checkout POST'
        );

        const confirmPayButton = Array.from(portalRoot.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Confirm & Pay')
        );
        assert.ok(confirmPayButton, 'Confirm & Pay button must exist on the order review step');
        await act(async () => {
          confirmPayButton.click();
          await Promise.resolve();
        });
        assert.ok(capturedCheckoutBody, 'Checkout POST must be issued');
        assert.strictEqual(
          (capturedCheckoutBody as Record<string, unknown>).profile,
          'TIER_2_FEASIBILITY',
          'Checkout POST must submit the newly selected TIER_2_FEASIBILITY profile, not stale TIER_1_FACTUAL'
        );
      } finally {
        (globalThis as unknown as { fetch: typeof fetch }).fetch = prevFetch;
      }
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.window.close();
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      (globalThis as Record<string, unknown>).EventTarget = prevEventTarget;
      (globalThis as Record<string, unknown>).MutationObserver = prevMutationObserver;
      (globalThis as Record<string, unknown>).NodeFilter = prevNodeFilter;
      (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
      (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
      (globalThis as Record<string, unknown>).Node = prevNode;
      (globalThis as Record<string, unknown>).Element = prevElement;
      (globalThis as Record<string, unknown>).Event = prevEvent;
      (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    }

    // Verify Drawer, PropertyTab, and FeasibilityDossierExportModal wire the sample PDF & tier catalog cleanly
    const drawerSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/map/RightDetailDrawer.tsx'),
      'utf-8'
    );
    const propertyTabSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/map/drawer/PropertyTab.tsx'),
      'utf-8'
    );
    const exportModalSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/components/planning/permitwise/FeasibilityDossierExportModal.tsx'),
      'utf-8'
    );
    assert.strictEqual(tierMod.SAMPLE_SEA_POINT_PDF_HREF, '/samples/capewise-sample-sea-point.pdf');
    assert.ok(
      drawerSrc.includes('SAMPLE_SEA_POINT_PDF_HREF') ||
        drawerSrc.includes('/samples/capewise-sample-sea-point.pdf')
    );
    assert.ok(drawerSrc.includes('onOpenCommercialCheckout'));
    assert.ok(propertyTabSrc.includes('DossierTierComparisonTable'));
    assert.ok(
      exportModalSrc.includes('SAMPLE_SEA_POINT_PDF_HREF') ||
        exportModalSrc.includes('/samples/capewise-sample-sea-point.pdf')
    );
  });

  it('TC-1B-1: rentalService removes hardcoded 7% yield proxy and returns Estimate not available without comparables', () => {
    const noComps = calculateRentalEstimate(500, 'SR1', 'Cape Town', 'House', 3, [], 4_500_000);
    assert.strictEqual(noComps.estimatedMonthlyRent, null);
    assert.strictEqual(noComps.estimationMethod, 'Estimate not available');
    assert.strictEqual(noComps.confidenceScore, null);
    assert.strictEqual(noComps.confidenceCategory, null);
    assert.deepStrictEqual(noComps.dataSources, []);

    const withComps = calculateRentalEstimate(500, 'SR1', 'Cape Town', 'House', 3, [
      { id: 'c0', monthlyRent: -500, date: '2026-10-01', distanceMeter: 100 },
      { id: 'c1', monthlyRent: 20000, date: '2026-10-01', distanceMeter: 150 },
      { id: 'c2', monthlyRent: 24000, date: '2026-10-01', distanceMeter: 200 },
      { id: 'c3', monthlyRent: 30000, date: '2026-10-01', distanceMeter: 250 },
    ]);
    assert.strictEqual(withComps.estimatedMonthlyRent, 24000);
    assert.strictEqual(withComps.estimationMethod, 'Comparable Rentals Model');
  });

  it('TC-1B-2: riskService marks Services Risk Unknown/null, excludes it from totalScore weightSum, and preserves flood evaluation', () => {
    const riskFull = calculatePropertyRisk(false, 800, true, []);
    const services = riskFull.subScores.find((s) => s.category === 'Services Risk');
    assert.ok(services, 'Services Risk sub-score entry must exist');
    assert.strictEqual(services.score, null);
    assert.strictEqual(services.label, 'Unknown');
    assert.ok(
      services.factors.some((f) => f.includes('Unknown / Not Assessed')),
      'Services Risk must clearly indicate Unknown / Not Assessed'
    );
    assert.ok(!services.factors.some((f) => f.includes('100%')));
    assert.ok(riskFull.missingData.includes('Services Risk'));
    assert.strictEqual(riskFull.confidenceScore, 75);
    assert.strictEqual(riskFull.confidenceBand, 'Moderate');
    // (10*0.35 + 5*0.15 + 15*0.15 + 10*0.25) / 0.90 = 10
    assert.strictEqual(riskFull.totalScore, 10);

    const riskNoCoast = calculatePropertyRisk(false, null, true, []);
    assert.strictEqual(riskNoCoast.confidenceScore, 50);

    const flood = evaluateFloodAndWaterTableRisk('Retreat', 8, true);
    assert.strictEqual(flood.isFloodHazardArea, true);
    assert.strictEqual(flood.isLowLyingCatchment, true);
    assert.strictEqual(flood.hasStatutoryWarning, true);
  });

  it('TC-1B-3: formatRiskSubScoreDisplay, PropertyRiskPanel & ParcelDetailPage render Unknown / Not Assessed safely', () => {
    const mod = riskPanelModule as Record<string, unknown>;
    assert.strictEqual(typeof mod.formatRiskSubScoreDisplay, 'function');

    const formatFn = mod.formatRiskSubScoreDisplay as (sub: {
      category: string;
      score: number | null;
      label: string;
      factors: string[];
    }) => { labelText: string; scoreText: string; badgeClass: string; barClass: string };

    const unknownFormatted = formatFn({
      category: 'Services Risk',
      score: null,
      label: 'Unknown',
      factors: ['Unknown / Not Assessed'],
    });
    assert.strictEqual(unknownFormatted.labelText, 'Unknown / Not Assessed');
    assert.strictEqual(unknownFormatted.scoreText, 'Unknown / Not Assessed');
    assert.ok(unknownFormatted.badgeClass.includes('bg-surface-100'));
    assert.ok(!unknownFormatted.badgeClass.includes('dark:bg-surface-800'));

    const risk = calculatePropertyRisk(false, 800, true, []);
    const html = renderToStaticMarkup(
      React.createElement(riskPanelModule.PropertyRiskPanel, { risk })
    );
    assert.ok(html.includes('Unknown / Not Assessed'));
    assert.ok(html.includes('Services Risk'));
    assert.ok(!html.includes('null/100'));
    assert.ok(!html.includes('dark:text-white'));

    const parcelPageSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'src/pages/app/ParcelDetailPage.tsx'),
      'utf-8'
    );
    assert.ok(parcelPageSrc.includes('formatRiskSubScoreDisplay'));
    assert.ok(!parcelPageSrc.includes('{sub.score}/100'));
  });
});
